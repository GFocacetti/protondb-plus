import { useEffect, useState } from 'react';
import type { Settings } from '../shared/settings';
import { parseEnvelope, type AnticheatPayload, type Envelope } from '../shared/types';
import { t } from '../shared/i18n';
import { tierCfg } from '../shared/vocabulary';
import { createAnticheatChip, createConflictStrip, createListBadge } from '../shared/dom';
import { createWidget } from '../shared/widget';
import { conflictMessage } from '../shared/widget-model';
import { loadIndex, tierOf } from './tier-store';

/**
 * Small live previews beside the visual settings, so each option shows at a glance what it adds to Steam.
 *
 * Drawn with the same builders the plugin uses in Steam (the store panel, the list badges, the anticheat chip, the
 * warning), so a preview cannot drift from the real thing, and every text follows Steam's language. The games are
 * the user's own: one library game for each ProtonDB tier, with its name and artwork, as far as the tier index
 * already knows them. Whatever is missing is filled with example games and drawn covers.
 */

// ── the games shown ───────────────────────────────────────────────────────

interface Sample {
	/** Steam appid, '' for an example game */
	id: string;
	name: string;
	/** '' = no ProtonDB rating */
	tier: string;
	cover?: string;
	icon?: string;
}

/** One game for each of these, in this order */
const TIERS = ['platinum', 'gold', 'silver', 'bronze', 'borked', ''];

const example = (tier: string, n: number): Sample => ({ id: '', name: t('prev.game', 'Game {n}', { n }), tier });

function exampleSamples(): Sample[] {
	return TIERS.map((tier, i) => example(tier, i + 1));
}

function artwork(app: any): { cover?: string; icon?: string } {
	const store = (window as any).appStore;
	const out: { cover?: string; icon?: string } = {};
	try {
		const cover = store?.GetVerticalCapsuleURLForApp?.(app);
		if (typeof cover === 'string' && cover) out.cover = cover;
	} catch {
		/* no cover: the drawn one */
	}
	try {
		const icon = store?.GetIconURLForApp?.(app);
		if (typeof icon === 'string' && icon) out.icon = icon;
	} catch {
		/* no icon: a plain square */
	}
	return out;
}

/** One library game per tier, from the tiers already known; example games for the rest */
async function librarySamples(): Promise<Sample[]> {
	await loadIndex();
	const apps: any[] = (window as any).collectionStore?.allGamesCollection?.allApps ?? [];
	const found = new Map<string, Sample>();
	for (const app of apps) {
		if (found.size === TIERS.length) break;
		if (app?.app_type !== 1 || typeof app?.display_name !== 'string') continue;
		const tier = tierOf(app.appid);
		if (tier === undefined) continue;
		const key = tier.toLowerCase();
		if (!TIERS.includes(key) || found.has(key)) continue;
		found.set(key, { id: String(app.appid), name: app.display_name, tier: key, ...artwork(app) });
	}
	return TIERS.map((tier, i) => found.get(tier) ?? example(tier, i + 1));
}

/** A ProtonDB summary for the store panel's preview when the library has no Gold game */
function exampleEnvelope(): Envelope {
	return {
		v: 1,
		protondb: { tier: 'gold', score: 0.84, confidence: 'strong', total: 1240, trendingTier: 'platinum', bestReportedTier: 'platinum' },
		anticheat: null,
		meta: { fetchedAt: Math.floor(Date.now() / 1000), stale: false, error: null, protondbError: null, anticheatError: null },
	};
}

let samplesOnce: Promise<Sample[]> | null = null;
let envelopeOnce: Promise<Envelope> | null = null;

function useSamples(): { samples: Sample[]; envelope: Envelope } {
	const [samples, setSamples] = useState<Sample[]>(exampleSamples);
	const [envelope, setEnvelope] = useState<Envelope>(exampleEnvelope);
	useEffect(() => {
		let live = true;
		samplesOnce ??= librarySamples().catch(() => exampleSamples());
		envelopeOnce ??= samplesOnce.then(async list => {
			const gold = list[1];
			if (!gold.id) return exampleEnvelope();
			try {
				const parsed = parseEnvelope(await backend.fetch_app_data(gold.id, false));
				return parsed?.protondb ? { ...parsed, anticheat: null } : exampleEnvelope();
			} catch {
				return exampleEnvelope();
			}
		});
		void samplesOnce.then(list => live && setSamples(list));
		void envelopeOnce.then(env => live && setEnvelope(env));
		return () => {
			live = false;
		};
	}, []);
	return { samples, envelope };
}

// ── building blocks ─────────────────────────────────────────────────────

const FONT = '"Motiva Sans", Arial, sans-serif';
const STORE_BG = '#1b2838';
const LIBRARY_BG = '#1e2128';

