import type { Locator, Page } from '@playwright/test';
import {
  added,
  alpha,
  alphaReport,
  denied,
  empty,
  emptyReport,
  noPlaza,
  owner,
} from './fixtures.ts';
import { mockGitHub, openWorld, settled } from './github.ts';
import { expect, test } from './test.ts';

const token = 'github_pat_ui_test';

function savedRepositories(page: Page) {
  return new URL(page.url()).searchParams.getAll('repo');
}

async function palacePaint(palace: Locator, mode: 'world' | 'simple') {
  if (mode === 'world') {
    return palace
      .locator('.kingdom-roof')
      .first()
      .evaluate((roof) => getComputedStyle(roof).fill);
  }
  await expect(palace).toHaveAttribute('srcset', /^data:image\/svg\+xml,/);
  return palace.getAttribute('srcset');
}

test.describe('저장소 설정', () => {
  for (const width of [360, 1280]) {
    test(`저장소별 왕궁 색은 모드 전환과 목록 편집 후에도 유지된다 (${width}px)`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      let slugs = [alpha, noPlaza];
      await openWorld(page, slugs, 'world');

      const display = page.locator('[data-display-mode]');
      const tools = page.getByRole('button', { name: '상단 도구 열기' });
      const dialog = page.getByRole('dialog', { name: '저장소 관리' });
      const list = dialog.getByRole('list', { name: '월드맵 왕국' });
      const names = list.locator('.repository-edit-name');
      const mapPalace = (slug: string) =>
        page
          .getByRole('region', { name: slug.split('/')[1], exact: true })
          .locator('.kingdom-crest');
      const glyph = (slug: string) =>
        list.locator(`[data-repository="${slug}"] [data-sprite="palace"]`);

      for (const [mode, pending] of [
        ['world', added],
        ['simple', empty],
      ] as const) {
        if (mode === 'simple') {
          if (await tools.isVisible()) await tools.click();
          await page.getByRole('button', { name: '간단 모드' }).click();
        }
        await expect(display).toHaveAttribute('data-display-mode', mode);
        const mapColors = await Promise.all(
          slugs.map((slug) => palacePaint(mapPalace(slug), mode)),
        );
        expect(new Set(mapColors).size).toBe(slugs.length);

        if (await tools.isVisible()) await tools.click();
        await page.getByRole('button', { name: '저장소 관리' }).click();
        expect(
          await Promise.all(
            slugs.map((slug) => palacePaint(glyph(slug), mode)),
          ),
        ).toEqual(mapColors);

        await dialog.getByLabel('GitHub 계정 또는 저장소').fill(pending);
        await dialog.getByRole('button', { name: '추가', exact: true }).click();
        await expect(names).toHaveText([...slugs, pending]);
        await expect(glyph(pending)).toHaveAttribute('width', '22');
        await expect(glyph(pending)).toHaveAttribute('height', '22');
        const pendingColor = await palacePaint(glyph(pending), mode);
        expect(mapColors).not.toContain(pendingColor);

        await list
          .getByRole('button', {
            name: `${pending} 순서 변경, ${slugs.length + 1}/${slugs.length + 1}`,
          })
          .press('ArrowUp');
        const reordered = [...slugs.slice(0, -1), pending, ...slugs.slice(-1)];
        await expect(names).toHaveText(reordered);
        expect(
          await Promise.all(
            slugs.map((slug) => palacePaint(glyph(slug), mode)),
          ),
        ).toEqual(mapColors);
        expect(await palacePaint(glyph(pending), mode)).toBe(pendingColor);
        expect(savedRepositories(page)).toEqual(slugs);

        await dialog.getByRole('button', { name: '저장', exact: true }).click();
        await expect(dialog).toBeHidden();
        await expect.poll(() => savedRepositories(page)).toEqual(reordered);
        expect(await palacePaint(mapPalace(pending), mode)).toBe(pendingColor);
        slugs = reordered;
      }
    });
  }

  for (const width of [1280, 411, 320]) {
    const touch = width < 640;
    test.describe(`${width}px의 휴면 초안`, () => {
      test.use({ viewport: { width, height: 800 }, hasTouch: touch });

      test('현재 초안의 해·달을 표시하며 저장할 때만 지도에 반영한다', async ({
        page,
      }) => {
        const github = await openWorld(
          page,
          [alpha],
          touch ? 'simple' : 'world',
        );
        const dialog = page.getByRole('dialog', { name: '저장소 관리' });
        const sleep = dialog.getByRole('button', {
          name: `${alpha} 왕국 잠들기`,
        });
        const wake = dialog.getByRole('button', {
          name: `${alpha} 왕국 깨우기`,
        });
        const save = dialog.getByRole('button', { name: '저장', exact: true });
        const activate = (button: Locator) =>
          touch ? button.tap() : button.press('Space');
        const open = async () => {
          const tools = page.getByRole('button', { name: '상단 도구 열기' });
          if (touch) await tools.tap();
          await page.getByRole('button', { name: '저장소 관리' }).click();
        };

        await open();
        await expect(sleep).toHaveAttribute('title', '왕국 잠들기');
        await expect(sleep.locator('.lucide-sun')).toBeVisible();
        if (touch) {
          await expect(sleep).toHaveCSS('width', '44px');
          await expect(sleep).toHaveCSS('height', '44px');
        }
        await expect(save).toBeDisabled();
        await activate(sleep);
        await expect(wake).toHaveAttribute('title', '왕국 깨우기');
        await expect(wake.locator('.lucide-moon')).toBeVisible();
        await expect(save).toBeEnabled();
        await activate(wake);
        await expect(save).toBeDisabled();
        await activate(sleep);
        expect(savedRepositories(page)).toEqual([alpha]);
        if (touch) await dialog.getByRole('button', { name: '닫기' }).tap();
        else await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();

        await open();
        await expect(save).toBeDisabled();
        await activate(sleep);
        await expect(save).toBeEnabled();
        await activate(save);
        await expect(dialog).toBeHidden();
        expect(savedRepositories(page)).toEqual([`~${alpha}`]);
        expect(github.count('repository', alpha)).toBe(0);

        await open();
        await expect(wake.locator('.lucide-moon')).toBeVisible();
        await expect(save).toBeDisabled();
        const previousReports = github.count('report', alpha);
        await activate(wake);
        await expect(save).toBeEnabled();
        await activate(save);
        await expect(dialog).toBeHidden();
        expect(savedRepositories(page)).toEqual([alpha]);
        await expect
          .poll(() => github.count('report', alpha))
          .toBe(previousReports + 1);
      });
    });
  }

  test('owner/repo로 추가하면 왕국이 생기고 새로 고침해도 남는다', async ({
    page,
  }) => {
    const github = await openWorld(page);
    await page.getByRole('button', { name: '저장소 관리' }).click();
    await expect(
      page.getByRole('button', { name: /순서 변경, / }).first(),
    ).toBeDisabled();
    const dialog = page.getByRole('dialog', { name: '저장소 관리' });
    await dialog.getByLabel('GitHub 계정 또는 저장소').fill(added);
    await dialog.getByRole('button', { name: '추가', exact: true }).click();

    // 직접 입력은 편집 목록에 추가 예정으로 들어가고, 저장할 때 반영합니다.
    const editing = dialog.getByRole('list', { name: '월드맵 왕국' });
    const names = editing.locator('.repository-edit-name');
    await expect(names).toHaveText([alpha, added]);
    await expect(dialog.getByLabel('GitHub 계정 또는 저장소')).toHaveValue('');
    await expect(dialog.getByRole('status')).toHaveText('추가 1개 · 제거 0개');
    await expect(page.getByRole('region', { name: 'added' })).toHaveCount(0);
    expect(savedRepositories(page)).toEqual([alpha]);
    await dialog.getByRole('button', { name: '저장', exact: true }).click();

    await expect(dialog).toBeHidden();
    await expect(page.getByRole('region', { name: 'added' })).toBeVisible();
    expect(github.count('repository', added)).toBe(1);
    await expect.poll(() => savedRepositories(page)).toEqual([alpha, added]);
    await page.getByRole('button', { name: '저장소 관리' }).click();
    await expect(
      page.getByRole('button', { name: /순서 변경, / }).first(),
    ).toBeEnabled();
    await dialog.getByRole('button', { name: '닫기' }).click();

    await page.reload();
    await settled(page);
    await expect(page.getByRole('region', { name: 'added' })).toBeVisible();
  });

  async function openAccountList(page: Page) {
    const tools = page.getByRole('button', { name: '상단 도구 열기' });
    if (await tools.isVisible()) await tools.click();
    await page.getByRole('button', { name: '저장소 관리' }).click();
    const dialog = page.getByRole('dialog', { name: '저장소 관리' });
    await dialog.getByLabel('GitHub 계정 또는 저장소').fill(owner);
    await dialog.getByRole('button', { name: '목록 보기' }).click();
    return {
      dialog,
      options: dialog.getByRole('group', { name: '저장소 선택' }),
      save: dialog.getByRole('button', { name: '저장', exact: true }),
      summary: dialog.getByRole('status'),
    };
  }

  test('계정 이름으로 목록을 열어 골라서 추가한다', async ({ page }) => {
    await openWorld(page);
    const { dialog, options, save, summary } = await openAccountList(page);

    // 이미 있는 저장소는 선택된 상태로 보이고, 바꾸기 전에는 저장할 수 없습니다.
    await expect(options.getByLabel(alpha)).toBeChecked();
    await expect(options.getByLabel(alpha)).toBeEnabled();
    await expect(options.getByText('추가됨')).toHaveCount(1);
    await expect(summary).toHaveText('변경 없음');
    await expect(save).toBeDisabled();

    await options.getByLabel(added).check();
    await options.getByLabel(noPlaza).check();
    await expect(options.getByText('추가 예정')).toHaveCount(2);
    await expect(summary).toHaveText('추가 2개 · 제거 0개');
    // 저장하기 전에는 지도와 주소가 그대로입니다.
    await expect(page.getByRole('region', { name: 'added' })).toHaveCount(0);
    expect(savedRepositories(page)).toEqual([alpha]);
    await save.click();

    await expect(dialog).toBeHidden();
    await expect(page.getByRole('region', { name: 'added' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'noplaza' })).toBeVisible();
    await expect
      .poll(() => savedRepositories(page))
      .toEqual([alpha, added, noPlaza]);
  });

  test('체크를 해제하고 저장하면 왕국을 제거하고 추가와 함께 반영한다', async ({
    page,
  }) => {
    const github = await openWorld(page, [alpha, noPlaza]);
    const { dialog, options, save, summary } = await openAccountList(page);

    await options.getByLabel(alpha).uncheck();
    await options.getByLabel(added).check();
    await expect(options.getByText('제거 예정')).toHaveCount(1);
    await expect(summary).toHaveText('추가 1개 · 제거 1개');
    await expect(page.getByRole('region', { name: 'alpha' })).toBeVisible();
    expect(savedRepositories(page)).toEqual([alpha, noPlaza]);
    await save.click();

    await expect(dialog).toBeHidden();
    await expect(page.getByRole('region', { name: 'alpha' })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'added' })).toBeVisible();
    // 유지한 왕국은 제자리에 두고 새 왕국은 뒤에 붙입니다.
    await expect.poll(() => savedRepositories(page)).toEqual([noPlaza, added]);
    // 제거는 접근 확인 요청을 보내지 않습니다.
    expect(github.count('repository', alpha)).toBe(0);
    expect(github.count('repository', added)).toBe(1);

    await page.reload();
    await settled(page);
    await expect(page.getByRole('region', { name: 'alpha' })).toHaveCount(0);
    expect(savedRepositories(page)).toEqual([noPlaza, added]);
  });

  test('되돌린 선택은 변경으로 세지 않고, 닫으면 미저장 변경을 버린다', async ({
    page,
  }) => {
    const github = await openWorld(page, [alpha, noPlaza]);
    const { dialog, options, save, summary } = await openAccountList(page);

    await options.getByLabel(alpha).uncheck();
    await options.getByLabel(added).check();
    await options.getByLabel(alpha).check();
    await options.getByLabel(added).uncheck();
    await expect(summary).toHaveText('변경 없음');
    await expect(save).toBeDisabled();
    await expect(options.getByText('추가됨')).toHaveCount(2);

    await options.getByLabel(noPlaza).uncheck();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('region', { name: 'noplaza' })).toBeVisible();
    expect(savedRepositories(page)).toEqual([alpha, noPlaza]);
    expect(github.count('repository')).toBe(0);

    // 다시 열면 지도 구성 그대로 시작합니다.
    const reopened = await openAccountList(page);
    await expect(reopened.options.getByLabel(noPlaza)).toBeChecked();
    await expect(reopened.save).toBeDisabled();
  });

  test('검색어를 바꾸거나 다시 조회해도 선택을 잃지 않고 보이지 않는 왕국은 유지한다', async ({
    page,
  }) => {
    // 계정 검색에 없는 왕국도 최근 목록에 남고, 건드리지 않으면 유지됩니다.
    await openWorld(page, [empty, alpha]);
    const { dialog, options, save, summary } = await openAccountList(page);
    await expect(options.getByLabel(empty)).toHaveCount(0);
    const recent = dialog.getByRole('group', { name: '최근 사용한 저장소' });
    await expect(recent.getByRole('checkbox', { name: empty })).toBeChecked();

    await options.getByLabel(alpha).uncheck();
    await options.getByLabel(added).check();
    const input = dialog.getByLabel('GitHub 계정 또는 저장소');
    await input.fill('another');
    await expect(options).toBeHidden();
    // 목록이 사라져도 변경 예정 개수와 저장 단추는 남습니다.
    await expect(summary).toHaveText('추가 1개 · 제거 1개');
    await expect(save).toBeEnabled();

    await input.fill(owner);
    await dialog.getByRole('button', { name: '목록 보기' }).click();
    await expect(options.getByLabel(alpha)).not.toBeChecked();
    await expect(options.getByLabel(added)).toBeChecked();
    await save.click();

    await expect(dialog).toBeHidden();
    await expect.poll(() => savedRepositories(page)).toEqual([empty, added]);
  });

  test('모두 제거한 빈 구성은 새로고침 뒤에도 유지한다', async ({ page }) => {
    await openWorld(page);
    const { dialog, options, save } = await openAccountList(page);
    await options.getByLabel(alpha).uncheck();
    await save.click();

    await expect(dialog).toBeHidden();
    await expect(page.getByRole('region', { name: 'alpha' })).toHaveCount(0);
    expect(new URL(page.url()).searchParams.getAll('repo')).toEqual(['']);
    await page.reload();
    await expect(page.getByRole('region', { name: 'alpha' })).toHaveCount(0);
    expect(new URL(page.url()).searchParams.getAll('repo')).toEqual(['']);
  });

  test('접근 확인에 실패한 추가는 사유를 알리고 나머지 변경만 반영한다', async ({
    page,
  }) => {
    await openWorld(page, [alpha, noPlaza]);
    await page.route('**/api/github?**', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get('repo') !== added || !params.has('repository'))
        return route.fallback();
      return route.fulfill({
        status: 404,
        json: { error: '저장소에 접근할 수 없습니다.' },
      });
    });
    const { dialog, options, save, summary } = await openAccountList(page);
    await options.getByLabel(noPlaza).uncheck();
    await options.getByLabel(added).check();
    for (const slug of [alpha, added])
      await dialog.getByRole('button', { name: `${slug} 왕국 잠들기` }).click();
    await save.click();

    await expect(dialog.getByRole('alert')).toContainText(
      `${added} · 저장소에 접근할 수 없습니다.`,
    );
    // 실패한 추가는 휴면 초안과 함께 남겨 다시 시도할 수 있습니다.
    await expect.poll(() => savedRepositories(page)).toEqual([`~${alpha}`]);
    await expect(options.getByLabel(added)).toBeChecked();
    await expect(options.getByLabel(noPlaza)).not.toBeChecked();
    await expect(
      dialog.getByRole('button', { name: `${added} 왕국 깨우기` }),
    ).toBeVisible();
    await expect(summary).toHaveText('추가 1개 · 제거 0개 · 휴면 변경 1개');
  });

  test('접근 확인 중 복원된 왕국 순서를 저장이 덮어쓰지 않는다', async ({
    page,
  }) => {
    await openWorld(page, [alpha, noPlaza]);
    // 구성원은 같고 순서만 다른 히스토리 항목을 만들고 원래 항목으로 돌아옵니다.
    await page.evaluate(() => {
      const next = new URL(location.href);
      const slugs = next.searchParams.getAll('repo').reverse();
      next.searchParams.delete('repo');
      for (const slug of slugs) next.searchParams.append('repo', slug);
      history.pushState(history.state, '', next);
      history.back();
    });
    await expect.poll(() => savedRepositories(page)).toEqual([alpha, noPlaza]);

    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/api/github?**', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get('repo') !== added || !params.has('repository'))
        return route.fallback();
      await held;
      return route.fallback();
    });
    const { dialog, options, save } = await openAccountList(page);
    await options.getByLabel(added).check();
    const handle = dialog.getByRole('button', { name: /added 순서 변경/ });
    await handle.press('ArrowUp');
    await expect(handle).toHaveAccessibleName(`${added} 순서 변경, 2/3`);
    await dialog.getByRole('button', { name: `${alpha} 왕국 잠들기` }).click();
    await save.click();
    await expect(save).toBeDisabled();

    await page.evaluate(() => history.forward());
    await expect.poll(() => savedRepositories(page)).toEqual([noPlaza, alpha]);
    await expect(dialog).toBeVisible();
    release();

    await expect(dialog).toBeHidden();
    await expect
      .poll(() => savedRepositories(page))
      .toEqual([noPlaza, `~${alpha}`, added]);
    await expect(page.getByRole('region', { name: 'added' })).toBeVisible();
  });

  for (const [mode, width] of [
    ['world', 360],
    ['world', 1280],
    ['simple', 360],
    ['simple', 1280],
  ] as const) {
    test(`편집 목록에서 삽입 슬롯을 따라 이동하고 일괄 저장한다 (${mode}, ${width}px)`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      const github = await openWorld(page, [alpha, noPlaza, empty], mode);
      const { dialog, options, save } = await openAccountList(page);
      await expect(options.getByLabel(added)).toBeVisible();
      const list = dialog.getByRole('list', { name: '월드맵 왕국' });
      const rows = list.getByRole('listitem');
      const names = list.locator('.repository-edit-name');
      const slot = list.locator('[data-insertion-slot]');
      const moving = list.locator('[data-dragging] .repository-edit-row');
      const listHeight = () =>
        list.evaluate((node) => node.getBoundingClientRect().height);
      const handle = list.getByRole('button', { name: /alpha 순서 변경/ });
      await handle.scrollIntoViewIfNeeded();
      const height = await listHeight();
      expect(height).toBe(3 * 28 + 2);
      await expect(rows.first()).toHaveCSS('outline-style', 'none');
      const source = (await handle.boundingBox())!;
      const origin = (await rows.first().boundingBox())!;
      const neighbor = (await rows.nth(1).boundingBox())!;
      const x = source.x + source.width / 2;
      const start = source.y + source.height / 2;
      const middle = neighbor.y + neighbor.height / 2;
      await page.mouse.move(x, start);
      await page.mouse.down();
      await expect(moving).toHaveCount(1);
      await expect(slot).toHaveCount(0);
      expect(await listHeight()).toBe(height);

      await page.mouse.move(x, middle - 3);
      await expect(names).toHaveText([alpha, noPlaza, empty]);
      await expect(slot).toHaveCSS('outline-style', 'dashed');
      expect(await slot.boundingBox()).toEqual(origin);
      expect(await rows.nth(1).boundingBox()).toEqual(neighbor);
      await expect(moving).toHaveCSS('outline-style', 'none');
      expect(await listHeight()).toBe(height);

      await page.mouse.move(x, middle + 3);
      await expect(names).toHaveText([noPlaza, alpha, empty]);
      expect(await slot.boundingBox()).toEqual(neighbor);
      expect(await moving.boundingBox()).toMatchObject({
        width: neighbor.width,
        height: neighbor.height,
      });
      expect(await listHeight()).toBe(height);

      await page.mouse.move(x, start - 3);
      await expect(names).toHaveText([alpha, noPlaza, empty]);
      await expect(slot).toHaveCount(0);
      expect(await listHeight()).toBe(height);
      await page.mouse.move(x, middle + 3);
      await expect(names).toHaveText([noPlaza, alpha, empty]);
      await expect(slot).toHaveCount(1);
      await expect(save).toBeDisabled();
      await page.mouse.up();
      await expect(slot).toHaveCount(0);
      await expect(moving).toHaveCount(0);
      expect(await listHeight()).toBe(height);
      await expect(save).toBeEnabled();
      expect(savedRepositories(page)).toEqual([alpha, noPlaza, empty]);
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      const firstKingdom = page.locator('.kingdom-region').first();
      await expect(firstKingdom).toHaveAttribute('aria-label', 'alpha');

      await openAccountList(page);
      await expect(names).toHaveText([alpha, noPlaza, empty]);
      await handle.press('ArrowDown');
      await expect(handle).toBeFocused();
      await expect(handle).toHaveAccessibleName(`${alpha} 순서 변경, 2/3`);
      await expect(dialog.locator('[aria-live="polite"]')).toHaveText(
        `${alpha}, 3개 중 2번째`,
      );
      await options.getByLabel(added).check();
      await expect(names).toHaveText([noPlaza, alpha, empty, added]);
      await list.getByRole('button', { name: `${empty} 제거` }).click();
      await expect(names).toHaveText([noPlaza, alpha, added]);
      await list
        .getByRole('button', { name: /added 순서 변경/ })
        .press('ArrowUp');
      await expect(names).toHaveText([noPlaza, added, alpha]);
      for (const slug of [noPlaza, added])
        await list.getByRole('button', { name: `${slug} 왕국 잠들기` }).click();
      expect(savedRepositories(page)).toEqual([alpha, noPlaza, empty]);
      await save.click();
      await expect(dialog).toBeHidden();
      await expect
        .poll(() => savedRepositories(page))
        .toEqual([`~${noPlaza}`, `~${added}`, alpha]);
      await expect(firstKingdom).toHaveAttribute('aria-label', 'noplaza');
      await expect(page.locator('.sleeping-kingdom')).toHaveCount(2);
      expect(github.count('repository', added)).toBe(1);
      expect(github.count('report', added)).toBe(0);
      expect(github.count('report', alpha)).toBe(1);
      expect(github.count('report', noPlaza)).toBe(1);
    });
  }

  test('마우스로 목록 가장자리의 행을 잡고만 있으면 스크롤하지 않는다', async ({
    page,
  }) => {
    const slugs = Array.from(
      { length: 15 },
      (_, index) => `sample/repo-${index}`,
    );
    await openWorld(page, slugs);
    await page.getByRole('button', { name: '저장소 관리' }).click();
    const dialog = page.getByRole('dialog', { name: '저장소 관리' });
    const list = dialog.getByRole('list', { name: '월드맵 왕국' });
    const results = dialog.locator('.repository-results');
    await expect(results).toHaveCSS('overflow-y', 'auto');
    const handle = list.getByRole('button', { name: /순서 변경, 5\/15/ });
    await handle.evaluate((element) => {
      const results = element.closest('.repository-results')!;
      results.scrollTop +=
        element.getBoundingClientRect().top -
        results.getBoundingClientRect().top -
        3;
    });
    const start = await results.evaluate((element) => element.scrollTop);
    expect(start).toBeGreaterThan(0);
    const box = (await handle.boundingBox())!;
    const view = (await results.boundingBox())!;
    const y = box.y + box.height / 2;
    expect(y - view.y).toBeLessThan(36);
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    await expect(list.locator('[data-dragging]')).toHaveCount(1);
    await page.evaluate(async () => {
      for (let frame = 0; frame < 5; frame++)
        await new Promise(requestAnimationFrame);
    });
    expect(await results.evaluate((element) => element.scrollTop)).toBe(start);
    await page.mouse.up();
    await expect(list.locator('.repository-edit-name')).toHaveText(slugs);
    await expect(
      dialog.getByRole('button', { name: '저장', exact: true }),
    ).toBeDisabled();
  });

  test.describe('좁은 터치 화면의 저장소 편집', () => {
    test.use({ viewport: { width: 360, height: 844 }, hasTouch: true });

    test('가시 영역이 작을 때 길게 눌러 스크롤하고 중단 시 순서를 복원한다', async ({
      page,
      context,
    }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const slugs = [
        alpha,
        noPlaza,
        ...Array.from({ length: 10 }, (_, index) => `sample/repo-${index}`),
      ];
      await openWorld(page, slugs, 'simple');
      const tools = page.getByRole('button', { name: '상단 도구 열기' });
      if (await tools.isVisible()) await tools.tap();
      await page.getByRole('button', { name: '저장소 관리' }).tap();
      const dialog = page.getByRole('dialog', { name: '저장소 관리' });
      const list = dialog.getByRole('list', { name: '월드맵 왕국' });
      const names = list.locator('.repository-edit-name');
      const first = list.getByRole('button', { name: /alpha 순서 변경/ });
      const remove = list.getByRole('button', { name: `${alpha} 제거` });
      const slot = list.locator('[data-insertion-slot]');
      const listHeight = () =>
        list.evaluate((node) => node.getBoundingClientRect().height);
      for (const control of [first, remove]) {
        await expect(control).toHaveCSS('width', '44px');
        await expect(control).toHaveCSS('height', '44px');
      }
      await names.first().tap();
      await expect(names.first()).toHaveAttribute('aria-expanded', 'true');
      await names.first().tap();
      await mockKeyboardViewport(page, { height: 156, offsetTop: 0 });
      const body = dialog.locator('.dialog-body');
      await expect(body).toHaveCSS('overflow-y', 'auto');
      await first.scrollIntoViewIfNeeded();
      const view = (await body.boundingBox())!;
      const box = (await first.boundingBox())!;
      const point = {
        x: Math.round(box.x + box.width / 2),
        y: Math.round(box.y + box.height / 2),
      };
      const scrollTop = () => body.evaluate((node) => node.scrollTop);
      const start = await scrollTop();
      const height = await listHeight();
      expect(height).toBe(slugs.length * 44 + 2);
      const touch = await context.newCDPSession(page);
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [point],
      });
      await expect(list.locator('[data-dragging]')).toHaveCount(1);
      await expect(slot).toHaveCount(0);
      expect(await scrollTop()).toBe(start);
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: point.x, y: point.y + 8 }],
      });
      await expect(slot).toHaveCSS('outline-style', 'dashed');
      expect(await listHeight()).toBe(height);
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: point.x, y: Math.floor(view.y + view.height - 3) }],
      });
      await expect.poll(scrollTop).toBeGreaterThan(start + 20);
      await expect(names.first()).toHaveText(noPlaza);
      expect(await listHeight()).toBe(height);
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchCancel',
        touchPoints: [],
      });
      await expect(list.locator('[data-dragging]')).toHaveCount(0);
      await expect(slot).toHaveCount(0);
      expect(await listHeight()).toBe(height);
      await expect(names).toHaveText(slugs);
      await expect(
        dialog.getByRole('button', { name: '저장', exact: true }),
      ).toBeDisabled();
      expect(savedRepositories(page)).toEqual(slugs);
    });
  });

  test('키보드로 선택을 바꾸고 저장한다', async ({ page }) => {
    await openWorld(page);
    const { dialog, options, save } = await openAccountList(page);
    await options.getByLabel(added).focus();
    await page.keyboard.press('Space');
    await expect(options.getByLabel(added)).toBeChecked();
    await save.focus();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
    await expect.poll(() => savedRepositories(page)).toEqual([alpha, added]);
  });

  test('미저장 선택이 있을 때 직접 입력으로 추가해도 선택을 유지한다', async ({
    page,
  }) => {
    await openWorld(page, [alpha, noPlaza]);
    const { dialog, options, save, summary } = await openAccountList(page);
    await options.getByLabel(noPlaza).uncheck();
    const input = dialog.getByLabel('GitHub 계정 또는 저장소');
    await input.fill(added);
    await dialog.getByRole('button', { name: '추가', exact: true }).click();

    // 직접 입력도 체크 변경과 같은 초안에 들어가고, 저장 전에는 지도가 그대로입니다.
    await expect(dialog).toBeVisible();
    await expect(summary).toHaveText('추가 1개 · 제거 1개');
    await expect(
      dialog
        .getByRole('list', { name: '월드맵 왕국' })
        .locator('.repository-edit-name'),
    ).toHaveText([alpha, added]);
    await expect(page.getByRole('region', { name: 'added' })).toHaveCount(0);
    expect(savedRepositories(page)).toEqual([alpha, noPlaza]);
    await save.click();
    await expect(dialog).toBeHidden();
    await expect.poll(() => savedRepositories(page)).toEqual([alpha, added]);
  });

  test('이미 편집 목록에 있는 저장소를 입력하면 요청 없이 안내한다', async ({
    page,
  }) => {
    const github = await openWorld(page);
    await page.getByRole('button', { name: '저장소 관리' }).click();
    const dialog = page.getByRole('dialog', { name: '저장소 관리' });
    await dialog
      .getByLabel('GitHub 계정 또는 저장소')
      .fill(`https://github.com/${alpha}`);
    await dialog.getByRole('button', { name: '추가', exact: true }).click();

    await expect(dialog.getByRole('alert')).toHaveText(
      `${alpha} · 이미 편집 목록에 있는 저장소입니다.`,
    );
    await expect(dialog.getByRole('status')).toHaveText('변경 없음');
    expect(github.count('repository')).toBe(0);

    // 추가 예정인 저장소를 다시 입력해도 접근을 다시 확인하지 않습니다.
    const input = dialog.getByLabel('GitHub 계정 또는 저장소');
    const add = dialog.getByRole('button', { name: '추가', exact: true });
    await input.fill(added);
    await add.click();
    await expect(dialog.getByRole('status')).toHaveText('추가 1개 · 제거 0개');
    expect(github.count('repository', added)).toBe(1);
    await input.fill(added);
    await add.click();
    await expect(dialog.getByRole('alert')).toHaveText(
      `${added} · 이미 편집 목록에 있는 저장소입니다.`,
    );
    await expect(dialog.getByRole('status')).toHaveText('추가 1개 · 제거 0개');
    expect(github.count('repository', added)).toBe(1);
  });

  test('편집 목록에서 제거하면 체크 상태와 맞고 취소하면 버린다', async ({
    page,
  }) => {
    await openWorld(page, [alpha, noPlaza]);
    const { dialog, options, summary } = await openAccountList(page);
    const editing = dialog.getByRole('list', { name: '월드맵 왕국' });
    const names = editing.locator('.repository-edit-name');
    await expect(names).toHaveText([alpha, noPlaza]);

    // 추가 예정은 월드맵 순서 뒤에 고른 순서로 붙습니다.
    await options.getByLabel(added).check();
    await expect(names).toHaveText([alpha, noPlaza, added]);
    await editing.getByRole('button', { name: `${noPlaza} 제거` }).click();
    await editing.getByRole('button', { name: `${added} 제거` }).click();
    await expect(names).toHaveText([alpha]);
    await expect(options.getByLabel(noPlaza)).not.toBeChecked();
    await expect(options.getByLabel(added)).not.toBeChecked();
    await expect(summary).toHaveText('추가 0개 · 제거 1개');
    await options.getByLabel(noPlaza).check();
    await expect(names).toHaveText([alpha, noPlaza]);
    await expect(summary).toHaveText('변경 없음');

    await editing.getByRole('button', { name: `${alpha} 제거` }).click();
    await dialog.getByRole('button', { name: '닫기' }).click();
    await expect(dialog).toBeHidden();
    expect(savedRepositories(page)).toEqual([alpha, noPlaza]);
    await expect(page.getByRole('region', { name: 'alpha' })).toBeVisible();
  });

  test('잘못된 입력은 요청 없이 안내한다', async ({ page }) => {
    const github = await openWorld(page);
    await page.getByRole('button', { name: '저장소 관리' }).click();
    const dialog = page.getByRole('dialog', { name: '저장소 관리' });
    await dialog.getByLabel('GitHub 계정 또는 저장소').fill('a/b/c');
    await dialog.getByRole('button', { name: '추가', exact: true }).click();

    await expect(dialog.getByRole('alert')).toHaveText(
      'owner, owner/repo 또는 GitHub 저장소 주소를 입력하세요.',
    );
    expect(github.count('repository')).toBe(0);
    expect(github.count('owner')).toBe(0);
  });

  test('왕궁 창에서 확인을 거쳐 월드맵에서 제거한다', async ({ page }) => {
    await openWorld(page, [alpha, noPlaza]);
    await page.getByTitle('왕궁 · main').first().click();
    const palace = page.getByRole('dialog', { name: alpha });
    await expect(palace.getByRole('button', { name: '닫기' })).toBeVisible();
    const openConfirm = palace.getByRole('button', { name: '월드맵에서 제거' });
    const confirm = page.getByRole('dialog', { name: '월드맵에서 제거' });

    await openConfirm.click();
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText(`${alpha} 저장소를`);
    await expect(confirm.getByRole('button', { name: '닫기' })).toHaveCount(0);

    // 취소하면 저장소를 유지하고 왕궁 창으로 돌아갑니다.
    await confirm.getByRole('button', { name: '취소', exact: true }).click();
    await expect(confirm).toBeHidden();
    await expect(palace).toBeVisible();
    await expect(page.getByRole('region', { name: 'alpha' })).toBeVisible();

    await openConfirm.click();
    await expect(confirm).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(confirm).toBeHidden();
    await expect(palace).toBeVisible();

    await openConfirm.click();
    await expect(confirm).toBeVisible();
    await page.mouse.click(1, 1);
    await expect(confirm).toBeHidden();
    await expect(palace).toBeVisible();

    await openConfirm.click();
    await confirm.getByRole('button', { name: '제거', exact: true }).click();

    await expect(confirm).toBeHidden();
    await expect(page.getByRole('region', { name: 'alpha' })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'noplaza' })).toBeVisible();
    await expect.poll(() => savedRepositories(page)).toEqual([noPlaza]);
    await page.getByRole('button', { name: '저장소 관리' }).click();
    const order = page.getByRole('button', { name: /순서 변경, / }).first();
    await expect(order).toBeDisabled();
    await expect(order).toHaveCSS('cursor', 'not-allowed');
  });
});

