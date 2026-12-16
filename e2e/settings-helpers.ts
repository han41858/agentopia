import type { Page } from '@playwright/test';

export async function openKingdomOrder(
  page: Page,
  action: 'click' | 'tap' = 'click',
) {
  await page.getByRole('button', { name: '저장소 관리' })[action]();
  await page.getByRole('tab', { name: '순서 조정' })[action]();
}
