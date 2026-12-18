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
import { openKingdomOrder } from './settings-helpers.ts';

const token = 'github_pat_ui_test';

function savedRepositories(page: Page) {
  return new URL(page.url()).searchParams.getAll('repo');
}

test.describe('저장소 설정', () => {
  test('owner/repo로 추가하면 왕국이 생기고 새로 고침해도 남는다', async ({
    page,
  }) => {
    const github = await openWorld(page);
    await page.getByRole('button', { name: '저장소 관리' }).click();
    await expect(page.getByRole('tab', { name: '순서 조정' })).toBeDisabled();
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
    await expect(page.getByRole('tab', { name: '순서 조정' })).toBeEnabled();
    await dialog.getByRole('button', { name: '닫기' }).click();

    await page.reload();
    await settled(page);
    await expect(page.getByRole('region', { name: 'added' })).toBeVisible();
  });

  async function openAccountList(page: Page) {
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
    await save.click();

    await expect(dialog.getByRole('alert')).toContainText(
      `${added} · 저장소에 접근할 수 없습니다.`,
    );
    // 실패한 추가는 제거로 처리하지 않고 다시 시도할 수 있게 선택으로 남깁니다.
    await expect(page.getByRole('region', { name: 'added' })).toHaveCount(0);
    await expect.poll(() => savedRepositories(page)).toEqual([alpha]);
    await expect(options.getByLabel(added)).toBeChecked();
    await expect(options.getByLabel(noPlaza)).not.toBeChecked();
    await expect(summary).toHaveText('추가 1개 · 제거 0개');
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
    await save.click();
    await expect(save).toBeDisabled();

    await page.evaluate(() => history.forward());
    await expect.poll(() => savedRepositories(page)).toEqual([noPlaza, alpha]);
    await expect(dialog).toBeVisible();
    release();

    await expect(dialog).toBeHidden();
    await expect
      .poll(() => savedRepositories(page))
      .toEqual([noPlaza, alpha, added]);
    await expect(page.getByRole('region', { name: 'added' })).toBeVisible();
  });

  for (const mode of ['world', 'simple'] as const) {
    test(`편집 목록에서 행의 중앙을 넘어 이동하고 일괄 저장한다 (${mode})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      const github = await openWorld(page, [alpha, noPlaza, empty], mode);
      const { dialog, options, save } = await openAccountList(page);
      const list = dialog.getByRole('list', { name: '월드맵 왕국' });
      const names = list.locator('.repository-edit-name');
      const handle = list.getByRole('button', { name: /alpha 순서 변경/ });
      await handle.scrollIntoViewIfNeeded();
      const source = (await handle.boundingBox())!;
      const neighbor = (await list.getByRole('listitem').nth(1).boundingBox())!;
      const x = source.x + source.width / 2;
      const middle = neighbor.y + neighbor.height / 2;
      await page.mouse.move(x, source.y + source.height / 2);
      await page.mouse.down();
      await page.mouse.move(x, middle - 3);
      await expect(names).toHaveText([alpha, noPlaza, empty]);
      await page.mouse.move(x, middle + 3);
      await expect(names).toHaveText([noPlaza, alpha, empty]);
      await expect(save).toBeDisabled();
      await page.mouse.up();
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
      expect(savedRepositories(page)).toEqual([alpha, noPlaza, empty]);
      await save.click();
      await expect(dialog).toBeHidden();
      await expect
        .poll(() => savedRepositories(page))
        .toEqual([noPlaza, added, alpha]);
      await expect(firstKingdom).toHaveAttribute('aria-label', 'noplaza');
      await expect.poll(() => github.count('report', added)).toBe(1);
      expect(github.count('report', alpha)).toBe(1);
      expect(github.count('report', noPlaza)).toBe(1);
    });
  }

  test.describe('좁은 터치 화면의 저장소 편집', () => {
    test.use({ viewport: { width: 411, height: 844 }, hasTouch: true });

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
      await expect(remove).toHaveCSS('width', '44px');
      await expect(remove).toHaveCSS('height', '44px');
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
      const touch = await context.newCDPSession(page);
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [point],
      });
      await expect(list.locator('[data-dragging]')).toHaveCount(1);
      expect(await scrollTop()).toBe(start);
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: point.x, y: Math.floor(view.y + view.height - 3) }],
      });
      await expect.poll(scrollTop).toBeGreaterThan(start + 20);
      await expect(names.first()).toHaveText(noPlaza);
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchCancel',
        touchPoints: [],
      });
      await expect(list.locator('[data-dragging]')).toHaveCount(0);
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
    const order = page.getByRole('tab', { name: '순서 조정' });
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
      await expect(
        dialog.getByRole('tab', { name: '저장소 선택' }),
      ).toBeFocused();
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
    await expect(toggle).toHaveAccessibleDescription('현재: 월드 모드');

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
    await expect(toggle).toHaveAccessibleDescription('현재: 간단 모드');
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

for (const width of [411, 1280]) {
  test(`왕국 순서 초안은 저장할 때만 반영된다 (${width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 850 });
    const github = await openWorld(page, [alpha, noPlaza]);
    const tools = page.getByRole('button', { name: '상단 도구 열기' });
    const trigger = page.getByRole('button', { name: '저장소 관리' });
    const dialog = page.getByRole('dialog', { name: '저장소 관리' });
    const actions = dialog.locator('.kingdom-order-actions');
    const save = actions.getByRole('button', { name: '저장', exact: true });
    const cards = dialog
      .getByRole('group', { name: '왕국 목록' })
      .getByRole('button');
    const kingdoms = page.locator('.kingdom-region');
    const initialCalls = github.calls.length;

    async function openTools() {
      if (await tools.isVisible()) await tools.click();
    }

    async function openOrder() {
      await openTools();
      await openKingdomOrder(page);
      await expect(actions.getByRole('button')).toHaveCount(1);
      await expect(save).toBeDisabled();
    }

    await openOrder();
    await expect(cards.first().locator('svg')).toHaveCount(1);
    const first = (await cards.nth(0).boundingBox())!;
    const second = (await cards.nth(1).boundingBox())!;
    const startX = first.x + first.width / 2;
    const startY = first.y + first.height / 2;
    const endX = second.x + second.width * 0.8;
    const endY = startY + 18;
    const strip = dialog.getByRole('group', { name: '왕국 목록' });
    const dragged = await cards.first().getAttribute('data-kingdom');
    expect(
      await strip.evaluate((list) => list.scrollWidth <= list.clientWidth),
    ).toBe(true);

    // 넘치지 않는 목록의 가장자리를 잡고 가만히 있으면 목록과 카드가 움직이지 않습니다.
    await page.mouse.move(first.x + 6, startY);
    await page.waitForTimeout(300);
    const resting = await orderStripLayout(strip);
    const edgeWatch = await watchOrderStrip(strip);
    await page.mouse.down();
    await expect(cards.first()).toHaveAttribute('data-dragging', 'true');
    await page.waitForTimeout(300);
    await expectStillOrderStrip(edgeWatch, resting, dragged);
    await page.mouse.up();
    await expect(cards.first()).not.toHaveAttribute('data-dragging');
    await expect(save).toBeDisabled();
    expect((await orderStripLayout(strip)).scrollLeft).toBe(resting.scrollLeft);

    await page.mouse.move(startX, startY);
    await page.waitForTimeout(300);
    const centerRest = await orderStripLayout(strip);
    const centerWatch = await watchOrderStrip(strip);
    await page.mouse.down();
    await expect(cards.first()).toHaveAttribute('data-dragging', 'true');
    await page.waitForTimeout(300);
    await expectStillOrderStrip(centerWatch, centerRest, dragged);
    // 둘째 카드 안에서 가운데 기준 직전에 머무는 동안은 재배치하지 않습니다.
    const centerLine = second.x + second.width / 2;
    const shortWatch = await watchOrderStrip(strip);
    await page.mouse.move(centerLine - 3, startY, { steps: 4 });
    await page.waitForTimeout(200);
    await expectStillOrderStrip(shortWatch, centerRest, dragged);
    await expect(cards.first()).toHaveAccessibleName(/alpha.*1\/2/i);
    // 가운데 기준을 넘으면 실제로 재배치합니다.
    await page.mouse.move(centerLine + 3, startY);
    await expect(cards.first()).toHaveAccessibleName(/noplaza.*1\/2/i);
    await page.mouse.move(endX, endY, { steps: 12 });
    await expect(cards.first()).toHaveAccessibleName(/noplaza.*1\/2/i);
    await expect(save).toBeDisabled();
    const slot = cards.nth(1);
    await expect(slot).toHaveAttribute('data-dragging', 'true');
    await expect(slot).toHaveCSS('outline-style', 'dashed');
    await expect(slot.locator('svg')).toBeHidden();
    const overlay = dialog.locator('.kingdom-order-drag-card');
    await expect(overlay).toBeVisible();
    await expect(overlay).toHaveCSS('opacity', '0.5');
    await expect(cards.first()).toHaveCSS('opacity', '1');
    await expect
      .poll(async () => {
        const box = await overlay.boundingBox();
        return (
          box && [Math.round(box.x - first.x), Math.round(box.y - first.y)]
        );
      })
      .toEqual([Math.round(endX - startX), Math.round(endY - startY)]);
    await page.mouse.up();
    await expect(overlay).toHaveCount(0);
    await expect(slot).toHaveCSS('opacity', '1');
    await expect(save).toBeEnabled();
    await expect(kingdoms.first()).toHaveAccessibleName('alpha');
    expect(await savedRepositories(page)).toEqual([alpha, noPlaza]);
    await dialog.getByRole('button', { name: '닫기', exact: true }).click();
    await expect(dialog).toBeHidden();

    await openOrder();
    await expect(cards.first()).toHaveAccessibleName('alpha, 1/2');
    await cards.first().press('ArrowRight');
    await save.click();
    await expect(dialog).toBeHidden();
    await expect.poll(() => savedRepositories(page)).toEqual([noPlaza, alpha]);
    expect(github.calls).toHaveLength(initialCalls);
    await expect(kingdoms.first()).toHaveAccessibleName('noplaza');

    await openTools();
    await page.getByRole('button', { name: '간단 모드' }).click();
    await expect(kingdoms.first()).toHaveAccessibleName('noplaza');
    await openOrder();
    await expect(cards.first().locator('img')).toHaveCount(1);
    await cards.first().press('ArrowRight');
    await expect(cards.first()).toHaveAccessibleName('alpha, 1/2');
    await expect(save).toBeEnabled();
    await expect(kingdoms.first()).toHaveAccessibleName('noplaza');
    expect(await savedRepositories(page)).toEqual([noPlaza, alpha]);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    await openOrder();
    await expect(cards.first()).toHaveAccessibleName('noplaza, 1/2');
    await page.reload();
    await settled(page);
    await expect(kingdoms.first()).toHaveAccessibleName('noplaza');
    await openOrder();
    await expect(cards.first()).toHaveAccessibleName('noplaza, 1/2');
    await expect(cards.first().locator('img')).toHaveCount(1);
    const callsAfterReload = github.calls.length;
    await cards.first().press('ArrowRight');
    await save.click();
    await expect(dialog).toBeHidden();
    await expect(kingdoms.first()).toHaveAccessibleName('alpha');
    await expect.poll(() => savedRepositories(page)).toEqual([alpha, noPlaza]);
    expect(github.calls).toHaveLength(callsAfterReload);

    await page.reload();
    await settled(page);
    await expect(kingdoms.first()).toHaveAccessibleName('alpha');
    await openOrder();
    await expect(cards.first()).toHaveAccessibleName('alpha, 1/2');
  });
}