test.describe('GitHub 토큰', () => {
  for (const [width, mode] of [
    [1280, 'world'],
    [390, 'simple'],
  ] as const) {
    test(`${width}px ${mode}: 인증 상태와 API 사용량에 맞춰 티켓 색과 안내를 바꾼다`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await mockGitHub(page);
      await page.addInitScript(
        ({ repo, token, mode }) => {
          localStorage.setItem(
            'agentopia.github-settings',
            JSON.stringify({
              version: 2,
              token,
              repositories: [{ slug: repo, private: false }],
            }),
          );
          localStorage.setItem('agentopia.display-mode', mode);
        },
        { repo: alpha, token, mode },
      );
      type Answer =
        { used: number } | { status: number; error: string } | 'offline';
      let answer: Answer = { used: 15 };
      await page.route('**/api/github?**', async (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (params.get('measure') !== 'refresh') return route.fallback();
        if (answer === 'offline') return route.abort();
        if ('status' in answer)
          return route.fulfill({
            status: answer.status,
            json: { error: answer.error },
          });
        return route.fulfill({
          headers: {
            'X-Agentopia-GitHub-Usage': JSON.stringify({
              core: {
                limit: 60,
                used: answer.used,
                remaining: 60 - answer.used,
              },
            }),
          },
          json: alphaReport,
        });
      });
      await page.goto('/');
      await settled(page);
      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        mode,
      );

      const ticket = page.locator('.ticket-button');
      const dialog = page.getByRole('dialog', { name: 'GitHub 연결' });
      async function expectStatus(
        next: Answer | undefined,
        label: string,
        tone: string,
        color: string,
        description: RegExp,
      ) {
        // 좁은 화면에서는 접힌 상단 도구를 펼친 뒤 조작하고 확인합니다.
        const reveal = page.getByRole('button', { name: '상단 도구 열기' });
        if (await reveal.isVisible()) await reveal.click();
        if (next) {
          answer = next;
          await page.getByRole('button', { name: '새로 고침' }).click();
          await settled(page);
          if (await reveal.isVisible()) await reveal.click();
        }
        await expect(ticket).toHaveAttribute('data-tone', tone);
        await expect(ticket).toHaveAttribute('data-filled', 'true');
        await expect(ticket).toHaveAccessibleName(label);
        await expect(ticket).toHaveAttribute('title', label);
        await expect(ticket).toHaveCSS('color', color);
        await ticket.click();
        const status = dialog.locator('.token-status');
        await expect(status).toHaveText(label);
        await expect(status).toHaveAttribute('data-tone', tone);
        await expect(status).toHaveCSS('color', color);
        await expect(dialog.locator('.token-result p')).toHaveText(description);
        await dialog.getByRole('button', { name: '닫기' }).click();
        await expect(dialog).toBeHidden();
      }

      const green = 'rgb(165, 225, 188)';
      const yellow = 'rgb(230, 196, 136)';
      const red = 'rgb(255, 182, 173)';
      const gray = 'rgb(156, 163, 175)';
      await expectStatus(
        undefined,
        '토큰 접근 확인됨',
        'verified',
        green,
        /조회했습니다/,
      );
      await expectStatus(
        { used: 48 },
        'GitHub API 한도 접근',
        'caution',
        yellow,
        /80\.0%.*48 \/ 60/,
      );
      await expectStatus(
        { used: 60 },
        'GitHub 요청 한도 도달',
        'error',
        red,
        /한도 60회를 모두 사용/,
      );
      // 사용량이 내려간 정상 조회에서는 경고가 해제됩니다.
      await expectStatus(
        { used: 15 },
        '토큰 접근 확인됨',
        'verified',
        green,
        /조회했습니다/,
      );
      await expectStatus(
        { status: 401, error: '토큰을 확인할 수 없습니다.' },
        '토큰 인증 실패',
        'error',
        red,
        /토큰을 확인할 수 없습니다/,
      );
      await expectStatus(
        { status: 404, error: '저장소를 찾을 수 없습니다.' },
        '저장소 접근 확인 필요',
        'error',
        red,
        /저장소를 찾을 수 없습니다/,
      );
      await expectStatus(
        'offline',
        '토큰 상태 확인 불가',
        'neutral',
        gray,
        /다시 시도/,
      );
      await expectStatus(
        { used: 15 },
        '토큰 접근 확인됨',
        'verified',
        green,
        /조회했습니다/,
      );
      expect(await page.content()).not.toContain(token);
    });
  }

  test('토큰을 바꾸면 이전 토큰의 늦은 사용량 응답이 티켓과 사용량을 바꾸지 않는다', async ({
    page,
  }) => {
    const next = 'github_pat_ui_next';
    await mockGitHub(page);
    await page.addInitScript(
      ({ repo, token }) => {
        if (localStorage.getItem('agentopia.github-settings')) return;
        localStorage.setItem(
          'agentopia.github-settings',
          JSON.stringify({
            version: 2,
            token,
            repositories: [{ slug: repo, private: false }],
          }),
        );
      },
      { repo: alpha, token },
    );
    // 이전 토큰의 갱신 응답은 한도를 모두 쓴 수치로 늦게 도착합니다.
    let hold = false;
    let held = 0;
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/github?**', async (route) => {
      const request = route.request();
      const params = new URL(request.url()).searchParams;
      if (params.get('measure') !== 'refresh') return route.fallback();
      const previous =
        (await request.headerValue('authorization')) === `Bearer ${token}`;
      if (previous && hold) {
        held++;
        await released;
      }
      const used = previous && hold ? 60 : 15;
      await route
        .fulfill({
          headers: {
            'X-Agentopia-GitHub-Usage': JSON.stringify({
              core: { limit: 60, used, remaining: 60 - used },
            }),
          },
          json:
            previous && hold
              ? { ...alphaReport, warnings: ['Actions'] }
              : alphaReport,
        })
        // 토큰 교체로 취소된 요청에는 응답을 보낼 수 없습니다.
        .catch(() => {});
    });
    await page.goto('/');
    await settled(page);
    const ticket = page.locator('.ticket-button');
    const usage = page.locator('.github-usage-value');
    await expect(ticket).toHaveAttribute('data-tone', 'verified');
    await expect(usage).toContainText('25.0%');

    const refresh = page.getByRole('button', { name: '새로 고침' });
    await expect(refresh).toHaveAttribute('data-status', 'success');
    hold = true;
    await refresh.click();
    await expect.poll(() => held).toBe(1);
    await expect(refresh).toHaveAttribute('data-status', 'loading');
    await ticket.click();
    const connect = page.getByRole('dialog', { name: 'GitHub 연결' });
    await connect.getByLabel('GitHub 토큰').fill(next);
    await connect.getByRole('button', { name: '토큰 변경' }).click();
    await page
      .getByRole('dialog', { name: '저장소 관리' })
      .getByRole('button', { name: '닫기' })
      .click();
    await settled(page);
    await expect(ticket).toHaveAccessibleName('토큰 접근 확인됨');
    await expect(usage).toContainText('25.0%');

    await expect(refresh).toHaveAttribute('data-status', 'success');
    release();
    await refresh.click();
    await settled(page);
    await expect(refresh).toHaveAttribute('data-status', 'success');
    await expect(refresh.locator('svg')).toHaveCSS('animation-name', 'none');
    await expect(ticket).toHaveAccessibleName('토큰 접근 확인됨');
    await expect(ticket).toHaveAttribute('data-tone', 'verified');
    await expect(usage).toContainText('25.0%');
  });

  test('연결하면 요청에 토큰을 싣고, 해제하면 싣지 않는다', async ({
    page,
  }) => {
    const github = await openWorld(page);
    expect(github.calls.every((call) => !call.authorization)).toBe(true);

    await page.getByRole('button', { name: 'GitHub 연결' }).click();
    const connect = page.getByRole('dialog', { name: 'GitHub 연결' });
    await connect.getByLabel('GitHub 토큰').fill(token);
    const before = github.calls.length;
    await connect.getByRole('button', { name: '토큰 연결' }).click();

    // 연결 뒤에는 바로 저장소를 고를 수 있게 추가 창이 열립니다.
    const add = page.getByRole('dialog', { name: '저장소 관리' });
    await expect(add).toBeVisible();
    await add.getByRole('button', { name: '닫기' }).click();
    const status = page.getByRole('button', { name: '토큰 접근 확인됨' });
    await expect(status).toBeVisible();
    const withToken = github.calls.slice(before);
    expect(withToken.length).toBeGreaterThan(0);
    expect(
      withToken.every((call) => call.authorization === `Bearer ${token}`),
    ).toBe(true);

    await status.click();
    const afterConnect = github.calls.length;
    await page
      .getByRole('dialog', { name: 'GitHub 연결' })
      .getByRole('button', { name: '현재 토큰 연결 해제' })
      .click();
    await expect(
      page.getByRole('button', { name: 'GitHub 연결' }),
    ).toBeVisible();
    await settled(page);
    await expect.poll(() => github.calls.length).toBeGreaterThan(afterConnect);
    expect(
      github.calls.slice(afterConnect).every((call) => !call.authorization),
    ).toBe(true);
    expect(
      await page.evaluate(() =>
        localStorage.getItem('agentopia.github-settings'),
      ),
    ).not.toContain(token);
    expect(page.url()).not.toContain(token);
    expect(savedRepositories(page)).toEqual([alpha]);
  });

  test('다른 탭에서 토큰을 해제해도 비공개 왕국의 주소는 유지한다', async ({
    page,
    context,
  }) => {
    const other = await context.newPage();
    const github = await mockGitHub(page);
    await mockGitHub(other);
    await page.addInitScript((initialToken) => {
      if (!localStorage.getItem('agentopia.github-settings'))
        localStorage.setItem(
          'agentopia.github-settings',
          JSON.stringify({ token: initialToken }),
        );
    }, token);
    await page.route('**/api/github?**', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get('repo') !== added || !params.has('measure'))
        return route.fallback();
      if (route.request().headers().authorization !== `Bearer ${token}`)
        return route.fallback();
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
    await page.goto(`/?${new URLSearchParams({ repo: added })}`);
    const kingdom = page.getByRole('region', { name: 'added', exact: true });
    await expect(kingdom.getByTitle('왕궁 · main')).toBeVisible();
    const url = page.url();

    await other.goto('/');
    await other.evaluate(() =>
      localStorage.setItem(
        'agentopia.github-settings',
        JSON.stringify({ token: '' }),
      ),
    );
    await expect.poll(() => github.count('report', added)).toBe(1);
    expect(page.url()).toBe(url);
    await expect(kingdom).toBeVisible();
  });

  for (const reload of [false, true]) {
    test(`토큰 해제 시 확인된 비공개 왕국을 제거한다 (새로고침: ${reload})`, async ({
      page,
    }) => {
      await openWorld(page);
      await page.route('**/api/github?**', async (route) => {
        const req = route.request();
        const params = new URL(req.url()).searchParams;
        if (params.get('repo') !== added) return route.fallback();
        if (req.headers().authorization !== `Bearer ${token}`) {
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

      await page.getByRole('button', { name: 'GitHub 연결' }).click();
      const connect = page.getByRole('dialog', { name: 'GitHub 연결' });
      await connect.getByLabel('GitHub 토큰').fill(token);
      await connect.getByRole('button', { name: '토큰 연결' }).click();
      const add = page.getByRole('dialog', { name: '저장소 관리' });
      await add.getByLabel('GitHub 계정 또는 저장소').fill(added);
      await add.getByRole('button', { name: '추가', exact: true }).click();
      await add.getByRole('button', { name: '저장', exact: true }).click();
      await expect(add).toBeHidden();
      const privateKingdom = page.getByRole('region', { name: 'added' });
      const palace = privateKingdom.getByTitle('왕궁 · main');
      await expect(palace).toBeVisible();
      expect(savedRepositories(page)).toEqual([alpha, added]);
      expect(page.url()).not.toContain(token);

      if (reload) {
        await page.reload();
        await expect(palace).toBeVisible();
        expect(savedRepositories(page)).toEqual([alpha, added]);
      }

      await page.getByRole('button', { name: '토큰 접근 확인됨' }).click();
      await connect
        .getByRole('button', { name: '현재 토큰 연결 해제' })
        .click();
      await expect(privateKingdom).toHaveCount(0);
      await expect(page.getByRole('region', { name: 'alpha' })).toBeVisible();
      expect(savedRepositories(page)).toEqual([alpha]);
      expect(page.url()).not.toContain(token);
    });
  }
});

type VisibleArea = { height: number; offsetTop: number };

async function mockKeyboardViewport(
  page: Page,
  area: VisibleArea | null,
  event: 'resize' | 'scroll' = 'resize',
) {
  // 실제 키보드 대신 가시 영역만 바꿉니다. 레이아웃 뷰포트는 그대로 둡니다.
  await page.evaluate(
    ({ area, event }) => {
      const viewport = window.visualViewport;
      if (!viewport) throw new Error('VisualViewport is required');
      for (const key of ['height', 'offsetTop'] as const) {
        if (area) {
          Object.defineProperty(viewport, key, {
            configurable: true,
            value: area[key],
          });
        } else {
          Reflect.deleteProperty(viewport, key);
        }
      }
      viewport.dispatchEvent(new Event(event));
    },
    { area, event },
  );
}

async function expectInVisibleArea(control: Locator, area: VisibleArea) {
  await expect
    .poll(() =>
      control.evaluate((node, { height, offsetTop }) => {
        const rect = node.getBoundingClientRect();
        const body = node.closest('.dialog-body')?.getBoundingClientRect();
        return (
          rect.height > 0 &&
          rect.top >= Math.max(offsetTop, body?.top ?? offsetTop) - 1 &&
          rect.bottom <=
            Math.min(offsetTop + height, body?.bottom ?? Infinity) + 1
        );
      }, area),
    )
    .toBe(true);
}

async function expectRepositoryFocusOutline(input: Locator) {
  await expect(input).toBeFocused();
  const measure = () =>
    input.evaluate((node) => {
      const body = node.closest<HTMLElement>('.dialog-body');
      const viewport = window.visualViewport;
      if (!body || !viewport) throw new Error('Expected dialog and viewport');

      const style = getComputedStyle(node);
      const outset =
        parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
      const field = node.getBoundingClientRect();
      const box = body.getBoundingClientRect();
      const scrolls = getComputedStyle(body).overflowY === 'auto';
      const width = scrolls ? body.clientWidth : box.width;
      const height = scrolls ? body.clientHeight : box.height;
      const outline = {
        top: field.top - outset,
        right: field.right + outset,
        bottom: field.bottom + outset,
        left: field.left - outset,
      };
      const clip = {
        top: Math.max(box.top, viewport.offsetTop),
        right: Math.min(box.left + width, viewport.offsetLeft + viewport.width),
        bottom: Math.min(
          box.top + height,
          viewport.offsetTop + viewport.height,
        ),
        left: Math.max(box.left, viewport.offsetLeft),
      };
      return {
        focusVisible: node.matches(':focus-visible'),
        style: style.outlineStyle,
        color: style.outlineColor,
        width: style.outlineWidth,
        offset: style.outlineOffset,
        outline,
        clip,
        contained:
          outline.top >= clip.top - 0.5 &&
          outline.right <= clip.right + 0.5 &&
          outline.bottom <= clip.bottom + 0.5 &&
          outline.left >= clip.left - 0.5,
      };
    });
  await expect.poll(measure).toMatchObject({
    focusVisible: true,
    style: 'solid',
    color: 'rgb(240, 209, 143)',
    width: '2px',
    offset: '4px',
    contained: true,
  });
  console.info('저장소 입력 외곽선과 클리핑 경계', await measure());
}

for (const mode of ['world', 'simple'] as const) {
  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 1280, height: 400 },
    { width: 390, height: 844 },
    { width: 411, height: 844 },
  ]) {
    test(`저장소 입력 외곽선: ${mode}, ${viewport.width}×${viewport.height}`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await openWorld(page, [alpha], mode);
      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        mode,
      );
      const tools = page.getByRole('button', { name: '상단 도구 열기' });
      if (await tools.isVisible()) await tools.click();
      await page
        .getByRole('button', { name: '저장소 관리', exact: true })
        .click();

      const dialog = page.getByRole('dialog', { name: '저장소 관리' });
      const input = dialog.getByLabel('GitHub 계정 또는 저장소');
      const close = dialog.getByRole('button', { name: '닫기' });
      await expect(dialog.locator('.dialog-body')).toHaveCSS(
        'overflow-y',
        'clip',
      );
      await close.focus();
      await page.keyboard.press('Tab');
      await expectRepositoryFocusOutline(input);

      await input.fill(owner);
      await dialog.getByRole('button', { name: '목록 보기' }).click();
      const options = dialog.getByRole('group', { name: '저장소 선택' });
      await expect(
        options.getByRole('checkbox', { name: added }),
      ).toBeVisible();
      await input.click();
      await expectRepositoryFocusOutline(input);
      await close.click();
      await expect(dialog).toBeHidden();
    });
  }
}

