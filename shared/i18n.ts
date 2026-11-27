/**
 * Every text the plugin shows, in Steam's 22 languages (the same set as Redline). English is the reference and
 * the fallback; the other languages live in ./i18n-strings.ts.
 *
 * The language is Steam's own: in the client UI from its LocalizationManager, on store and community pages from
 * the page's <html lang>, then the browser's.
 */
import { STRINGS } from './i18n-strings';

/** Steam's language names and the BCP 47 prefixes that map to them, most specific first */
const LANGUAGE_CODES: Array<[string, string]> = [
	['zh-tw', 'tchinese'], ['zh-hk', 'tchinese'], ['zh-hant', 'tchinese'], ['zh', 'schinese'],
	['pt-br', 'brazilian'], ['pt', 'brazilian'], ['es-419', 'latam'], ['es-mx', 'latam'], ['es', 'spanish'],
	['it', 'italian'], ['de', 'german'], ['fr', 'french'], ['nl', 'dutch'], ['pl', 'polish'], ['ru', 'russian'],
	['uk', 'ukrainian'], ['bg', 'bulgarian'], ['sv', 'swedish'], ['da', 'danish'], ['hu', 'hungarian'],
	['tr', 'turkish'], ['id', 'indonesian'], ['vi', 'vietnamese'], ['ja', 'japanese'], ['ko', 'koreana'], ['en', 'english'],
];

function steamLanguage(): string {
	const w = typeof window !== 'undefined' ? (window as any) : {};
	const candidates: unknown[] = [
		w.LocalizationManager?.GetPreferredLocales?.()?.[0],
		w.LocalizationManager?.m_rgLocalesToUse?.[0],
		typeof document !== 'undefined' ? document.documentElement?.lang : undefined,
		typeof navigator !== 'undefined' ? navigator.language : undefined,
	];
	for (const raw of candidates) {
		if (typeof raw !== 'string' || !raw) continue;
		const value = raw.toLowerCase();
		if (STRINGS[value]) return value; // already a Steam name ("italian")
		const found = LANGUAGE_CODES.find(([code]) => value === code || value.startsWith(code + '-') || value.startsWith(code + '_'));
		if (found) return found[1];
	}
	return 'english';
}

let cached: string | null = null;

export function language(): string {
	return (cached ??= steamLanguage());
}

/** For tests: forget the detected language */
export function resetLanguage(): void {
	cached = null;
}

/** The plural category of n in a Steam language ("one", "few", "many", "other"...), from the browser's rules */
function pluralOf(lang: string, n: string | number): string | null {
	const value = typeof n === 'number' ? n : Number(String(n).replace(/[^\d]/g, ''));
	if (!Number.isFinite(value) || String(n).trim() === '') return null;
	const code = LANGUAGE_CODES.find(([, name]) => name === lang)?.[0] ?? 'en';
	try {
		return new Intl.PluralRules(code).select(value);
	} catch {
		return null;
	}
}

/**
 * The text for key in Steam's language, else English, else fallback. `{name}` placeholders are filled from vars.
 * With a count in vars.n, the language's plural form `<key>.<category>` (`.one`, `.few`, `.many`, as the
 * language's rules call them) wins over `<key>`, which holds the general form.
 */
export function t(key: string, fallback?: string, vars?: Record<string, string | number>): string {
	const name = language();
	const lang = STRINGS[name];
	const category = vars && vars.n !== undefined ? pluralOf(name, vars.n) : null;
	const plural = category ? `${key}.${category}` : null;
	const text = (plural && lang?.[plural]) ?? lang?.[key] ?? STRINGS.english[key] ?? fallback ?? key;
	if (!vars) return text;
	return text.replace(/\{(\w+)\}/g, (match, name) => (name in vars ? String(vars[name]) : match));
}