for (const grab of [-24, 24]) {
  const side = grab < 0 ? '왼쪽' : '오른쪽';
  test(`카드 ${side}을 잡아도 미리보기 중앙선으로 양방향 재배치를 판정한다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await openWorld(page, [alpha, noPlaza, empty, denied, added]);
    const tools = page.getByRole('button', { name: '상단 도구 열기' });
    if (await tools.isVisible()) await tools.click();
    await openKingdomOrder(page);
    const dialog = page.getByRole('dialog', { name: '저장소 관리' });
    const strip = dialog.getByRole('group', { name: '왕국 목록' });
    const cards = strip.getByRole('button');
    const preview = dialog.locator('.kingdom-order-drag-card');
    await expect(cards).toHaveCount(5);
    await strip.evaluate((list) => (list.scrollLeft = 50));
    const resting = await orderStripLayout(strip);
    expect(resting.scrollLeft).toBeGreaterThan(0);
    const [leftCenter, rightCenter] = await strip.evaluate((list) => {
      const origin =
        list.getBoundingClientRect().left + list.clientLeft - list.scrollLeft;
      return Array.from(
        list.querySelectorAll<HTMLButtonElement>('button[data-kingdom]'),
        (card) => origin + card.offsetLeft + card.offsetWidth / 2,
      ).slice(1, 3);
    });
    const source = (await cards.nth(1).boundingBox())!;
    const y = source.y + source.height / 2;
    const initial = resting.cards.map(({ kingdom }) => kingdom);
    const swapped = [initial[0], initial[2], initial[1], ...initial.slice(3)];

    async function holdAt(center: number, expectedOrder: typeof initial) {
      await page.mouse.move(center + grab, y);
      await expect
        .poll(async () => {
          const box = await preview.boundingBox();
          return box ? Math.abs(box.x + box.width / 2 - center) : Infinity;
        })
        .toBeLessThanOrEqual(1);
      await expect
        .poll(async () =>
          (await orderStripLayout(strip)).cards.map(({ kingdom }) => kingdom),
        )
        .toEqual(expectedOrder);
      const stop = await watchOrderStrip(strip);
      await page.waitForTimeout(220);
      const frames = await stop();
      expect(frames.length).toBeGreaterThan(3);
      for (const { layout } of frames) {
        expect(layout.scrollLeft).toBe(resting.scrollLeft);
        expect(layout.cards.map(({ kingdom }) => kingdom)).toEqual(
          expectedOrder,
        );
      }
    }

    await page.mouse.move(leftCenter + grab, y);
    await page.mouse.down();
    await expect(cards.nth(1)).toHaveAttribute('data-dragging', 'true');
    await holdAt(rightCenter - 3, initial);
    await holdAt(rightCenter + 3, swapped);
    // 같은 카드를 놓지 않고 방향을 바꿔 반대쪽 슬롯 중앙선도 확인합니다.
    await holdAt(leftCenter + 3, swapped);
    await holdAt(leftCenter - 3, initial);
    await page.mouse.up();
    await expect(preview).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: '저장' })).toBeDisabled();
  });
}

test('마우스로 넘치는 목록의 가장자리 카드를 잡고 있으면 목록이 움직이지 않는다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await openWorld(page, [alpha, noPlaza, empty, denied, added]);
  const tools = page.getByRole('button', { name: '상단 도구 열기' });
  if (await tools.isVisible()) await tools.click();
  await openKingdomOrder(page);
  const dialog = page.getByRole('dialog', { name: '저장소 관리' });
  const strip = dialog.getByRole('group', { name: '왕국 목록' });
  const cards = strip.getByRole('button');
  await expect(cards).toHaveCount(5);
  const scrollLeft = () => strip.evaluate((element) => element.scrollLeft);

  // 마지막 카드의 가운데를 목록 오른쪽 경계에 맞추어 스크롤 여유를 남깁니다.
  await strip.evaluate((list) => {
    const items = list.querySelectorAll<HTMLElement>('button[data-kingdom]');
    const last = items[items.length - 1];
    list.scrollLeft = last.offsetLeft + last.offsetWidth / 2 - list.clientWidth;
  });
  const list = (await strip.boundingBox())!;
  const last = (await cards.last().boundingBox())!;
  const dragged = await cards.last().getAttribute('data-kingdom');
  const x = Math.floor(list.x + list.width - 12);
  const y = last.y + last.height / 2;
  expect(x).toBeGreaterThan(last.x);

  await page.mouse.move(x, y);
  await page.waitForTimeout(300);
  const resting = await orderStripLayout(strip);
  expect(resting.scrollLeft).toBeGreaterThan(0);
  expect(
    await strip.evaluate(
      (element) => element.scrollWidth - element.clientWidth,
    ),
  ).toBeGreaterThan(resting.scrollLeft);

  const watch = await watchOrderStrip(strip);
  await page.mouse.down();
  await expect(cards.last()).toHaveAttribute('data-dragging', 'true');
  await page.waitForTimeout(300);
  await expectStillOrderStrip(watch, resting, dragged);

  // 경계에서 포인터를 조금만 움직이고 멈춰도 기존 가로 자동 스크롤이 작동합니다.
  await page.mouse.move(x + 2, y);
  await expect.poll(scrollLeft).toBeGreaterThan(resting.scrollLeft);
  await page.mouse.up();
  await expect(strip.locator('[data-dragging]')).toHaveCount(0);
});

test.describe('터치 왕국 순서 조정', () => {
  test.use({ viewport: { width: 390, height: 800 }, hasTouch: true });

  test('스와이프로 목록을 스크롤하고 길게 누르면 드래그하며 중단 시 복원한다', async ({
    page,
    context,
  }) => {
    await openWorld(page, [alpha, noPlaza, empty, denied, added]);
    await page.getByRole('button', { name: '상단 도구 열기' }).tap();
    await openKingdomOrder(page, 'tap');
    const strip = page.getByRole('group', { name: '왕국 목록' });
    const cards = strip.getByRole('button');
    const touch = await context.newCDPSession(page);
    const scrollLeft = () => strip.evaluate((element) => element.scrollLeft);
    const first = (await cards.first().boundingBox())!;
    const list = (await strip.boundingBox())!;
    const y = Math.round(first.y + first.height / 2);
    const point = { x: Math.round(first.x + first.width / 2), y };
    const start = () =>
      touch.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [point],
      });

    await start();
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: point.x - 35, y }],
    });
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    await expect.poll(scrollLeft).toBeGreaterThan(0);
    await expect(cards.first()).toHaveAccessibleName(/alpha.*1\/5/);

    // 오른쪽 가장자리 카드를 길게 누르고 가만히 있으면 목록이 움직이지 않습니다.
    await strip.evaluate((list) => {
      const items = list.querySelectorAll<HTMLElement>('button[data-kingdom]');
      const last = items[items.length - 1];
      list.scrollLeft =
        last.offsetLeft + last.offsetWidth / 2 - list.clientWidth;
    });
    const edgeRest = await orderStripLayout(strip);
    expect(edgeRest.scrollLeft).toBeGreaterThan(0);
    const edgeKingdom = await cards.last().getAttribute('data-kingdom');
    const edgeWatch = await watchOrderStrip(strip);
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: Math.floor(list.x + list.width - 12), y }],
    });
    await expect(strip.locator('[data-dragging]')).toHaveCount(1);
    await page.waitForTimeout(400);
    await expectStillOrderStrip(edgeWatch, edgeRest, edgeKingdom);
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    await expect(strip.locator('[data-dragging]')).toHaveCount(0);
    expect(await orderStripLayout(strip)).toEqual(edgeRest);
    await expect(cards.first()).toHaveAccessibleName(/alpha.*1\/5/);

    await strip.evaluate((element) => (element.scrollLeft = 0));
    const shortLayout = await orderCardLayout(cards.first());
    await start();
    await expect(cards.first()).toHaveAttribute('data-dragging', 'true');
    await expectDragName(page.getByRole('dialog'), shortLayout, 'alpha');
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: Math.floor(list.x + list.width - 4), y }],
    });
    await expect.poll(scrollLeft).toBeGreaterThan(40);
    await expect(cards.first()).toHaveAccessibleName(/noplaza.*1\/5/);
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchCancel',
      touchPoints: [],
    });
    await expect(cards.first()).toHaveAccessibleName(/alpha.*1\/5/);
    await expect(
      page.getByRole('button', { name: '저장', exact: true }),
    ).toBeDisabled();
  });

  test('넘치지 않는 목록의 가장자리 카드를 길게 누르고 있으면 목록이 움직이지 않는다', async ({
    page,
    context,
  }) => {
    await openWorld(page, [alpha, noPlaza]);
    const tools = page.getByRole('button', { name: '상단 도구 열기' });
    if (await tools.isVisible()) await tools.tap();
    await openKingdomOrder(page, 'tap');
    const strip = page.getByRole('group', { name: '왕국 목록' });
    const cards = strip.getByRole('button');
    await expect(cards).toHaveCount(2);
    expect(
      await strip.evaluate((list) => list.scrollWidth <= list.clientWidth),
    ).toBe(true);
    const touch = await context.newCDPSession(page);
    const first = (await cards.first().boundingBox())!;
    const point = {
      x: Math.round(first.x + 6),
      y: Math.round(first.y + first.height / 2),
    };
    const dragged = await cards.first().getAttribute('data-kingdom');
    await page.waitForTimeout(300);
    const resting = await orderStripLayout(strip);

    // 터치 시작 전부터 기록해 길게 누르기가 드래그로 바뀌는 순간도 확인합니다.
    const watch = await watchOrderStrip(strip);
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [point],
    });
    await expect(cards.first()).toHaveAttribute('data-dragging', 'true');
    await page.waitForTimeout(400);
    await expectStillOrderStrip(watch, resting, dragged);
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    await expect(strip.locator('[data-dragging]')).toHaveCount(0);
    expect((await orderStripLayout(strip)).scrollLeft).toBe(resting.scrollLeft);
    await expect(cards.first()).toHaveAccessibleName(/alpha.*1\/2/);
    await expect(
      page.getByRole('button', { name: '저장', exact: true }),
    ).toBeDisabled();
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
  for (const tab of [page, other]) await openKingdomOrder(tab);
  const dialog = page.getByRole('dialog', { name: order });
  await dialog.getByRole('button', { name: /alpha, 1/ }).press('ArrowRight');
  const otherDialog = other.getByRole('dialog', { name: order });
  const callCount = github.calls.length;
  const otherCallCount = otherGitHub.calls.length;
  const historyLength = await other.evaluate(() => history.length);
  await otherDialog
    .getByRole('button', { name: /alpha, 2/ })
    .press('ArrowLeft');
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
  ).toEqual({ mode: null, settings: { token: replacement, version: 2 } });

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
  await expect(page.getByRole('tab', { name: '순서 조정' })).toBeDisabled();
});

test('사용자 순서에서 추가한 왕국은 끝에 놓이고 제거 후에도 상대 순서는 유지된다', async ({
  page,
}) => {
  await openWorld(page, [alpha, noPlaza, empty]);
  await openKingdomOrder(page);
  const order = page.getByRole('dialog', { name: '저장소 관리' });
  await order.getByRole('button', { name: /alpha, 1/ }).press('ArrowRight');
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

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`드래그 대상 카드의 이동 효과 (${reducedMotion})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    await openWorld(page, [alpha, noPlaza]);
    await openKingdomOrder(page);
    const strip = page.getByRole('group', { name: '왕국 목록' });
    const source = strip.getByRole('button', { name: /alpha,/ });
    const target = strip.getByRole('button', { name: /noplaza,/ });
    const first = (await source.boundingBox())!;
    const second = (await target.boundingBox())!;

    await strip.evaluate((element) => {
      const observer = new MutationObserver(() => {
        if (
          !element.firstElementChild
            ?.getAttribute('data-kingdom')
            ?.endsWith('/noplaza')
        )
          return;
        const moving = Array.from(element.children)
          .filter((card) =>
            card
              .getAnimations()
              .some(({ id }) => id === 'kingdom-card-reorder'),
          )
          .map((card) => card.getAttribute('data-kingdom'));
        element.setAttribute('data-observed-motion', moving.join(','));
        observer.disconnect();
      });
      observer.observe(element, { childList: true });
    });

    await page.mouse.move(
      first.x + first.width / 2,
      first.y + first.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      second.x + second.width * 0.8,
      second.y + second.height / 2,
    );
    await expect(target).toHaveAccessibleName(/noplaza, 1\/2/);
    await expect(strip).toHaveAttribute(
      'data-observed-motion',
      reducedMotion === 'reduce' ? '' : noPlaza,
    );
    await page.mouse.up();
  });
}

