/**
 * The ProtonDB tier of every game in the library, shared by the list's dots and the library filter.
 *
 * Ratings come from the backend's tier index, read whole in one call, so every game known from an earlier session
 * is there at once. What is missing is fetched in small batches, the games on screen first and then the rest of
 * the library in the background; ratings older than a few days stay in use and are refreshed behind them. The
 * backend's HTTP is synchronous, so only one batch is ever in flight. Nothing is fetched while no feature uses it.
 */
import { decodeReply } from '../shared/types';

/** A rating older than this is used, then refreshed in the background */
const REFRESH_AFTER_S = 3 * 86400;
/** Apps per backend call: each one is a request that blocks the backend meanwhile */
const BATCH = 4;
/** Pause between batches, so the game pages' own calls get through */
const PAUSE_MS = 300;
/** How often to look for the library list, which fills in some time after the plugin starts */
const LIBRARY_POLL_MS = 2000;
/** Non-Steam shortcuts have appids above this; ProtonDB knows them by name, not id */
const MAX_STEAM_APPID = 0x7fffffff;

/** The app_type of a non-Steam shortcut */
const SHORTCUT_TYPE = 1073741824;
/** Names looked up per backend call: each one is a store search that blocks the backend meanwhile */
const NAME_BATCH = 4;

const tiers = new Map<string, string>(); // appid -> tier ('' = no rating)

/**
 * Non-Steam games: shortcut appid -> appid of the Steam version with the same name ('' = none on Steam), and the
 * Steam name for the tooltip. Used only while the "Non-Steam games" setting is on.
 */
let nonSteamOn = false;
const aliases = new Map<string, string>();
const steamNames = new Map<string, string>();
const nameQueue: string[] = [];
const nameQueued = new Set<string>();
let resolving = false;
let shortcutsQueued = false;
const users = new Set<string>();
const listeners = new Set<() => void>();

/** Waiting to be fetched: games on screen first, then the library, then old ratings */
const urgent: string[] = [];
const later: string[] = [];
const queued = new Set<string>();
let pumping = false;
let indexLoaded: Promise<void> | null = null;
/** Index entries too old to trust, refreshed once the library is queued */
let oldIds: string[] = [];
/** Whether the whole library has been queued yet */
let libraryQueued = false;
let libraryTimer: any = null;

const active = (): boolean => users.size > 0;

function isSteamApp(id: string): boolean {
	const n = Number(id);
	return Number.isInteger(n) && n > 0 && n <= MAX_STEAM_APPID;
}

function notify(): void {
	for (const listener of listeners) {
		try {
			listener();
		} catch (e) {
			console.error('[protondb] tier listener failed', e);
		}
	}
}

/**
 * The game's tier ('' = ProtonDB has no rating), or undefined while it is not known yet. A non-Steam game has the
 * tier of the Steam version with the same name, and none at all while the "Non-Steam games" setting is off.
 */
export function tierOf(appId: string | number): string | undefined {
	const id = String(appId);
	if (isSteamApp(id)) return tiers.get(id);
	if (!nonSteamOn) return undefined;
	const steamId = aliases.get(id);
	return steamId === undefined ? undefined : steamId === '' ? '' : tiers.get(steamId);
}

// ── non-Steam games ──────────────────────────────────────────────────────

/** A non-Steam game's name as the library shows it */
function shortcutName(id: string): string | undefined {
	try {
		const name = (window as any).appStore?.GetAppOverviewByAppID?.(Number(id))?.display_name;
		return typeof name === 'string' && name.trim() ? name : undefined;
	} catch {
		return undefined;
	}
}

/** Every non-Steam game in the library */
function shortcutIds(): string[] {
	try {
		const apps: any[] = [...((window as any).appStore?.allApps ?? [])];
		return apps.filter(app => app?.app_type === SHORTCUT_TYPE).map(app => String(app.appid));
	} catch {
		return [];
	}
}

type NameAnswer = { id: string; name: string } | false;

/** Reads { names: { [name]: { id, name } | false } } from the backend */
function nameAnswers(raw: unknown): Map<string, NameAnswer> {
	const out = new Map<string, NameAnswer>();
	const names = decodeReply<{ names?: unknown }>(raw)?.names;
	if (!names || typeof names !== 'object' || Array.isArray(names)) return out;
	for (const [name, answer] of Object.entries(names as Record<string, any>)) {
		if (answer === false) out.set(name, false);
		else if (answer && typeof answer.id === 'string') out.set(name, { id: answer.id, name: String(answer.name ?? '') });
	}
	return out;
}

