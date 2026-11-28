/**
 * A ProtonDB section in the library's filters: one checkbox per tier, like Steam's own sections, for the game list
 * and for the dynamic collections made from it ("Save as Dynamic Collection", and a collection's own filter pane).
 *
 * How it hooks in:
 *   - The selection lives in the filter itself, as a tenth filter group after Steam's nine (index 9). Steam's filter
 *     methods leave an extra group alone (no chip, no tooltip, nothing breaks), and the group is observable like the
 *     others, so the list updates by itself when a box changes.
 *   - Whether a game passes: MatchesImpl / MatchesScoredImpl of Steam's filter class, patched to also check the
 *     game's tier when the group has a selection.
 *   - The section: Steam's own section component, taken from a section already on screen and rendered in a root of
 *     ours inside the filter area (the panel is a MobX observer whose render cannot be patched after its first run).
 *     Option names and tooltips are tokens added to Steam's LocalizationManager.
 *   - Collections: the ProtonDB part never reaches Steam's cloud. Every collection Steam stores goes through
 *     m_cloudStorageMap.StoreObject, where the tenth group is cut off and kept here (localStorage, by collection
 *     id) instead; it is put back into the collections whenever they lack it. A collection created from the panel
 *     is built from a copy of its filter that drops the group, so the panel's save button notes the selection first.
 *   - Automatic collections (their own setting): "ProtonDB: <tier>", one per tier, made with Steam's own
 *     NewUnsavedCollection + Save when the setting is switched on, deleted when it is switched off.
 */
import { beforePatch, afterPatch, findClassModule, findModuleByExport } from 'millennium';
import type { Settings } from '../shared/settings';
import { tierCfg } from '../shared/vocabulary';
import { t } from '../shared/i18n';
import { clientDocument } from './library';
import { onTiers, tierOf, useTiers } from './tier-store';
import { fiberOf, providersAbove, withProviders } from './react-host';
import { FILTER_OPTIONS, isFilterOption as isOption, passesSelection } from '../shared/tier-filter';

const GROUP = 9;
const STORE_KEY = 'protondb-plus:collection-tiers';
const BUCKET_CLASS = 'protondb-plus-bucket';
const HOST_CLASS = 'protondb-plus-bucket-host';
const STYLE_ID = 'protondb-plus-filter-style';
const TOKEN_PREFIX = 'PDBP_';
const SCAN_MS = 1000;
/** How long a selection noted by the panel's save button waits for the new collection to be stored */
const PENDING_MS = 15000;
/** Which automatic collection was made for which tier, by collection id */
const AUTO_KEY = 'protondb-plus:auto-collections';
/** The tiers that get an automatic collection, in the order they are made */
const AUTO_TIERS = ['platinum', 'gold', 'silver', 'bronze', 'borked'] as const;

interface Patch {
	unpatch: () => void;
}

/** The tier check is installed (the section or the automatic collections need it) */
let enabled = false;
/** The ProtonDB section is shown in the filter panels */
let section = false;
/** The automatic collections setting as last applied (null before the first time) */
let autoWanted: boolean | null = null;
let patches: Patch[] = [];
let timer: any = null;
let refreshTimer: any = null;
let stopTiers: (() => void) | null = null;
let pending: { tiers: string[]; at: number } | null = null;
let observedDoc: Document | null = null;
let observer: MutationObserver | null = null;
const roots = new Map<HTMLElement, { root: any; filter: any }>();

// ── the selection ────────────────────────────────────────────────────────

/** The ProtonDB group of a filter, if it has one */
const groupOf = (filter: any): { rgOptions: unknown[] } | undefined => filter?.m_filterSpec?.filterGroups?.[GROUP];

/** Gives a filter its ProtonDB group (empty) if it has none */
function ensureGroup(filter: any): { rgOptions: unknown[] } | undefined {
	const groups = filter?.m_filterSpec?.filterGroups;
	if (!Array.isArray(groups)) return undefined;
	if (groups.length === GROUP) groups.push({ rgOptions: [], bAcceptUnion: true });
	return groups[GROUP];
}

const selectedIn = (filter: any): string[] => (groupOf(filter)?.rgOptions ?? []).filter(isOption);

function passes(filter: any, app: any): boolean {
	// Reading the group here is what makes Steam's (MobX) filtering follow a change of the boxes
	const selection = groupOf(filter)?.rgOptions;
	if (!selection || selection.length === 0) return true;
	return passesSelection(selection, tierOf(app?.appid));
}

// ── what is kept on this PC ──────────────────────────────────────────────

