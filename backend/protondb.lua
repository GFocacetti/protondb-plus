local json   = require("json")
local http   = require("http")
local logger = require("logger")
local cache  = require("cache")

local M = {}

local APPS_FILE = "apps.json"
local TIERS_FILE = "tiers.json"
local TTL       = 86400 -- 1 day
local MAX_APPS  = 3000
--- How long to leave a failing app alone. Without this, a ProtonDB outage
--- means every page view refetches - from every user running the plugin.
local RETRY_COOLDOWN = 300 -- 5 minutes
local USER_AGENT = "ProtonDB-Plus/1.0"

local function url_for(appId)
    return "https://www.protondb.com/api/v1/reports/summaries/" .. appId .. ".json"
end

--- Records that this app just failed, keeping whatever payload was already
--- stored so a stale answer can still be served during the cooldown.
local function remember_failure(apps, appId, stored, now, reason)
    apps[appId] = {
        protondb   = stored and stored.protondb or nil,
        fetchedAt  = stored and stored.fetchedAt or nil,
        failedAt   = now,
        failedWith = reason,
    }
    cache.write(APPS_FILE, cache.prune(apps, MAX_APPS))
end

--- The tier index: appid -> { t = tier ("" = no ProtonDB entry), at = time }.
--- Kept apart from apps.json because it is tiny (one short entry per game),
--- never pruned, and read whole in one call when the client starts, so the
--- library list can colour every game it already knows at once, across
--- Steam restarts, instead of asking again for each row.
local function remember_tier(index, appId, payload, now)
    local tier = (type(payload) == "table" and type(payload.tier) == "string") and payload.tier or ""
    index[appId] = { t = tier, at = now }
end

--- One request to ProtonDB.
--- @return table|nil payload, string|nil err (nil payload and nil err = no entry)
local function fetch_remote(appId)
    local ok, response = pcall(http.get, url_for(appId), {
        timeout          = 10,
        follow_redirects = true,
        headers          = { ["User-Agent"] = USER_AGENT },
    })

    if not ok or not response then
        logger:warn("protondb: request failed for " .. appId)
        return nil, "network"
    end

    if response.status == 200 then
        local parsed, decoded = pcall(json.decode, response.body)
        if parsed and type(decoded) == "table" then return decoded, nil end
        return nil, "parse"
    elseif response.status == 404 then
        -- No ProtonDB entry. A genuine "no reports" answer, not a failure,
        -- and worth caching so it is not refetched on every page view.
        return nil, nil
    end
    return nil, "http_" .. tostring(response.status)
end

--- Fetches one app's summary.
--- @return table result { payload = table|nil, fetchedAt = number, stale = boolean, err = string|nil }
function M.get(appId, force)
    local apps   = cache.read(APPS_FILE) or {}
    local stored = apps[appId]
    local now    = os.time()

    -- Only a table entry can be read from; anything else in the file is
    -- treated as absent rather than indexed into.
    if type(stored) ~= "table" then stored = nil end

    local fresh  = stored and stored.fetchedAt and (now - stored.fetchedAt) < TTL

    if fresh and not force then
        return { payload = stored.protondb, fetchedAt = stored.fetchedAt, stale = false, err = nil }
    end

    -- Back off after a failure rather than retrying on every page view.
    local cooling = stored and stored.failedAt and (now - stored.failedAt) < RETRY_COOLDOWN
    if cooling and not force then
        return {
            payload   = stored.protondb,
            fetchedAt = stored.fetchedAt or now,
            stale     = true,
            err       = stored.failedWith or "network",
        }
    end

    local payload, err = fetch_remote(appId)

    if err then
        remember_failure(apps, appId, stored, now, err)
        if stored then
            return { payload = stored.protondb, fetchedAt = stored.fetchedAt, stale = true, err = err }
        end
        return { payload = nil, fetchedAt = now, stale = false, err = err }
    end

    -- A success clears any backoff: no failedAt is carried over.
    apps[appId] = { protondb = payload, fetchedAt = now }
    cache.write(APPS_FILE, cache.prune(apps, MAX_APPS))

    local index = cache.read(TIERS_FILE) or {}
    remember_tier(index, appId, payload, now)
    cache.write(TIERS_FILE, index)

    return { payload = payload, fetchedAt = now, stale = false, err = nil }
