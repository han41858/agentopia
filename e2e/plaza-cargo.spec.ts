import type { Report } from '../server/model.ts';
import { alpha, alphaReport, noPlaza } from './fixtures.ts';
import { mockGitHub, seedSettings, settled } from './github.ts';
import { expect, test } from './test.ts';
import type { Locator, Page } from '@playwright/test';

const heads: [string, string] = ['a'.repeat(40), 'b'.repeat(40)];

function backlog(commits: number): Report['plazaBacklog'] {
  return { palace: 'main', plaza: 'dev', commits, revisions: heads };
}

/** alpha 왕국의 갱신 응답만 `next()`가 주는 보고서로 바꿉니다. */
async function serveAlpha(
  page: Page,
  next: () => Partial<Report>,
  failure?: () => 'list' | 'backlog' | undefined,
) {
  const queries: URLSearchParams[] = [];
  await mockGitHub(page);
  await page.route('**/api/github?**', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const report =
      params.get('repo') === alpha &&
      !['owner', 'heritage', 'summary', 'activity', 'repository'].some((key) =>
        params.has(key),
      );
    if (!report) {
      await route.fallback();
      return;
    }
    queries.push(params);
    const failed = failure?.();
    await route.fulfill({
      ...(failed ? { headers: { 'X-Agentopia-Refresh-Failure': failed } } : {}),
      json: { ...alphaReport, ...next() },
    });
  });
  return queries;
}

/** 응답할 커밋 수를 바꾼 뒤 `show()`로 화면을 다시 불러옵니다. */
async function open(page: Page, mode: 'world' | 'simple', width = 1280) {
  await page.setViewportSize({ width, height: 900 });
  let reply: Partial<Report> = {};
  await serveAlpha(page, () => reply);
  await seedSettings(page, [alpha, noPlaza], mode);
  await page.goto('/');
  const kingdom = page.getByRole('region', { name: 'alpha', exact: true });
  return {
    kingdom,
    async show(commits?: number) {
      reply = commits === undefined ? {} : { plazaBacklog: backlog(commits) };
      await page.reload();
      await settled(page);
      await expect(kingdom.locator('[data-road-role="plaza"]')).toBeVisible();
    },
  };
}

function rect(locator: Locator) {
  return locator.evaluate((node) => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return { x, y, width, height };
  });
}

type Box = Awaited<ReturnType<typeof rect>>;

