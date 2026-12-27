import cloudflareAdapter from '@sveltejs/adapter-cloudflare';
import nodeAdapter from '@sveltejs/adapter-node';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

const useNodeAdapter = process.env.SVELTEKIT_ADAPTER === 'node';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	// ផ្នែកសំខាន់៖ បន្ទាត់នេះប្រាប់ Svelte ឱ្យស្គាល់ TypeScript (<script lang="ts">)
	preprocess: vitePreprocess(),

	kit: {
		adapter: useNodeAdapter
			? nodeAdapter({ out: 'build' })
			: cloudflareAdapter({
				routes: {
					include: ['/*'],
					exclude: ['<all>']
				}
			}),
		csrf: {
			trustedOrigins: ['*']
		}
	}
};

export default config;
