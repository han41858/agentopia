import type { Page } from '@playwright/test';
import { added, alpha, emptyReport, noPlaza, owner } from './fixtures.ts';
import { mockGitHub, openWorld, settled } from './github.ts';
import { expect, test } from './test.ts';

const historyKey = 'agentopia.repository-history';
const token = 'github_pat_ui_test';
const secret = 'octo/secret';

type Item = { slug: string; private?: boolean };

function savedRepositories(page: Page) {
  return new URL(page.url()).searchParams.getAll('repo');
}

/** 저장된 이력의 저장소 이름을 최근 사용 순으로 읽습니다. */
async function storedHistory(page: Page) {
  const saved = await page.evaluate(
    (key) => localStorage.getItem(key),
    historyKey,
  );
  const stored = JSON.parse(saved ?? '{"items":[]}') as { items: Item[] };
  return stored.items.map(({ slug }) => slug);
}

async function storedItems(page: Page) {
  const saved = await page.evaluate(
    (key) => localStorage.getItem(key),
    historyKey,
  );
  return (JSON.parse(saved ?? '{"items":[]}') as { items: Item[] }).items;
}

function classify(params: URLSearchParams) {
  const other = ['owner', 'heritage', 'summary', 'activity', 'repository'];
  return other.some((name) => params.has(name)) ? 'other' : 'report';
}

/** 탭의 첫 로드 전에만 이력을 넣어, 새로 고침 뒤에는 앱이 저장한 값을 씁니다. */
async function seedHistory(page: Page, value: Item[] | string) {
  await page.addInitScript(
    ({ key, saved }) => {
      if (sessionStorage.getItem('history-seeded')) return;
      sessionStorage.setItem('history-seeded', 'true');
      localStorage.setItem(key, saved);
    },
    {
      key: historyKey,
      saved:
        typeof value === 'string'
          ? value
          : JSON.stringify({ version: 1, items: value }),
    },
  );
}

async function openDialog(page: Page) {
  const toolbar = page.getByRole('button', { name: '상단 도구 열기' });
  if (await toolbar.isVisible()) await toolbar.click();
  await page.getByRole('button', { name: '저장소 관리' }).click();
  const dialog = page.getByRole('dialog', { name: '저장소 관리' });
  const recent = dialog.getByRole('group', { name: '최근 사용한 저장소' });
  return {
    dialog,
    recent,
    option: (slug: string) => recent.getByRole('checkbox', { name: slug }),
    forget: (slug: string) =>
      recent.getByRole('button', { name: `${slug} 이력 삭제`, exact: true }),
    clear: dialog.getByRole('button', { name: '미사용 이력 삭제' }),
    save: dialog.getByRole('button', { name: '저장', exact: true }),
    summary: dialog.getByRole('status'),
  };
}

function recentSlugs(page: Page) {
  return page
    .getByRole('group', { name: '최근 사용한 저장소' })
    .locator('label span')
    .allTextContents();
}

async function connectToken(page: Page) {
  await page.getByRole('button', { name: 'GitHub 연결' }).click();
  const connect = page.getByRole('dialog', { name: 'GitHub 연결' });
  await connect.getByLabel('GitHub 토큰').fill(token);
  await connect.getByRole('button', { name: '토큰 연결' }).click();
  return page.getByRole('dialog', { name: '저장소 관리' });
}