async function tapWithoutAutoScroll(page: Page, control: Locator) {
  const box = await control.boundingBox();
  if (!box) throw new Error('Expected a touch target');
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

test.describe('모바일 팝업의 모의 키보드', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  for (const scenario of [
    {
      title: '저장소 관리',
      label: 'GitHub 계정 또는 저장소',
      value: owner,
      action: '목록 보기',
      offsetTop: 0,
      mode: 'world',
    },
    {
      title: '저장소 관리',
      label: 'GitHub 계정 또는 저장소',
      value: owner,
      action: '목록 보기',
      offsetTop: 0,
      mode: 'simple',
    },
    {
      title: '저장소 관리',
      label: 'GitHub 계정 또는 저장소',
      value: added,
      action: '추가',
      offsetTop: 0,
      mode: 'world',
    },
    {
      title: 'GitHub 연결',
      label: 'GitHub 토큰',
      value: token,
      action: '토큰 연결',
      offsetTop: 110,
      mode: 'world',
    },
  ] as const) {
    const { mode } = scenario;
    test(`${scenario.action} (${mode}): 입력과 본문 스크롤, 키보드 닫기 후 복원`, async ({
      page,
    }) => {
      await openWorld(page, [alpha], mode);
      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        mode,
      );
      const toolbar = page.getByRole('button', { name: '상단 도구 열기' });
      if (await toolbar.isVisible()) await toolbar.tap();
      await page
        .getByRole('button', { name: scenario.title, exact: true })
        .tap();

      const dialog = page.getByRole('dialog', { name: scenario.title });
      const input = dialog.getByLabel(scenario.label);
      const close = dialog.getByRole('button', { name: '닫기' });
      const heading = dialog.getByRole('heading', { name: scenario.title });
      // 연 직후 높이가 몇 px 달라질 수 있어, 배치가 멈춘 뒤의 위치를 기준으로 삼습니다.
      let original = await dialog.boundingBox();
      await expect
        .poll(async () => {
          const previous = original;
          await page.waitForTimeout(200);
          original = await dialog.boundingBox();
          return JSON.stringify(original) === JSON.stringify(previous);
        })
        .toBe(true);
      if (!original) throw new Error('팝업의 최초 위치를 확인할 수 없습니다.');
      const settledBox = original;
      await input.tap();
      await expect(input).toBeFocused();

      const area = { height: 156, offsetTop: 0 };
      await mockKeyboardViewport(page, area);
      await expectInVisibleArea(dialog, area);
      if (scenario.offsetTop) {
        area.offsetTop = scenario.offsetTop;
        await mockKeyboardViewport(page, area, 'scroll');
      }
      await expectInVisibleArea(dialog, area);
      await expectInVisibleArea(heading, area);
      await expectInVisibleArea(close, area);
      await expectInVisibleArea(input, area);
      if (scenario.title === '저장소 관리') {
        await expectRepositoryFocusOutline(input);
      }
      await page.keyboard.insertText(scenario.value);
      await expect(input).toHaveValue(scenario.value);

      // 키보드가 닫혀도 입력란이 포커스를 유지하는 경우를 검사합니다.
      await mockKeyboardViewport(page, null);
      await expect
        .poll(async () => {
          const restored = await dialog.boundingBox();
          if (!restored) return Infinity;
          return Math.max(
            ...(['x', 'y', 'width', 'height'] as const).map((key) =>
              Math.abs(restored[key] - settledBox[key]),
            ),
          );
        })
        .toBeLessThanOrEqual(1);
      await expect(close).toBeInViewport();
      await expect(input).toHaveValue(scenario.value);
      await expect(input).toBeFocused();
      if (scenario.title === '저장소 관리') {
        await expectRepositoryFocusOutline(input);
      }

      await mockKeyboardViewport(page, area);
      await expectInVisibleArea(dialog, area);
      await expectInVisibleArea(input, area);
      const action = dialog.getByRole('button', {
        name: scenario.action,
        exact: true,
      });
      if (scenario.action === '토큰 연결') {
        const scrolled = await action.evaluate((button) => {
          const body = button.closest<HTMLElement>('.dialog-body');
          if (!body) throw new Error('Expected a scrollable dialog body');
          const before = body.scrollTop;
          body.scrollTop +=
            button.getBoundingClientRect().bottom -
            body.getBoundingClientRect().bottom +
            2;
          return body.scrollTop > before;
        });
        expect(scrolled).toBe(true);
      } else {
        await expect(dialog.locator('.dialog-body')).toHaveCSS(
          'overflow-y',
          'auto',
        );
        await expect(dialog.locator('.repository-results')).toHaveCSS(
          'overflow-y',
          'visible',
        );
        await expectInVisibleArea(input, area);
      }
      await expect(input).toBeFocused();
      await expectInVisibleArea(heading, area);
      await expectInVisibleArea(close, area);
      await expectInVisibleArea(action, area);
      await tapWithoutAutoScroll(page, action);

      if (scenario.action === '목록 보기') {
        const option = dialog
          .getByRole('group', { name: '저장소 선택' })
          .getByRole('checkbox', { name: added });
        const save = dialog.getByRole('button', { name: '저장', exact: true });
        const body = dialog.locator('.dialog-body');
        const results = dialog.locator('.repository-results');
        await expect(option).toBeVisible();
        await input.tap();
        await expectRepositoryFocusOutline(input);
        // Move only the outline past the upper scrollport edge, not the field.
        const scrollTop = await body.evaluate((element) => {
          element.scrollTop += 4;
          return element.scrollTop;
        });
        expect(scrollTop).toBeGreaterThanOrEqual(4);
        await expectInVisibleArea(input, area);
        await mockKeyboardViewport(page, area, 'scroll');
        await expectRepositoryFocusOutline(input);

        await option.scrollIntoViewIfNeeded();
        await expectInVisibleArea(option, area);
        await tapWithoutAutoScroll(page, option);
        await expect(option).toBeChecked();
        await save.scrollIntoViewIfNeeded();
        await expectInVisibleArea(save, area);
        await expect(save).toBeEnabled();
        expect(
          await body.evaluate((element) => element.scrollTop),
        ).toBeGreaterThan(0);
        expect(savedRepositories(page)).toEqual([alpha]);

        const middle = { height: 270, offsetTop: 40 };
        await mockKeyboardViewport(page, middle);
        await expect(body).toHaveCSS('overflow-y', 'clip');
        await expect(results).toHaveCSS('overflow-y', 'auto');
        await expectInVisibleArea(dialog, middle);
        await expectInVisibleArea(input, middle);
        await expectInVisibleArea(action, middle);
        await expectInVisibleArea(save, middle);
        await tapWithoutAutoScroll(page, input);
        await expectRepositoryFocusOutline(input);
        await results.evaluate((element) => {
          element.scrollTop = 0;
        });
        const before = await Promise.all([
          input.boundingBox(),
          save.boundingBox(),
        ]);
        const scroll = await results.evaluate((element) => {
          element.scrollTop = element.scrollHeight;
          return { top: element.scrollTop, height: element.clientHeight };
        });
        expect(scroll.top).toBeGreaterThan(0);
        expect(scroll.height).toBeGreaterThan(0);
        const after = await Promise.all([
          input.boundingBox(),
          save.boundingBox(),
        ]);
        expect(after).toEqual(before);
        console.info('모의 키보드 저장소 관리 배치', {
          middle,
          scroll,
          before,
          after,
        });

        await mockKeyboardViewport(page, null);
        await expect(dialog).not.toHaveAttribute(
          'data-constrained-viewport',
          '',
        );
        await expect(body).toHaveCSS('overflow-y', 'clip');
        await expect(input).toBeInViewport();
        await expectRepositoryFocusOutline(input);
        await expect(save).toBeInViewport();
        await tapWithoutAutoScroll(page, close);
        await expect(dialog).toBeHidden();
      } else if (scenario.action === '추가') {
        // 직접 입력은 초안에 들어가고, 저장해야 지도에 반영됩니다.
        const save = dialog.getByRole('button', { name: '저장', exact: true });
        await expect(save).toBeEnabled();
        expect(savedRepositories(page)).toEqual([alpha]);
        await mockKeyboardViewport(page, null);
        await save.scrollIntoViewIfNeeded();
        await tapWithoutAutoScroll(page, save);
        await expect(dialog).toBeHidden();
        await expect(page.getByRole('region', { name: 'added' })).toBeVisible();
      } else {
        await expect(dialog).toBeHidden();
        await expect(
          page.getByRole('dialog', { name: '저장소 관리' }),
        ).toBeVisible();
      }
    });
  }
});

