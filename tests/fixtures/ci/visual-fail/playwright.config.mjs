// The stand-in project's visual suite (shyden-labs/repo-template#333): one page, compared pixel for pixel
// against its baseline in the pinned Playwright image. Text-free shapes only, so no font can differ.
export default {
  testDir: 'tests',
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:4173' },
  expect: { toHaveScreenshot: { maxDiffPixels: 0 } },
  projects: [{ name: 'chromium', use: { browserName: 'chromium', viewport: { width: 320, height: 200 } } }],
  webServer: { command: 'node serve.mjs', url: 'http://127.0.0.1:4173', reuseExistingServer: false, timeout: 30_000 },
};