function readStored(): Record<string, string[]> {
	try {
		const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}');
		const out: Record<string, string[]> = {};
		if (raw && typeof raw === 'object') {
			for (const [id, tiers] of Object.entries(raw)) if (Array.isArray(tiers)) out[id] = tiers.filter(isOption);
		}
		return out;
	} catch {
		return {};
	}
}

function writeStored(stored: Record<string, string[]>): void {
	try {
		localStorage.setItem(STORE_KEY, JSON.stringify(stored));
	} catch (e) {
		console.error('[protondb] could not keep the collection filters', e);
	}
}

/**
 * Puts the ProtonDB part kept here back into every dynamic collection that lacks it: after Steam loads or syncs
 * a collection (it rebuilds the filter with its nine groups). A collection that has the group is left alone, so a
 * change being made in its filter pane is never undone.
 */
function restoreCollections(): void {
	let stored: Record<string, string[]> | null = null;
	for (const collection of (window as any).collectionStore?.userCollections ?? []) {
		if (!collection?.bIsDynamic || !collection.m_filter || groupOf(collection.m_filter)) continue;
		stored ??= readStored();
		const tiers = stored[collection.id];
		if (!tiers?.length) continue;
		const group = ensureGroup(collection.m_filter);
		if (!group) continue;
		group.rgOptions = [...tiers];
		collection.UpdateAllApps?.();
	}
}

/**
 * The ProtonDB part of the panel on screen a new collection was made from (its Save button): the collection gets a
 * copy of the panel's filter with Steam's groups only. The copy may differ in the play state and feature groups
 * (1, 2), which Steam's panel can lock; every other group must match.
 */
function panelTiers(groups: any[]): string[] {
	const key = (list: any[]): string =>
		JSON.stringify(list.slice(0, GROUP).map((g: any, i: number) => (i === 1 || i === 2 ? null : g?.rgOptions ?? null)));
	const wanted = key(groups);
	for (const { filter } of roots.values()) {
		const tiers = selectedIn(filter);
		if (tiers.length && key(filter?.m_filterSpec?.filterGroups ?? []) === wanted) return tiers;
	}
	return [];
}

/**
 * A collection on its way to Steam's cloud: keeps its ProtonDB part here and hands Steam a copy without it.
 * Returns what Steam should store.
 */
function onStore(value: any): any {
	const id = value?.id;
	const groups = value?.filterSpec?.filterGroups;
	if (typeof id !== 'string' || !Array.isArray(groups)) return value;

	const stored = readStored();
	let tiers: string[] | null = groups.length > GROUP ? (groups[GROUP]?.rgOptions ?? []).filter(isOption) : null;
	// A collection just made from the panel: its filter was copied without the group
	if (tiers === null && pending && Date.now() - pending.at < PENDING_MS && !(id in stored)) tiers = pending.tiers;
	// The same without the panel's class (the beta): a collection not in the user's list yet is being made now
	if (tiers === null && !(id in stored) && !(window as any).collectionStore?.userCollections?.some((c: any) => c?.id === id)) {
		const fromPanel = panelTiers(groups);
		if (fromPanel.length) tiers = fromPanel;
	}
	if (tiers !== null) {
		pending = null;
		if (tiers.length) stored[id] = tiers;
		else delete stored[id];
		writeStored(stored);
		setTimeout(restoreCollections, 0);
	}
	if (groups.length <= GROUP) return value;
	return { ...value, filterSpec: { ...value.filterSpec, filterGroups: groups.slice(0, GROUP) } };
}

/** New tiers arrived: lists and collections filtered by ProtonDB are worked out again (at most every 2 s) */
function scheduleRefresh(): void {
	if (refreshTimer) return;
	refreshTimer = setTimeout(() => {
		refreshTimer = null;
		const ui = (window as any).uiStore;
		const filters = new Set<any>([ui?.currentAppFilter, ui?.collectionsAppFilter, ...Array.from(roots.values()).map(r => r.filter)]);
		for (const filter of filters) {
			const group = groupOf(filter);
			if (group?.rgOptions.length) group.rgOptions = group.rgOptions.slice();
		}
		for (const collection of (window as any).collectionStore?.userCollections ?? []) {
			if (collection?.bIsDynamic && groupOf(collection.m_filter)?.rgOptions.length) collection.UpdateAllApps?.();
		}
	}, 2000);
}

// ── the section in the panel ─────────────────────────────────────────────