test.describe('최근 사용한 저장소', () => {
  test('주소로 연 저장소와 새로 추가한 저장소를 중복 없이 최근 순으로 기억한다', async ({
    page,
  }) => {
    await openWorld(page, [alpha, noPlaza]);
    await expect
      .poll(async () => (await storedHistory(page)).sort())
      .toEqual([alpha, noPlaza].sort());

    await page.getByRole('button', { name: '저장소 관리' }).click();
    const dialog = page.getByRole('dialog', { name: '저장소 관리' });
    await dialog.getByLabel('GitHub 계정 또는 저장소').fill(added);
    await dialog.getByRole('button', { name: '추가', exact: true }).click();
    await dialog.getByRole('button', { name: '저장', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect.poll(async () => (await storedHistory(page))[0]).toBe(added);

    await page.reload();
    await settled(page);
    const history = await storedHistory(page);
    expect([...history].sort()).toEqual([added, alpha, noPlaza].sort());
    expect(
      await page.evaluate((key) => localStorage.getItem(key), historyKey),
    ).toBe(
      JSON.stringify({
        version: 1,
        items: history.map((slug) => ({ slug, private: false })),
      }),
    );
  });

  test('기본 주소는 이력을 복원하지 않고, 팝업은 요청 없이 이력을 보여 저장할 때만 반영한다', async ({
    page,
  }) => {
    await seedHistory(page, [
      { slug: noPlaza, private: false },
      { slug: added, private: false },
      { slug: noPlaza, private: false },
    ]);
    const github = await openWorld(page);
    await expect(page.locator('.kingdom-region')).toHaveCount(1);
    expect(savedRepositories(page)).toEqual([alpha]);
    expect(github.count('report', noPlaza)).toBe(0);

    const calls = github.calls.length;
    const { dialog, option, save, summary } = await openDialog(page);
    await expect.poll(() => recentSlugs(page)).toEqual([alpha, noPlaza, added]);
    await expect(option(alpha)).toBeChecked();
    await expect(option(noPlaza)).not.toBeChecked();
    expect(github.calls).toHaveLength(calls);

    await option(noPlaza).check();
    await expect(summary).toHaveText('추가 1개 · 제거 0개');
    expect(savedRepositories(page)).toEqual([alpha]);
    expect(github.count('repository', noPlaza)).toBe(0);

    await save.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('region', { name: 'noplaza' })).toBeVisible();
    expect(github.count('repository', noPlaza)).toBe(1);
    expect(savedRepositories(page)).toEqual([alpha, noPlaza]);
    expect(await storedHistory(page)).toEqual([noPlaza, alpha, added]);
  });

  test('이력은 최근 30개까지만 남긴다', async ({ page }) => {
    await seedHistory(
      page,
      Array.from({ length: 35 }, (_, index) => ({
        slug: `octo/repo-${index}`,
        private: false,
      })),
    );
    await openWorld(page);
    await expect.poll(() => storedHistory(page)).toHaveLength(30);
    const history = await storedHistory(page);
    expect(history[0]).toBe(alpha);
    expect(history.at(-1)).toBe('octo/repo-28');
  });

  test('이력과 검색 결과의 선택 상태가 같고, 닫으면 미저장 선택을 버린다', async ({
    page,
  }) => {
    await seedHistory(page, [{ slug: added, private: false }]);
    await openWorld(page);
    const { dialog, option, forget, summary } = await openDialog(page);
    const input = dialog.getByLabel('GitHub 계정 또는 저장소');
    await input.fill(owner);
    await dialog.getByRole('button', { name: '목록 보기' }).click();
    const results = dialog.getByRole('group', { name: '저장소 선택' });
    const found = results.getByRole('checkbox', { name: added });

    await option(added).check();
    await expect(found).toBeChecked();
    await expect(found).toHaveAccessibleName(`${added} 추가 예정`);
    await expect(option(added)).toHaveAccessibleName(`${added} 추가 예정`);
    await expect(forget(added)).toHaveCount(0);
    await expect(summary).toHaveText('추가 1개 · 제거 0개');
    await found.uncheck();
    await expect(option(added)).not.toBeChecked();
    await expect(forget(added)).toBeVisible();
    await expect(summary).toHaveText('변경 없음');

    await option(alpha).uncheck();
    const foundAlpha = results.getByRole('checkbox', { name: alpha });
    await expect(foundAlpha).not.toBeChecked();
    await expect(foundAlpha).toHaveAccessibleName(`${alpha} 제거 예정`);
    await foundAlpha.check();
    await expect(option(alpha)).toBeChecked();

    await results.getByRole('checkbox', { name: noPlaza }).check();
    await input.fill('another');
    await expect(results).toHaveCount(0);
    await expect(option(noPlaza)).toBeChecked();
    await expect(forget(noPlaza)).toHaveCount(0);
    await option(noPlaza).click();
    await expect(option(noPlaza)).toHaveCount(0);

    await option(added).check();
    await dialog.getByRole('button', { name: '닫기' }).click();
    expect(savedRepositories(page)).toEqual([alpha]);
    const reopened = await openDialog(page);
    await expect(reopened.option(added)).not.toBeChecked();
  });

  for (const { width, height, mode } of [
    { width: 1280, height: 900, mode: 'world' },
    { width: 1280, height: 400, mode: 'simple' },
    { width: 390, height: 844, mode: 'world' },
    { width: 320, height: 400, mode: 'simple' },
  ] as const) {
    test(`${width}×${height} ${mode}: 긴 이력과 검색 결과만 스크롤한다`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await seedHistory(page, [
        { slug: added, private: false },
        ...Array.from({ length: 27 }, (_, index) => ({
          slug: `${owner}/recent-${index}`,
          private: false,
        })),
      ]);
      await openWorld(page, [alpha], mode);
      let attempts = 0;
      await page.route('**/api/github?**', async (route) => {
        const params = new URL(route.request().url()).searchParams;
        const account = params.get('owner');
        if (!account) return route.fallback();
        if (account === 'empty-account') {
          if (++attempts === 1) {
            return route.fulfill({
              status: 503,
              json: { error: '저장소 목록을 불러오지 못했습니다.' },
            });
          }
          return route.fulfill({ json: { repositories: [] } });
        }
        if (params.get('cursor') === 'next-page') {
          return route.fulfill({
            json: { repositories: [{ slug: noPlaza, private: false }] },
          });
        }
        return route.fulfill({
          json: {
            repositories: [
              ...Array.from({ length: 28 }, (_, index) => ({
                slug: `${owner}/result-${index}`,
                private: false,
              })),
              { slug: added, private: false },
            ],
            next: 'next-page',
          },
        });
      });

      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        mode,
      );
      const { dialog, recent, option, save, summary, clear } =
        await openDialog(page);
      const input = dialog.getByLabel('GitHub 계정 또는 저장소');
      const browse = dialog.getByRole('button', { name: '목록 보기' });
      const results = dialog.locator('.repository-results');
      const body = dialog.locator('.dialog-body');
      const found = dialog.getByRole('group', { name: '저장소 선택' });

      await input.fill(owner);
      await browse.click();
      await expect(found.getByRole('checkbox')).toHaveCount(29);
      await expect(save).toBeDisabled();
      await option(added).check();
      await expect(found.getByRole('checkbox', { name: added })).toBeChecked();
      await expect(summary).toHaveText('추가 1개 · 제거 0개');
      expect(savedRepositories(page)).toEqual([alpha]);

      await expect(body).toHaveCSS('overflow-y', 'clip');
      await expect(results).toHaveCSS('overflow-y', 'auto');
      await expect(recent).toHaveCSS('overflow-y', 'visible');
      await expect(found).toHaveCSS('overflow-y', 'visible');
      await results.evaluate((element) => {
        element.scrollTop = 0;
      });
      // 편집 목록이 스크롤 영역의 맨 위에 오고, 이력은 그 아래로 이어집니다.
      await expect(dialog.locator('#repository-edit-title')).toBeInViewport({
        ratio: 1,
      });
      await clear.scrollIntoViewIfNeeded();
      await expect(clear).toBeInViewport({ ratio: 1 });
      const fixed = [
        dialog.getByRole('heading', { name: '저장소 관리' }),
        dialog.getByRole('button', { name: '닫기' }),
        input,
        browse,
        summary,
        save,
      ];
      for (const control of fixed) {
        await expect(control).toBeInViewport({ ratio: 1 });
      }
      const positions = () => fixed.map((control) => control.boundingBox());
      const before = await Promise.all(positions());
      const scroll = await results.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
        const { top, bottom } = element.getBoundingClientRect();
        return {
          top,
          bottom,
          scrollTop: element.scrollTop,
          clientHeight: element.clientHeight,
          scrollHeight: element.scrollHeight,
        };
      });
      const after = await Promise.all(positions());
      expect(after).toEqual(before);
      expect(scroll.scrollTop).toBeGreaterThan(0);
      expect(scroll.clientHeight).toBeGreaterThan(0);
      expect(await body.evaluate((element) => element.scrollTop)).toBe(0);
      const [, , inputBox, browseBox, , saveBox] = after;
      if (!inputBox || !browseBox || !saveBox) {
        throw new Error('고정 조작 영역의 위치를 확인할 수 없습니다.');
      }
      expect(inputBox.y + inputBox.height).toBeLessThanOrEqual(scroll.top);
      expect(browseBox.y + browseBox.height).toBeLessThanOrEqual(scroll.top);
      expect(saveBox.y).toBeGreaterThanOrEqual(scroll.bottom);
      if (height === 400) {
        expect(Math.abs(inputBox.y - browseBox.y)).toBeLessThanOrEqual(1);
        expect(inputBox.x + inputBox.width).toBeLessThan(browseBox.x);
        expect(browseBox.height).toBeGreaterThanOrEqual(44);
      }
      console.info('저장소 관리 스크롤 전후 배치', {
        width,
        height,
        mode,
        before,
        after,
        scroll,
      });

      await expect(clear).not.toBeInViewport();
      const more = dialog.getByRole('button', { name: '더 보기' });
      await expect(more).toBeInViewport({ ratio: 1 });
      await more.click();
      await expect(found.getByRole('checkbox', { name: noPlaza })).toHaveCount(
        1,
      );
      await expect(more).toHaveCount(0);

      await input.fill('empty-account');
      await browse.click();
      const alert = dialog.getByRole('alert');
      await expect(alert).toHaveText('저장소 목록을 불러오지 못했습니다.');
      await expect(alert).toBeInViewport({ ratio: 1 });
      await expect(save).toBeInViewport({ ratio: 1 });
      await browse.click();
      await expect(alert).toHaveCount(0);
      const empty = dialog.getByText('조회 가능한 저장소가 없습니다.');
      await empty.scrollIntoViewIfNeeded();
      await expect(empty).toBeInViewport({ ratio: 1 });
      await clear.click();
      await expect(recent.getByRole('checkbox')).toHaveCount(2);
      await expect(option(alpha)).toBeChecked();
      await expect(option(added)).toBeChecked();
      await expect(clear).toBeDisabled();
      const short = await results.evaluate((element) => ({
        clientHeight: element.clientHeight,
        scrollHeight: element.scrollHeight,
      }));
      expect(short.scrollHeight).toBeLessThan(scroll.scrollHeight);
      expect(short.clientHeight).toBeLessThanOrEqual(scroll.clientHeight);
      console.info('저장소 관리 빈 결과 배치', { width, height, mode, short });
      await expect(summary).toHaveText('추가 1개 · 제거 0개');
      expect(savedRepositories(page)).toEqual([alpha]);
      await save.click();
      await expect(dialog).toBeHidden();
      await expect.poll(() => savedRepositories(page)).toEqual([alpha, added]);
    });
  }

  test('왕국을 제거해도 이력에 남아 다시 고를 수 있다', async ({ page }) => {
    const github = await openWorld(page, [alpha, noPlaza]);
    const { dialog, option, save } = await openDialog(page);
    await option(noPlaza).uncheck();
    await save.click();
    await expect(dialog).toBeHidden();
    expect(savedRepositories(page)).toEqual([alpha]);
    expect(await storedHistory(page)).toContain(noPlaza);

    const reopened = await openDialog(page);
    await expect(reopened.option(noPlaza)).not.toBeChecked();
    await reopened.option(noPlaza).check();
    await reopened.save.click();
    await expect(reopened.dialog).toBeHidden();
    // 이력에서 다시 추가할 때도 접근을 확인합니다.
    expect(github.count('repository', noPlaza)).toBe(1);
    expect(savedRepositories(page)).toEqual([alpha, noPlaza]);
  });

  test('이력은 탭 사이에 공유하고 각 탭의 구성과 미저장 선택은 유지한다', async ({
    page,
    context,
  }) => {
    await seedHistory(page, [{ slug: added, private: false }]);
    await openWorld(page);
    const { option, forget, summary } = await openDialog(page);
    await option(added).check();

    const other = await context.newPage();
    await mockGitHub(other);
    await other.goto(`/?${new URLSearchParams([['repo', noPlaza]])}`);
    await settled(other);

    await expect(option(noPlaza)).not.toBeChecked();
    await expect(option(added)).toBeChecked();
    await expect(summary).toHaveText('추가 1개 · 제거 0개');
    expect(savedRepositories(page)).toEqual([alpha]);
    expect(savedRepositories(other)).toEqual([noPlaza]);
    // 다른 탭이 기록한 뒤에도 이 탭이 먼저 기록한 항목이 남습니다.
    expect((await storedHistory(other)).sort()).toEqual(
      [added, alpha, noPlaza].sort(),
    );

    const otherDialog = await openDialog(other);
    await otherDialog.clear.click();
    await expect.poll(() => recentSlugs(page)).toEqual([noPlaza, alpha, added]);
    expect(await storedHistory(page)).toEqual([noPlaza]);
    await expect(option(alpha)).toBeChecked();
    await expect(option(added)).toBeChecked();
    await expect(forget(added)).toHaveCount(0);
    await option(added).click();
    await expect(option(added)).toHaveCount(0);
    await expect(summary).toHaveText('변경 없음');
  });

  test('비공개이거나 공개 여부를 모르는 이력은 토큰 없이 숨기고 토큰을 바꾸면 지운다', async ({
    page,
  }) => {
    await seedHistory(page, [
      { slug: secret, private: true },
      { slug: 'octo/unknown' },
      { slug: added, private: false },
    ]);
    await openWorld(page);
    const { dialog } = await openDialog(page);
    await expect.poll(() => recentSlugs(page)).toEqual([alpha, added]);
    await dialog.getByRole('button', { name: '닫기' }).click();

    const manage = await connectToken(page);
    await expect(manage).toBeVisible();
    await expect.poll(() => recentSlugs(page)).toEqual([alpha, added]);
    const saved = await page.evaluate(
      (key) => localStorage.getItem(key),
      historyKey,
    );
    expect(saved).not.toContain(secret);
    expect(saved).not.toContain('octo/unknown');
    expect(saved).not.toContain(token);
  });

  test('토큰으로 확인한 비공개 저장소의 이력은 연결을 해제하면 지운다', async ({
    page,
  }) => {
    await openWorld(page);
    await page.route('**/api/github?**', async (route) => {
      const request = route.request();
      const params = new URL(request.url()).searchParams;
      if (params.get('repo') !== added) return route.fallback();
      if (request.headers().authorization !== `Bearer ${token}`) {
        return route.fulfill({
          status: 404,
          json: { error: '저장소에 접근할 수 없습니다.' },
        });
      }
      if (params.has('repository')) {
        return route.fulfill({ json: { slug: added, private: true } });
      }
      return route.fulfill({
        json: {
          ...emptyReport,
          branchInventory: {
            defaultBranch: 'main',
            names: ['main'],
            partial: false,
            private: true,
          },
        },
      });
    });

    const manage = await connectToken(page);
    await manage.getByLabel('GitHub 계정 또는 저장소').fill(added);
    await manage.getByRole('button', { name: '추가', exact: true }).click();
    await manage.getByRole('button', { name: '저장', exact: true }).click();
    await expect(manage).toBeHidden();
    await expect.poll(() => storedHistory(page)).toContain(added);

    await page.getByRole('button', { name: '토큰 접근 확인됨' }).click();
    await page
      .getByRole('dialog', { name: 'GitHub 연결' })
      .getByRole('button', { name: '현재 토큰 연결 해제' })
      .click();
    await expect(
      page.getByRole('button', { name: 'GitHub 연결' }),
    ).toBeVisible();
    await settled(page);
    const history = await storedHistory(page);
    expect(history).not.toContain(added);
    expect(history).toContain(alpha);
  });

  test('갱신에서 비공개 전환을 확인하면 남은 이력만 보호하고 지운 이력은 되살리지 않는다', async ({
    page,
    context,
  }) => {
    let isPrivate = false;
    await mockGitHub(page);
    await page.route('**/api/github?**', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      const repo = params.get('repo');
      if (classify(params) !== 'report' || (repo !== alpha && repo !== noPlaza))
        return route.fallback();
      return route.fulfill({
        json: {
          ...emptyReport,
          branchInventory: {
            defaultBranch: 'main',
            names: ['main'],
            partial: false,
            private: isPrivate,
          },
        },
      });
    });
    await page.addInitScript((value) => {
      if (localStorage.getItem('agentopia.github-settings')) return;
      localStorage.setItem(
        'agentopia.github-settings',
        JSON.stringify({ version: 2, token: value, repositories: [] }),
      );
    }, token);
    const params = new URLSearchParams([
      ['repo', alpha],
      ['repo', noPlaza],
    ]);
    await page.goto(`/?${params}`);
    await settled(page);
    await expect
      .poll(() => storedItems(page))
      .toEqual(
        expect.arrayContaining([
          { slug: alpha, private: false },
          { slug: noPlaza, private: false },
        ]),
      );

    const other = await context.newPage();
    await mockGitHub(other);
    await other.goto('/?repo=');
    await settled(other);
    const otherDialog = await openDialog(other);
    await otherDialog.forget(noPlaza).click();
    await expect.poll(() => storedHistory(page)).toEqual([alpha]);
    isPrivate = true;
    await page.getByRole('button', { name: '새로 고침' }).click();
    await expect
      .poll(() => storedItems(page))
      .toEqual([{ slug: alpha, private: true }]);

    await page.getByRole('button', { name: '토큰 접근 확인됨' }).click();
    await page
      .getByRole('dialog', { name: 'GitHub 연결' })
      .getByRole('button', { name: '현재 토큰 연결 해제' })
      .click();
    await expect.poll(() => storedItems(page)).toEqual([]);
  });

  for (const { width, mode } of [
    { width: 1280, mode: 'world' },
    { width: 1280, mode: 'simple' },
    { width: 390, mode: 'world' },
    { width: 390, mode: 'simple' },
  ] as const) {
    test(`${width}px ${mode}: 이력 삭제와 지도 선택은 서로 독립적이다`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      const unused = 'octo/unused';
      const extra = 'octo/extra';
      const late = 'octo/late';
      await seedHistory(page, [
        ...[added, unused, extra].map((slug) => ({ slug, private: false })),
        { slug: secret, private: true },
      ]);
      const github = await openWorld(page, [alpha, noPlaza], mode);
      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        mode,
      );
      await expect.poll(() => storedHistory(page)).toHaveLength(6);
      const url = page.url();
      const panel = await openDialog(page);
      await expect(panel.forget(alpha)).toHaveCount(0);
      await expect(panel.forget(noPlaza)).toHaveCount(0);

      await panel.option(noPlaza).uncheck();
      await expect(panel.option(noPlaza)).toHaveAccessibleName(
        `${noPlaza} 제거 예정`,
      );
      await panel.option(noPlaza).check();
      await expect(panel.save).toBeDisabled();
      await panel.option(noPlaza).uncheck();
      await panel.option(added).check();
      await expect(panel.forget(noPlaza)).toHaveCount(0);
      await expect(panel.forget(added)).toHaveCount(0);

      await panel.forget(unused).click();
      await expect(panel.option(unused)).toHaveCount(0);
      // 저장 목록은 최신이지만 팝업에 아직 변경 통지가 오지 않은 상태입니다.
      await page.evaluate(
        ({ key, slug }) => {
          const items = JSON.parse(localStorage.getItem(key)!).items as Item[];
          localStorage.setItem(
            key,
            JSON.stringify({
              version: 1,
              items: [{ slug, private: false }, ...items],
            }),
          );
        },
        { key: historyKey, slug: late },
      );
      await panel.clear.click();
      await expect
        .poll(async () => (await storedHistory(page)).sort())
        .toEqual([alpha, noPlaza, added, secret, late].sort());
      await expect(panel.option(late)).not.toBeChecked();
      await panel.clear.click();
      await expect(panel.clear).toBeDisabled();
      await expect(panel.option(noPlaza)).not.toBeChecked();
      await expect(panel.option(added)).toBeChecked();
      expect(page.url()).toBe(url);

      await panel.dialog.getByRole('button', { name: '닫기' }).click();
      const reopened = await openDialog(page);
      await expect(reopened.option(noPlaza)).toBeChecked();
      await expect(reopened.option(added)).not.toBeChecked();
      await expect(reopened.forget(added)).toBeVisible();
      await expect(reopened.option(extra)).toHaveCount(0);
      await expect(reopened.option(unused)).toHaveCount(0);
      await reopened.option(noPlaza).uncheck();
      await reopened.save.click();
      await expect(reopened.dialog).toBeHidden();
      expect(savedRepositories(page)).toEqual([alpha]);
      expect(github.count('repository')).toBe(0);

      const afterSave = await openDialog(page);
      await expect(afterSave.option(noPlaza)).not.toBeChecked();
      await afterSave.forget(noPlaza).click();
      await expect(afterSave.option(noPlaza)).toHaveCount(0);
      expect(await storedHistory(page)).not.toContain(noPlaza);
      expect(savedRepositories(page)).toEqual([alpha]);
    });

    test(`${width}px ${mode}: 이력 30개와 다른 탭의 삭제 뒤에도 현재 왕국을 제거할 수 있다`, async ({
      page,
      context,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      const github = await openWorld(page, [alpha, noPlaza], mode);
      await expect.poll(() => storedHistory(page)).toHaveLength(2);
      const panel = await openDialog(page);
      const other = await context.newPage();
      await mockGitHub(other);
      await other.goto('/?repo=');
      await settled(other);
      const items = Array.from({ length: 30 }, (_, index) => ({
        slug: `octo/repo-${index}`,
        private: false,
      }));
      await other.evaluate(
        ({ key, items }) =>
          localStorage.setItem(key, JSON.stringify({ version: 1, items })),
        { key: historyKey, items },
      );
      await expect
        .poll(() => recentSlugs(page))
        .toEqual([...items.map(({ slug }) => slug), alpha, noPlaza]);
      expect(await storedHistory(page)).toHaveLength(30);
      await expect(panel.forget(alpha)).toHaveCount(0);
      await panel.option(alpha).uncheck();

      const otherDialog = await openDialog(other);
      await otherDialog.clear.click();
      await expect.poll(() => recentSlugs(page)).toEqual([alpha, noPlaza]);
      await expect(panel.option(alpha)).not.toBeChecked();
      await expect(panel.option(noPlaza)).toBeChecked();
      await expect(panel.clear).toBeDisabled();
      await panel.option(alpha).check();
      await panel.option(alpha).uncheck();
      await panel.save.click();
      await expect(panel.dialog).toBeHidden();
      expect(savedRepositories(page)).toEqual([noPlaza]);
      expect(await storedHistory(page)).toEqual([]);
      expect(github.count('repository')).toBe(0);
    });

    test(`${width}px ${mode}: 이력 읽기·저장 실패에도 검색과 지도 변경이 동작한다`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.addInitScript((key) => {
        localStorage.setItem(key, '{"version":1,"items":"broken"');
        const setItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (name: string, value: string) {
          if (name === key)
            throw new DOMException('quota', 'QuotaExceededError');
          setItem.call(this, name, value);
        };
      }, historyKey);
      await openWorld(page, [alpha], mode);

      const { dialog, option, clear } = await openDialog(page);
      await expect(option(alpha)).toBeChecked();
      await expect(clear).toBeDisabled();
      const input = dialog.getByLabel('GitHub 계정 또는 저장소');
      await input.fill(owner);
      await dialog.getByRole('button', { name: '목록 보기' }).click();
      await expect(
        dialog.getByRole('group', { name: '저장소 선택' }),
      ).toBeVisible();
      await input.fill(added);
      await dialog.getByRole('button', { name: '추가', exact: true }).click();
      await dialog.getByRole('button', { name: '저장', exact: true }).click();
      await expect(dialog).toBeHidden();
      expect(savedRepositories(page)).toEqual([alpha, added]);

      await page.evaluate((key) => {
        const getItem = Storage.prototype.getItem;
        Storage.prototype.getItem = function (name: string) {
          if (name === key) throw new DOMException('history', 'SecurityError');
          return getItem.call(this, name);
        };
      }, historyKey);
      const reopened = await openDialog(page);
      await expect.poll(() => recentSlugs(page)).toEqual([alpha, added]);
      await expect(reopened.forget(alpha)).toHaveCount(0);
      await reopened.option(alpha).uncheck();
      await reopened.save.click();
      await expect(reopened.dialog).toBeHidden();
      expect(savedRepositories(page)).toEqual([added]);
    });
  }
});
