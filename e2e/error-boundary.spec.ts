import { alpha, alphaReport, noPlaza } from './fixtures.ts';
import { mockGitHub, seedSettings, settled } from './github.ts';
import { expect, test } from './test.ts';

test.describe('오류 경계', () => {
  test('대화상자 렌더링 오류 시 모달 안에 오류 안내를 표시하고 다시 시도와 닫기가 동작한다', async ({
    page,
  }) => {
    await mockGitHub(page);
    await page.route('**/api/github?**', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (
        params.get('repo') === alpha &&
        !params.has('heritage') &&
        !params.has('summary') &&
        !params.has('activity')
      ) {
        const broken = structuredClone(alphaReport) as unknown as {
          quests: Array<Record<string, unknown>>;
        };
        broken.quests[0].runs = null;
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify(broken),
        });
        return;
      }
      await route.fallback();
    });

    await seedSettings(page, [alpha]);
    await page.goto('/');
    await settled(page);

    const kingdom = page.getByRole('region', { name: 'alpha' });
    await kingdom.locator('.monster-marker').first().click();

    const errorDialog = page.getByRole('dialog', { name: '화면 오류' });
    await expect(errorDialog).toBeVisible();
    await expect(errorDialog).toBeInViewport();
    await expect(
      errorDialog.getByText('화면을 표시하는 중 오류가 발생했습니다.'),
    ).toBeVisible();

    await errorDialog.getByRole('button', { name: '다시 시도' }).click();
    await expect(errorDialog).toBeVisible();

    await errorDialog
      .locator('.error-boundary-actions')
      .getByRole('button', { name: '닫기' })
      .click();
    await expect(errorDialog).toBeHidden();

    await kingdom.locator('.monster-marker').nth(1).click();
    await expect(page.getByRole('dialog', { name: '이슈 #2' })).toBeVisible();
  });

  test('왕국 카드 렌더링 오류 시 왕국 이름을 표시하고 새 스냅샷으로 자동 복구한다', async ({
    page,
  }) => {
    let brokenAlpha = true;
    await mockGitHub(page);
    await page.route('**/api/github?**', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (
        params.get('repo') === alpha &&
        !params.has('heritage') &&
        !params.has('summary') &&
        !params.has('activity')
      ) {
        if (brokenAlpha) {
          const broken = structuredClone(alphaReport) as unknown as {
            forges: Array<Record<string, unknown>>;
          };
          broken.forges[0].issues = {};
          await route.fulfill({
            status: 200,
            contentType: 'application/json; charset=utf-8',
            body: JSON.stringify(broken),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({
            ...alphaReport,
            updatedAt: '2026-11-22T04:00:00Z',
          }),
        });
        return;
      }
      await route.fallback();
    });

    await seedSettings(page, [alpha, noPlaza]);
    await page.goto('/');
    await settled(page);

    const fallback = page.locator('.error-boundary-fallback');
    await expect(fallback).toBeVisible();
    await expect(fallback).toContainText(alpha);
    await expect(
      fallback.getByRole('button', { name: '다시 시도' }),
    ).toBeVisible();

    const healthy = page.getByRole('region', { name: 'noplaza' });
    await expect(healthy.locator('.facility-marker')).toHaveCount(1);

    brokenAlpha = false;
    await page.getByRole('button', { name: '새로 고침' }).click();
    await settled(page);

    await expect(fallback).toHaveCount(0);
    const recovered = page.getByRole('region', { name: 'alpha' });
    await expect(recovered).toBeVisible();
    await expect(recovered.locator('.facility-marker')).toHaveCount(3);
  });

  test('Error가 아닌 falsy 값(null)이 throw되어도 오류 경계가 포착해 격리한다', async ({
    page,
  }) => {
    const sentinelDate = '2026-01-01T00:00:00.000Z';
    await page.addInitScript((targetDate) => {
      const originalParse = Date.parse;
      Date.parse = (value: string) => {
        if (value === targetDate) throw null;
        return originalParse(value);
      };
    }, sentinelDate);

    await mockGitHub(page);
    await page.route('**/api/github?**', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (
        params.get('repo') === alpha &&
        !params.has('heritage') &&
        !params.has('summary') &&
        !params.has('activity')
      ) {
        const broken = structuredClone(alphaReport) as unknown as {
          quests: Array<{ runs: Array<Record<string, unknown>> }>;
        };
        broken.quests[0].runs = [
          {
            title: 'broken run',
            url: 'https://github.com/han41858/alpha/actions/runs/1',
            status: '실행 중',
            startedAt: sentinelDate,
          },
        ];
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify(broken),
        });
        return;
      }
      await route.fallback();
    });

    await seedSettings(page, [alpha]);
    await page.goto('/');
    await settled(page);

    const kingdom = page.getByRole('region', { name: 'alpha' });
    await kingdom.locator('.monster-marker').first().click();

    const errorDialog = page.getByRole('dialog', { name: '화면 오류' });
    await expect(errorDialog).toBeVisible();
    await expect(errorDialog).toBeInViewport();
    await errorDialog
      .locator('.error-boundary-actions')
      .getByRole('button', { name: '닫기' })
      .click();
    await expect(errorDialog).toBeHidden();
    await expect(kingdom).toBeVisible();
  });
});