async function orderCardLayout(card: Locator) {
  return card.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const palace = element
      .querySelector(':scope > :is(svg, img)')!
      .getBoundingClientRect();
    const name = element
      .querySelector('.kingdom-order-name')!
      .getBoundingClientRect();
    const round = (value: number) => Math.round(value * 10) / 10;
    return {
      width: round(bounds.width),
      height: round(bounds.height),
      palaceLeft: round(palace.left - bounds.left),
      palaceTop: round(palace.top - bounds.top),
      palaceBottom: round(palace.bottom - bounds.top),
      nameLeft: round(name.left - bounds.left),
      nameTop: round(name.top - bounds.top),
      nameRight: round(name.right - bounds.left),
      nameBottom: round(name.bottom - bounds.top),
    };
  });
}

type OrderStripLayout = {
  scrollLeft: number;
  cards: {
    kingdom?: string;
    left: number;
    top: number;
    offsetLeft: number;
    offsetWidth: number;
    reordering: boolean;
  }[];
};

type OrderStripFrame = { dragging: boolean; layout: OrderStripLayout };

async function orderStripLayout(strip: Locator): Promise<OrderStripLayout> {
  return strip.evaluate((list) => ({
    scrollLeft: Math.round(list.scrollLeft),
    cards: Array.from(
      list.querySelectorAll<HTMLElement>('button[data-kingdom]'),
      (card) => {
        const box = card.getBoundingClientRect();
        return {
          kingdom: card.dataset.kingdom,
          left: Math.round(box.left),
          top: Math.round(box.top),
          offsetLeft: card.offsetLeft,
          offsetWidth: card.offsetWidth,
          reordering: card
            .getAnimations()
            .some((animation) => animation.id === 'kingdom-card-reorder'),
        };
      },
    ),
  }));
}

