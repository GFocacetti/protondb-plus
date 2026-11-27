--- Proton tools for the game menu: where a game's Proton prefix is, and which
--- compatibility tools are installed.
---
--- The prefix lookup follows Proton Prefix Browser by EvilNick2 (MIT): every
--- Steam library listed in libraryfolders.vdf is checked for
--- steamapps/compatdata/<appid>/pfx. Reads files only; never runs anything.

local fs         = require("fs")
local utils      = require("utils")
local logger     = require("logger")
local millennium = require("millennium")

local M = {}

local function steam_root()
    local ok, root = pcall(millennium.steam_path)
    if ok and type(root) == "string" and root ~= "" then return root end
    return (os.getenv("HOME") or "") .. "/.local/share/Steam"
end

local function read(path)
    if not fs.exists(path) then return nil end
    local ok, content = pcall(utils.read_file, path)
    if ok and type(content) == "string" then return content end
    return nil
end

--- Every Steam library folder, the main one first, without duplicates.
local function libraries()
    local root = steam_root()
    local seen, out = {}, {}
    local function add(path)
        if type(path) == "string" and path ~= "" and not seen[path] then
            seen[path] = true
            out[#out + 1] = path
        end
    end
    add(root)
    local vdf = read(fs.join(root, "steamapps", "libraryfolders.vdf"))
    if vdf then
        for path in vdf:gmatch('"path"%s*"([^"]+)"') do add((path:gsub("\\\\", "\\"))) end
    end
    return out
end

--- The game's Proton prefix, or "" when it has none (never run with Proton).
function M.prefix(appId)
    local id = tostring(appId)
    if not id:match("^%d+$") then return "" end
    for _, lib in ipairs(libraries()) do
        local pfx = fs.join(lib, "steamapps", "compatdata", id, "pfx")
        if fs.exists(pfx) and fs.is_directory(pfx) then return pfx end
    end
    return ""
end

local function list(dir)
    if not fs.exists(dir) then return {} end
    local ok, entries = pcall(fs.list, dir)
    return ok and type(entries) == "table" and entries or {}
end

--- Valve's Proton builds are named by version: "Proton 9.0" is proton_9,
--- "Proton 6.3" proton_63, "Proton 5.13" proton_513, plus the two named ones.
function M.valve_name(folder)
    local lower = folder:lower()
    if lower:find("experimental") then return "proton_experimental" end
    if lower:find("hotfix") then return "proton_hotfix" end
    local major, minor = folder:match("^Proton (%d+)%.(%d+)")
    if not major then return nil end
    return "proton_" .. major .. (minor ~= "0" and minor or "")
end

--- Natural "newer first" order: "GE-Proton10-3" before "GE-Proton9-27".
function M.newer(a, b)
    local function parts(text)
        local out = {}
        for text_part, number in text:lower():gmatch("(%D*)(%d*)") do
            if text_part ~= "" then out[#out + 1] = text_part end
            if number ~= "" then out[#out + 1] = tonumber(number) end
        end
        return out
    end
    local pa, pb = parts(a), parts(b)
    for i = 1, math.max(#pa, #pb) do
        local x, y = pa[i], pb[i]
        if x == nil then return false end
        if y == nil then return true end
        if type(x) ~= type(y) then return type(x) == "number" end
        if x ~= y then return x > y end
    end
    return false
end

--- Installed compatibility tools:{ { name, display, custom } }, Valve's
--- first (newest first), then the custom ones such as GE-Proton.
function M.tools()
    local found, seen = {}, {}
    local function add(name, display, custom)
        if name and name ~= "" and not seen[name] then
            seen[name] = true
            found[#found + 1] = { name = name, display = display or name, custom = custom }
        end
    end

    for _, lib in ipairs(libraries()) do
        for _, entry in ipairs(list(fs.join(lib, "steamapps", "common"))) do
            if entry.is_directory and fs.exists(fs.join(entry.path, "proton")) then
                add(M.valve_name(entry.name), entry.name, false)
            end
        end
    end

    local home = os.getenv("HOME") or ""
    local dirs = {
        fs.join(steam_root(), "compatibilitytools.d"),
        home .. "/.steam/root/compatibilitytools.d",
        "/usr/share/steam/compatibilitytools.d",
        "/usr/local/share/steam/compatibilitytools.d",
    }
    for _, dir in ipairs(dirs) do
        for _, entry in ipairs(list(dir)) do
            local vdf = entry.is_directory and read(fs.join(entry.path, "compatibilitytool.vdf"))
            if vdf then
                vdf = vdf:gsub("//[^\n]*", "")
                -- Each tool is an innermost block: "internal_name" { ... "display_name" "Shown name" ... }
                for name, body in vdf:gmatch('"([^"]+)"%s*{([^{}]*)}') do
                    add(name, body:match('"display_name"%s*"([^"]*)"') or name, true)
                end
            end
        end
    end

    -- Valve's first, Experimental at the top, then newest first by version
    -- (numbers compared as numbers, so 10 comes before 9)
    table.sort(found, function(a, b)
        if a.custom ~= b.custom then return not a.custom end
        local ae, be = a.name == "proton_experimental", b.name == "proton_experimental"
        if ae ~= be then return ae end
        return M.newer(a.display, b.display)
    end)
    logger:info("proton: " .. #found .. " compatibility tool(s) installed")
    return found
end

return M
