/**
 * The rating in the game's stats bar, for Steam builds the `[patches]` entry does not reach.
 *
 * On the stable client the patch adds the stat to Steam's own stats row, so Steam renders it. Steam's Vite builds
 * (the beta of November 2026 onwards) compile that row differently and the patch finds nothing to change. There the
 * stat is rendered by us, in a root of our own at the start of the same row, with the row's own props (the game's
 * details) and the React contexts around it, so it looks and navigates like Steam's own stats, in Big Picture too.
 *
 * A row that already holds the patched stat is left alone, so the two never show together.
 */
import { playSectionClasses } from 'millennium';
import { clientDocument } from './library';
import { LibraryProtonDBStat, NATIVE_STAT_CLASS } from './library-stat';
import { fiberOf, providersAbove, withProviders } from './react-host';

const HOST_CLASS = 'protondb-plus-stat-host';
const SCAN_MS = 2000;

interface Hosted {
	root: any;
	appId: string;
}

const hosts = new Map<HTMLElement, Hosted>();
let timer: any = null;
let observer: MutationObserver | null = null;
let watched: Document | null = null;
let pending = false;

/** The props of the component that renders a stats row: the game's details and overview */
function rowProps(row: Element): { fiber: any; props: any } | null {
	let fiber = fiberOf(row);
	for (let depth = 0; fiber && depth < 6; depth++, fiber = fiber.return) {
		const props = fiber.memoizedProps;
		if (props && typeof props === 'object' && props.details && typeof props.details.unAppID === 'number') return { fiber, props };
	}
	return null;
}

/**
 * Whether the patch put the stat into this row. Checked on the row's components, not on what is drawn: the patched
 * stat draws nothing until its rating has loaded, and a row checked in that moment would get a second one.
 */
function patched(row: Element): boolean {
	if (row.querySelector(`:scope > .${NATIVE_STAT_CLASS}`)) return true;
	for (let child = fiberOf(row)?.child; child; child = child.sibling) if (child.type === LibraryProtonDBStat) return true;
	return false;
}

function render(row: HTMLElement): void {
	let host = row.querySelector<HTMLElement>(`:scope > .${HOST_CLASS}`);
	// The patch worked here: Steam renders the stat itself
	if (patched(row)) {
		if (host) unmount(host);
		return;
	}
	const found = rowProps(row);
	if (!found) return;
	const appId = String(found.props.details.unAppID);
	if (host && hosts.get(host)?.appId === appId) return;

	const doc = row.ownerDocument;
	if (!host) {
		host = doc.createElement('div');
		host.className = HOST_CLASS;
		host.style.display = 'contents';
		row.insertBefore(host, row.firstChild);
	}
	const React = (window as any).SP_REACT;
	const ReactDOM = (window as any).SP_REACTDOM;
	let entry = hosts.get(host);
	if (!entry) {
		entry = { root: ReactDOM.createRoot(host), appId };
		hosts.set(host, entry);
	}
	entry.appId = appId;
	const stat = React.createElement(LibraryProtonDBStat, { details: found.props.details, overview: found.props.overview });
	entry.root.render(withProviders(stat, providersAbove(fiberOf(row))));
}

function unmount(host: HTMLElement): void {
	try {
		hosts.get(host)?.root.unmount();
	} catch {
		/* already gone */
	}
	hosts.delete(host);
	host.remove();
}

function scan(): void {
	pending = false;
	for (const host of Array.from(hosts.keys())) if (!host.isConnected) unmount(host);
	const rowClass = (playSectionClasses as any)?.GameStatsSection;
	const doc = clientDocument();
	if (!rowClass || !doc) return;
	if (doc !== watched) watch(doc);
	doc.querySelectorAll<HTMLElement>(`.${rowClass}`).forEach(row => {
		try {
			render(row);
		} catch (e) {
			console.error('[protondb] stat host failed', e);
		}
	});
}

function schedule(): void {
	if (pending) return;
	pending = true;
	setTimeout(scan, 250);
}

function watch(doc: Document): void {
	observer?.disconnect();
	watched = doc;
	try {
		const Ctor = (doc.defaultView as any)?.MutationObserver ?? MutationObserver;
		observer = new Ctor(schedule);
		observer!.observe(doc.body, { childList: true, subtree: true });
	} catch {
		observer = null;
	}
}

/** Starts watching for stats rows; the stat itself follows the settings (it renders nothing when switched off) */
export function installStatHost(): void {
	if (timer) return;
	scan();
	// The window can change (desktop and Big Picture), and the observer is tied to one document
	timer = setInterval(scan, SCAN_MS);
}