// Records the strip layout every animation frame until the returned stop is called.
async function watchOrderStrip(strip: Locator) {
  await strip.evaluate((list) => {
    const frames: { dragging: boolean; layout: unknown }[] = [];
    let frame = 0;
    const record = () => {
      frames.push({
        dragging: list.querySelector('[data-dragging]') !== null,
        layout: {
          scrollLeft: Math.round(list.scrollLeft),
          cards: Array.from(
            list.querySelectorAll<HTMLElement>('button[data-kingdom]'),
            (card) => {
              const box = card.getBoundingClientRect();
              return {
                kingdom: card.dataset.kingdom,
                left: Math.round(box.left),
                top: Math.round(box.top),
                offsetLeft: card.offsetLeft,
                offsetWidth: card.offsetWidth,
                reordering: card
                  .getAnimations()
                  .some((animation) => animation.id === 'kingdom-card-reorder'),
              };
            },
          ),
        },
      });
      frame = requestAnimationFrame(record);
    };
    record();
    Object.assign(list, {
      stopOrderWatch: () => {
        cancelAnimationFrame(frame);
        return frames;
      },
    });
  });
  return async () =>
    (await strip.evaluate((list) =>
      (
        list as HTMLElement & {
          stopOrderWatch: () => { dragging: boolean; layout: unknown }[];
        }
      ).stopOrderWatch(),
    )) as OrderStripFrame[];
}

