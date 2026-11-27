/**
 * The plugin's texts per Steam language, one file each in ./i18n. English is filled in from the fallbacks written in
 * the code (so it is never out of step with them); here it only holds its singulars. The other languages translate
 * the same keys, with their plural forms as `<key>.one`, `<key>.few`... where the language needs them.
 */
import brazilian from './i18n/brazilian';
import bulgarian from './i18n/bulgarian';
import danish from './i18n/danish';
import dutch from './i18n/dutch';
import french from './i18n/french';
import german from './i18n/german';
import hungarian from './i18n/hungarian';
import indonesian from './i18n/indonesian';
import italian from './i18n/italian';
import japanese from './i18n/japanese';
import koreana from './i18n/koreana';
import latam from './i18n/latam';
import polish from './i18n/polish';
import russian from './i18n/russian';
import schinese from './i18n/schinese';
import spanish from './i18n/spanish';
import swedish from './i18n/swedish';
import tchinese from './i18n/tchinese';
import turkish from './i18n/turkish';
import ukrainian from './i18n/ukrainian';
import vietnamese from './i18n/vietnamese';

export const STRINGS: Record<string, Record<string, string>> = {
	english: {
		'set.cache.indexed.one': '{n} game indexed for anticheat',
		'set.cache.stored.one': '{n} rating stored',
		'stat.reports.one': '{n} report',
	},
	brazilian,
	bulgarian,
	danish,
	dutch,
	french,
	german,
	hungarian,
	indonesian,
	italian,
	japanese,
	koreana,
	latam,
	polish,
	russian,
	schinese,
	spanish,
	swedish,
	tchinese,
	turkish,
	ukrainian,
	vietnamese,
};
