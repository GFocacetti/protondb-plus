import { Focusable as SteamFocusable, playSectionClasses } from 'millennium';
import { useEffect, useState } from 'react';
import { hasAnticheatConflict } from '../shared/conflict';
import { DEFAULT_SETTINGS, loadSettings, type Settings } from '../shared/settings';
import { parseEnvelope, type Envelope } from '../shared/types';
import { anticheatCfg, tierCfg } from '../shared/vocabulary';
import { scorePercent } from '../shared/widget-model';
import { t } from '../shared/i18n';
import { steamVersion } from './tier-store';

// Typed for React's own JSX, not this plugin's factory (as in ./proton-menu)
const Focusable = SteamFocusable as any;

/** Non-Steam shortcuts have appids above this */
const MAX_STEAM_APPID = 0x7fffffff;

/**
 * Marks the stat Steam renders for us, so the DOM-observing fallback in
 * ./library.tsx can tell the patch worked and stay out of the way.
 */
export const NATIVE_STAT_CLASS = 'protondb-native-stat';

/** A short summary for the hover tooltip; the row itself has space for one fact. */
function tooltip(envelope: Envelope, steamName: string | null): string {
	const pdb = envelope.protondb;
	if (!pdb) return `ProtonDB: ${t('stat.noReports', 'no reports yet')}`;

	const cfg = tierCfg(pdb.tier);
	const parts: string[] = [cfg.description || cfg.label];
	// A non-Steam game shows the rating of the Steam game with the same name
	if (steamName !== null) parts.unshift(t('stat.steamVersion', 'Rating of the Steam version: {name}', { name: steamName }));

	const percent = scorePercent(pdb.score);
	if (percent !== null) parts.push(t('stat.score', '{percent}% score', { percent }));
	if (pdb.total) parts.push(t('stat.reports', '{n} reports', { n: pdb.total.toLocaleString() }));

	if (envelope.anticheat) {
		const names = envelope.anticheat.anticheats.join(', ') || t('ac.generic', 'Anticheat');
		parts.push(`${names}: ${anticheatCfg(envelope.anticheat.status).label}`);
	}

	if (envelope.meta.stale) parts.push(t('fact.cached', 'cached'));
	return `ProtonDB: ${parts.join(' · ')}`;
}

/**
 * The ProtonDB rating as one more stat in the library play bar.
 *
 * Rendered by Steam itself: a `[patches]` entry appends a call to this export
 * into the children of Steam's own stats row, so it inherits that row's
 * layout and lifecycle instead of being injected beside it. Every earlier
 * attempt to put it there from the outside either never rendered or remounted
 * the library page.
 *
 * Returns null for anything it cannot show. It runs inside Steam's render
 * tree, so it must never throw and never block.
 */
/**
 * The settings, handed over by the settings panel on every change so a stat already on screen follows them at once.
 * Null until the panel or a stat has read them.
 */
let current: Settings | null = null;
/** When the stat last opened the ProtonDB page */
let lastOpen = 0;
const settingsListeners = new Set<(settings: Settings) => void>();

export function applyStatSettings(settings: Settings): void {
	current = settings;
	for (const listener of settingsListeners) listener(settings);
}