async function expectStillOrderStrip(
  stop: () => Promise<OrderStripFrame[]>,
  resting: OrderStripLayout,
  dragged: string | null,
) {
  const others = (layout: OrderStripLayout) => ({
    scrollLeft: layout.scrollLeft,
    cards: layout.cards.filter(({ kingdom }) => kingdom !== dragged),
  });
  const frames = await stop();
  expect(frames.filter(({ dragging }) => dragging).length).toBeGreaterThan(3);
  for (const { layout } of frames)
    expect(others(layout)).toEqual(others(resting));
}

async function expectDragName(
  dialog: Locator,
  before: Awaited<ReturnType<typeof orderCardLayout>>,
  text: string,
) {
  const preview = dialog.locator('.kingdom-order-drag-card');
  const name = preview.locator('.kingdom-order-name');
  const label = name.locator('.kingdom-name-static');
  await expect(preview).toHaveCSS('opacity', '0.5');
  await expect(label).toBeVisible();
  await expect(label).toHaveText(text);
  await expect(name).toHaveCSS('white-space', 'nowrap');
  expect(
    await label.evaluate((element) => {
      const text = element.getBoundingClientRect();
      const clip = element.parentElement!.getBoundingClientRect();
      return text.left >= clip.left - 0.1 && text.right <= clip.right + 0.1;
    }),
  ).toBe(true);

  const layout = await orderCardLayout(preview);
  expect(layout).toEqual(before);
  expect(layout.nameTop).toBeGreaterThan(layout.palaceBottom);
  expect(layout.nameBottom).toBeLessThan(layout.height);
  expect(layout.nameLeft).toBeGreaterThan(0);
  expect(layout.nameRight).toBeLessThan(layout.width);
  await expect(dialog.locator('[data-marquee]')).toHaveCount(0);
  await expect(dialog.locator('.kingdom-name-tooltip')).toHaveCount(0);
}