/**
 * The frame of a preview. An option that is off shows its preview faded and grey: still there to explain what it
 * would add, but plainly not in use.
 */
function Stage({ off, background = LIBRARY_BG, children }: { off: boolean; background?: string; children: any }): any {
	return (
		<div
			aria-hidden="true"
			style={{
				marginTop: '10px',
				padding: '10px 12px',
				borderRadius: '4px',
				background,
				border: '1px solid rgba(255,255,255,0.06)',
				fontFamily: FONT,
				overflow: 'hidden',
				pointerEvents: 'none',
				userSelect: 'none',
				opacity: off ? 0.35 : 1,
				filter: off ? 'grayscale(1)' : 'none',
				transition: 'opacity 160ms ease, filter 160ms ease',
			}}
		>
			{children}
		</div>
	);
}

/** Puts an element made by one of the plugin's DOM builders in place, built again on every render */
function Built({ build, style }: { build: () => HTMLElement | null; style?: any }): any {
	return (
		<span
			style={{ display: 'inline-flex', ...style }}
			ref={(el: HTMLElement | null) => {
				if (!el) return;
				const node = build();
				// The real panel's id would be found by the library's own lookups
				node?.removeAttribute('id');
				el.replaceChildren(...(node ? [node] : []));
			}}
		/>
	);
}

/** A game's artwork, or a drawn cover in the tier's colour when there is none or it does not load */
function Art({ sample, url, width, height, radius = '2px' }: { sample: Sample; url?: string; width: string; height: string; radius?: string }): any {
	const [failed, setFailed] = useState(false);
	const color = sample.tier ? tierCfg(sample.tier).color : '#56606b';
	return (
		<span
			style={{
				position: 'relative',
				display: 'inline-block',
				flexShrink: 0,
				width,
				height,
				borderRadius: radius,
				overflow: 'hidden',
				background: `linear-gradient(160deg, ${color}55, #2a313b 70%)`,
			}}
		>
			{url && !failed && (
				<img
					src={url}
					alt=""
					onError={() => setFailed(true)}
					style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }}
				/>
			)}
		</span>
	);
}

