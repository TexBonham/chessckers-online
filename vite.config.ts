import { defineConfig } from 'vite';

export default defineConfig({
  base: '/chessckers-online/',
  // Module workers, so the bot worker can load the trained bot's code and runtime only when it is picked.
  worker: { format: 'es' },
});