test.describe('표시 모드', () => {
  test('간단 모드로 바꿔도 배치와 요청 수가 그대로이고 선택이 유지된다', async ({
    page,
  }) => {
    const github = await openWorld(page);
    const toggle = page.getByRole('button', { name: '간단 모드' });
    const root = page.locator('[data-display-mode]');
    await expect(root).toHaveAttribute('data-display-mode', 'world');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(toggle).toHaveAccessibleDescription(
      '현재: 월드 모드 · 간단 모드로 전환',
    );

    const positions = () =>
      page
        .locator(
          '.kingdom, .heritage-slot, .branch-road-node, .facility-marker, .monster-marker',
        )
        .evaluateAll((nodes) =>
          nodes.map((node) => {
            const box = node.getBoundingClientRect();
            return [box.x, box.y, box.width, box.height].map(Math.round);
          }),
        );
    const before = await positions();
    const requests = github.calls.length;

    await toggle.click();
    await expect(root).toHaveAttribute('data-display-mode', 'simple');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(toggle).toHaveAccessibleDescription(
      '현재: 간단 모드 · 월드 모드로 전환',
    );
    await expect.poll(positions).toEqual(before);
    // 이후에 보낸 요청(PR #12 집계)이 도착할 때까지 모드 전환으로 생긴 요청이 없습니다.
    await page.getByRole('button', { name: /PR #12/ }).click();
    await expect(
      page.getByRole('dialog').getByRole('button', { name: '커밋 2개' }),
    ).toBeVisible();
    expect(github.calls.slice(requests).map(({ kind }) => kind)).toEqual([
      'summary',
    ]);
    await page.keyboard.press('Escape');

    await page.reload();
    await settled(page);
    await expect(root).toHaveAttribute('data-display-mode', 'simple');

    // 같은 단추를 다시 누르면 월드 모드로 돌아옵니다.
    await toggle.click();
    await expect(root).toHaveAttribute('data-display-mode', 'world');
    await expect.poll(positions).toEqual(before);
  });
});

test('다른 탭의 순서 저장·모드 변경은 현재 탭의 구성과 초안에 영향을 주지 않는다', async ({
  page,
  context,
}) => {
  const github = await openWorld(page, [alpha, noPlaza, empty]);
  const other = await context.newPage();
  const otherGitHub = await mockGitHub(other);
  const params = new URLSearchParams([
    ['repo', noPlaza],
    ['repo', alpha],
    ['mode', 'simple'],
  ]);
  await other.goto(`/?${params}`);
  await settled(other);
  const order = '저장소 관리';
  for (const tab of [page, other])
    await tab.getByRole('button', { name: '저장소 관리' }).click();
  const dialog = page.getByRole('dialog', { name: order });
  await dialog
    .getByRole('button', { name: /alpha 순서 변경, 1/ })
    .press('ArrowDown');
  const otherDialog = other.getByRole('dialog', { name: order });
  const callCount = github.calls.length;
  const otherCallCount = otherGitHub.calls.length;
  const historyLength = await other.evaluate(() => history.length);
  await otherDialog
    .getByRole('button', { name: /alpha 순서 변경, 2/ })
    .press('ArrowUp');
  await otherDialog.getByRole('button', { name: '저장', exact: true }).click();
  await other.getByRole('button', { name: '간단 모드' }).click();

  await expect(dialog).toBeVisible();
  expect(savedRepositories(page)).toEqual([alpha, noPlaza, empty]);
  expect(savedRepositories(other)).toEqual([alpha, noPlaza]);
  expect(new URL(other.url()).searchParams.get('mode')).toBe('world');
  await expect(other.locator('[data-display-mode="world"]')).toBeVisible();
  expect(await other.evaluate(() => history.length)).toBe(historyLength);
  expect(github.calls).toHaveLength(callCount);
  expect(otherGitHub.calls).toHaveLength(otherCallCount);

  await other.evaluate(
    (query) => history.pushState(null, '', `/?${query}`),
    params.toString(),
  );
  await other.goBack();
  await other.goForward();
  await expect(other.locator('[data-display-mode="simple"]')).toBeVisible();
  await expect(other.locator('.kingdom-region').first()).toHaveAccessibleName(
    'noplaza',
  );
  expect(otherGitHub.calls).toHaveLength(otherCallCount);
});

test('공유 주소를 우선하고 기본 주소에서만 레거시 구성을 이전한다', async ({
  page,
}) => {
  await mockGitHub(page);
  await page.addInitScript(
    ({ first, second, restricted, pat }) => {
      if (localStorage.getItem('agentopia.github-settings')) return;
      localStorage.setItem(
        'agentopia.github-settings',
        JSON.stringify({
          token: pat,
          version: 2,
          repositories: [
            { slug: first, private: false },
            { slug: restricted, private: true },
            { slug: second, private: false },
          ],
        }),
      );
      localStorage.setItem('agentopia.display-mode', 'simple');
    },
    { first: noPlaza, second: alpha, restricted: added, pat: token },
  );
  const params = new URLSearchParams([
    ['repo', alpha.toUpperCase()],
    ['repo', 'bad/path/format'],
    ['repo', alpha],
    ['mode', 'unsupported'],
  ]);
  await page.goto(`/?${params}`);
  await settled(page);
  await expect(page.locator('[data-display-mode="world"]')).toBeVisible();
  await expect(page.locator('.kingdom-region')).toHaveCount(1);
  expect(
    await page.evaluate(() => localStorage.getItem('agentopia.display-mode')),
  ).toBe('simple');
  expect(
    await page.evaluate(() => ({
      repositories: JSON.parse(
        localStorage.getItem('agentopia.github-settings')!,
      ).repositories,
    })),
  ).toEqual({
    repositories: [
      { slug: noPlaza, private: false },
      { slug: added, private: true },
      { slug: alpha, private: false },
    ],
  });

  const tools = page.getByRole('button', { name: '상단 도구 열기' });
  if (await tools.isVisible()) await tools.click();
  const sharedUrl = page.url();
  const connect = page.getByRole('dialog', { name: 'GitHub 연결' });
  await page.getByRole('button', { name: '토큰 접근 확인됨' }).click();
  await connect.getByRole('button', { name: '현재 토큰 연결 해제' }).click();

  if (await tools.isVisible()) await tools.click();
  const replacement = 'github_pat_ui_replacement';
  await page.getByRole('button', { name: 'GitHub 연결', exact: true }).click();
  await connect.getByLabel('GitHub 토큰').fill(replacement);
  await connect.getByRole('button', { name: '토큰 연결' }).click();
  await expect(page.getByRole('dialog', { name: '저장소 관리' })).toBeVisible();
  expect(page.url()).toBe(sharedUrl);

  await page.goto('/');
  await settled(page);
  expect(savedRepositories(page)).toEqual([noPlaza, alpha]);
  await expect(page.locator('[data-display-mode="simple"]')).toBeVisible();
  expect(page.url()).not.toContain(token);
  expect(page.url()).not.toContain(replacement);
  expect(
    await page.evaluate(() => ({
      mode: localStorage.getItem('agentopia.display-mode'),
      settings: JSON.parse(localStorage.getItem('agentopia.github-settings')!),
    })),
  ).toEqual({
    mode: null,
    settings: {
      token: replacement,
      version: 2,
      worldRevision: expect.any(String),
    },
  });

  await page.goto('/');
  await expect(page.locator('.kingdom-region')).toHaveAccessibleName(
    'agentopia',
  );
  await expect(page.locator('[data-display-mode="world"]')).toBeVisible();
  expect(new URL(page.url()).search).toBe('');
});

test('마지막 왕국을 제거하면 빈 주소 구성을 새로고침해도 유지한다', async ({
  page,
}) => {
  await openWorld(page);
  await page.getByTitle('왕궁 · main').click();
  await page.getByRole('button', { name: '월드맵에서 제거' }).click();
  await page
    .getByRole('dialog', { name: '월드맵에서 제거' })
    .getByRole('button', { name: '제거', exact: true })
    .click();
  expect(savedRepositories(page)).toEqual(['']);
  await page.reload();
  await expect(page.locator('.kingdom-region')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '새로 고침' })).toBeDisabled();
  expect(savedRepositories(page)).toEqual(['']);
  await page.getByRole('button', { name: '저장소 관리' }).click();
  await expect(page.getByRole('button', { name: /순서 변경, / })).toHaveCount(
    0,
  );
});