async function expectTooltipFits(dialog: Locator) {
  const tooltip = dialog.locator('.kingdom-name-tooltip');
  const body = dialog.locator('.dialog-body');
  await expect
    .poll(async () => {
      const label = (await tooltip.boundingBox())!;
      const bounds = (await body.boundingBox())!;
      return (
        label.y >= bounds.y &&
        label.y + label.height <= bounds.y + bounds.height + 0.1
      );
    })
    .toBe(true);
}

const longKingdom = 'angular-internationalization-reference-ko';
const otherLongKingdom =
  'angular-internationalization-reference-documentation-and-translation-guides-en';

async function expectMarqueeStart(marquee: Locator) {
  await expect(marquee).toHaveText(longKingdom);
  await expect(marquee).toBeVisible();
  const [initial, beforeDelay, atDelay, afterDelay] = await marquee.evaluate(
    async (element) => {
      const [animation] = element.getAnimations();
      animation.pause();
      await animation.ready;
      const viewport = element.parentElement!;
      return [0, 999, 1000, 1100].map((time) => {
        animation.currentTime = time;
        return (
          element.getBoundingClientRect().left -
          viewport.getBoundingClientRect().left
        );
      });
    },
  );
  expect([initial, beforeDelay, atDelay]).toEqual([0, 0, 0]);
  expect(afterDelay).toBeLessThan(0);
}