export function LibraryProtonDBStat(props: any): any {
	const appId = String(props?.details?.unAppID ?? props?.appid ?? '');

	const [settings, setSettings] = useState<Settings>(current ?? DEFAULT_SETTINGS);
	const [ready, setReady] = useState(current !== null);
	const [envelope, setEnvelope] = useState<Envelope | null>(null);
	const [steamName, setSteamName] = useState<string | null>(null);
	/** The Steam appid whose ProtonDB page the stat opens (a non-Steam game's Steam version) */
	const [pageId, setPageId] = useState<string>('');

	useEffect(() => {
		const listener = (next: Settings) => {
			setSettings(next);
			setReady(true);
		};
		settingsListeners.add(listener);
		if (current === null) {
			void loadSettings()
				.then(loaded => {
					current ??= loaded;
					listener(current);
				})
				.catch(() => listener(DEFAULT_SETTINGS));
		}
		return () => {
			settingsListeners.delete(listener);
		};
	}, []);

	useEffect(() => {
		let cancelled = false;
		if (!ready || !appId || appId === 'undefined') return undefined;
		setEnvelope(null);
		setSteamName(null);
		const loaded = settings;

		void (async () => {
			try {
				if (!loaded.libraryPages) return;

				// A non-Steam game: the Steam game with the same name, when the setting allows it and there is one
				let target = appId;
				let name: string | null = null;
				const n = Number(appId);
				if (!(Number.isInteger(n) && n > 0 && n <= MAX_STEAM_APPID)) {
					if (!loaded.nonSteam) return;
					const version = await steamVersion(appId);
					if (!version || cancelled) return;
					target = version.id;
					name = version.name;
				}

				const parsed = parseEnvelope(await backend.fetch_app_data(target, false));
				if (!cancelled) {
					setSteamName(name);
					setPageId(target);
					setEnvelope(parsed);
				}
			} catch {
				/* a stat that cannot load simply does not render */
			}
		})();

		return () => { cancelled = true; };
	}, [appId, ready, settings.libraryPages, settings.nonSteam]);

	const pdb = envelope?.protondb;
	if (!settings.libraryPages || !envelope || !pdb) return null;

	const cfg = tierCfg(pdb.tier);
	const blocked =
		settings.anticheat &&
		settings.conflictWarning &&
		!!envelope.anticheat &&
		hasAnticheatConflict(pdb.tier, envelope.anticheat.status);

	const color = blocked ? '#ff4444' : cfg.color;
	const classes = playSectionClasses ?? ({} as Record<string, string>);

	// The game's page on ProtonDB, with the players' reports (launch options, fixes), which the public API leaves out.
	// On the desktop it opens in the system's browser (the user's choice). In Big Picture, where the controller reaches
	// the stat as a focusable item, it opens in Steam's own browser, so no outside window covers the screen.
	const openPage = () => {
		// A mouse click can reach both handlers below; the page opens once
		if (!pageId || Date.now() - lastOpen < 500) return;
		lastOpen = Date.now();
		const url = `https://www.protondb.com/app/${pageId}`;
		try {
			const bigPicture = (window as any).SteamUIStore?.WindowStore?.GamepadUIMainWindowInstance;
			const inBigPicture = !!bigPicture?.BrowserWindow?.document?.querySelector?.(`.${NATIVE_STAT_CLASS}`);
			if (inBigPicture && typeof bigPicture.NavigateToSteamWeb === 'function') bigPicture.NavigateToSteamWeb(url);
			else (SteamClient.URL as any).ExecuteSteamURL(`steam://openurl_external/${url}`);
		} catch {
			/* nothing to open with */
		}
	};
	const view = t('w.view', 'View on ProtonDB');

	return (
		<Focusable
			className={[classes.GameStat, NATIVE_STAT_CLASS].filter(Boolean).join(' ')}
			// Steam's own spacing (GameStat and GameStatRight), so the text lines up with the other stats; only on the
			// right a little more, for Big Picture's focus ring, taken back by the margin so the next stat stays put
			style={{ cursor: 'pointer', paddingRight: '12px', marginRight: '-6px' }}
			// The stable client gives a stat no padding of its own (the beta gives 6px): there the focus ring would touch
			// the text on the left too, so the same room is added, again taken back by the margin
			ref={(el: HTMLElement | null) => {
				if (!el || el.ownerDocument.defaultView?.getComputedStyle(el).paddingLeft !== '0px') return;
				el.style.paddingLeft = '6px';
				el.style.marginLeft = '-6px';
			}}
			title={`${tooltip(envelope, steamName)} · ${view}`}
			onActivate={openPage}
			onClick={openPage}
			onOKActionDescription={view}
		>
			<div className={classes.GameStatRight}>
				<div className={classes.PlayBarLabel}>ProtonDB</div>
				{/* The tier's symbol on the tier's line, starting under the label's first letter (user's choice) */}
				<div className={classes.PlayBarDetailLabel} style={{ color, fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '5px' }}>
					<span style={{ display: 'inline-flex', width: '1em', justifyContent: 'center', lineHeight: 1 }}>{cfg.icon}</span>
					<span>{blocked ? `${cfg.label} ⚠` : cfg.label}</span>
				</div>
			</div>
		</Focusable>
	);
}
