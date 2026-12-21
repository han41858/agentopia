import type { Locator, Page } from '@playwright/test';
import { alpha, noPlaza, owner } from './fixtures.ts';
import { mockGitHub, settled } from './github.ts';
import { expect, test } from './test.ts';

const dismissedKey = 'agentopia.dismissed-app-version';
const settingsKey = 'agentopia.github-settings';
const historyKey = 'agentopia.repository-history';
const second = 'production-e2e000000002-20261217T000000Z';
const third = 'production-e2e000000003-20261217T010000Z';

type Served = {
  version?: string;
  status?: number;
  body?: string;
  hang?: boolean;
};

/** 배포의 버전 메타데이터 응답을 바꾸고 조회 횟수를 셉니다. */
async function serveVersion(page: Page, served: Served) {
  const state = { served, requests: 0 };
  await page.route('**/version.json', async (route) => {
    state.requests += 1;
    const { version, status = 200, body, hang } = state.served;
    // 응답을 끝내지 않는 서버입니다. 앱이 조회를 버릴 때까지 대기합니다.
    if (hang) return;
    await route.fulfill({
      status,
      contentType: 'application/json; charset=utf-8',
      body: body ?? JSON.stringify({ version, kind: 'production' }),
    });
  });
  return state;
}

async function open(page: Page, query = `?repo=${alpha}&mode=world`) {
  await page.addInitScript(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
  });
  await page.goto(`/${query}`);
  await settled(page);
  // 다시 불러오면 사라지는 표식입니다.
  await mark(page);
}

function mark(page: Page) {
  return page.evaluate(() => {
    document.documentElement.dataset.sameDocument = 'true';
  });
}

function sameDocument(page: Page) {
  return expect(page.locator('html')).toHaveAttribute(
    'data-same-document',
    'true',
  );
}

function reactivate(page: Page) {
  return page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
  });
}

const notice = (page: Page) =>
  page.getByRole('status', { name: '앱 업데이트' });

async function overlaps(first: Locator, other: Locator) {
  const [a, b] = [await first.boundingBox(), await other.boundingBox()];
  if (!a || !b) throw new Error('배치를 확인할 요소가 보이지 않습니다.');
  return (
    a.x < b.x + b.width &&
    b.x < a.x + a.width &&
    a.y < b.y + b.height &&
    b.y < a.y + a.height
  );
}

test('실행 중인 빌드의 식별자는 배포된 메타데이터와 같아 안내하지 않는다', async ({
  page,
  request,
}) => {
  const response = await request.get('/version.json');
  const metadata = (await response.json()) as { version: string; kind: string };
  expect(metadata.kind).toBe('development');
  expect(metadata.version).toMatch(/^development-\d{8}T\d{6}Z$/);

  // 앱이 보낸 버전 조회의 캐시 방식을 기록합니다.
  await page.addInitScript(() => {
    const send = window.fetch;
    window.fetch = (input, init) => {
      if (input === '/version.json') {
        const root = document.documentElement;
        root.dataset.versionChecks = `${root.dataset.versionChecks ?? ''}${init?.cache},`;
      }
      return send(input, init);
    };
  });
  await mockGitHub(page);
  await open(page);
  await expect(page.locator('html')).toHaveAttribute(
    'data-version-checks',
    'no-store,',
  );
  await expect(notice(page)).toHaveCount(0);
});

for (const mode of ['world', 'simple'] as const) {
  for (const width of [1280, 320]) {
    test(`새 버전 안내는 선택 전에 다시 불러오지 않고 필수 조작을 가리지 않는다 (${mode}, ${width}px)`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await mockGitHub(page);
      await serveVersion(page, { version: second });
      await open(page, `?repo=${alpha}&mode=${mode}&zoom=150`);

      const banner = notice(page);
      await expect(banner).toBeVisible();
      await expect(banner).toContainText('새 버전을 사용할 수 있습니다.');
      await expect(banner.getByRole('button')).toHaveText([
        '업데이트',
        '나중에',
      ]);
      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        mode,
      );
      const box = await banner.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      expect(box!.y + box!.height).toBeLessThanOrEqual(800);

      const zoom = page.getByRole('group', { name: '지도 배율 조절' });
      const zoomBox = (await zoom.boundingBox())!;
      expect(box!.y + box!.height).toBeLessThan(zoomBox.y);
      const legend = page.getByRole('button', { name: '범례' });
      expect(await overlaps(banner, page.locator('.world-heading'))).toBe(
        false,
      );
      expect(await overlaps(banner, page.locator('.header-tools'))).toBe(false);
      expect(await overlaps(banner, legend)).toBe(false);
      await legend.click();
      await expect(legend).toHaveAttribute('aria-expanded', 'true');
      expect(await overlaps(banner, page.locator('.world-footer'))).toBe(false);
      const last = page.locator('.kingdoms > .kingdom-region').last();
      await expect
        .poll(async () => {
          await page.evaluate(() =>
            window.scrollTo({
              top: document.documentElement.scrollHeight,
              behavior: 'instant',
            }),
          );
          return overlaps(banner, last);
        })
        .toBe(false);
      await legend.click();

      // 상단 도구를 펼쳐도 안내와 겹치지 않고 그대로 조작할 수 있습니다.
      const tools = page.getByRole('button', { name: '상단 도구 열기' });
      if (await tools.isVisible()) await tools.click();
      expect(await overlaps(banner, page.locator('.header-tools'))).toBe(false);
      await page.getByRole('button', { name: '새로 고침' }).click();
      await settled(page);
      await sameDocument(page);
      await expect(banner).toBeVisible();
    });
  }
}

