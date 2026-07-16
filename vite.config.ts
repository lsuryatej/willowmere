import { defineConfig } from 'vite';

export default defineConfig({
  root: '.',
  server: {
    port: 5173,
    // src/server/** is Node-only server code; Vite watching it (and the ws
    // dev-server restart tsx does in response) used to trigger a full page
    // reload that kicked live tabs back to the lobby mid-session.
    watch: { ignored: ['**/src/server/**'] },
  },
  build: { outDir: 'dist', chunkSizeWarningLimit: 1200 },
});