end

--- Returns cached payloads for the given appIds without ever touching the
--- network. List surfaces need many apps at once, and http is synchronous, so
--- a list must never be able to trigger a fetch.
--- @param appIds table array of appid strings
--- @return table map of appId -> payload, omitting anything absent or expired
function M.get_cached(appIds)
    local apps = cache.read(APPS_FILE) or {}
    local now  = os.time()
    local out  = {}

    for _, raw in ipairs(appIds) do
        local id     = tostring(raw)
        local stored = apps[id]

        if type(stored) == "table"
            and type(stored.protondb) == "table"
            and stored.fetchedAt
            and (now - stored.fetchedAt) < TTL then
            out[id] = stored.protondb
        end
    end

    return out
end

--- Every tier known, for the library list: { [appid] = { tier, fetchedAt } }.
--- Never performs HTTP. Old entries are returned too: the client shows them
--- straight away and refreshes them in the background.
function M.tier_index()
    local index = cache.read(TIERS_FILE)
    if index == nil then
        -- First run with the index: start it from the ratings already cached.
        index = {}
        for id, stored in pairs(cache.read(APPS_FILE) or {}) do
            if type(stored) == "table" and stored.fetchedAt and not stored.failedAt then
                remember_tier(index, tostring(id), stored.protondb, stored.fetchedAt)
            end
        end
        cache.write(TIERS_FILE, index)
    end
    local out = {}
    for id, entry in pairs(index) do
        if type(entry) == "table" and type(entry.t) == "string" and type(entry.at) == "number" then
            out[tostring(id)] = { entry.t, entry.at }
        end
    end
    return out
end

--- Tiers from the index for list badges, of any age, each marked stale once
--- it is older than the TTL so the client shows it and refreshes it. Apps
--- with no ProtonDB entry ("") are left out: there is no badge to show.
--- Without this, a store list only knew ratings fetched in the last day.
--- @return table map of appId -> { tier = string, stale = boolean }
function M.indexed_tiers(appIds)
    local index = cache.read(TIERS_FILE) or {}
    local now   = os.time()
    local out   = {}
    for _, raw in ipairs(appIds) do
        local id = tostring(raw)
        local entry = index[id]
        if type(entry) == "table" and type(entry.t) == "string" and entry.t ~= "" then
            local age = type(entry.at) == "number" and (now - entry.at) or TTL
            out[id] = { tier = entry.t, stale = age >= TTL }
        end
    end
    return out
end

--- The known tiers of the given apps, of any age, from the index. No HTTP.
--- @return table map of appId -> tier ("" = no entry); unknown apps omitted
function M.known_tiers(appIds)
    local index = cache.read(TIERS_FILE) or {}
    local out = {}
    for _, raw in ipairs(appIds) do
        local entry = index[tostring(raw)]
        if type(entry) == "table" and type(entry.t) == "string" then out[tostring(raw)] = entry.t end
    end
    return out
end

--- Fetches the tiers of a few apps in one call, writing each cache file once
--- for the whole batch rather than once per app.
--- @param appIds table array of appid strings (the caller keeps batches small:
---        HTTP is synchronous and blocks every other backend call meanwhile)
--- @return table map of appId -> tier ("" = no entry); failed apps are omitted
function M.refresh_tiers(appIds)
    local apps  = cache.read(APPS_FILE) or {}
    local index = cache.read(TIERS_FILE) or {}
    local out   = {}
    local now   = os.time()

    for _, raw in ipairs(appIds) do
        local id = tostring(raw)
        local stored = apps[id]
        if type(stored) ~= "table" then stored = nil end
        local cooling = stored and stored.failedAt and (now - stored.failedAt) < RETRY_COOLDOWN

        if not cooling then
            local payload, err = fetch_remote(id)
            if err then
                apps[id] = {
                    protondb   = stored and stored.protondb or nil,
                    fetchedAt  = stored and stored.fetchedAt or nil,
                    failedAt   = now,
                    failedWith = err,
                }
            else
                apps[id] = { protondb = payload, fetchedAt = now }
                remember_tier(index, id, payload, now)
                out[id] = index[id].t
            end
        end
    end

    cache.write(APPS_FILE, cache.prune(apps, MAX_APPS))
    cache.write(TIERS_FILE, index)
    return out
end

return M