/** Steam's words for the options: the label and the tooltip of each box */
function registerTokens(): void {
	const tokens: Map<string, string> | undefined = (window as any).LocalizationManager?.m_mapTokens;
	if (!tokens?.set) return;
	for (const option of FILTER_OPTIONS) {
		const unrated = option === 'unrated';
		const cfg = tierCfg(option);
		tokens.set(`FilterElement_${TOKEN_PREFIX}${option}`, unrated ? t('lf.unrated', 'No rating') : cfg.label);
		tokens.set(
			`FilterElement_Tooltip_${TOKEN_PREFIX}${option}`,
			unrated ? t('lf.unrated.desc', 'Games ProtonDB has no rating for') : cfg.description,
		);
	}
}

/**
 * The class names of the filter panel. The stable client also puts readable names ("FilterArea") on its elements; the
 * Vite client (the beta) has only the generated ones, so they come from Steam's class map, with the readable names
 * as the fallback.
 */
let panelClasses: { area: string; bucket: string; wide: string } | null = null;
function classes(): { area: string; bucket: string; wide: string } {
	if (panelClasses) return panelClasses;
	let found: any;
	try {
		found = findClassModule((m: any) => typeof m?.FilterArea === 'string' && typeof m?.FilterBucket === 'string');
	} catch {
		found = null;
	}
	if (!found) return { area: 'FilterArea', bucket: 'FilterBucket', wide: 'WideFormat' };
	return (panelClasses = { area: found.FilterArea, bucket: found.FilterBucket, wide: found.WideFormat ?? 'WideFormat' });
}

const css = (): string => {
	const c = classes();
	return `
.${c.area} .${BUCKET_CLASS} { order: 99; }
.${c.wide} .${c.area}:has(.${BUCKET_CLASS}) { grid-template-columns: repeat(5, minmax(0, 1fr)); }
`;
};

/** Steam's section component and the props of one of its sections, from a section on screen */
function steamSection(bucket: Element): { Section: any; props: any } | null {
	let fiber = fiberOf(bucket);
	for (let depth = 0; fiber && depth < 8; depth++, fiber = fiber.return) {
		const props = fiber.memoizedProps;
		if (typeof fiber.type === 'function' && props?.appFilter && props.eGroup !== undefined && Array.isArray(props.options)) {
			return { Section: fiber.type, props };
		}
	}
	return null;
}

/**
 * The filter areas that get the section: one per panel. Big Picture's panel has a second area further down (store
 * tags, friends) holding its own sections; that one is skipped, so the section appears once. The second area sits
 * outside the first's parent, so `parent.querySelector` finds the first one from it.
 */
function primaryAreas(doc: Document): HTMLElement[] {
	const area = `.${classes().area}`;
	return Array.from(doc.querySelectorAll<HTMLElement>(area)).filter(
		el => el.parentElement?.querySelector(area) === el,
	);
}

/**
 * The context providers the Steam sections beside ours see, so the controller's focus tree includes our boxes (see
 * ./react-host). Taken from above Steam's section component, not inside it.
 */
function sectionProviders(bucket: Element, sectionProps: any): Array<{ type: any; value: any }> {
	let fiber = fiberOf(bucket);
	while (fiber && fiber.memoizedProps !== sectionProps) fiber = fiber.return;
	return fiber ? providersAbove(fiber) : [];
}

function renderSection(area: HTMLElement): void {
	const doc = area.ownerDocument;
	const bucket = Array.from(area.children).find(child => child.classList.contains(classes().bucket));
	const found = bucket && steamSection(bucket);
	if (!found) return;
	const { Section, props } = found;
	if (!ensureGroup(props.appFilter)) return;

	let host = area.querySelector<HTMLElement>(`:scope > .${HOST_CLASS}`);
	if (host && roots.get(host)?.filter === props.appFilter) return;
	if (!host) {
		host = doc.createElement('div');
		host.className = HOST_CLASS;
		host.style.display = 'contents';
		area.appendChild(host);
	}
	if (!doc.getElementById(STYLE_ID)) {
		const style = doc.createElement('style');
		style.id = STYLE_ID;
		style.textContent = css();
		doc.head.appendChild(style);
	}

	const React = (window as any).SP_REACT;
	const ReactDOM = (window as any).SP_REACTDOM;
	let entry = roots.get(host);
	if (!entry) {
		entry = { root: ReactDOM.createRoot(host), filter: null };
		roots.set(host, entry);
	}
	entry.filter = props.appFilter;
	const element = React.createElement(Section, {
		appFilter: props.appFilter,
		fnOnChange: props.fnOnChange,
		label: 'ProtonDB', // the site's name, the same in every language
		eGroup: GROUP,
		className: BUCKET_CLASS,
		options: FILTER_OPTIONS.map(option => ({ name: `${TOKEN_PREFIX}${option}`, option })),
	});
	entry.root.render(withProviders(element, sectionProviders(bucket, props)));
}