/** A row of a store list: capsule, name and the badge as the store shows it */
function StoreRow({ sample, mode }: { sample: Sample; mode: Settings['listBadges'] }): any {
	const capsule = sample.id ? `https://shared.steamstatic.com/store_item_assets/steam/apps/${sample.id}/capsule_184x69.jpg` : undefined;
	return (
		<div style={{ display: 'flex', alignItems: 'center', gap: '10px', background: 'rgba(0,0,0,0.22)', padding: '4px 8px 4px 4px' }}>
			<Art sample={sample} url={capsule ?? sample.cover} width="72px" height="27px" radius="0" />
			<span style={{ fontSize: '12px', color: '#c7d5e0', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>
				{sample.name}
			</span>
			{mode !== 'off' && sample.tier && <Built build={() => createListBadge(sample.tier, sample.id, mode)} />}
		</div>
	);
}

/** The tier's symbol as the library list and the covers draw it: a star for Platinum, a dot for the rest */
function TierSymbol({ tier, size }: { tier: string; size: number }): any {
	const cfg = tierCfg(tier || undefined);
	const star = tier === 'platinum';
	return (
		<span
			style={{
				display: 'inline-flex',
				alignItems: 'center',
				justifyContent: 'center',
				flexShrink: 0,
				width: `${size}px`,
				height: `${size}px`,
				lineHeight: 1,
				borderRadius: star ? '0' : '50%',
				background: star || !tier ? 'transparent' : cfg.color,
				color: cfg.color,
				fontSize: star ? `${Math.round(size * 1.6)}px` : undefined,
			}}
		>
			{star ? '✦' : ''}
		</span>
	);
}

function Checkbox({ checked }: { checked: boolean }): any {
	return (
		<span
			style={{
				display: 'inline-flex',
				alignItems: 'center',
				justifyContent: 'center',
				flexShrink: 0,
				width: '12px',
				height: '12px',
				borderRadius: '2px',
				background: checked ? '#1a9fff' : 'rgba(255,255,255,0.08)',
				border: checked ? 'none' : '1px solid rgba(255,255,255,0.25)',
				color: '#fff',
				fontSize: '10px',
				lineHeight: 1,
			}}
		>
			{checked ? '✓' : ''}
		</span>
	);
}

// ── one preview per visual option ────────────────────────────────────────

export interface PreviewProps {
	settings: Settings;
}

/** The compatibility panel on a store page, with the user's Gold game's real summary */
export function StorePanelPreview({ settings }: PreviewProps): any {
	const { samples, envelope } = useSamples();
	const gold = samples[1];
	return (
		<Stage off={!settings.storePages} background={STORE_BG}>
			<div style={{ marginTop: '-14px', marginBottom: '-14px' }}>
				<Built build={() => createWidget(gold.id || '0', envelope, () => {}, { showAnticheat: false })} style={{ display: 'block' }} />
			</div>
		</Stage>
	);
}

/** Badges in store lists: a rated game, a Platinum one and an unrated one, which stays blank */
export function BadgesPreview({ settings }: PreviewProps): any {
	const { samples } = useSamples();
	return (
		<Stage off={settings.listBadges === 'off'} background={STORE_BG}>
			<div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
				{[samples[1], samples[0], samples[5]].map((sample, i) => (
					<StoreRow key={i} sample={sample} mode={settings.listBadges} />
				))}
			</div>
		</Stage>
	);
}

/** The "Narrow by Linux compatibility" box of the store search, set to Gold or better */
export function SearchFiltersPreview({ settings }: PreviewProps): any {
	const gold = tierCfg('gold');
	return (
		<Stage off={!settings.searchFilters} background={STORE_BG}>
			<div style={{ maxWidth: '300px', fontSize: '12px', color: '#c6d4df' }}>
				<div style={{ fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', color: '#ffffff', paddingBottom: '6px', borderBottom: '1px solid rgba(255,255,255,0.12)' }}>
					{t('filter.title', 'Narrow by Linux compatibility')}
				</div>
				<div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', marginTop: '8px' }}>
					<span>ProtonDB</span>
					<span style={{ color: gold.color, fontWeight: 'bold' }}>{t('filter.orBetter', '{tier} or better', { tier: gold.label })}</span>
				</div>
				<div style={{ position: 'relative', height: '4px', borderRadius: '2px', background: '#2a3f5a', margin: '8px 0 10px' }}>
					<span style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: '75%', borderRadius: '2px', background: '#66c0f4' }} />
					<span style={{ position: 'absolute', left: 'calc(75% - 6px)', top: '-4px', width: '12px', height: '12px', borderRadius: '50%', background: '#fff' }} />
				</div>
				<div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
					<Checkbox checked />
					{t('filter.unrated', 'Hide unrated games')}
				</div>
				<div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
					<Checkbox checked={false} />
					{t('filter.anticheat', 'Hide broken anticheat')}
				</div>
			</div>
		</Stage>
	);
}

/** The rating in the bar of a game's library page, beside the Play button */
export function LibraryPagePreview({ settings }: PreviewProps): any {
	const { samples } = useSamples();
	const gold = samples[1];
	const cfg = tierCfg(gold.tier);
	const bar = (width: string) => <span style={{ display: 'block', width, height: '7px', borderRadius: '2px', background: 'rgba(255,255,255,0.12)' }} />;
	return (
		<Stage off={!settings.libraryPages}>
			<div style={{ display: 'flex', alignItems: 'center', gap: '22px' }}>
				<span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '96px', height: '32px', borderRadius: '2px', background: 'linear-gradient(90deg, #6fd01b, #30a83a)', color: '#fff', fontSize: '14px' }}>
					▶
				</span>
				<span style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
					{bar('62px')}
					{bar('44px')}
				</span>
				<span style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
					<span style={{ fontSize: '11px', textTransform: 'uppercase', color: '#8b929a' }}>ProtonDB</span>
					<span style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '13px', fontWeight: 'bold', color: cfg.color }}>
						<span>{cfg.icon}</span>
						<span>{cfg.label}</span>
					</span>
				</span>
			</div>
			<div style={{ marginTop: '8px', fontSize: '11px', color: '#8b929a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{gold.name}</div>
		</Stage>
	);
}

/** The two entries the Proton tools add to a game's Manage menu */
export function ProtonToolsPreview({ settings }: PreviewProps): any {
	const item = (text: any, own = false) => (
		<div style={{ display: 'flex', justifyContent: 'space-between', gap: '16px', padding: '5px 12px', fontSize: '12px', color: own ? '#ffffff' : '#b8bcbf' }}>
			{text}
		</div>
	);
	const placeholder = (width: string) => <span style={{ display: 'block', width, height: '7px', margin: '4px 0', borderRadius: '2px', background: 'rgba(255,255,255,0.14)' }} />;
	return (
		<Stage off={!settings.prefixButton}>
			<div style={{ display: 'inline-block', minWidth: '220px', padding: '4px 0', background: '#3d4450', borderRadius: '2px', boxShadow: '0 4px 12px rgba(0,0,0,0.5)' }}>
				{item(placeholder('90px'))}
				{item(placeholder('120px'))}
				{item(t('proton.openPrefix', 'Open Proton prefix'), true)}
				{item(
					<>
						<span>{t('proton.tool', 'Compatibility tool')}</span>
						<span>›</span>
					</>,
					true,
				)}
			</div>
		</Stage>
	);
}