function overlaps(a: Box, b: Box) {
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

/** 짐이 없을 때와 비교할 왕국 배치. */
async function frame(kingdom: Locator) {
  return {
    area: await rect(kingdom.locator('.kingdom-area')),
    plaza: await rect(kingdom.locator('[data-road-role="plaza"]')),
    roads: await rect(kingdom.locator('.branch-roads')),
  };
}

test.describe('광장의 미반영 커밋 짐', () => {
  for (const mode of ['world', 'simple'] as const) {
    test(`${mode} 모드에서 커밋 수 구간별 짐을 광장 오른쪽 아래에 놓고 배치를 바꾸지 않는다`, async ({
      page,
    }) => {
      const { kingdom, show } = await open(page, mode);
      await show(0);
      const empty = await frame(kingdom);
      await expect(page.locator('.plaza-cargo')).toHaveCount(0);

      for (const [commits, stage, width] of [
        [1, 1, 20],
        [4, 1, 20],
        [5, 2, 28],
        [9, 2, 28],
        [10, 3, 36],
        [250, 3, 36],
      ] as const) {
        await show(commits);
        const cargo = kingdom.locator('.plaza-cargo');
        await expect(cargo).toHaveCount(1);
        await expect(cargo).toHaveAttribute(
          'data-sprite',
          `plazaCargo${stage}`,
        );
        // 장식이므로 이름과 조작 영역이 없고 숫자도 표시하지 않습니다.
        await expect(cargo).toHaveAttribute('alt', '');
        await expect(cargo).toHaveCSS('pointer-events', 'none');
        await expect(kingdom.locator('.branch-plaza')).toHaveText('');
        // 간단 모드는 도형 기호, RPG 모드는 나무 상자 그림을 씁니다.
        const symbol = /^data:image\/svg\+xml,.*fill%3D%22%23294455/;
        if (mode === 'simple')
          await expect(cargo).toHaveAttribute('src', symbol);
        else await expect(cargo).not.toHaveAttribute('src', symbol);

        expect(await frame(kingdom)).toEqual(empty);
        const box = await rect(cargo);
        expect(box.width).toBeCloseTo(width, 1);
        expect(box.height).toBeCloseTo(36, 1);
        const plaza = await rect(
          kingdom.locator('[data-road-role="plaza"] img'),
        );
        expect(box.x).toBeGreaterThan(plaza.x + plaza.width / 2);
        expect(box.y + box.height).toBeLessThanOrEqual(plaza.y + plaza.height);
        const area = await rect(kingdom.locator('.kingdom-area'));
        expect(box.x + box.width).toBeLessThanOrEqual(area.x + area.width);
        for (const other of await kingdom
          .locator(
            '.branch-junction, .branch-road-more, .facility-marker, .monster-marker, .kingdom, .heritage-slot',
          )
          .all())
          expect(overlaps(box, await rect(other))).toBe(false);
      }
    });
  }

  for (const width of [411, 320]) {
    for (const mode of ['world', 'simple'] as const) {
      test(`${width}px ${mode} 모드에서도 큰 짐이 성벽 안에 있고 분기점과 시설을 가리지 않는다`, async ({
        page,
      }) => {
        const { kingdom, show } = await open(page, mode, width);
        await show(0);
        const empty = await frame(kingdom);
        await show(12);
        const cargo = kingdom.locator('.plaza-cargo');
        await expect(cargo).toHaveAttribute('data-sprite', 'plazaCargo3');
        expect(await frame(kingdom)).toEqual(empty);
        const box = await rect(cargo);
        const area = await rect(kingdom.locator('.kingdom-area'));
        expect(box.x + box.width).toBeLessThanOrEqual(area.x + area.width);
        for (const other of await kingdom
          .locator('.branch-junction, .branch-road-more, .facility-marker')
          .all())
          expect(overlaps(box, await rect(other))).toBe(false);
      });
    }
  }

  test('대상이 아니거나 비교 결과가 없는 왕국에는 짐을 놓지 않는다', async ({
    page,
  }) => {
    const { kingdom, show } = await open(page, 'world');
    await show();
    await expect(page.locator('[data-road-role="plaza"]')).toHaveCount(2);
    await expect(page.locator('.plaza-cargo')).toHaveCount(0);
    await kingdom.locator('[data-road-role="plaza"]').click();
    const dialog = page.getByRole('dialog', { name: '개발 광장' });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.plaza-backlog')).toHaveCount(0);
  });

  test('광장 상세에 정확한 커밋 수와 비교한 브랜치를 보여 준다', async ({
    page,
  }) => {
    const { kingdom, show } = await open(page, 'world');
    await show(1234);
    await kingdom.locator('[data-road-role="plaza"]').click();
    const dialog = page.getByRole('dialog', { name: '개발 광장' });
    await expect(dialog.locator('.plaza-backlog')).toHaveText(
      'main에 반영되지 않은 dev 커밋 1,234개',
    );

    await show(0);
    await kingdom.locator('[data-road-role="plaza"]').click();
    await expect(
      page.getByRole('dialog', { name: '개발 광장' }).locator('.plaza-backlog'),
    ).toHaveText('dev의 커밋이 모두 main에 반영되었습니다.');
  });

  test('비교에 실패한 갱신에서는 마지막 짐을 유지하고 0으로 바꾸지 않는다', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    let reply: Partial<Report> = { plazaBacklog: backlog(7) };
    const queries = await serveAlpha(page, () => reply);
    await seedSettings(page, [alpha], 'world');
    await page.goto('/');
    await settled(page);
    const cargo = page.locator('.plaza-cargo');
    await expect(cargo).toHaveAttribute('data-sprite', 'plazaCargo2');
    expect(queries.at(-1)?.get('branches')).toBe('1');
    expect(queries.at(-1)?.has('backlog')).toBe(false);

    async function refresh() {
      const sent = queries.length;
      await page.locator('.refresh-button').click();
      await expect.poll(() => queries.length).toBeGreaterThan(sent);
      await settled(page);
    }

    // 비교 실패: 브랜치 목록은 왔지만 커밋 수는 없습니다.
    reply = { warnings: ['미반영 커밋'] };
    await refresh();
    // 서버가 같은 HEAD의 비교를 건너뛸 수 있게 마지막 결과를 보냅니다.
    expect(queries.at(-1)?.get('backlog')).toBe([...heads, 7].join(','));
    await expect(cargo).toHaveAttribute('data-sprite', 'plazaCargo2');

    reply = { plazaBacklog: backlog(0) };
    await refresh();
    await expect(cargo).toHaveCount(0);

    reply = { plazaBacklog: backlog(11) };
    await refresh();
    await expect(cargo).toHaveAttribute('data-sprite', 'plazaCargo3');

    // 광장이 더는 dev가 아니면 서버가 값을 보내지 않고 짐도 사라집니다.
    reply = {
      branchInventory: {
        defaultBranch: 'main',
        names: ['dev', 'main'],
        partial: false,
      },
    };
    await refresh();
    await expect(cargo).toHaveCount(0);
  });

  /** 시계를 멈춘 채 열고, 브랜치를 읽지 않는 갱신에는 실제 서버처럼 브랜치 정보를 뺍니다. */
  async function openTimed(
    page: Page,
    next: () => Partial<Report>,
    failure?: () => 'list' | 'backlog' | undefined,
  ) {
    const time = new Date('2026-11-22T03:00:00Z');
    await page.clock.install({ time });
    await page.clock.pauseAt(new Date(time.getTime() + 1_000));
    await page.setViewportSize({ width: 1280, height: 900 });
    const queries = await serveAlpha(page, next, failure);
    await page.route('**/api/github?**', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (
        params.get('repo') !== alpha ||
        params.get('measure') !== 'refresh' ||
        params.has('branches') ||
        failure?.()
      )
        return route.fallback();
      queries.push(params);
      const { branchInventory, plazaBacklog, ...rest } = alphaReport;
      (void branchInventory, plazaBacklog);
      await route.fulfill({ json: rest });
    });
    await seedSettings(page, [alpha], 'world');
    await page.goto('/');
    await settled(page);
    /** 다음 자동 갱신 한 번이 끝날 때까지 시간을 보냅니다. */
    async function auto() {
      const sent = queries.length;
      for (let step = 0; step < 20 && queries.length === sent; step++)
        await page.clock.fastForward(15_000);
      expect(queries.length).toBe(sent + 1);
      await settled(page);
      return queries.at(-1)!;
    }
    return { queries, auto };
  }

  test('브랜치를 읽지 않는 갱신 뒤에도 같은 HEAD의 마지막 비교를 서버에 알린다', async ({
    page,
  }) => {
    const { queries, auto } = await openTimed(page, () => ({
      plazaBacklog: backlog(7),
    }));
    const cargo = page.locator('.plaza-cargo');
    await expect(cargo).toHaveAttribute('data-sprite', 'plazaCargo2');
    expect(queries[0].get('branches')).toBe('1');
    expect(queries[0].has('backlog')).toBe(false);

    const plain = await auto();
    expect(plain.has('branches')).toBe(false);
    expect(plain.has('backlog')).toBe(false);
    await expect(cargo).toHaveAttribute('data-sprite', 'plazaCargo2');

    let checked = await auto();
    while (!checked.has('branches')) checked = await auto();
    expect(checked.get('backlog')).toBe([...heads, 7].join(','));
    await expect(cargo).toHaveAttribute('data-sprite', 'plazaCargo2');
  });

  test('0개 확인 뒤 비교에 실패하면 광장 상세에 마지막 확인값임을 알린다', async ({
    page,
  }) => {
    let reply: Partial<Report> = { plazaBacklog: backlog(0) };
    const { queries, auto } = await openTimed(page, () => reply);
    const plaza = page
      .getByRole('region', { name: 'alpha', exact: true })
      .locator('[data-road-role="plaza"]');
    const note = page
      .getByRole('dialog', { name: '개발 광장' })
      .locator('.plaza-backlog');
    const synced = 'dev의 커밋이 모두 main에 반영되었습니다.';
    const stale = `${synced} 최근 확인에 실패해 마지막으로 확인한 값을 표시합니다.`;
    await plaza.click();
    await expect(note).toHaveText(synced);

    reply = { warnings: ['미반영 커밋'] };
    let checked = await auto();
    while (!checked.has('branches')) checked = await auto();
    await expect(note).toHaveText(stale);
    await expect(page.locator('.plaza-cargo')).toHaveCount(0);

    // 브랜치를 읽지 않는 다음 갱신도 확인 불가 상태를 지우지 않습니다.
    const plain = await auto();
    expect(plain.has('branches')).toBe(false);
    await expect(note).toHaveText(stale);

    reply = { plazaBacklog: backlog(0) };
    checked = await auto();
    while (!checked.has('branches')) checked = await auto();
    await expect(note).toHaveText(synced);
    expect(queries.length).toBeGreaterThan(3);
  });

  test('브랜치 목록 조회에 실패해도 광장 상세에 마지막 확인값임을 알린다', async ({
    page,
  }) => {
    let reply: Partial<Report> = { plazaBacklog: backlog(0) };
    const { auto } = await openTimed(page, () => reply);
    const note = page
      .getByRole('dialog', { name: '개발 광장' })
      .locator('.plaza-backlog');
    const synced = 'dev의 커밋이 모두 main에 반영되었습니다.';
    const stale = `${synced} 최근 확인에 실패해 마지막으로 확인한 값을 표시합니다.`;
    await page
      .getByRole('region', { name: 'alpha', exact: true })
      .locator('[data-road-role="plaza"]')
      .click();

    // 브랜치를 읽지 않는 정상 갱신은 확인된 값을 그대로 둡니다.
    const first = await auto();
    expect(first.has('branches')).toBe(false);
    await expect(note).toHaveText(synced);

    // 서버는 브랜치 목록을 읽지 못하면 목록 없이 경고만 보냅니다.
    reply = { branchInventory: undefined, warnings: ['브랜치 목록'] };
    let checked = await auto();
    while (!checked.has('branches')) checked = await auto();
    await expect(note).toHaveText(stale);

    const plain = await auto();
    expect(plain.has('branches')).toBe(false);
    await expect(note).toHaveText(stale);

    reply = { plazaBacklog: backlog(0) };
    checked = await auto();
    while (!checked.has('branches')) checked = await auto();
    await expect(note).toHaveText(synced);
  });

  for (const kind of ['list', 'backlog'] as const) {
    test(`앞당긴 브랜치 조회의 ${kind} 실패는 다음 회차에 재시도한다`, async ({
      page,
    }) => {
      let failed = false;
      const { auto } = await openTimed(
        page,
        () =>
          failed
            ? {
                branchInventory:
                  kind === 'list' ? undefined : alphaReport.branchInventory,
                warnings: [kind === 'list' ? '브랜치 목록' : '미반영 커밋'],
              }
            : { plazaBacklog: backlog(7) },
        () => (failed ? kind : undefined),
      );
      const cargo = page.locator('.plaza-cargo');
      await expect(cargo).toHaveAttribute('data-sprite', 'plazaCargo2');
      await page.locator('[data-road-role="plaza"]').click();
      const note = page
        .getByRole('dialog', { name: '개발 광장' })
        .locator('.plaza-backlog');

      failed = true;
      expect((await auto()).has('branches')).toBe(false);
      await expect(note).toContainText('마지막으로 확인한 값');
      await expect(cargo).toHaveAttribute('data-sprite', 'plazaCargo2');
      expect((await auto()).get('branchRetry')).toBe(kind);
      await expect(note).toContainText('마지막으로 확인한 값');

      failed = false;
      const retry = await auto();
      expect(retry.get('branches')).toBe('1');
      expect(retry.get('branchRetry')).toBe(kind);
      await expect(note).not.toContainText('마지막으로 확인한 값');
      expect((await auto()).has('branches')).toBe(false);
    });
  }
});
