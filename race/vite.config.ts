import { defineConfig } from 'vite';

// base './' : oyun, sitenin herhangi bir alt yolunda (ör. /race/) çalışabilsin.
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
