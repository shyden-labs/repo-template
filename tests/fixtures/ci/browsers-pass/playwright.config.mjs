// The stand-in project's real-browser suite (shyden-labs/repo-template#379): one page on a local server, opened
// in Chromium, Firefox and WebKit from Playwright's cache and in branded Chrome and Edge installed by browsers.yml.
export default {
  testDir: 'tests',
  forbidOnly: true,
  retries: 0,
  // Stops its own run 2 minutes inside browsers.yml's 17-minute step, so its reports are kept
  // (shyden-labs/repo-template#500).
  globalTimeout: 15 * 60 * 1000,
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
