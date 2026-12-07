import fs from 'fs';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { resetLanguage, t } from '../shared/i18n';
import { STRINGS } from '../shared/i18n-strings';
import { ANTICHEAT_CONFIG, TIER_CONFIG } from '../shared/vocabulary';

/** Every t('key', 'fallback') written in the sources, with its English fallback */
function literalKeys(): Map<string, string> {
	const found = new Map<string, string>();
	const walk = (dir: string): void => {
		for (const name of fs.readdirSync(dir)) {
			const file = path.join(dir, name);
			if (fs.statSync(file).isDirectory()) walk(file);
			else if (/\.tsx?$/.test(name)) {
				const source = fs.readFileSync(file, 'utf8');
				for (const m of source.matchAll(/\bt\(\s*'([\w.]+)'\s*(?:,\s*(['"])((?:\\.|(?!\2)[\s\S])*?)\2)?/g)) {
					if (!found.has(m[1]) || m[3] !== undefined) found.set(m[1], (m[3] ?? '').replace(/\\'/g, "'"));
				}
				// the settings rows: row('storePages', 'set.store', 'Compatibility panel', 'On a game...'[, { ... }])
				for (const m of source.matchAll(/\brow\(\s*'\w+',\s*'(set\.\w+)',\s*(['"])(.*?)\2,\s*(['"])(.*?)\4\s*[,)]/g)) {
					found.set(m[1], m[3]);
					found.set(`${m[1]}.desc`, m[5]);
				}
			}
		}
	};
	['frontend', 'webview', 'shared'].forEach(walk);
	return found;
}

/** The keys built at run time from the vocabulary */
function dynamicKeys(): string[] {
	return [
		...Object.keys(TIER_CONFIG).map(tier => `tierdesc.${tier}`),
		...Object.keys(ANTICHEAT_CONFIG).map(status => `ac.${status}`),
		// ProtonDB's own confidence values
		...['strong', 'good', 'moderate', 'low', 'inadequate'].map(level => `confidence.${level}`),
	];
}

const placeholders = (text: string): string => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',');
const PLURAL = /\.(zero|one|two|few|many)$/;

const keys = literalKeys();
const expected = [...new Set([...keys.keys(), ...dynamicKeys()])].filter(key => !key.startsWith('tier.') || key === 'tier.unknown');
const languages = Object.keys(STRINGS).filter(name => name !== 'english');

function useLanguage(name: string): void {
	(globalThis as any).window = { LocalizationManager: { GetPreferredLocales: () => [name] } };
	resetLanguage();
}

afterEach(() => {
	delete (globalThis as any).window;
	resetLanguage();
});

describe('translations', () => {
	it('cover the 21 languages besides English', () => {
		expect(languages).toHaveLength(21);
	});

	it.each(languages)('%s has every text the plugin shows, and nothing else', name => {
		const strings = STRINGS[name];
		expect(expected.filter(key => !strings[key])).toEqual([]);
		const known = new Set(expected);
		expect(Object.keys(strings).filter(key => !known.has(key.replace(PLURAL, '')))).toEqual([]);
	});

	it.each(languages)('%s keeps the placeholders of the English text', name => {
		const wrong = Object.entries(STRINGS[name])
			.filter(([key, text]) => placeholders(text) !== placeholders(keys.get(key.replace(PLURAL, '')) ?? ''))
			.map(([key]) => key);
		expect(wrong).toEqual([]);
	});
});

describe('t()', () => {
	it('picks the language and fills the placeholders', () => {
		useLanguage('italian');
		expect(t('proton.openPrefix', 'Open Proton prefix')).toBe('Apri prefisso Proton');
		expect(t('filter.orBetter', '{tier} or better', { tier: 'Gold' })).toBe('Gold o migliore');
	});

	it('uses the singular for one and the general form otherwise', () => {
		useLanguage('italian');
		expect(t('time.days', '{n}d ago', { n: 1 })).toBe('1 giorno fa');
		expect(t('time.days', '{n}d ago', { n: 3 })).toBe('3 giorni fa');
		useLanguage('english');
		expect(t('stat.reports', '{n} reports', { n: '1' })).toBe('1 report');
		expect(t('stat.reports', '{n} reports', { n: '1,204' })).toBe('1,204 reports');
	});

	it("follows the language's own plural rules", () => {
		useLanguage('polish');
		expect(t('stat.reports', '{n} reports', { n: 1 })).toBe('1 raport');
		expect(t('stat.reports', '{n} reports', { n: 3 })).toBe('3 raporty');
		expect(t('stat.reports', '{n} reports', { n: 5 })).toBe('5 raportów');
		expect(t('stat.reports', '{n} reports', { n: 22 })).toBe('22 raporty');
		useLanguage('russian');
		expect(t('time.years', '{n}yr ago', { n: 21 })).toBe('21 год назад');
	});

	it('falls back to English for a language it does not know', () => {
		useLanguage('klingon');
		expect(t('proton.tool', 'Compatibility tool')).toBe('Compatibility tool');
	});
});
