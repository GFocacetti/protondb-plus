import { describe, expect, it } from 'vitest';
import { DEFAULT_FILTERS, isActive, matches, parseFilters, type Filters } from '../webview/search-filters';

const gold: Filters = { minTier: 'gold', hideUnrated: false, hideBrokenAnticheat: false };

describe('search filters', () => {
	it('shows everything when no filter is set', () => {
		expect(isActive(DEFAULT_FILTERS)).toBe(false);
		expect(matches({ native: false }, DEFAULT_FILTERS)).toBe(true);
	});

	it('keeps tiers at or above the minimum and hides the rest', () => {
		expect(matches({ native: false, tier: 'platinum' }, gold)).toBe(true);
		expect(matches({ native: false, tier: 'gold' }, gold)).toBe(true);
		expect(matches({ native: false, tier: 'silver' }, gold)).toBe(false);
		expect(matches({ native: false, tier: 'borked' }, gold)).toBe(false);
	});

	it('waits while the tier is unknown, and never hides a game ProtonDB could not answer for', () => {
		expect(matches({ native: false }, gold)).toBeUndefined();
		expect(matches({ native: false, tier: 'failed' }, gold)).toBe(true);
	});

	it('always keeps native Linux games', () => {
		expect(matches({ native: true, tier: 'borked' }, gold)).toBe(true);
		expect(matches({ native: true }, { ...gold, hideUnrated: true })).toBe(true);
	});

	it('hides unrated and pending games only when asked', () => {
		expect(matches({ native: false, tier: '' }, gold)).toBe(true);
		expect(matches({ native: false, tier: 'pending' }, { ...DEFAULT_FILTERS, hideUnrated: true })).toBe(false);
		expect(matches({ native: false, tier: '' }, { ...DEFAULT_FILTERS, hideUnrated: true })).toBe(false);
	});

	it('hides broken, denied and planned anticheat, even for native games', () => {
		const f = { ...DEFAULT_FILTERS, hideBrokenAnticheat: true };
		expect(matches({ native: false, tier: 'gold' }, f)).toBeUndefined();
		expect(matches({ native: true, anticheat: 'Denied' }, f)).toBe(false);
		expect(matches({ native: false, tier: 'gold', anticheat: 'Broken' }, f)).toBe(false);
		expect(matches({ native: false, tier: 'gold', anticheat: 'Supported' }, f)).toBe(true);
		expect(matches({ native: false, tier: 'gold', anticheat: null }, f)).toBe(true);
	});

	it('reads stored filters defensively', () => {
		expect(parseFilters(null)).toEqual(DEFAULT_FILTERS);
		expect(parseFilters({ minTier: 'mythic', hideUnrated: 'yes' })).toEqual(DEFAULT_FILTERS);
		expect(parseFilters({ minTier: 'silver', hideUnrated: true, hideBrokenAnticheat: true })).toEqual({
			minTier: 'silver',
			hideUnrated: true,
			hideBrokenAnticheat: true,
		});
	});
});
