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
    const { dialog, option, summary } = await openDialog(page);
    await dialog.getByLabel('GitHub 계정 또는 저장소').fill(owner);
    await dialog.getByRole('button', { name: '목록 보기' }).click();
    const found = dialog
      .getByRole('group', { name: '저장소 선택' })
      .getByRole('checkbox', { name: added });

    await option(added).check();
    await expect(found).toBeChecked();
    await expect(summary).toHaveText('추가 1개 · 제거 0개');
    await found.uncheck();
    await expect(option(added)).not.toBeChecked();
    await expect(summary).toHaveText('변경 없음');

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
      const { dialog, recent, option, save, summary } = await openDialog(page);
      const input = dialog.getByLabel('GitHub 계정 또는 저장소');
      const browse = dialog.getByRole('button', { name: '목록 보기' });
      const clear = dialog.getByRole('button', { name: '전체 삭제' });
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
      await expect(recent).toHaveCount(0);
      const short = await results.evaluate((element) => ({
        clientHeight: element.clientHeight,
        scrollHeight: element.scrollHeight,
      }));
      expect(short.scrollHeight).toBe(short.clientHeight);
      expect(short.clientHeight).toBeLessThan(scroll.clientHeight);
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

  test('이력을 개별·전체 삭제해도 지도와 주소는 그대로이고 갱신이 다시 만들지 않는다', async ({
    page,
  }) => {
    await seedHistory(page, [{ slug: added, private: false }]);
    await openWorld(page, [alpha, noPlaza]);
    const settings = await page.evaluate(() =>
      localStorage.getItem('agentopia.github-settings'),
    );
    const url = page.url();
    const { dialog, recent } = await openDialog(page);
    await dialog.getByRole('button', { name: `${alpha} 이력 삭제` }).click();
    await expect(recent.getByRole('checkbox', { name: alpha })).toHaveCount(0);
    expect(await storedHistory(page)).not.toContain(alpha);
    expect(await storedHistory(page)).toContain(added);
    expect(page.url()).toBe(url);
    await expect(page.locator('.kingdom-region')).toHaveCount(2);

    await dialog.getByRole('button', { name: '닫기' }).click();
    await page.getByRole('button', { name: '새로 고침' }).click();
    await settled(page);
    expect(await storedHistory(page)).not.toContain(alpha);

    const reopened = await openDialog(page);
    await reopened.dialog.getByRole('button', { name: '전체 삭제' }).click();
    await expect(reopened.recent).toHaveCount(0);
    expect(await storedHistory(page)).toEqual([]);
    expect(page.url()).toBe(url);
    await expect(page.locator('.kingdom-region')).toHaveCount(2);
    expect(
      await page.evaluate(() =>
        localStorage.getItem('agentopia.github-settings'),
      ),
    ).toBe(settings);
  });

  test('이력은 탭 사이에 공유하고 각 탭의 구성과 미저장 선택은 유지한다', async ({
    page,
    context,
  }) => {
    await seedHistory(page, [{ slug: added, private: false }]);
    await openWorld(page);
    const { option, summary } = await openDialog(page);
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

    const { dialog } = await openDialog(page);
    await dialog.getByRole('button', { name: `${noPlaza} 이력 삭제` }).click();
    await dialog.getByRole('button', { name: '닫기' }).click();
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

  test('이력 형식이 잘못됐거나 저장에 실패해도 검색과 직접 추가는 동작한다', async ({
    page,
  }) => {
    await seedHistory(page, '{"version":1,"items":"broken"');
    await page.addInitScript((key) => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (name: string, value: string) {
        if (name === key) throw new DOMException('quota', 'QuotaExceededError');
        setItem.call(this, name, value);
      };
    }, historyKey);
    await openWorld(page);

    const { dialog, recent } = await openDialog(page);
    await expect(recent).toHaveCount(0);
    await dialog.getByLabel('GitHub 계정 또는 저장소').fill(owner);
    await dialog.getByRole('button', { name: '목록 보기' }).click();
    await expect(
      dialog.getByRole('group', { name: '저장소 선택' }),
    ).toBeVisible();
    await dialog.getByLabel('GitHub 계정 또는 저장소').fill(added);
    await dialog.getByRole('button', { name: '추가', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('region', { name: 'added' })).toBeVisible();
    expect(savedRepositories(page)).toEqual([alpha, added]);
  });
});