/** The symbols beside the games in the library list; an unrated game keeps an empty slot, so the names line up */
export function LibraryDotsPreview({ settings }: PreviewProps): any {
	const { samples } = useSamples();
	return (
		<Stage off={!settings.libraryDots}>
			<div style={{ display: 'flex', flexDirection: 'column', gap: '4px', maxWidth: '320px' }}>
				{[samples[0], samples[1], samples[4], samples[5]].map((sample, i) => (
					<div key={i} style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '12px', color: '#dcdedf' }}>
						<TierSymbol tier={sample.tier} size={7} />
						<Art sample={sample} url={sample.icon} width="16px" height="16px" />
						<span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>{sample.name}</span>
					</div>
				))}
			</div>
		</Stage>
	);
}

/** The ProtonDB section in the library's filter panel, with Gold ticked */
export function LibraryFilterPreview({ settings }: PreviewProps): any {
	const options = [...['platinum', 'gold', 'silver', 'bronze', 'borked'].map(tier => tierCfg(tier).label), t('lf.unrated', 'No rating')];
	return (
		<Stage off={!settings.libraryFilter}>
			<div style={{ fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em', color: '#8b929a', marginBottom: '8px' }}>ProtonDB</div>
			<div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, max-content)', gap: '6px 22px', fontSize: '12px', color: '#dcdedf' }}>
				{options.map((label, i) => (
					<span key={label} style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
						<Checkbox checked={i === 1} />
						{label}
					</span>
				))}
			</div>
		</Stage>
	);
}

/** The dynamic collections, one per tier, each shown with a cover of the user's own game of that tier */
export function CollectionsPreview({ settings }: PreviewProps): any {
	const { samples } = useSamples();
	return (
		<Stage off={!settings.autoCollections}>
			<div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
				{samples.slice(0, 5).map(sample => (
					<div key={sample.tier} style={{ display: 'flex', flexDirection: 'column', gap: '4px', width: '104px' }}>
						<Art sample={sample} url={sample.cover} width="104px" height="58px" />
						<span style={{ fontSize: '10px', color: '#dcdedf', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
							{`ProtonDB: ${tierCfg(sample.tier).label}`}
						</span>
					</div>
				))}
			</div>
		</Stage>
	);
}

/** Big Picture covers with the tier's symbol on a dark disc in the top left corner */
export function CoversPreview({ settings }: PreviewProps): any {
	const { samples } = useSamples();
	return (
		<Stage off={!settings.coverDots} background="#0e141b">
			<div style={{ display: 'flex', gap: '8px' }}>
				{[samples[0], samples[1], samples[2], samples[4]].map(sample => (
					<span key={sample.tier} style={{ position: 'relative', display: 'inline-block' }}>
						<Art sample={sample} url={sample.cover} width="56px" height="84px" radius="3px" />
						<span
							style={{
								position: 'absolute',
								top: '5px',
								left: '5px',
								width: '16px',
								height: '16px',
								borderRadius: '50%',
								background: 'rgba(14,20,27,0.78)',
								boxShadow: '0 0 3px rgba(0,0,0,0.6)',
								display: 'flex',
								alignItems: 'center',
								justifyContent: 'center',
							}}
						>
							<TierSymbol tier={sample.tier} size={7} />
						</span>
					</span>
				))}
			</div>
		</Stage>
	);
}

const anticheat = (status: string, name: string): AnticheatPayload => ({ status, anticheats: [name], note: null, noteUrl: null, dateChanged: null });

/** The anticheat chip, for one anticheat that works under Proton and one that is blocked */
export function AnticheatPreview({ settings }: PreviewProps): any {
	return (
		<Stage off={!settings.anticheat} background={STORE_BG}>
			<div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
				<Built build={() => createAnticheatChip(anticheat('Supported', 'Easy Anti-Cheat'))} />
				<Built build={() => createAnticheatChip(anticheat('Denied', 'BattlEye'))} />
			</div>
		</Stage>
	);
}

/** The warning for a Gold rating over an anticheat that blocks multiplayer */
export function ConflictPreview({ settings }: PreviewProps): any {
	const { envelope } = useSamples();
	const blocked: Envelope = { ...envelope, protondb: { ...envelope.protondb!, tier: 'gold' }, anticheat: anticheat('Denied', 'BattlEye') };
	return (
		<Stage off={!settings.anticheat || !settings.conflictWarning} background={STORE_BG}>
			<Built build={() => {
				const message = conflictMessage(blocked);
				return message ? createConflictStrip(message) : null;
			}} style={{ display: 'block' }} />
		</Stage>
	);
}
