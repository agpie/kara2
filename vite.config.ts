import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

// The site is served from https://agpie.github.io/kara2/, so every asset
// path starts with /kara2/. The catalogue build writes the songbook into
// public/data/, which Vite copies into the site as-is.
export default defineConfig({
  base: '/kara2/',
  plugins: [svelte()],
  build: {
    target: 'es2022',
  },
});
