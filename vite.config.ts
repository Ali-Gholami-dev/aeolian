import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './', // relative base: works on Vercel, Netlify, GitHub Pages sub-paths, any static host
  build: { target: 'es2022', sourcemap: true },
  worker: { format: 'es' },
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
});