/** Records the answers for these shortcuts; returns whether any changed */
function applyAnswers(ids: string[], answers: Map<string, NameAnswer>): boolean {
	let changed = false;
	for (const id of ids) {
		const name = shortcutName(id);
		const answer = name === undefined ? undefined : answers.get(name);
		if (answer === undefined) continue;
		const steamId = answer ? answer.id : '';
		if (aliases.get(id) !== steamId) changed = true;
		aliases.set(id, steamId);
		if (answer) {
			steamNames.set(id, answer.name);
			if (active()) want(steamId, false);
		}
	}
	return changed;
}

/** Asks the backend for a few names at a time, the games on screen first */
async function resolveNames(): Promise<void> {
	if (resolving) return;
	resolving = true;
	try {
		while (nonSteamOn && active() && nameQueue.length) {
			const ids = nameQueue.splice(0, NAME_BATCH);
			const names = [...new Set(ids.map(shortcutName).filter((n): n is string => !!n))];
			try {
				if (names.length) applyAnswers(ids, nameAnswers(await backend.resolve_names(JSON.stringify(names))));
			} catch {
				/* asked again next session */
			}
			for (const id of ids) nameQueued.delete(id);
			notify();
			await new Promise(r => setTimeout(r, PAUSE_MS));
		}
	} finally {
		resolving = false;
	}
}

function queueName(id: string, first: boolean): void {
	if (aliases.has(id) || !shortcutName(id)) return;
	if (nameQueued.has(id)) {
		if (!first) return;
		nameQueue.splice(nameQueue.indexOf(id), 1);
	}
	nameQueued.add(id);
	if (first) nameQueue.unshift(id);
	else nameQueue.push(id);
	void resolveNames();
}

/** Every non-Steam game of the library: the known answers at once, the rest looked up in the background */
async function queueShortcuts(): Promise<void> {
	if (shortcutsQueued || !nonSteamOn || !active()) return;
	const ids = shortcutIds();
	if (!ids.length) return;
	shortcutsQueued = true;
	const names = [...new Set(ids.map(shortcutName).filter((n): n is string => !!n))];
	try {
		if (applyAnswers(ids, nameAnswers(await backend.known_names(JSON.stringify(names))))) notify();
	} catch {
		/* everything is looked up */
	}
	for (const id of ids) queueName(id, false);
}

/**
 * The Steam version of a non-Steam game, for its library page: { id, name }, or null when it has none on Steam or
 * cannot be looked up now. Works on its own, whether or not a list feature is on.
 */
export async function steamVersion(appId: string | number): Promise<{ id: string; name: string } | null> {
	const id = String(appId);
	const known = aliases.get(id);
	if (known !== undefined) return known ? { id: known, name: steamNames.get(id) ?? '' } : null;
	const name = shortcutName(id);
	if (!name) return null;
	try {
		let answers = nameAnswers(await backend.known_names(JSON.stringify([name])));
		if (!answers.has(name)) answers = nameAnswers(await backend.resolve_names(JSON.stringify([name])));
		const answer = answers.get(name);
		if (answer === undefined) return null;
		applyAnswers([id], answers);
		return answer ? answer : null;
	} catch {
		return null;
	}
}

/** The name of the Steam version whose tier a non-Steam game shows; undefined for Steam games */
export function steamNameOf(appId: string | number): string | undefined {
	const id = String(appId);
	return nonSteamOn && !isSteamApp(id) && aliases.get(id) ? steamNames.get(id) : undefined;
}

/** Follows the "Non-Steam games" setting: on, their names are looked up; off, they show no tier anywhere */
export function applyNonSteamSettings(settings: { nonSteam: boolean }): void {
	if (settings.nonSteam === nonSteamOn) return;
	nonSteamOn = settings.nonSteam;
	if (!nonSteamOn) {
		nameQueue.length = 0;
		nameQueued.clear();
		shortcutsQueued = false;
	} else if (libraryQueued) {
		void queueShortcuts();
	}
	notify();
}

