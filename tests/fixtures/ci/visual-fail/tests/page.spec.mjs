import { test, expect } from '@playwright/test';

test('the page matches its baseline', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveScreenshot('page.png');
});
