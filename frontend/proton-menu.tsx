/**
 * Proton tools in a game's menu, under Manage, right after "Browse local files":
 *   - Open Proton prefix: the game's steamapps/compatdata/<appid>/pfx folder in the file manager;
 *   - Compatibility tool ▸ a quick choice between Steam's default, Proton Experimental and every compatibility
 *     tool installed (Valve's Proton builds, GE-Proton and the like), the one in use ticked.
 * Linux only: on Windows games run natively and there is no prefix.
 *
 * The game menu is found as in steam-easygrid by luthor112 (MIT), as UGI does. Manage's submenu is recognised by
 * its "Hide game" entry (AddToHidden, a method name Steam's minifier keeps), and the entries go right before it.
 */
import { afterPatch, beforePatch, fakeRenderComponent, findModuleByExport, findModuleExport, MenuGroup as SteamMenuGroup, MenuItem as SteamMenuItem, toaster } from 'millennium';
import type { Settings } from '../shared/settings';
import { decodeReply } from '../shared/types';
import { t } from '../shared/i18n';

declare const SteamClient: any;

// Steam's menu components, typed against another React version than this build's
const MenuItem = SteamMenuItem as any;
const MenuGroup = SteamMenuGroup as any;

const PREFIX_KEY = 'protondb-plus-prefix';
const TOOL_KEY = 'protondb-plus-tool';
const EXPERIMENTAL = 'proton_experimental';

interface Tool {
	name: string;
	display: string;
	custom: boolean;
}

let enabled = false;
let patched: { unpatch: () => void } | null = null;
let tools: Tool[] = [];
/** appid -> the compatibility tool Steam uses for it ('' = Steam's default) */
const current = new Map<number, string>();
const watching = new Set<number>();

const isLinux = (): boolean => /linux/i.test(navigator.platform || navigator.userAgent);

async function loadTools(): Promise<void> {
	try {
		const list = decodeReply<Tool[]>(await backend.compat_tools());
		tools = Array.isArray(list) ? list.filter(tool => tool && typeof tool.name === 'string') : [];
	} catch {
		tools = [];
	}
	// Steam offers Proton Experimental even before it is installed, and installs it on first launch
	if (!tools.some(tool => tool.name === EXPERIMENTAL)) tools.unshift({ name: EXPERIMENTAL, display: 'Proton Experimental', custom: false });
}

/**
 * The priority Steam gives a tool the user chose for one game. Steam's details name the tool in use either way;
 * its own choices (Proton for Windows games, a Linux runtime for native ones) come with a lower priority (75, 90,
 * 100), so only this one means the user picked it.
 */
const USER_CHOICE_PRIORITY = 250;

/** Keeps current[appid] up to date from Steam's own app details: the user's choice, or '' for Steam's default */
function watchDetails(appid: number): void {
	if (watching.has(appid)) return;
	watching.add(appid);
	try {
		SteamClient.Apps.RegisterForAppDetails(appid, (details: any) => {
			if (typeof details?.strCompatToolName !== 'string') return;
			const chosen = Number(details.nCompatToolPriority) >= USER_CHOICE_PRIORITY;
			current.set(appid, chosen ? details.strCompatToolName : '');
		});
	} catch {
		watching.delete(appid);
	}
}

async function openPrefix(appid: number): Promise<void> {
	let path = '';
	try {
		path = String((await backend.proton_prefix(appid)) ?? '').replace(/^"|"$/g, '');
	} catch {
		path = '';
	}
	if (!path) {
		toaster.toast({ title: 'ProtonDB+', body: t('proton.noPrefix', 'This game has no Proton prefix yet: start it once with Proton.') });
		return;
	}
	SteamClient.System.OpenLocalDirectoryInSystemExplorer(path);
}

function chooseTool(appid: number, tool: Tool | null): void {
	const name = tool?.name ?? '';
	try {
		SteamClient.Apps.SpecifyCompatTool(appid, name);
		current.set(appid, name);
		toaster.toast({
			title: 'ProtonDB+',
			body: t('proton.toolSet', 'Compatibility tool: {tool}', { tool: tool?.display ?? t('proton.default', "Steam's default") }),
		});
	} catch (e) {
		console.error('[protondb] SpecifyCompatTool failed', e);
	}
}

