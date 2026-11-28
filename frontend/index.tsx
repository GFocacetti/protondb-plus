import { IconsModule, definePlugin } from 'millennium';
import { useEffect, useState } from 'react';
import { DEFAULT_SETTINGS, parseSettings, type Settings } from '../shared/settings';
import { decodeReply } from '../shared/types';
import { relativeTime } from '../shared/time';
import { applySettings, installLibraryWidget } from './library';
import { ActionButton, Segmented, SettingRow, Switch } from './controls';
import { applyDotSettings } from './library-dots';
import { applyProtonSettings } from './proton-menu';
import { applyFilterSettings } from './library-filter';
import { applyNonSteamSettings } from './tier-store';
import { applyStatSettings } from './library-stat';
import { installStatHost } from './stat-host';
import { t } from '../shared/i18n';
import { tierCfg } from '../shared/vocabulary';
import { loadSettings } from '../shared/settings';

import { LibraryProtonDBStat } from './library-stat';

// The [patches] entry in backend/main.lua adds a call to this into Steam's own
// stats row, through this global (see there why not #{{self}}).
(window as any).ProtonDBPlus = { LibraryProtonDBStat };
export { LibraryProtonDBStat };

interface CacheSummary {
	apps: number;
	indexed: number;
	fetchedAt: number;
}

const badgeOptions = (): Array<{ value: Settings['listBadges']; label: string }> => [
	{ value: 'label', label: t('set.badges.label', 'Tier name') },
	{ value: 'dot', label: t('set.badges.dot', 'Dot') },
	{ value: 'off', label: t('set.badges.off', 'Off') },
];

function describeCache(summary: CacheSummary | null): string {
	if (!summary) return t('set.cache.reading', 'Reading…');

	const parts = [
		t('set.cache.indexed', '{n} games indexed for anticheat', { n: summary.indexed.toLocaleString() }),
		t('set.cache.stored', '{n} ratings stored', { n: summary.apps.toLocaleString() }),
	];

	const age = summary.fetchedAt ? relativeTime(summary.fetchedAt) : '';
	if (age) parts.push(t('set.cache.refreshed', 'refreshed {age}', { age }));

	return parts.join(' · ');
}