function unmount(host: HTMLElement): void {
	try {
		roots.get(host)?.root.unmount();
	} catch {
		/* already gone */
	}
	roots.delete(host);
	host.remove();
}

function scan(): void {
	if (!enabled) return;
	for (const host of Array.from(roots.keys())) if (!host.isConnected) unmount(host);
	restoreCollections();
	if (!section) return;
	const doc = clientDocument();
	if (!doc) return;
	if (doc !== observedDoc) {
		observer?.disconnect();
		observedDoc = doc;
		try {
			const Ctor = (doc.defaultView as any)?.MutationObserver ?? MutationObserver;
			// Cheap on every change: only a filter area without its section is worth a scan
			observer = new Ctor(() => {
				if (doc.getElementsByClassName(classes().area).length && primaryAreas(doc).length > doc.getElementsByClassName(HOST_CLASS).length) scan();
			});
			observer!.observe(doc.body, { childList: true, subtree: true });
		} catch {
			observer = null;
		}
	}
	primaryAreas(doc).forEach(area => {
		try {
			renderSection(area);
		} catch (e) {
			console.error('[protondb] library filter section failed', e);
		}
	});
}

// ── on and off ───────────────────────────────────────────────────────────

/** Steam's filter class: the one that owns SelectOption, under the library's own filter subclass */
function filterClass(): any {
	for (let proto = Object.getPrototypeOf((window as any).uiStore?.currentAppFilter ?? {}); proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
		if (Object.prototype.hasOwnProperty.call(proto, 'SelectOption') && Object.prototype.hasOwnProperty.call(proto, 'MatchesImpl')) return proto;
	}
	return null;
}

/** Installs the patches once Steam's stores are there; returns false to be called again later */
function install(): boolean {
	const proto = filterClass();
	const cloud = (window as any).collectionStore?.m_cloudStorageMap;
	if (!proto || !cloud?.StoreObject) return false;

	patches.push(
		afterPatch(proto, 'MatchesImpl', function (this: any, args: any[], matched: any) {
			return matched && passes(this, args[0]);
		}),
		afterPatch(proto, 'MatchesScoredImpl', function (this: any, args: any[], score: any) {
			return score && passes(this, args[0]) ? score : 0;
		}),
		beforePatch(cloud, 'StoreObject', function (args: any[]) {
			args[1] = onStore(args[1]);
		}),
		// A collection deleted: what was kept here for it goes too
		beforePatch(cloud, 'delete', function (args: any[]) {
			const stored = readStored();
			if (typeof args[0] === 'string' && args[0] in stored) {
				delete stored[args[0]];
				writeStored(stored);
			}
		}),
	);
	const panel = findModuleByExport((e: any) => e?.prototype?.OnSaveClick && e?.prototype?.GetGenreOptions);
	const Panel = Object.values(panel ?? {}).find((e: any) => e?.prototype?.OnSaveClick) as any;
	// Only the stable client lets the panel's class be reached; on the Vite client (the beta) a new collection is
	// matched to the panel it comes from when it is stored (onStore, panelTiers)
	if (Panel) {
		patches.push(
			beforePatch(Panel.prototype, 'OnSaveClick', function (this: any) {
				const tiers = selectedIn(this?.props?.appFilter);
				pending = tiers.length ? { tiers, at: Date.now() } : null;
			}),
		);
	}
	return true;
}

/**
 * Takes the ProtonDB group out of filters. Only the list's and the panels' filters while collections still need
 * the check (the section was turned off, the automatic collections are on); every filter when nothing needs it.
 */
function removeGroups(includingCollections: boolean): void {
	const ui = (window as any).uiStore;
	const filters = [ui?.currentAppFilter, ui?.collectionsAppFilter, ...Array.from(roots.values()).map(r => r.filter)];
	const collections: any[] = (window as any).collectionStore?.userCollections ?? [];
	const collectionFilters = new Set(collections.map(c => c?.m_filter));
	for (const filter of filters) {
		if (!includingCollections && collectionFilters.has(filter)) continue;
		const groups = filter?.m_filterSpec?.filterGroups;
		if (Array.isArray(groups) && groups.length > GROUP) groups.splice(GROUP);
	}
	if (!includingCollections) return;
	for (const collection of collections) {
		const groups = collection?.m_filter?.m_filterSpec?.filterGroups;
		if (Array.isArray(groups) && groups.length > GROUP) groups.splice(GROUP);
		if (collection?.bIsDynamic) collection.UpdateAllApps?.();
	}
}

