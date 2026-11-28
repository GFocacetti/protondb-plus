/**
 * A coloured dot beside every game in the library's game list, one colour per ProtonDB tier, and the same symbol in
 * the top left corner of every cover in Big Picture's library grid.
 *
 * Rows are found by structure, not by class name: each is a `role="gridcell"` cell whose React props carry the
 * game's appid, and the entry inside it is the `draggable` element. Steam's class names differ between the
 * stable client (webpack) and the Vite client, so nothing here depends on them.
 *
 * The tiers come from ./tier-store: rows on screen are asked for first, the rest of the library follows there.
 */
import type { Settings } from '../shared/settings';
import { tierCfg } from '../shared/vocabulary';
import { t } from '../shared/i18n';
import { clientDocument } from './library';
import { loadIndex, onTiers, steamNameOf, tierOf, useTiers, want } from './tier-store';

const DOT_CLASS = 'protondb-plus-dot';
const COVER_CLASS = 'protondb-plus-cover-dot';
const SCAN_MS = 1500;

let enabled = false;
let listOn = false;
let coversOn = false;
let timer: any = null;
let observer: MutationObserver | null = null;
let watched: Document | null = null;
let pendingScan = false;
let stopListening: (() => void) | null = null;

function fiberOf(el: Element): any {
	const key = Object.keys(el).find(k => k.startsWith('__reactFiber$'));
	return key ? (el as any)[key] : null;
}

/** The appid of a list row or a cover, from the props of the components that render it */
function appIdOf(cell: Element, from: Array<Element | null> = [cell.firstElementChild, cell], levels = 12): string | null {
	for (const el of from) {
		if (!el) continue;
		let fiber = fiberOf(el);
		for (let depth = 0; fiber && depth < levels; depth++, fiber = fiber.return) {
			const props = fiber.memoizedProps;
			if (props && typeof props === 'object') {
				const id = props.appid ?? props.appId ?? props.unAppID ?? props.app?.appid ?? props.overview?.appid;
				if (typeof id === 'number' || (typeof id === 'string' && /^\d+$/.test(id))) return String(id);
			}
		}
	}
	return null;
}

interface Row {
	entry: HTMLElement;
	appId: string;
	/** A game-list row (desktop) or a cover in Big Picture's grid */
	cover: boolean;
}

/** A desktop entry taller than this is a cover in the library's grid (shelves, collections), not a list row (~30px) */
const COVER_MIN_HEIGHT = 60;

/**
 * Game-list rows: a grid cell with a draggable entry (collection headers and others have none). The desktop library's
 * grid (home shelves, collections) uses the same draggable entries for covers: those get the symbol in the cover's
 * corner, laid over it, since a dot put in front would push the cover down onto the text below. Big Picture's grid
 * cells have no draggable entry; there a cell is a game's cover when it holds an image and the components above that
 * image carry an appid (collection tiles carry none). The symbol goes in the box around the image's own container.
 */
function rows(doc: Document): Row[] {
	const found: Row[] = [];
	doc.querySelectorAll('[role="gridcell"]').forEach(cell => {
		const entry = cell.querySelector<HTMLElement>('[draggable="true"]');
		if (entry) {
			const appId = listOn ? appIdOf(cell) : null;
			if (appId) found.push({ entry, appId, cover: entry.getBoundingClientRect().height > COVER_MIN_HEIGHT });
			return;
		}
		if (!coversOn) return;
		const image = cell.querySelector('img');
		const box = image?.parentElement?.parentElement;
		if (!image || !box || !cell.contains(box)) return;
		const appId = appIdOf(cell, [image], 20);
		if (appId) found.push({ entry: box as HTMLElement, appId, cover: true });
	});
	return found;
}

const STYLE_ID = 'protondb-plus-dot-style';

/**
 * Steam keeps a 16px slot after the dot's place for a row's status icon. The dot sits in the middle of that slot,
 * next to the game's icon, in the same column on every row. A status icon (a friend playing) is drawn further left,
 * outside the slot (absolutely positioned from x 7 to 18), so it lands beside the dot, not under it: before, the
 * dot stepped in front of a filled slot and so out of its column. Rows of any other shape keep the dot in front of
 * whatever follows it.
 */
const DOT_CSS = `
.${DOT_CLASS} { margin: 0 3px 0 1px; }
.${DOT_CLASS}:has(+ :empty), .${DOT_CLASS}:has(+ [class*="StatusIcon"]) { margin: 0 -11.5px 0 15.5px; }
.${DOT_CLASS}:has(+ [class*="StatusIcon"]:not(:empty)) { position: relative; z-index: 1; }
`;

function ensureStyle(doc: Document): void {
	if (doc.getElementById(STYLE_ID)) return;
	const style = doc.createElement('style');
	style.id = STYLE_ID;
	style.textContent = DOT_CSS;
	doc.head.appendChild(style);
}