test('나중에를 선택한 버전은 다시 안내하지 않고 다른 새 버전은 안내한다', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-17T03:00:00Z') });
  await mockGitHub(page);
  const version = await serveVersion(page, { version: second });
  await open(page);
  const banner = notice(page);
  await expect(banner).toBeVisible();
  expect(version.requests).toBe(1);

  await banner.getByRole('button', { name: '나중에' }).click();
  await expect(banner).toHaveCount(0);
  await sameDocument(page);
  expect(
    await page.evaluate((key) => localStorage.getItem(key), dismissedKey),
  ).toBe(second);

  // 직전 확인 직후의 재활성화는 다시 조회하지 않습니다.
  await reactivate(page);
  await page.clock.fastForward(61_000);
  expect(version.requests).toBe(1);
  await reactivate(page);
  await expect.poll(() => version.requests).toBe(2);
  await expect(banner).toHaveCount(0);

  await page.reload();
  await settled(page);
  await mark(page);
  await expect.poll(() => version.requests).toBe(3);
  await expect(banner).toHaveCount(0);

  // 실행 중 간격이 지나면 다시 조회하고, 다른 새 버전은 안내합니다.
  version.served = { version: third };
  await page.clock.fastForward(5 * 60_000);
  await expect.poll(() => version.requests).toBe(4);
  await expect(banner).toBeVisible();
  await sameDocument(page);
  expect(
    await page.evaluate((key) => localStorage.getItem(key), dismissedKey),
  ).toBe(second);
});

test('업데이트는 주소·토큰·저장소 이력을 유지한 채 다시 불러온다', async ({
  page,
}) => {
  const token = 'e2e-token';
  await page.addInitScript(
    ({ settingsKey, token }) => {
      if (!localStorage.getItem(settingsKey))
        localStorage.setItem(settingsKey, JSON.stringify({ token }));
    },
    { settingsKey, token },
  );
  await mockGitHub(page);
  await serveVersion(page, { version: second });
  const query = `?repo=${encodeURIComponent(noPlaza)}&repo=${encodeURIComponent(alpha)}&mode=simple`;
  await open(page, query);
  const url = page.url();
  expect(new URL(url).search).toBe(query);
  // 두 왕국의 이력 순서는 응답이 도착한 순서를 따르므로 항목만 비교합니다.
  const stored = () =>
    page.evaluate(
      ({ settingsKey, historyKey }) => {
        const history = JSON.parse(localStorage.getItem(historyKey) ?? '{}');
        const items: { slug: string }[] = history.items ?? [];
        return {
          settings: localStorage.getItem(settingsKey),
          history: items
            .map((item) => JSON.stringify(item))
            .sort((first, second) => first.localeCompare(second)),
        };
      },
      { settingsKey, historyKey },
    );
  await expect.poll(async () => (await stored()).history).toHaveLength(2);
  const before = await stored();
  expect(JSON.parse(before.settings!).token).toBe(token);

  const banner = notice(page);
  await expect(banner).toBeVisible();
  await sameDocument(page);
  await Promise.all([
    page.waitForEvent('load'),
    banner.getByRole('button', { name: '업데이트' }).click(),
  ]);
  await settled(page);
  await expect(page.locator('html')).not.toHaveAttribute(
    'data-same-document',
    'true',
  );
  expect(page.url()).toBe(url);
  expect(await stored()).toEqual(before);
  await expect(page.locator('[data-display-mode]')).toHaveAttribute(
    'data-display-mode',
    'simple',
  );
  const regions = page.locator('.kingdom-region');
  await expect(regions).toHaveCount(2);
  await expect(regions.first()).toHaveAccessibleName('noplaza');
});