test('사용자 순서에서 추가한 왕국은 끝에 놓이고 제거 후에도 상대 순서는 유지된다', async ({
  page,
}) => {
  await openWorld(page, [alpha, noPlaza, empty]);
  await page.getByRole('button', { name: '저장소 관리' }).click();
  const order = page.getByRole('dialog', { name: '저장소 관리' });
  await order
    .getByRole('button', { name: /alpha 순서 변경, 1/ })
    .press('ArrowDown');
  await order.getByRole('button', { name: '저장', exact: true }).click();

  await page.getByRole('button', { name: '저장소 관리' }).click();
  const add = page.getByRole('dialog', { name: '저장소 관리' });
  await add.getByLabel('GitHub 계정 또는 저장소').fill(added);
  await add.getByRole('button', { name: '추가', exact: true }).click();
  await add.getByRole('button', { name: '저장', exact: true }).click();
  await expect
    .poll(() => savedRepositories(page))
    .toEqual([noPlaza, alpha, empty, added]);

  await page
    .getByRole('region', { name: 'alpha', exact: true })
    .getByTitle(/^왕궁 · /)
    .click();
  await page.getByRole('button', { name: '월드맵에서 제거' }).click();
  await page
    .getByRole('dialog', { name: '월드맵에서 제거' })
    .getByRole('button', { name: '제거', exact: true })
    .click();
  await expect
    .poll(() => savedRepositories(page))
    .toEqual([noPlaza, empty, added]);
});

