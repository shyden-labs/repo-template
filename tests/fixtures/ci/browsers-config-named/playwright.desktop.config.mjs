// The stand-in suite under another name than playwright.config.*, as a project may keep it (shyden-labs/repo-template#467):
// browsers.yml must run it when the call names its browsers.
export default {
  testDir: 'tests',
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:4173' },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'chrome', use: { browserName: 'chromium', channel: 'chrome' } },
    { name: 'firefox', use: { browserName: 'firefox' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
    { name: 'msedge', use: { browserName: 'chromium', channel: 'msedge' } },
  ],
  webServer: { command: 'node serve.mjs', url: 'http://127.0.0.1:4173', reuseExistingServer: false, timeout: 30_000 },
};
