import { describe, expect, it } from 'vitest';
import { FILTER_OPTIONS, isFilterOption, passesSelection, tierKey } from '../shared/tier-filter';

describe('library ProtonDB filter', () => {
	it('lets everything through when no box is ticked', () => {
		expect(passesSelection([], 'borked')).toBe(true);
		expect(passesSelection(undefined, undefined)).toBe(true);
	});

	it('keeps only the ticked tiers, in any combination', () => {
		expect(passesSelection(['platinum', 'gold'], 'Gold')).toBe(true);
		expect(passesSelection(['platinum', 'gold'], 'silver')).toBe(false);
		expect(passesSelection(['borked'], 'borked')).toBe(true);
	});

	it('calls a game without a ProtonDB rating unrated, and leaves out games not known yet', () => {
		expect(tierKey('')).toBe('unrated');
		expect(passesSelection(['unrated'], '')).toBe(true);
		expect(passesSelection(['unrated'], undefined)).toBe(false);
		expect(passesSelection(['gold'], undefined)).toBe(false);
	});

	it('accepts only its own options from stored data', () => {
		expect(FILTER_OPTIONS).toContain('pending');
		expect(isFilterOption('gold')).toBe(true);
		expect(isFilterOption('mythic')).toBe(false);
		expect(isFilterOption(3)).toBe(false);
	});
});