function paint(entry: HTMLElement, appId: string): void {
	let dot = entry.querySelector<HTMLElement>(`:scope > .${DOT_CLASS}`);
	// A game without a tier (none on ProtonDB, or not fetched yet) gets an invisible dot: it keeps the row's icon
	// and name in line with the others
	const tier = tierOf(appId) ?? '';
	const cfg = tierCfg(tier || undefined);
	if (!dot) {
		dot = entry.ownerDocument.createElement('span');
		dot.className = DOT_CLASS;
		dot.style.cssText =
			// A fixed 7px box, its content centred in both directions, so the Platinum star (wider than the box) sits on
			// the same axis as the round dots
			'display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;width:7px;height:7px;' +
			'border-radius:50%;align-self:center;overflow:visible;line-height:1;';
		entry.insertBefore(dot, entry.firstChild);
	}
	if (dot.dataset.tier !== tier) {
		dot.dataset.tier = tier;
		symbol(dot, tier, '11px');
		const steamName = steamNameOf(appId);
		dot.title = !tier
			? ''
			: `ProtonDB: ${t(`tier.${tier.toLowerCase()}`, cfg.label)}` +
				(steamName ? ` · ${t('stat.steamVersion', 'Rating of the Steam version: {name}', { name: steamName })}` : '');
	}
}

/**
 * The symbol of a tier. Platinum gets the four-pointed star of the game page, because its colour is too close to
 * Silver's for a second round dot; every other tier is a round dot.
 */
function symbol(dot: HTMLElement, tier: string, starSize: string): void {
	const cfg = tierCfg(tier || undefined);
	const star = tier.toLowerCase() === 'platinum';
	dot.textContent = star ? '✦' : '';
	dot.style.background = star || !tier ? 'transparent' : cfg.color;
	dot.style.color = cfg.color;
	dot.style.borderRadius = star ? '0' : '50%';
	dot.style.fontSize = star ? starSize : '';
}

/**
 * The symbol in the top left corner of a Big Picture cover, on a small dark disc so it shows on any artwork. A cover
 * without a tier gets nothing: unlike list rows, there is no column to keep in line.
 */
function paintCover(box: HTMLElement, appId: string): void {
	// A list-style dot left from an earlier build would still push the cover down
	box.querySelector(`:scope > .${DOT_CLASS}`)?.remove();
	const tier = tierOf(appId) ?? '';
	let badge = box.querySelector<HTMLElement>(`:scope > .${COVER_CLASS}`);
	if (!tier) {
		badge?.remove();
		return;
	}
	const doc = box.ownerDocument;
	if (!badge) {
		if (doc.defaultView?.getComputedStyle(box).position === 'static') box.style.position = 'relative';
		badge = doc.createElement('span');
		badge.className = COVER_CLASS;
		badge.style.cssText =
			'position:absolute;top:8px;left:8px;z-index:3;width:22px;height:22px;border-radius:50%;' +
			'background:rgba(14,20,27,0.78);box-shadow:0 0 3px rgba(0,0,0,0.6);display:flex;align-items:center;' +
			'justify-content:center;pointer-events:none;';
		const dot = doc.createElement('span');
		dot.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;width:10px;height:10px;line-height:1;';
		badge.appendChild(dot);
		box.appendChild(badge);
	}
	if (badge.dataset.tier !== tier) {
		badge.dataset.tier = tier;
		symbol(badge.firstElementChild as HTMLElement, tier, '15px');
	}
}

async function scan(): Promise<void> {
	pendingScan = false;
	const doc = clientDocument();
	if (!doc || !enabled) return;
	if (doc !== watched) watch(doc);

	await loadIndex();
	if (!enabled) return;

	ensureStyle(doc);
	const visible = rows(doc);
	for (const { appId } of visible) want(appId, true);
	for (const { entry, appId, cover } of visible) (cover ? paintCover : paint)(entry, appId);
}

function scheduleScan(): void {
	if (pendingScan) return;
	pendingScan = true;
	setTimeout((): void => void scan(), 150);
}

function watch(doc: Document): void {
	observer?.disconnect();
	watched = doc;
	try {
		const Ctor = (doc.defaultView as any)?.MutationObserver ?? MutationObserver;
		observer = new Ctor(() => scheduleScan());
		observer!.observe(doc.body, { childList: true, subtree: true });
	} catch {
		observer = null;
	}
}

/** Removes the list dots, the cover symbols, or both, from whichever window shows the library */
function removeAll(list: boolean, covers: boolean): void {
	const doc = clientDocument();
	if (!doc) return;
	// Desktop grid covers (inside a draggable entry) follow the list setting, Big Picture's covers the cover setting
	const inDesktopEntry = (el: Element): boolean => !!el.closest('[draggable="true"]');
	if (list) {
		doc.getElementById(STYLE_ID)?.remove();
		doc.querySelectorAll(`.${DOT_CLASS}`).forEach(dot => dot.remove());
		doc.querySelectorAll(`.${COVER_CLASS}`).forEach(dot => inDesktopEntry(dot) && dot.remove());
	}
	if (covers) doc.querySelectorAll(`.${COVER_CLASS}`).forEach(dot => !inDesktopEntry(dot) && dot.remove());
}

/** Turns the list dots and the cover symbols on or off to match the settings (called at start and after every change) */
export function applyDotSettings(settings: Settings): void {
	const wasList = listOn;
	const wasCovers = coversOn;
	listOn = settings.libraryDots;
	coversOn = settings.coverDots;
	removeAll(wasList && !listOn, wasCovers && !coversOn);
	const want = listOn || coversOn;
	if (want === enabled) {
		if (enabled) scheduleScan();
		return;
	}
	enabled = want;
	useTiers('dots', enabled);
	if (enabled) {
		stopListening = onTiers(scheduleScan);
		void scan();
		timer = setInterval((): void => void scan(), SCAN_MS);
	} else {
		stopListening?.();
		stopListening = null;
		if (timer) clearInterval(timer);
		timer = null;
		observer?.disconnect();
		observer = null;
		watched = null;
	}
}