for (const mode of ['world', 'simple'] as const) {
  test(`긴 왕국 이름은 실제 너비에 맞춰 앞뒤를 표시한다 (${mode})`, async ({
    page,
  }) => {
    await openWorld(
      page,
      [alpha, `owner/${longKingdom}`, `owner/${otherLongKingdom}`],
      mode,
    );
    await openKingdomOrder(page);
    const dialog = page.getByRole('dialog', { name: '저장소 관리' });
    const card = dialog.getByRole('button', { name: `${longKingdom}, 2/3` });
    const name = card.locator('.kingdom-name-static');
    const marquee = card.locator('[data-marquee]');
    const shortCard = dialog.getByRole('button', { name: 'alpha, 1/3' });
    await expect(shortCard.locator('.kingdom-name-static')).toHaveText('alpha');
    await expect(name).toHaveText(/^ang.*….*ko$/);
    await expect(dialog.locator('.kingdom-name-static').last()).toHaveText(
      /^ang.*….*en$/,
    );
    const shortLayout = await orderCardLayout(shortCard);
    const longLayout = await orderCardLayout(card);
    const truncated = (await name.textContent())!;

    await shortCard.hover();
    await page.mouse.down();
    await expectDragName(dialog, shortLayout, 'alpha');
    await page.mouse.up();
    await expect(dialog.locator('.kingdom-order-drag-card')).toHaveCount(0);

    await card.hover();
    await expectMarqueeStart(marquee);
    await expect(name).toBeHidden();
    await expect(card.locator('[title]')).toHaveCount(0);
    await expect(dialog.locator('.kingdom-name-tooltip')).toHaveCount(0);

    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        value: true,
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(marquee).toHaveCount(0);
    await page.evaluate(() => {
      Reflect.deleteProperty(document, 'hidden');
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(marquee).toHaveCount(1);

    await page.mouse.down();
    await expectDragName(dialog, longLayout, truncated);
    await page.mouse.up();
    await expect(dialog.locator('.kingdom-order-drag-card')).toHaveCount(0);
    await expectMarqueeStart(marquee);

    await dialog.getByRole('heading').hover();
    await expect(marquee).toHaveCount(0);
    await dialog.getByRole('button', { name: 'alpha, 1/3' }).focus();
    await page.keyboard.press('Tab');
    await expect(card).toBeFocused();
    await expectMarqueeStart(marquee);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(marquee).toHaveCount(0);
    await expect(dialog.locator('.kingdom-name-tooltip')).toHaveText(
      longKingdom,
    );
    await dialog
      .getByRole('button', { name: `${otherLongKingdom}, 3/3` })
      .hover();
    await expect(dialog.locator('.kingdom-name-tooltip')).toHaveText(
      otherLongKingdom,
    );
    await expectTooltipFits(dialog);
    await dialog.getByRole('heading').hover();
    await card.evaluate((element) => {
      element.style.flexBasis = '450px';
    });
    await expect(name).toHaveText(longKingdom);
    await expect(dialog.locator('.kingdom-name-tooltip')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
}

test.describe('긴 왕국 이름 터치', () => {
  test.use({ viewport: { width: 411, height: 800 }, hasTouch: true });

  test('이름을 짧게 탭하면 전체 이름을 표시하고 길게 누르면 드래그한다', async ({
    page,
    context,
  }) => {
    await openWorld(page, [
      `owner/${longKingdom}`,
      alpha,
      `owner/${otherLongKingdom}`,
    ]);
    await page.getByRole('button', { name: '상단 도구 열기' }).tap();
    await openKingdomOrder(page, 'tap');
    const dialog = page.getByRole('dialog', { name: '저장소 관리' });
    const card = dialog.getByRole('button', { name: `${longKingdom}, 1/3` });
    const name = card.locator('.kingdom-order-name');
    const tooltip = dialog.locator('.kingdom-name-tooltip');
    await name.tap();
    await expect(tooltip).toHaveText(longKingdom);
    await expect(dialog.locator('[data-marquee]')).toHaveCount(0);
    await expect(name).toHaveCSS('white-space', 'nowrap');
    const other = dialog.getByRole('button', {
      name: `${otherLongKingdom}, 3/3`,
    });
    const firstTooltip = (await tooltip.boundingBox())!;
    await other.locator('.kingdom-order-name').tap();
    await expect(tooltip).toHaveText(otherLongKingdom);
    await expect(tooltip).toHaveCSS(
      'color',
      await other.evaluate((element) => getComputedStyle(element).color),
    );
    expect(
      await tooltip.evaluate((element) => {
        const text = document.createRange();
        text.selectNodeContents(element);
        return text.getClientRects().length;
      }),
    ).toBeGreaterThan(1);
    await expectTooltipFits(dialog);
    const nextTooltip = (await tooltip.boundingBox())!;
    const panel = (await dialog.boundingBox())!;
    expect(nextTooltip.x).toBeGreaterThan(firstTooltip.x);
    expect(nextTooltip.x + nextTooltip.width).toBeLessThanOrEqual(
      panel.x + panel.width,
    );
    await dialog.getByRole('heading').tap();
    await expect(tooltip).toHaveCount(0);

    const label = name.locator('.kingdom-name-static');
    await expect(label).toHaveText(/^ang.*….*ko$/);
    const truncated = (await label.textContent())!;
    const before = await orderCardLayout(card);
    await name.tap();
    const box = (await name.boundingBox())!;
    const touch = await context.newCDPSession(page);
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
    });
    await expectDragName(dialog, before, truncated);
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchCancel',
      touchPoints: [],
    });
    await expect(dialog.locator('.kingdom-order-drag-card')).toHaveCount(0);
    await expect(tooltip).toHaveCount(0);
    await expect(card).toHaveAccessibleName(`${longKingdom}, 1/3`);
    await expect(label).toBeVisible();
    await expect(label).toHaveText(truncated);
    expect(await orderCardLayout(card)).toEqual(before);
  });
});

test('저장소 탭 전환은 순서 초안을 확인하고 취소하면 유지한다', async ({
  page,
}) => {
  const github = await openWorld(page, [alpha, noPlaza]);
  await openKingdomOrder(page);
  const order = page.getByRole('tab', { name: '순서 조정' });
  const selection = page.getByRole('tab', { name: '저장소 선택' });
  const calls = github.calls.length;
  await page.getByRole('button', { name: /alpha, 1/ }).press('ArrowRight');
  await expect(page.getByRole('button', { name: /alpha, 2/ })).toBeFocused();
  page.once('dialog', (confirmation) => confirmation.dismiss());
  await selection.click();
  await expect(order).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: /alpha, 2/ })).toBeVisible();
  expect(savedRepositories(page)).toEqual([alpha, noPlaza]);

  page.once('dialog', (confirmation) => confirmation.accept());
  await selection.click();
  await expect(selection).toHaveAttribute('aria-selected', 'true');
  await selection.press('ArrowRight');
  await expect(order).toBeFocused();
  await order.press('Enter');
  await expect(page.getByRole('button', { name: /alpha, 1/ })).toBeVisible();
  expect(github.calls).toHaveLength(calls);

  await page.keyboard.press('Escape');
  const trigger = page.getByRole('button', { name: '저장소 관리' });
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(selection).toHaveAttribute('aria-selected', 'true');
});

