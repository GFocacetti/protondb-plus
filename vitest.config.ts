import { defineConfig } from 'vitest/config';

// The tests expect English texts and number formats ("1,204") whatever the machine's language: the workers are
// separate processes that inherit this environment, and Node takes its locale (Intl, navigator.language) from it.
process.env.LANG = 'en_US.UTF-8';
process.env.LC_ALL = 'en_US.UTF-8';

export default defineConfig({
	test: {
		include: ['tests/**/*.test.ts'],
		environment: 'node',
		pool: 'forks',
	},
});
