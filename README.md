# ProtonDB+

A [Redline](https://github.com/GFocacetti/redline) plugin that brings [ProtonDB](https://www.protondb.com) ratings, anticheat status and a few Linux tools into the Steam client: store, library and Big Picture. One plugin instead of four.

ProtonDB+ is not affiliated with ProtonDB: it shows the data ProtonDB publishes.

ProtonDB+ starts from [ProtonDB for Millennium](https://github.com/unicxrn/protondb-millennium) by unicxrn and folds in what other plugins did separately: the store search filters of Are We Linux Yet, the Proton prefix entry of Proton Prefix Browser, and library dots and filters in the spirit of ProtonDB Library Badges. Everything it adds can be switched off on its own.

![The ProtonDB compatibility panel on a Steam store page](screenshot.png)

---

## What it does

### Store
- **Compatibility panel** on every game's store page, above the buy options: tier (Platinum, Gold, Silver, Bronze, Borked, Native, or Pending for games too new to rate), score, number of reports, confidence, best and trending tier, the version it works best with when ProtonDB gives one, and a **View on ProtonDB** button.
- **Anticheat status** for the games that use one (about 680), from [AreWeAntiCheatYet](https://github.com/AreWeAntiCheatYet/AreWeAntiCheatYet): whether it actually works under Proton.
- **Multiplayer warning.** ProtonDB tiers lean on singleplayer reports, so a game can sit at Gold while its multiplayer cannot launch. When a Platinum or Gold rating meets a blocked anticheat, the panel says so.
- **Badges in lists**: search results, the search box's suggestions, store rows and capsules, the wishlist, DLC tables. Shown as the tier name or a coloured dot. A game with no rating stays blank, so a missing badge never reads as a bad one.
- **Linux filters in store search**: a "Narrow by Linux compatibility" panel on the search page. Minimum ProtonDB tier, hide unrated games, hide games whose anticheat is broken, denied or only planned. Native Linux games are always kept.

![Tier badges on the store front's offer capsules](screenshot-lists.png)

![Store search narrowed to Gold or better, with tier badges on the results](screenshot-search-filters.png)

### Library
- **Rating on the game page**, as one more entry in the bar beside Play: tier, with score, reports and anticheat in its tooltip. **Click it to open the game's ProtonDB page**, where players' reports carry the launch options and fixes that the summary leaves out.

  ![The ProtonDB rating beside the Install button on a game's library page](screenshot-library-stat.png)

- **Dots in the game list**: a dot in the tier's colour beside every game, a ✦ star for Platinum. The whole library is rated in the background on first use; after that the dots appear at once.

  ![Tier dots beside the games in the library list](screenshot-library-dots.png)

- **ProtonDB in the library filters**: a ProtonDB section in Steam's own filter panel, one box per tier plus "No rating". It works for the list and for the dynamic collections you save from it; the ProtonDB part of a collection is kept on your PC, so Steam's cloud copy stays valid for Steam clients without the plugin.

  ![The ProtonDB section in Steam's Library Filters panel, with Gold ticked](screenshot-library-filter.png)

- **ProtonDB collections** (off by default): one dynamic collection per tier, "ProtonDB: Platinum" to "ProtonDB: Borked", made when you switch the option on and deleted when you switch it off.
- **Proton tools** (Linux), in the game's **Manage** menu: **Open Proton prefix** opens its `compatdata/<appid>/pfx` folder, and **Compatibility tool** picks Steam's default, Proton Experimental, an installed Valve Proton or a custom tool from `compatibilitytools.d` (GE-Proton and others), with the current one ticked.

  ![Open Proton prefix and Compatibility tool in a game's Manage menu](screenshot-proton-menu.png)

### Big Picture
- The rating on the game page, reachable with the controller: **A** opens the game's ProtonDB page in Steam's own browser.
- The tier symbol in the top left corner of every cover in the library grid.
- The ProtonDB section in the library filters, reachable with the D-pad.
- The Proton tools in the game's Manage menu, and the store panel on store pages.

![Tier symbols on Big Picture's library covers](screenshot-big-picture-covers.png)

![The ProtonDB rating selected with the controller on a Big Picture game page](screenshot-big-picture-stat.png)

### Non-Steam games
ProtonDB rates Steam games only. For a game added from another launcher (by hand, or by an importer such as UGI), ProtonDB+ looks its name up in the Steam store and, if a Steam game has **exactly the same name**, shows that game's rating everywhere a Steam game gets one: game page, dots, covers, filters and collections. The tooltip says it is the rating of the Steam version. Names are compared without case, punctuation, ™ ® © and launcher suffixes such as " · Xbox"; anything less certain gets no rating rather than a wrong one.

### Languages
Every text follows Steam's language: English, Bulgarian, Chinese (Simplified and Traditional), Danish, Dutch, French, German, Hungarian, Indonesian, Italian, Japanese, Korean, Polish, Portuguese (Brazil), Russian, Spanish (Spain and Latin America), Swedish, Turkish, Ukrainian and Vietnamese. Tier names stay ProtonDB's own.

---

## Settings

Open the plugin's settings from its card in Redline's **Plugins** page (the gear button). Each switch takes effect straight away, with no restart; store pages pick the change up from the next page you open:

| Section | Setting | Default |
|---|---|---|
| Store | Compatibility panel on a game's store page | On |
| Store | Badges in lists: tier name, dot or off | Tier name |
| Store | Linux filters in store search | On |
| Library: game page | Rating on the game page | On |
| Library: game page | Proton tools in the Manage menu (Linux only) | On |
| Library: list and collections | Indicator in the library list | On |
| Library: list and collections | ProtonDB in the library filters | On |
| Library: list and collections | ProtonDB collections | Off |
| Big Picture | Symbols on Big Picture covers | On |
| Information shown everywhere | Anticheat status | On |
| Information shown everywhere | Warn when multiplayer is blocked (needs the anticheat status) | On |
| Information shown everywhere | Non-Steam games | On |

Each visual option has a small live preview beside it, drawn with your own library games (example games where the library has none for a tier), so you can see at a glance what it adds to Steam. In Big Picture, the game page, the library filters, the Proton tools and the store panel follow the same options. The Data section, first in the window, shows what the cache holds, can clear it, and explains what each tier means.

---

## Installation

1. Install [Redline](https://github.com/GFocacetti/redline).
2. In Redline's **Plugins** page, open the **Store** tab and install **ProtonDB+**.
3. Switch it on and restart Steam.

Without the store: download `protondb-plus.star` from this repository's releases and put it in Redline's `plugins` folder (`<Steam>/redline/plugins`). A `.star` is one packed file: there is nothing to extract.

If you used any of the plugins ProtonDB+ replaces (ProtonDB for Millennium, Are We Linux Yet, ProtonDB Library Badges, ProtonDB Status, Proton Prefix Browser), switch them off, or the same things show up twice.

To build it yourself, see [CONTRIBUTING.md](CONTRIBUTING.md).

---

## Data and privacy

ProtonDB+ talks to three places, always from the plugin's backend and never with anything about you:

- `www.protondb.com`: the public summary of each game's reports.
- `raw.githubusercontent.com`: AreWeAntiCheatYet's game list, once a day.
- `store.steampowered.com`: a store search by name, only for non-Steam games and only once per name.

Everything is cached on your PC, in `<Steam>/config/protondb-plus/` for the packed plugin. Ratings refresh after a day on game pages and after a few days in the library; when ProtonDB is unreachable, the last known rating is shown with its age.

## Limits

- ProtonDB's public API gives the summary only (tier, score, counts and a few more fields), not the players' reports. Their notes, launch options included, are on the game's ProtonDB page, one click away from the library.
- Steam does not show the ProtonDB filter among the "Selected filters" of its save dialog or in a collection's header chips, even though the filter applies.
- Tested on Linux (CachyOS) with Steam's stable client and on Windows with Steam's beta client, desktop and Big Picture. The Proton tools are Linux only.

---

## Credits

- [ProtonDB for Millennium](https://github.com/unicxrn/protondb-millennium) by unicxrn: the base of this plugin (MIT).
- Are We Linux Yet by Riley Thompson: the store search filters (MIT).
- Proton Prefix Browser by EvilNick2: opening the Proton prefix (MIT).
- The library dots and filter section were written anew, after the idea of ProtonDB Library Badges.
- Data from [ProtonDB](https://www.protondb.com) and [AreWeAntiCheatYet](https://github.com/AreWeAntiCheatYet/AreWeAntiCheatYet).
- Built on [Millennium](https://github.com/SteamClientHomebrew/Millennium)'s plugin format and tools, which Redline is based on.

## License

MIT, see [LICENSE](LICENSE).
