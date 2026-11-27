/** The rules of the library's ProtonDB filter, apart from Steam so they can be tested */

/** The boxes of the ProtonDB section, in order; 'unrated' is a game ProtonDB has no rating for */
export const FILTER_OPTIONS = ['platinum', 'gold', 'silver', 'bronze', 'borked', 'pending', 'unrated'] as const;

export const isFilterOption = (value: unknown): value is string =>
	typeof value === 'string' && (FILTER_OPTIONS as readonly string[]).includes(value);

/** The filter key of a game's tier ('unrated' when ProtonDB has none), or undefined while it is not known */
export function tierKey(tier: string | undefined): string | undefined {
	if (tier === undefined) return undefined;
	const key = tier.toLowerCase();
	return key === '' ? 'unrated' : key;
}

/** Whether a game with this tier passes the selection (an empty selection lets everything through) */
export function passesSelection(selection: readonly unknown[] | undefined, tier: string | undefined): boolean {
	if (!selection || selection.length === 0) return true;
	const key = tierKey(tier);
	return key !== undefined && selection.includes(key);
}