for (const width of [411, 1280]) {
  test(`단일 저장소 관리 화면의 순서 초안은 저장 전까지 폐기할 수 있다 (${width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 850 });
    const github = await openWorld(page, [alpha, noPlaza]);
    const tools = page.getByRole('button', { name: '상단 도구 열기' });
    if (await tools.isVisible()) await tools.click();
    const open = page.getByRole('button', { name: '저장소 관리' });
    await open.click();
    const dialog = page.getByRole('dialog', { name: '저장소 관리' });
    const names = dialog.locator('.repository-edit-name');
    await expect(dialog.getByRole('tablist')).toHaveCount(0);
    const calls = github.calls.length;
    const handle = dialog.getByRole('button', {
      name: `${alpha} 순서 변경, 1/2`,
    });
    await handle.press('ArrowDown');
    await expect(names).toHaveText([noPlaza, alpha]);
    expect(savedRepositories(page)).toEqual([alpha, noPlaza]);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    if (await tools.isVisible()) await tools.click();
    await open.click();
    await expect(names).toHaveText([alpha, noPlaza]);
    await handle.press('ArrowDown');
    await dialog.getByRole('button', { name: '저장', exact: true }).click();
    await expect.poll(() => savedRepositories(page)).toEqual([noPlaza, alpha]);
    expect(github.calls).toHaveLength(calls);
  });
}

test('긴 저장소 이름을 펼쳐 확인할 수 있다', async ({ page }) => {
  await page.setViewportSize({ width: 411, height: 850 });
  const slug =
    'owner/angular-internationalization-reference-documentation-and-translation-guides-en';
  await openWorld(page, [alpha, slug]);
  const tools = page.getByRole('button', { name: '상단 도구 열기' });
  if (await tools.isVisible()) await tools.click();
  await page.getByRole('button', { name: '저장소 관리' }).click();
  const name = page
    .getByRole('dialog', { name: '저장소 관리' })
    .getByRole('button', { name: slug, exact: true });
  await expect(name).toHaveAttribute('title', slug);
  await expect(name).toHaveCSS('text-overflow', 'ellipsis');
  await name.click();
  await expect(name).toHaveAttribute('aria-expanded', 'true');
  await expect(name).toHaveCSS('white-space', 'normal');
  await name.click();
  await expect(name).toHaveAttribute('aria-expanded', 'false');
});
