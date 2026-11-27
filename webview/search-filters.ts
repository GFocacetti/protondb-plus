/**
 * "Narrow by Linux compatibility" on the store's search page: a block in Steam's own filter sidebar that hides
 * results below a chosen ProtonDB tier, results without a rating, and results whose anticheat does not work on
 * Linux. Native Linux games are always kept.
 *
 * Ported from Are We Linux Yet (MIT, Riley Thompson); the data comes from ProtonDB+'s own backend: one call for
 * the tiers already known and the anticheat statuses of every result, then small batches for the rest.
 */
import { t } from '../shared/i18n';
import { TIER_CONFIG } from '../shared/vocabulary';
import { decodeReply } from '../shared/types';

/** Lowest to highest */
export const FILTER_TIERS = ['borked', 'bronze', 'silver', 'gold', 'platinum'] as const;
export type FilterTier = (typeof FILTER_TIERS)[number];

export interface Filters {
	minTier: FilterTier | null;
	hideUnrated: boolean;
	hideBrokenAnticheat: boolean;
}

export const DEFAULT_FILTERS: Filters = { minTier: null, hideUnrated: false, hideBrokenAnticheat: false };

/** What is known of one result. tier: undefined = not yet known, '' = no ProtonDB entry, 'failed' = unreachable */
export interface SearchGame {
	native: boolean;
	tier?: string;
	anticheat?: string | null;
}

const BROKEN_ANTICHEAT = new Set(['planned', 'broken', 'denied']);

export const isActive = (filters: Filters): boolean =>
	filters.minTier !== null || filters.hideUnrated || filters.hideBrokenAnticheat;

/** Whether a result stays visible; undefined while what decides it is still being fetched */
export function matches(game: SearchGame, filters: Filters): boolean | undefined {
	if (filters.hideBrokenAnticheat) {
		if (game.anticheat === undefined) return undefined;
		if (game.anticheat && BROKEN_ANTICHEAT.has(game.anticheat.toLowerCase())) return false;
	}
	if (game.native || (filters.minTier === null && !filters.hideUnrated)) return true;
	if (game.tier === undefined) return undefined;
	if (game.tier === 'failed') return true; // never hide a game because ProtonDB could not be reached

	const rank = FILTER_TIERS.indexOf(game.tier.toLowerCase() as FilterTier);
	if (rank < 0) return !filters.hideUnrated; // no entry, or pending
	return filters.minTier === null || rank >= FILTER_TIERS.indexOf(filters.minTier);
}

export function parseFilters(raw: unknown): Filters {
	const value = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
	return {
		minTier: FILTER_TIERS.includes(value.minTier as FilterTier) ? (value.minTier as FilterTier) : null,
		hideUnrated: value.hideUnrated === true,
		hideBrokenAnticheat: value.hideBrokenAnticheat === true,
	};
}

const KEY = 'protondb-plus:filters';

function loadFilters(): Filters {
	try {
		return parseFilters(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
	} catch {
		return DEFAULT_FILTERS;
	}
}

function saveFilters(filters: Filters): void {
	try {
		localStorage.setItem(KEY, JSON.stringify(filters));
	} catch {
		/* best-effort */
	}
}

const ROW = 'a.search_result_row';
const MARK = 'pdbpFilter'; // data-pdbp-filter = shown | hidden | pending
const APP_ID = /^\d{1,10}$/;
const BATCH = 4;
const STYLE_ID = 'protondb-plus-filter-styles';
const PANEL_ID = 'protondb-plus-filter-panel';

const CSS = `
.search_result_row[data-pdbp-filter="hidden"] { display: none !important; }
.search_result_row[data-pdbp-filter="pending"] { opacity: 0.5; transition: opacity 120ms ease; }
#${PANEL_ID} .pdbp-body { display: grid; gap: 10px; padding: 10px 10px 12px; color-scheme: dark; font-size: 13px; color: #c7d5e0; }
#${PANEL_ID} .pdbp-field { display: grid; gap: 8px; cursor: pointer; }
#${PANEL_ID} .pdbp-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
#${PANEL_ID} .pdbp-value { white-space: nowrap; }
#${PANEL_ID} .pdbp-range { width: 100%; margin: 0; accent-color: #66c0f4; cursor: pointer; }
#${PANEL_ID} .pdbp-check { display: flex; align-items: center; gap: 8px; cursor: pointer; }
#${PANEL_ID} .pdbp-check:hover { color: #fff; }
#${PANEL_ID} .pdbp-check input { margin: 0; accent-color: #66c0f4; cursor: pointer; }
#${PANEL_ID} .pdbp-footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-top: 8px; border-top: 1px solid rgba(255, 255, 255, 0.08); font-size: 11px; color: #8f98a0; }
#${PANEL_ID} .pdbp-footer[hidden] { display: none; }
#${PANEL_ID} .pdbp-reset { appearance: none; padding: 0 6px; border: 0; background: none; font: inherit; color: #66c0f4; cursor: pointer; }
#${PANEL_ID} .pdbp-reset:hover, #${PANEL_ID} .pdbp-reset:focus-visible { color: #fff; }
`;

const STOPS: Array<FilterTier | null> = [null, ...FILTER_TIERS.slice(1)];

function tierName(tier: FilterTier): string {
	return t(`tier.${tier}`, TIER_CONFIG[tier]?.label ?? tier);
}

function describeTier(tier: FilterTier | null): string {
	if (!tier) return t('filter.any', 'Any rating');
	if (tier === 'platinum') return t('filter.only', '{tier} only', { tier: tierName(tier) });
	return t('filter.orBetter', '{tier} or better', { tier: tierName(tier) });
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: Array<Node | string>): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
	node.append(...children);
	return node;
}

