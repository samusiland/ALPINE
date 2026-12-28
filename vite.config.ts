import { defineConfig } from 'vite';

// The address the game is published at, for the picture and text shown
// when its link is posted (those need a full address). Netlify gives its
// own (URL), GitHub's publishing gives the repository; or set SITE_URL.
const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {};
const [owner, repo] = (env.GITHUB_REPOSITORY ?? 'samusiland/ALPINE').split('/');
const site = (env.SITE_URL ?? env.URL ?? `https://${owner.toLowerCase()}.github.io/${repo}`).replace(/\/+$/, '');

export default defineConfig({
    plugins: [{
        name: 'site-address',
        transformIndexHtml: html => html.replaceAll('__SITE__', site)
    }]
});
