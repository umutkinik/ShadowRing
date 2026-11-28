import { defineConfig } from 'vite';
// Modeller, sesler ve dokular web sürümüyle ortak (../web/public) — depoda iki kez tutulmaz.
// Oyun kendi deposuna taşınırken bu klasör kopyalanır.
export default defineConfig({
  base: './',
  publicDir: '../web/public',
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
});