interface Panel {
	element: HTMLElement;
	set(filters: Filters): void;
	setStatus(hidden: number, checking: number): void;
}

function createPanel(onChange: (filters: Filters, persist: boolean) => void): Panel {
	const value = el('span', { class: 'pdbp-value' });
	const slider = el('input', {
		type: 'range',
		min: '0',
		max: String(STOPS.length - 1),
		step: '1',
		class: 'pdbp-range',
		'aria-label': t('filter.slider', 'Minimum ProtonDB rating'),
	});
	const unrated = el('input', { type: 'checkbox' });
	const broken = el('input', { type: 'checkbox' });
	const status = el('span');
	const reset = el('button', { type: 'button', class: 'pdbp-reset' }, t('filter.reset', 'Reset'));
	const footer = el('div', { class: 'pdbp-footer' }, status, reset);
	const check = (input: HTMLInputElement, label: string, title: string) => el('label', { class: 'pdbp-check', title }, input, label);

	const element = el(
		'div',
		{ class: 'block', id: PANEL_ID },
		el('div', { class: 'block_header' }, el('div', {}, t('filter.title', 'Narrow by Linux compatibility'))),
		el(
			'div',
			{ class: 'block_content block_content_inner pdbp-body' },
			el('label', { class: 'pdbp-field' }, el('span', { class: 'pdbp-head' }, 'ProtonDB', value), slider),
			check(unrated, t('filter.unrated', 'Hide unrated games'), t('filter.unrated.desc', 'Hides games without a ProtonDB rating. Native Linux games are kept.')),
			check(broken, t('filter.anticheat', 'Hide broken anticheat'), t('filter.anticheat.desc', 'Hides games that AreWeAntiCheatYet lists as Broken, Denied or Planned.')),
			footer,
		),
	);

	const read = (): Filters => ({
		minTier: STOPS[Number(slider.value)] ?? null,
		hideUnrated: unrated.checked,
		hideBrokenAnticheat: broken.checked,
	});

	slider.addEventListener('input', () => onChange(read(), false));
	slider.addEventListener('change', () => onChange(read(), true));
	unrated.addEventListener('change', () => onChange(read(), true));
	broken.addEventListener('change', () => onChange(read(), true));
	reset.addEventListener('click', () => onChange(DEFAULT_FILTERS, true));

	return {
		element,
		set(filters) {
			slider.value = String(Math.max(0, STOPS.indexOf(filters.minTier)));
			value.textContent = describeTier(filters.minTier);
			value.style.color = filters.minTier ? TIER_CONFIG[filters.minTier].color : '#8f98a0';
			unrated.checked = filters.hideUnrated;
			broken.checked = filters.hideBrokenAnticheat;
			footer.hidden = !isActive(filters);
		},
		setStatus(hidden, checking) {
			const count = t('filter.hidden', '{n} hidden', { n: hidden.toLocaleString() });
			status.textContent = checking ? `${count} · ${t('filter.checking', 'checking {n}…', { n: checking.toLocaleString() })}` : count;
		},
	};
}

let stopCurrent: (() => void) | null = null;

/** Removes the panel and stops watching; rows go back to visible */
export function stopSearchFilters(): void {
	stopCurrent?.();
	stopCurrent = null;
}