const SettingsContent = () => {
	const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
	const [cache, setCache] = useState<CacheSummary | null>(null);
	const [clearing, setClearing] = useState(false);

	const loadCache = async () => {
		try {
			setCache(decodeReply<CacheSummary>(await backend.cache_summary()));
		} catch {
			setCache(null);
		}
	};

	useEffect(() => {
		void (async () => {
			try {
				setSettings(parseSettings(await backend.get_settings()));
			} catch {
				/* defaults already in state */
			}
			void loadCache();
		})();
	}, []);

	// The backend returns the whole set after a write, so the panel reflects
	// what was actually stored rather than what was requested.
	const write = async (key: keyof Settings, value: boolean | string) => {
		const optimistic = { ...settings, [key]: value } as Settings;
		setSettings(optimistic);
		applySettings(optimistic);
		applyNonSteamSettings(optimistic);
		applyStatSettings(optimistic);
		applyDotSettings(optimistic);
		applyFilterSettings(optimistic);
		applyProtonSettings(optimistic);
		try {
			const stored = parseSettings(await backend.set_setting(key, JSON.stringify(value)));
			setSettings(stored);
			// The library watcher lives in this same context, so it adopts the
			// stored set directly. No restart, and no polling for changes.
			applySettings(stored);
			applyNonSteamSettings(stored);
			applyStatSettings(stored);
			applyDotSettings(stored);
			applyFilterSettings(stored);
			applyProtonSettings(stored);
		} catch {
			/* keep the optimistic value; the next open re-reads */
		}
	};

	const clear = async () => {
		setClearing(true);
		try {
			await backend.clear_cache();
			await loadCache();
		} finally {
			setClearing(false);
		}
	};

	// One row per on/off setting: name and description in Steam's language
	const switches: Array<[keyof Settings, string, string, string]> = [
		['storePages', 'set.store', 'Store pages', 'Show the compatibility panel above the buy cards.'],
		['libraryPages', 'set.library', 'Library pages', "Show the rating on a game's library page."],
		['libraryDots', 'set.dots', 'Dots in the library list', 'A dot in the colour of the ProtonDB tier beside every game in the library list.'],
		['coverDots', 'set.coverDots', 'Symbols on Big Picture covers', "The same symbol in the top left corner of every cover in Big Picture's library."],
		['libraryFilter', 'set.libFilter', 'ProtonDB in the library filters', "A ProtonDB section in the library's filters, for the list and for the dynamic collections made from it. What it adds to a collection stays on this PC."],
		['autoCollections', 'set.autoCol', 'ProtonDB collections', 'A dynamic collection for each ProtonDB tier (ProtonDB: Platinum, Gold, Silver, Bronze, Borked). Switching this on makes them; switching it off deletes them.'],
		['searchFilters', 'set.filters', 'Linux filters in store search', 'Filter search results by ProtonDB tier and anticheat status.'],
		['prefixButton', 'set.prefix', 'Proton tools', "In the game's Manage menu: open its Proton prefix and choose its compatibility tool. Linux only."],
		['nonSteam', 'set.nonSteam', 'Non-Steam games', 'Look up the rating of non-Steam games (for example those added by UGI) by their name.'],
		['anticheat', 'set.anticheat', 'Anticheat status', 'From AreWeAntiCheatYet. Shown only for the games that use anticheat, which is roughly 680 of them.'],
		['conflictWarning', 'set.conflict', 'Warn when multiplayer is blocked', 'ProtonDB tiers lean on singleplayer reports, so a Gold rating can sit above multiplayer that cannot launch. This calls that out.'],
	];

	return (
		<div>
			{switches.slice(0, 9).map(([key, id, label, description]) => (
				<SettingRow
					key={key}
					label={t(id, label)}
					description={t(`${id}.desc`, description)}
					control={<Switch label={t(id, label)} checked={settings[key] as boolean} onChange={value => void write(key, value)} />}
				/>
			))}
			<SettingRow
				label={t('set.badges', 'Badges in lists')}
				description={t('set.badges.desc', 'Search results, store rows and the wishlist. An unrated game always stays blank, so a missing badge is never mistaken for a bad rating.')}
				control={
					<Segmented
						label={t('set.badges', 'Badges in lists')}
						value={settings.listBadges}
						options={badgeOptions()}
						onChange={value => void write('listBadges', value)}
					/>
				}
			/>
			{switches.slice(9).map(([key, id, label, description]) => (
				<SettingRow
					key={key}
					label={t(id, label)}
					description={t(`${id}.desc`, description)}
					control={<Switch label={t(id, label)} checked={settings[key] as boolean} onChange={value => void write(key, value)} />}
				/>
			))}
			<SettingRow
				label={t('set.cache', 'Cached data')}
				description={describeCache(cache)}
				control={
					<ActionButton onClick={() => void clear()} disabled={clearing}>
						{clearing ? t('set.cache.clearing', 'Clearing…') : t('set.cache.clear', 'Clear')}
					</ActionButton>
				}
			/>
			<SettingRow
				label={t('set.tiers', 'What the tiers mean')}
				description={['platinum', 'gold', 'silver', 'bronze', 'borked', 'native']
					.map(tier => `${tierCfg(tier).label}: ${tierCfg(tier).description}`)
					.join('. ')}
				control={<span />}
				last
			/>
		</div>
	);
};

/**
 * The settings entry's icon.
 *
 * IconsModule is resolved out of Steam's bundles by name, so a missing icon is
 * possible; rendering `undefined` as a component would take the whole plugin
 * entry down with "element type is invalid", so fall back to nothing.
 */
function PluginIcon(): any {
	const Settings = (IconsModule as any)?.Settings;
	return Settings ? <Settings /> : <span />;
}

export default definePlugin(() => {
	// Observes the client's library DOM; deliberately patches no route and
	// wraps no Steam component. See the note in ./library.tsx for why.
	installLibraryWidget();
	// The stat in the game bar on Steam builds the [patches] entry does not reach (Vite)
	installStatHost();
	void loadSettings().then(settings => {
		applyNonSteamSettings(settings);
		applyStatSettings(settings);
		applyDotSettings(settings);
		applyFilterSettings(settings);
		applyProtonSettings(settings);
	});

	return {
		title: 'ProtonDB+',
		icon: <PluginIcon />,
		content: <SettingsContent />,
	};
});
