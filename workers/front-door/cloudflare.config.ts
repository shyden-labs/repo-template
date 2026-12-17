// The front door's Cloudflare config (shyden-labs/repo-template#312, moved to cf by
// shyden-labs/repo-template#359). A project copies it and replaces every example value: example.com with its
// domain, example with its product name, and example-nonprod with its non-prod account's workers.dev
// subdomain. It is deployed to the PRODUCTION account, through the `prod` environment alone, since it answers
// on the product's own domain.
import { bindings, defineConfig, triggers } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'example-front-door',
    compatibilityDate: '2026-12-01',
    entrypoint: 'front-door.ts',
    // The door is reached only on the product's own addresses, never on workers.dev or a preview address.
    workersDev: false,
    previewUrls: false,
    domains: ['dev.example.com', 'test.example.com'],
    triggers: [
      // Every pull request's preview, <n>-dev.example.com, over a proxied wildcard DNS record.
      triggers.fetch({
        pattern: '*-dev.example.com/*',
        zone: 'example.com',
      }),
    ],
    env: {
      PRODUCT: bindings.text('example'),
      DOMAIN: bindings.text('example.com'),
      NONPROD_SUBDOMAIN: bindings.text('example-nonprod'),
    },
  },
});
