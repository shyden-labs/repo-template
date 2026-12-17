// cf builds the front door with Vite and Cloudflare's plugin, which reads cloudflare.config.ts
// (shyden-labs/repo-template#359; the plugin's README).
import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [cloudflare()],
});
