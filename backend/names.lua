--- The Steam version of a non-Steam game, found by its name.
---
--- ProtonDB rates Steam apps only, so a game added from another launcher (by UGI, for instance) gets the rating of
--- the Steam app with the same name. The name is looked up in the Steam store's search and only a result with the
--- same name is accepted (ignoring case, punctuation and the ™ ® © signs): a missing rating is better than a wrong
--- one. Answers are kept on disk, a miss for a week, so each name is asked once.
local json   = require("json")
local http   = require("http")
local logger = require("logger")
local cache  = require("cache")

local M = {}

local NAMES_FILE = "names.json"
--- A name found on Steam keeps its answer; a name not found is asked again after this long
local MISS_TTL = 7 * 86400
local USER_AGENT = "ProtonDB-Plus/1.0"

--- What UGI appends to a game's name when the same game comes from two launchers ("House Flipper · Xbox")
local LAUNCHER_SUFFIXES = {
    ["xbox"] = true, ["epic games"] = true, ["gog"] = true, ["ea"] = true, ["battle.net"] = true,
    ["amazon games"] = true, ["ubisoft connect"] = true, ["itch.io"] = true, ["riot games"] = true,
    ["heroic"] = true, -- UGI on Linux
}
local DOT = " \194\183 " -- " · "

--- The name without a launcher suffix added by UGI
function M.clean(name)
    name = tostring(name or "")
    local at, last = 1, nil
    while true do
        local i = name:find(DOT, at, true)
        if not i then break end
        last, at = i, i + 1
    end
    if last and LAUNCHER_SUFFIXES[name:sub(last + #DOT):lower()] then name = name:sub(1, last - 1) end
    return (name:gsub("^%s+", ""):gsub("%s+$", ""))
end

--- Lower case, without ™ ® © and with every run of other characters as one space ("DungeonKeeper" stays apart
--- from "Dungeon Keeper"). Letters outside ASCII count as separators, on both sides alike.
function M.simplify(name)
    local s = tostring(name or ""):lower()
    s = s:gsub("\226\132\162", ""):gsub("\194\174", ""):gsub("\194\169", "")
    s = s:gsub("[^%w]+", " ")
    return (s:gsub("^ +", ""):gsub(" +$", ""))
end

--- The first search result with the same name: { id, name } or nil
function M.pick(term, items)
    local want = M.simplify(term)
    if want == "" or type(items) ~= "table" then return nil end
    for _, item in ipairs(items) do
        if type(item) == "table" and (item.type == nil or item.type == "app") and tonumber(item.id)
            and M.simplify(item.name) == want then
            return { id = tostring(math.floor(tonumber(item.id))), name = tostring(item.name) }
        end
    end
    return nil
end

--- One search in the Steam store. Returns the result items, or nil and a reason when the request fails.
local function search(term)
    local url = "https://store.steampowered.com/api/storesearch/?l=english&cc=US&term=" .. term:gsub("[^%w%-_%.~]", function(c)
        return string.format("%%%02X", c:byte())
    end)
    local ok, response = pcall(http.get, url, {
        timeout = 10,
        follow_redirects = true,
        headers = { ["User-Agent"] = USER_AGENT, ["Accept"] = "application/json" },
    })
    if not ok or not response then return nil, "network" end
    if response.status ~= 200 then return nil, "http_" .. tostring(response.status) end
    local parsed, decoded = pcall(json.decode, response.body)
    if not parsed or type(decoded) ~= "table" then return nil, "parse" end
    return type(decoded.items) == "table" and decoded.items or {}, nil
end

--- The stored answer for a name, if it is still good: { id, name } when found, false when not found on Steam
local function stored_answer(entry, now)
    if type(entry) ~= "table" then return nil end
    if type(entry.id) == "string" and entry.id ~= "" then return { id = entry.id, name = entry.n } end
    if type(entry.at) == "number" and now - entry.at < MISS_TTL then return false end
    return nil
end

--- Known answers only, no HTTP: map of each given name to { id, name } or false (not on Steam); names not asked yet
--- are left out.
function M.known(names)
    local stored = cache.read(NAMES_FILE) or {}
    local now = os.time()
    local out = {}
    for _, name in ipairs(names) do
        local answer = stored_answer(stored[M.simplify(M.clean(name))], now)
        if answer ~= nil then out[tostring(name)] = answer end
    end
    return out
end

--- Looks up the given names (the caller keeps batches small: each one is a request that blocks the backend) and
--- returns the same map as M.known. A failed request leaves its name out, to be asked again later.
function M.resolve(names)
    local stored = cache.read(NAMES_FILE) or {}
    local now = os.time()
    local out = {}
    local changed = false
    for _, name in ipairs(names) do
        name = tostring(name)
        local term = M.clean(name)
        local key = M.simplify(term)
        if key ~= "" then
            local answer = stored_answer(stored[key], now)
            if answer == nil then
                local items, err = search(term)
                if items then
                    local found = M.pick(term, items)
                    stored[key] = found and { id = found.id, n = found.name, at = now } or { at = now }
                    answer = found or false
                    changed = true
                else
                    logger:warn("names: search failed (" .. tostring(err) .. ")")
                end
            end
            if answer ~= nil then out[name] = answer end
        end
    end
    if changed then cache.write(NAMES_FILE, stored) end
    return out
end

return M