/** Calls fn whenever tiers arrive; returns the function that stops it */
export function onTiers(fn: () => void): () => void {
	listeners.add(fn);
	return () => listeners.delete(fn);
}

/** Asks for a game's tier: `first` when it is on screen, so it skips ahead of the background work */
export function want(id: string, first: boolean): void {
	if (!active()) return;
	if (!isSteamApp(id)) {
		if (!nonSteamOn) return;
		const steamId = aliases.get(id);
		if (steamId) want(steamId, first);
		else if (steamId === undefined) queueName(id, first);
		return;
	}
	if (tiers.has(id)) return;
	if (queued.has(id)) {
		if (!first) return;
		const at = later.indexOf(id);
		if (at < 0) return;
		later.splice(at, 1); // promote: it just came on screen
	}
	queued.add(id);
	(first ? urgent : later).push(id);
	void pump();
}

async function pump(): Promise<void> {
	if (pumping) return;
	pumping = true;
	try {
		while (active() && (urgent.length || later.length)) {
			const batch: string[] = [];
			while (batch.length < BATCH && (urgent.length || later.length)) batch.push((urgent.shift() ?? later.shift())!);
			try {
				const reply = decodeReply<{ tiers?: Record<string, unknown> }>(await backend.refresh_tiers(JSON.stringify(batch)));
				for (const [id, tier] of Object.entries(reply?.tiers ?? {})) if (typeof tier === 'string') tiers.set(id, tier);
			} catch {
				/* a failed batch is retried next session; the rest goes on */
			}
			for (const id of batch) queued.delete(id);
			notify();
			await new Promise(r => setTimeout(r, PAUSE_MS));
		}
	} finally {
		pumping = false;
	}
}

/** Every game in the user's library, as far as the client exposes it */
function libraryIds(): string[] {
	try {
		const apps = (window as any).collectionStore?.allGamesCollection?.allApps ?? [];
		// Games only (app_type 1): software and tools rarely have ProtonDB reports, and still get fetched when on screen
		return apps.filter((app: any) => app?.app_type === 1).map((app: any) => String(app?.appid)).filter(isSteamApp);
	} catch {
		return [];
	}
}

/** Queues every library game without a rating, then the old ratings; once, as soon as the library is known */
function queueLibrary(): void {
	if (libraryQueued || !active()) return;
	const ids = libraryIds();
	if (!ids.length) return; // not loaded yet: tried again shortly
	libraryQueued = true;
	if (libraryTimer) clearInterval(libraryTimer);
	libraryTimer = null;
	for (const id of ids) if (!tiers.has(id)) want(id, false);
	for (const id of oldIds) {
		if (queued.has(id)) continue;
		queued.add(id);
		later.push(id);
	}
	oldIds = [];
	void pump();
	void queueShortcuts();
}

/** Reads the whole index once; resolves when it is in */
export function loadIndex(): Promise<void> {
	return (indexLoaded ??= (async () => {
		let now = Math.floor(Date.now() / 1000);
		try {
			const reply = decodeReply<{ now?: number; tiers?: Record<string, unknown> }>(await backend.get_tier_index());
			if (typeof reply?.now === 'number') now = reply.now;
			for (const [id, entry] of Object.entries(reply?.tiers ?? {})) {
				if (!Array.isArray(entry) || typeof entry[0] !== 'string') continue;
				tiers.set(id, entry[0]);
				if (typeof entry[1] !== 'number' || now - entry[1] > REFRESH_AFTER_S) oldIds.push(id);
			}
		} catch {
			/* no index: everything is fetched */
		}
		notify();
		queueLibrary();
	})());
}

/** A feature starts (true) or stops (false) using the tiers; fetching runs while at least one does */
export function useTiers(user: string, on: boolean): void {
	const was = active();
	if (on) users.add(user);
	else users.delete(user);
	if (active() && !was) {
		void loadIndex().then(() => queueLibrary());
		libraryTimer ??= setInterval(queueLibrary, LIBRARY_POLL_MS);
		void pump();
	} else if (!active() && was) {
		if (libraryTimer) clearInterval(libraryTimer);
		libraryTimer = null;
		urgent.length = 0;
		later.length = 0;
		queued.clear();
		libraryQueued = false;
		nameQueue.length = 0;
		nameQueued.clear();
		shortcutsQueued = false;
	}
}