test('저장소 선택 탭의 체크 초안은 승인한 뒤에만 버린다', async ({ page }) => {
  await openWorld(page, [alpha, noPlaza]);
  await page.getByRole('button', { name: '저장소 관리' }).click();
  const dialog = page.getByRole('dialog', { name: '저장소 관리' });
  const selection = dialog.getByRole('tab', { name: '저장소 선택' });
  const order = dialog.getByRole('tab', { name: '순서 조정' });
  await dialog.getByLabel('GitHub 계정 또는 저장소').fill(owner);
  await dialog.getByRole('button', { name: '목록 보기' }).click();
  const checkbox = dialog
    .getByRole('group', { name: '저장소 선택' })
    .getByLabel(alpha);
  await checkbox.uncheck();
  page.once('dialog', (confirmation) => confirmation.dismiss());
  await order.click();
  await expect(selection).toHaveAttribute('aria-selected', 'true');
  await expect(checkbox).not.toBeChecked();
  page.once('dialog', (confirmation) => confirmation.accept());
  await order.click();
  await expect(order).toHaveAttribute('aria-selected', 'true');
  await selection.click();
  await expect(dialog.getByLabel('GitHub 계정 또는 저장소')).toHaveValue('');
  expect(savedRepositories(page)).toEqual([alpha, noPlaza]);
});
