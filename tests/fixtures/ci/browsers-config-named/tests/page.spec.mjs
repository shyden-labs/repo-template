import process from 'node:process';
import { expect, test } from '@playwright/test';

test('the local page opens and shows its heading', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(process.env.EXPECTED_HEADING ?? 'Every browser opened this page');
});