// ── automatic collections ────────────────────────────────────────────────

function readAuto(): Record<string, string> {
	try {
		const raw = JSON.parse(localStorage.getItem(AUTO_KEY) ?? '{}');
		return raw && typeof raw === 'object' ? raw : {};
	} catch {
		return {};
	}
}

function writeAuto(map: Record<string, string>): void {
	try {
		localStorage.setItem(AUTO_KEY, JSON.stringify(map));
	} catch (e) {
		console.error('[protondb] could not keep the automatic collections', e);
	}
}

/** Resolves once the patches are in, so a collection made now keeps its ProtonDB part */
function whenInstalled(): Promise<boolean> {
	return new Promise(resolve => {
		let tries = 0;
		const check = (): void => {
			if (patches.length) return resolve(true);
			if (!enabled || ++tries > 120) return resolve(false);
			setTimeout(check, 500);
		};
		check();
	});
}

/** Makes "ProtonDB: <tier>" for every tier that has no automatic collection yet */
async function createAutoCollections(): Promise<void> {
	if (!(await whenInstalled())) return;
	const store = (window as any).collectionStore;
	const Filter = filterClass()?.constructor;
	if (!store?.NewUnsavedCollection || !Filter) return;
	const map = readAuto();
	for (const tier of AUTO_TIERS) {
		if (!autoWanted) return; // turned off meanwhile
		if (map[tier] && store.userCollections?.some((c: any) => c?.id === map[tier])) continue;
		try {
			const filter = new Filter();
			const group = ensureGroup(filter);
			if (!group) continue;
			group.rgOptions = [tier];
			const collection = store.NewUnsavedCollection(`ProtonDB: ${tierCfg(tier).label}`, filter, []);
			await collection.Save();
			map[tier] = collection.id;
			writeAuto(map);
		} catch (e) {
			console.error('[protondb] could not make the automatic collection for', tier, e);
		}
	}
}

/** Deletes the automatic collections made earlier (the ones the user deleted already are skipped) */
async function deleteAutoCollections(): Promise<void> {
	const store = (window as any).collectionStore;
	const map = readAuto();
	for (const [tier, id] of Object.entries(map)) {
		const collection = store?.userCollections?.find((c: any) => c?.id === id);
		try {
			if (collection) await collection.Delete();
			delete map[tier];
			writeAuto(map);
			const stored = readStored();
			if (id in stored) {
				delete stored[id];
				writeStored(stored);
			}
		} catch (e) {
			console.error('[protondb] could not delete the automatic collection for', tier, e);
		}
	}
}

/**
 * Follows the settings (at start and after every change). The tier check runs while the section or the automatic
 * collections are on. The automatic collections are made or deleted only when that setting is switched during a
 * session, never just because Steam started: a collection the user deleted by hand does not come back by itself.
 */
export function applyFilterSettings(settings: Settings): void {
	const wantCheck = settings.libraryFilter || settings.autoCollections;
	const wantSection = settings.libraryFilter;

	if (wantCheck && !enabled) {
		enabled = true;
		useTiers('filter', true);
		registerTokens();
		stopTiers = onTiers(scheduleRefresh);
		const start = (): void => {
			if (!enabled) return;
			if (!patches.length && !install()) return;
			scan();
		};
		section = wantSection;
		start();
		timer = setInterval(start, SCAN_MS);
	} else if (!wantCheck && enabled) {
		enabled = false;
		section = false;
		useTiers('filter', false);
		if (timer) clearInterval(timer);
		timer = null;
		stopTiers?.();
		stopTiers = null;
		observer?.disconnect();
		observer = null;
		observedDoc = null;
		removeGroups(true);
		for (const host of Array.from(roots.keys())) unmount(host);
		for (const patch of patches) patch.unpatch();
		patches = [];
		pending = null;
	}

	if (enabled && section !== wantSection) {
		section = wantSection;
		if (!section) {
			observer?.disconnect();
			observer = null;
			observedDoc = null;
			removeGroups(false);
			for (const host of Array.from(roots.keys())) unmount(host);
		}
	}

	if (autoWanted === null) autoWanted = settings.autoCollections;
	else if (autoWanted !== settings.autoCollections) {
		autoWanted = settings.autoCollections;
		void (autoWanted ? createAutoCollections() : deleteAutoCollections());
	}
}