test('팝업의 저장하지 않은 변경이 있는 동안에는 업데이트하지 않는다', async ({
  page,
}) => {
  await mockGitHub(page);
  await serveVersion(page, { version: second });
  await open(page, `?repo=${alpha}&repo=${noPlaza}&mode=world`);
  const banner = notice(page);
  const update = banner.getByRole('button', { name: '업데이트' });
  await expect(update).toBeVisible();

  await page.getByRole('button', { name: '저장소 관리' }).click();
  const dialog = page.getByRole('dialog', { name: '저장소 관리' });
  await dialog.getByLabel('GitHub 계정 또는 저장소').fill(owner);
  await dialog.getByRole('button', { name: '목록 보기' }).click();
  const checkbox = dialog
    .getByRole('group', { name: '저장소 선택' })
    .getByLabel(alpha);
  await checkbox.uncheck();

  // 모달 팝업이 열려 있으면 안내는 팝업 뒤에 있어 누를 수 없습니다.
  const reachable = await update.evaluate((button) => {
    const box = button.getBoundingClientRect();
    const hit = document.elementFromPoint(
      box.left + box.width / 2,
      box.top + box.height / 2,
    );
    return button.contains(hit);
  });
  expect(reachable).toBe(false);
  // 스크립트로 누르더라도 다시 불러오지 않고 초안을 유지합니다.
  await update.evaluate((button) => {
    if (button instanceof HTMLElement) button.click();
  });
  await expect(checkbox).not.toBeChecked();
  await expect(dialog.getByText('제거 예정').first()).toBeVisible();
  await sameDocument(page);

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await Promise.all([page.waitForEvent('load'), update.click()]);
  await settled(page);
  await expect(page.locator('html')).not.toHaveAttribute(
    'data-same-document',
    'true',
  );
});

for (const [name, served] of [
  ['서버 오류', { status: 500, body: '{}' }],
  ['없는 경로', { status: 404, body: 'Not Found' }],
  ['잘못된 형식', { body: '<!doctype html>' }],
  ['식별자 없음', { body: '{"kind":"production"}' }],
] as const) {
  test(`버전 조회 실패(${name})는 안내 없이 기존 앱을 유지한다`, async ({
    page,
  }) => {
    await page.clock.install({ time: new Date('2026-12-17T03:00:00Z') });
    await mockGitHub(page);
    const version = await serveVersion(page, served);
    await open(page);
    await expect.poll(() => version.requests).toBe(1);
    await expect(notice(page)).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'alpha' })).toBeVisible();

    // 조회에 실패한 뒤에도 다음 확인에서 새 버전을 안내합니다.
    version.served = { version: second };
    await page.clock.fastForward(5 * 60_000);
    await expect(notice(page)).toBeVisible();
    await sameDocument(page);
  });
}

test('연결이 끊겨 버전을 조회하지 못해도 기존 앱을 유지한다', async ({
  page,
}) => {
  await mockGitHub(page);
  let requests = 0;
  await page.route('**/version.json', (route) => {
    requests += 1;
    return route.abort('internetdisconnected');
  });
  await open(page);
  await expect.poll(() => requests).toBe(1);
  await expect(notice(page)).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: '새로 고침' }).click();
  await settled(page);
  await sameDocument(page);
});

test('응답이 끝나지 않는 조회는 버리고 다음 확인에서 새 버전을 감지한다', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-12-17T03:00:00Z') });
  await mockGitHub(page);
  const version = await serveVersion(page, { hang: true });
  await open(page);
  const banner = notice(page);
  expect(version.requests).toBe(1);

  // 조회가 걸려 있는 동안에는 겹쳐 조회하지 않습니다.
  await page.clock.fastForward(5_000);
  await reactivate(page);
  expect(version.requests).toBe(1);

  // 제한 시간이 지나면 조회를 버리고, 다음 확인이 새 버전을 감지합니다.
  version.served = { version: second };
  await page.clock.fastForward(61_000);
  await reactivate(page);
  await expect.poll(() => version.requests).toBe(2);
  await expect(banner).toBeVisible();
  await sameDocument(page);
});

test('새 버전 안내는 Safe Area 안쪽에 놓이고 두 버튼을 누를 수 있다', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await mockGitHub(page);
  await serveVersion(page, { version: second });
  await open(page);
  const banner = notice(page);
  await expect(banner).toBeVisible();
  const plain = await banner.boundingBox();
  if (!plain) throw new Error('안내가 보이지 않습니다.');

  const insets = { top: 47, right: 20, bottom: 34, left: 10 };
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setSafeAreaInsetsOverride', { insets });
  await expect
    .poll(async () => (await banner.boundingBox())?.x)
    .toBe(plain.x + insets.left);
  const safe = await banner.boundingBox();
  if (!safe) throw new Error('안내가 보이지 않습니다.');
  expect(safe.y + safe.height).toBe(plain.y + plain.height - insets.bottom);
  expect(safe.x + safe.width).toBeLessThanOrEqual(320 - insets.right);

  for (const name of ['업데이트', '나중에']) {
    const box = await banner.getByRole('button', { name }).boundingBox();
    if (!box) throw new Error(`${name} 버튼이 보이지 않습니다.`);
    expect(box.x).toBeGreaterThanOrEqual(insets.left);
    expect(box.x + box.width).toBeLessThanOrEqual(320 - insets.right);
    expect(box.y + box.height).toBeLessThanOrEqual(640 - insets.bottom);
  }
  await banner.getByRole('button', { name: '나중에' }).click();
  await expect(banner).toHaveCount(0);
});