/** Adds the panel and starts filtering, if this is the store's search page */
export function startSearchFilters(): void {
	stopSearchFilters();
	if (!location.pathname.startsWith('/search')) return;
	const root = document.getElementById('search_results');
	const sidebar = document.getElementById('additional_search_options');
	if (!root || !sidebar) return;

	if (!document.getElementById(STYLE_ID)) {
		const style = document.createElement('style');
		style.id = STYLE_ID;
		style.textContent = CSS;
		document.head.append(style);
	}

	let alive = true;
	let filters = loadFilters();
	const games = new Map<string, SearchGame>();
	const waiting: string[] = [];
	let pumping = false;
	let frame = 0;

	const panel = createPanel((next, persist) => {
		filters = next;
		panel.set(next);
		if (persist) saveFilters(next);
		evaluateAll();
	});
	panel.set(filters);
	document.getElementById(PANEL_ID)?.remove();
	sidebar.prepend(panel.element);

	const rowsOf = (): HTMLElement[] => Array.from(root.querySelectorAll<HTMLElement>(ROW));

	function appIdOf(row: HTMLElement): string | null {
		const id = row.dataset.dsAppid;
		if (!id || !APP_ID.test(id) || row.dataset.dsPackageid || row.dataset.dsBundleid) return null;
		return id;
	}

	function evaluate(row: HTMLElement): void {
		const id = appIdOf(row);
		const game = id ? games.get(id) : undefined;
		const verdict = !game || !isActive(filters) ? true : matches(game, filters);
		row.dataset[MARK] = verdict === undefined ? 'pending' : verdict ? 'shown' : 'hidden';
	}

	function evaluateAll(): void {
		for (const row of rowsOf()) evaluate(row);
		scheduleStatus();
	}

	/** Batches the counter per frame, and nudges Steam's infinite scroll when filtering left the page too short */
	function scheduleStatus(): void {
		frame ||= requestAnimationFrame(() => {
			frame = 0;
			if (!alive) return;
			const hidden = root.querySelectorAll(`[data-pdbp-filter="hidden"]`).length;
			const checking = root.querySelectorAll(`[data-pdbp-filter="pending"]`).length;
			panel.setStatus(hidden, checking);
			if (hidden && !checking) {
				window.dispatchEvent(new Event('scroll'));
				document.dispatchEvent(new Event('scroll'));
			}
		});
	}

	async function pump(): Promise<void> {
		if (pumping) return;
		pumping = true;
		try {
			while (alive && waiting.length) {
				const batch = waiting.splice(0, BATCH);
				let got: Record<string, unknown> = {};
				try {
					got = decodeReply<{ tiers?: Record<string, unknown> }>(await backend.refresh_tiers(JSON.stringify(batch)))?.tiers ?? {};
				} catch {
					/* treated as unreachable below */
				}
				if (!alive) return;
				for (const id of batch) {
					const game = games.get(id);
					if (game) game.tier = typeof got[id] === 'string' ? (got[id] as string) : 'failed';
				}
				evaluateAll();
			}
		} finally {
			pumping = false;
		}
	}

	async function scan(): Promise<void> {
		const fresh: string[] = [];
		for (const row of rowsOf()) {
			const id = appIdOf(row);
			if (!id) continue;
			if (!games.has(id)) {
				games.set(id, { native: row.querySelector('.platform_img.linux') !== null });
				fresh.push(id);
			}
			evaluate(row);
		}
		scheduleStatus();
		if (!fresh.length) return;

		let info: { tiers?: Record<string, unknown>; anticheat?: Record<string, unknown> } | undefined;
		try {
			info = decodeReply(await backend.search_info(JSON.stringify(fresh)));
		} catch {
			info = undefined;
		}
		if (!alive) return;
		for (const id of fresh) {
			const game = games.get(id)!;
			const tier = info?.tiers?.[id];
			if (typeof tier === 'string') game.tier = tier;
			const status = info?.anticheat?.[id];
			game.anticheat = typeof status === 'string' ? status : null;
			// Native games never need a tier to be shown, but still get one for the badges
			if (game.tier === undefined) waiting.push(id);
		}
		evaluateAll();
		void pump();
	}

	let pendingScan = false;
	const observer = new MutationObserver(() => {
		if (pendingScan) return;
		pendingScan = true;
		setTimeout(() => {
			pendingScan = false;
			if (alive) void scan();
		}, 100);
	});
	observer.observe(root, { childList: true, subtree: true });
	void scan();

	stopCurrent = () => {
		alive = false;
		observer.disconnect();
		if (frame) cancelAnimationFrame(frame);
		waiting.length = 0;
		panel.element.remove();
		root.querySelectorAll<HTMLElement>(ROW).forEach(row => delete row.dataset[MARK]);
	};
}