function toolEntries(appid: number): any[] {
	const using = current.get(appid) ?? '';
	const tick = (on: boolean, label: string) => `${on ? '✓' : ' '} ${label}`;
	return [
		<MenuItem key="default" onClick={(): void => chooseTool(appid, null)}>
			{tick(using === '', t('proton.default', "Steam's default"))}
		</MenuItem>,
		...tools.map(tool => (
			<MenuItem key={tool.name} onClick={(): void => chooseTool(appid, tool)}>
				{tick(using === tool.name, tool.display)}
			</MenuItem>
		)),
	];
}

const onSelectedText = (node: any): string => node?.props?.onSelected?.toString?.() ?? '';

const isHide = (item: any): boolean => onSelectedText(item).includes('AddToHidden');

/** The game of the game menu opened last (Manage's group carries no appid of its own) */
let menuAppId: number | undefined;

/** Adds the entries to Manage's items, before "Hide game"; leaves any other menu alone */
function insert(items: any): void {
	if (!enabled || !menuAppId || !Array.isArray(items) || items.some((item: any) => item?.key === PREFIX_KEY)) return;
	const at = items.findIndex(isHide);
	if (at < 0) return;
	const appid = menuAppId;
	watchDetails(appid);
	items.splice(
		at,
		0,
		<MenuItem key={PREFIX_KEY} onClick={(): void => void openPrefix(appid)}>
			{t('proton.openPrefix', 'Open Proton prefix')}
		</MenuItem>,
		<MenuGroup key={TOOL_KEY} label={t('proton.tool', 'Compatibility tool')}>
			{toolEntries(appid)}
		</MenuGroup>,
	);
}

/**
 * Two patches. The game menu (LibraryContextMenu) only tells which game it is for: after its first render Steam
 * swaps in a render of its own that cannot be patched, so its items are not the place to add ours. The entries go
 * into Steam's menu group component instead, the one Manage is made of, right before each render: whichever
 * group holds "Hide game" is Manage, and its submenu opens from those items.
 */
function findLibraryContextMenu(): any {
	// Webpack client: a wrapper exported beside the component that renders the menu class
	const module = findModuleByExport((exp: any) => exp?.toString && exp.toString().includes('().LibraryContextMenu'));
	const component = Object.values(module ?? {}).find((sibling: any) => sibling?.toString?.().includes('navigator:')) as any;
	const viaWrapper = component ? fakeRenderComponent(component)?.type : null;
	if (viaWrapper?.prototype?.render) return viaWrapper;
	// Vite client (the beta since 2026-11-18): the menu class itself is exported,
	// recognised by the game it registers for and its "Hide game" entry
	return findModuleExport((exp: any) => {
		if (typeof exp !== 'function' || !exp.prototype?.render) return false;
		const source = Function.prototype.toString.call(exp);
		return source.includes('m_hAppDetails') && source.includes('AddToHidden') && source.includes('GetTargetApps');
	});
}

function patchGameMenu(): { unpatch: () => void } | null {
	const LibraryContextMenu = findLibraryContextMenu();
	const Group = fakeRenderComponent(SteamMenuGroup as any)?.type;
	if (!LibraryContextMenu?.prototype?.render || !Group?.prototype?.render) {
		console.warn('[protondb] game menu not found; Proton tools unavailable');
		return null;
	}

	// a function, not an arrow: afterPatch calls it with the menu component as `this`
	const menu = afterPatch(LibraryContextMenu.prototype, 'render', function (this: any, _args: any[], rendered: any) {
		const appid = this?.props?.overview?.appid;
		if (typeof appid === 'number') menuAppId = appid;
		return rendered;
	});
	const group = beforePatch(Group.prototype, 'render', function (this: any) {
		insert(this?.props?.children);
	});
	return { unpatch: () => { menu?.unpatch?.(); group?.unpatch?.(); } };
}

/** Turns the Proton tools on or off to match the settings (at start and after every change) */
export function applyProtonSettings(settings: Settings): void {
	enabled = settings.prefixButton && isLinux();
	if (!enabled || patched) return;
	void loadTools();
	try {
		patched = patchGameMenu();
	} catch (e) {
		console.error('[protondb] game menu patch failed', e);
	}
}

