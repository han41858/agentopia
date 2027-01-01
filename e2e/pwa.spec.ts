import type { Page } from '@playwright/test';
import { added, alpha, empty, emptyReport } from './fixtures.ts';
import { mockGitHub, openWorld, settled } from './github.ts';
import { expect, test } from './test.ts';

const token = 'github_pat_ui_test';
const pwaWorldKey = 'agentopia.pwa-world.v1';
const defaultRepo = 'han41858/agentopia';

async function emulateInstalledApp(page: Page, ios = false) {
  await page.addInitScript((ios) => {
    if (ios) {
      Object.defineProperty(navigator, 'standalone', { value: true });
      return;
    }
    const match = window.matchMedia.bind(window);
    window.matchMedia = (query) => {
      const result = match(query);
      if (query === '(display-mode: standalone)')
        Object.defineProperty(result, 'matches', { value: true });
      return result;
    };
  }, ios);
}

function storedPwaWorld(page: Page) {
  return page.evaluate((key) => localStorage.getItem(key), pwaWorldKey);
}

async function expandTools(page: Page) {
  const tools = page.getByRole('button', { name: '상단 도구 열기' });
  if (await tools.isVisible()) await tools.click();
}

function repoParams(page: Page) {
  return new URL(page.url()).searchParams.getAll('repo');
}

async function openTokenWorld(page: Page, path: string) {
  await mockGitHub(page);
  await page.addInitScript((token) => {
    localStorage.setItem(
      'agentopia.github-settings',
      JSON.stringify({ version: 2, token }),
    );
  }, token);
  await page.goto(path);
  await settled(page);
}

test.describe('앱 설치 구성', () => {
  test('매니페스트와 설치 아이콘을 제공하고 Service Worker는 등록하지 않는다', async ({
    page,
  }) => {
    await openWorld(page);
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      'href',
      '/manifest.webmanifest',
    );
    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
    await expect(page.locator('link[rel="icon"]')).toHaveCount(2);
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
      'content',
      /viewport-fit=cover/,
    );

    const response = await page.request.get('/manifest.webmanifest');
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain(
      'application/manifest+json',
    );
    const manifest = await response.json();
    expect(manifest).toMatchObject({
      name: 'Agentopia',
      display: 'standalone',
      start_url: '/',
      scope: '/',
    });
    expect(
      manifest.icons.map(
        (icon: { sizes: string; purpose: string }) =>
          `${icon.sizes} ${icon.purpose}`,
      ),
    ).toEqual(['192x192 any', '512x512 any', '512x512 maskable']);

    for (const icon of manifest.icons) {
      const image = await page.request.get(icon.src);
      expect(image.status(), icon.src).toBe(200);
      expect(image.headers()['content-type']).toBe(icon.type);
      const size = await page.evaluate(async (src) => {
        const bitmap = await createImageBitmap(await (await fetch(src)).blob());
        return `${bitmap.width}x${bitmap.height}`;
      }, icon.src);
      expect(size, icon.src).toBe(icon.sizes);
    }

    expect(
      await page.evaluate(async () => {
        const registrations = await navigator.serviceWorker.getRegistrations();
        return registrations.length;
      }),
    ).toBe(0);
  });
});

for (const width of [1280, 390]) {
  const narrow = width <= 640;

  test.describe(`${width}px에서 주소로 월드 구성 복원`, () => {
    test.use({ viewport: { width, height: 800 }, hasTouch: narrow });

    test('주소 복사 버튼 없이 주소만으로 왕국 순서·휴면 상태·표시 모드를 복원한다', async ({
      page,
    }) => {
      const repositories = new URLSearchParams([
        ['repo', empty],
        ['repo', `~${alpha}`],
      ]);
      const nextReport = () =>
        page.waitForRequest((request) => {
          const url = new URL(request.url());
          return (
            url.pathname === '/api/github' &&
            url.searchParams.get('repo') === empty &&
            url.searchParams.get('measure') === 'refresh'
          );
        });
      const report = nextReport();
      await openTokenWorld(
        page,
        `/?token=url-token-placeholder&other=1&${repositories}&mode=world#map`,
      );
      const first = await report;
      expect(first.headers().authorization).toBe(`Bearer ${token}`);
      expect(first.headers()['x-agentopia-refresh-repeat']).toBe('0');
      expect(first.method()).toBe('GET');
      expect(new URL(page.url()).searchParams.has('token')).toBe(false);
      await expect(page.locator('.kingdom-wall')).toHaveCount(2);
      const palace = page.getByRole('button', { name: 'alpha · 잠든 왕국' });
      await expect(palace.locator('svg[data-sprite="palace"]')).toBeVisible();

      if (narrow)
        await page.getByRole('button', { name: '상단 도구 열기' }).tap();
      await expect(page.locator('.world-controls')).toBeVisible();
      await expect(page.getByRole('button', { name: /주소 복사/ })).toHaveCount(
        0,
      );
      await expect(page.locator('.share-world-button')).toHaveCount(0);

      await page.evaluate(() => {
        const address = new URL(location.href);
        address.searchParams.set('access_token', 'history-token-placeholder');
        history.pushState(history.state, '', address);
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      expect(new URL(page.url()).searchParams.has('access_token')).toBe(false);

      // 모드를 바꾸면 현재 주소가 그 구성을 담고, 토큰은 담지 않습니다.
      await page.locator('.mode-switch').click();
      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        'simple',
      );
      const address = new URL(page.url());
      expect(address.searchParams.getAll('repo')).toEqual([empty, `~${alpha}`]);
      expect(address.searchParams.get('mode')).toBe('simple');
      expect(address.href).not.toContain(token);

      const restoredReport = nextReport();
      await page.goto(`/?${repositories}&mode=simple`);
      await settled(page);
      const restored = await restoredReport;
      expect(restored.headers()['x-agentopia-report-revision']).toBe('none');
      expect(restored.method()).toBe('GET');
      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        'simple',
      );
      await expect(page.locator('.kingdom-wall')).toHaveCount(2);
      await expect(palace.locator('img[data-sprite="palace"]')).toBeVisible();
      expect(new URL(page.url()).searchParams.getAll('repo')).toEqual([
        empty,
        `~${alpha}`,
      ]);
    });
  });
}

for (const width of [390, 1280]) {
  test.describe(`${width}px 설치 환경 모의`, () => {
    const narrow = width === 390;
    test.use({ viewport: { width, height: 800 }, hasTouch: narrow });

    test('저장한 월드만 재실행에서 복원하고 명시 주소와 빈 구성을 우선한다', async ({
      page,
      context,
    }) => {
      await emulateInstalledApp(page, narrow);
      const github = await mockGitHub(page);
      const initial = new URLSearchParams([
        ['repo', alpha],
        ['repo', empty],
      ]);
      await page.goto(`/?${initial}`);
      await settled(page);
      await expect
        .poll(() => storedPwaWorld(page))
        .toContain('"private":false');
      const openSettings = async () => {
        await expandTools(page);
        await page.getByRole('button', { name: '저장소 관리' }).click();
        return page.getByRole('dialog', { name: '저장소 관리' });
      };
      const settings = await openSettings();
      await settings.getByLabel('GitHub 계정 또는 저장소').fill(added);
      await settings.getByRole('button', { name: '추가', exact: true }).click();
      const addedHandle = settings.getByRole('button', {
        name: `${added} 순서 변경, 3/3`,
      });
      await addedHandle.press('ArrowUp');
      await settings
        .getByRole('button', { name: `${empty} 제거`, exact: true })
        .click();
      await settings
        .getByRole('button', { name: `${alpha} 왕국 잠들기` })
        .click();
      await settings.getByRole('button', { name: '저장', exact: true }).click();
      await expect(settings).toBeHidden();
      await settled(page);
      expect(repoParams(page)).toEqual([`~${alpha}`, added]);

      await expandTools(page);
      await page.locator('.mode-switch').click();
      if (narrow) await page.getByLabel('지도 배율 선택').selectOption('90');
      else await page.getByRole('button', { name: '지도 축소' }).click();
      const draft = await openSettings();
      await draft
        .getByRole('button', { name: `${added} 제거`, exact: true })
        .click();
      await draft.getByRole('button', { name: '닫기' }).click();

      const saved = await storedPwaWorld(page);
      const browser = await context.newPage();
      await mockGitHub(browser);
      await browser.goto('/');
      await settled(browser);
      expect(repoParams(browser)).toEqual([]);
      await browser.goto(`/?repo=${empty}&mode=world`);
      await settled(browser);
      expect(await storedPwaWorld(browser)).toBe(saved);
      await browser.close();

      const previousCalls = github.calls.length;
      await page.goto('/?token=ignored&other=1#map');
      await settled(page);
      expect(repoParams(page)).toEqual([`~${alpha}`, added]);
      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        'simple',
      );
      await expect(page.locator('.map-viewport')).toHaveAttribute(
        'data-map-zoom',
        '90',
      );
      await expect(
        page.getByRole('button', { name: 'alpha · 잠든 왕국' }),
      ).toBeVisible();
      const address = new URL(page.url());
      expect(address.searchParams.get('other')).toBe('1');
      expect(address.searchParams.has('token')).toBe(false);
      expect(address.hash).toBe('#map');
      expect(
        github.calls
          .slice(previousCalls)
          .filter(({ kind }) => kind === 'report')
          .map(({ repo }) => repo),
      ).toEqual([added]);

      await page.goto('/?zoom=80');
      await settled(page);
      await expect(page.locator('.kingdom-region')).toHaveAccessibleName(
        'agentopia',
      );
      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        'world',
      );
      expect(repoParams(page)).toEqual([]);
      await page.goto('/?repo=');
      await settled(page);
      await page.goto('/');
      await settled(page);
      expect(repoParams(page)).toEqual(['']);
      await expect(page.locator('.kingdom-region')).toHaveCount(0);
    });
  });
}

for (const mode of ['world', 'simple'] as const) {
  test.describe(`${mode}: Safe Area 에뮬레이션`, () => {
    test.use({ viewport: { width: 390, height: 800 }, hasTouch: true });

    test('상단 도구와 범례가 Safe Area 안쪽에 놓이고 가로로 넘치지 않는다', async ({
      page,
    }) => {
      await openWorld(page, [alpha], mode);
      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        mode,
      );
      const measure = () =>
        page.evaluate(() => {
          const box = (selector: string) => {
            const node = document.querySelector(selector);
            if (!node) throw new Error(selector);
            return node.getBoundingClientRect();
          };
          const heading = box('.world-heading');
          const bookmark = box('.header-bookmark');
          const footer = box('.world-footer');
          const wall = box('.kingdom-wall');
          const root = document.documentElement;
          return {
            headingLeft: heading.left,
            headingTop: heading.top,
            bookmarkTop: bookmark.top,
            bookmarkRight: root.clientWidth - bookmark.right,
            footerRight: root.clientWidth - footer.right,
            footerBottom: root.clientHeight - footer.bottom,
            wallLeft: wall.left,
            wallRight: root.clientWidth - wall.right,
            wallTop: wall.top,
            overflow: root.scrollWidth - root.clientWidth,
          };
        });
      const plain = await measure();
      expect(plain.bookmarkRight).toBe(0);
      expect(plain.overflow).toBe(0);

      const insets = { top: 47, right: 20, bottom: 34, left: 10 };
      const session = await page.context().newCDPSession(page);
      await session.send('Emulation.setSafeAreaInsetsOverride', { insets });
      await expect
        .poll(async () => (await measure()).headingTop)
        .toBe(plain.headingTop + insets.top);
      const safe = await measure();
      expect(safe.headingLeft).toBe(plain.headingLeft + insets.left);
      expect(safe.bookmarkTop).toBe(plain.bookmarkTop + insets.top);
      expect(safe.bookmarkRight).toBe(insets.right);
      expect(safe.footerRight).toBe(plain.footerRight + insets.right);
      expect(safe.footerBottom).toBe(plain.footerBottom + insets.bottom);
      expect(safe.wallLeft).toBeGreaterThanOrEqual(insets.left);
      expect(safe.wallRight).toBeGreaterThanOrEqual(insets.right);
      expect(safe.wallTop).toBeGreaterThanOrEqual(plain.wallTop + insets.top);
      expect(safe.overflow).toBe(0);

      // 펼친 도구도 Safe Area 안에서 동작합니다.
      await page.getByRole('button', { name: '상단 도구 열기' }).tap();
      const width = await page.evaluate(
        () => document.documentElement.clientWidth,
      );
      for (const tool of await page.locator('.world-controls > *').all()) {
        if (!(await tool.isVisible())) continue;
        const box = (await tool.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(insets.left);
        expect(box.x + box.width).toBeLessThanOrEqual(width - insets.right);
        expect(box.y).toBeGreaterThanOrEqual(insets.top);
      }
    });
  });
}

for (const mode of ['world', 'simple'] as const) {
  test(`${mode}: 설치 환경의 Safe Area와 스크롤 끝까지 문서 배경을 유지한다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 400 });
    await page.clock.setFixedTime(new Date('2026-12-01T00:00:00+09:00'));
    await emulateInstalledApp(page, true);
    await mockGitHub(page);
    await page.goto(`/?repo=&mode=${mode}&zoom=80`);
    await settled(page);
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setSafeAreaInsetsOverride', {
      insets: { top: 47, right: 20, bottom: 34, left: 10 },
    });
    const root = page.locator('html');
    const world = page.locator('.world');
    await expect(world).toHaveCSS('padding-bottom', '34px');
    await expect(root).toHaveCSS(
      'background-color',
      mode === 'world' ? 'rgb(54, 70, 76)' : 'rgb(24, 35, 44)',
    );
    await expect(root).toHaveCSS(
      'background-image',
      mode === 'world' ? /^url\(.*url\(.*radial-gradient\(/ : 'none',
    );
    await expect(world).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    if (mode === 'world') {
      const tileWidth = await root.evaluate((node) =>
        parseFloat(getComputedStyle(node).backgroundSize),
      );
      expect(tileWidth).toBeCloseTo(1260 * 0.8 * 0.8, 1);
    }

    // A scrollable descendant can extend past the world's own paint box.
    // The document canvas must still paint that area without changing layout.
    await page.addStyleTag({
      content:
        '.world { position: relative; } .world::after { content: ""; position: absolute; left: 0; top: 100%; width: 1px; height: 300px; }',
    });
    await page.getByRole('button', { name: '범례' }).click();
    const footer = page.locator('.world-footer');
    await expect(footer).toBeInViewport({ ratio: 1 });
    const end = await world.evaluate((element) => {
      const root = document.documentElement;
      window.scrollTo({ top: root.scrollHeight, behavior: 'instant' });
      return {
        gap: root.clientHeight - element.getBoundingClientRect().bottom,
        remaining: root.scrollHeight - root.clientHeight - window.scrollY,
      };
    });
    expect(end.gap).toBeGreaterThan(0);
    expect(end.remaining).toBeLessThanOrEqual(1);
    await expect(footer).toBeInViewport({ ratio: 1 });
  });
}

test.describe('지도 배율 주소 복원과 Safe Area', () => {
  test.use({ viewport: { width: 390, height: 800 }, hasTouch: true });

  test('왕국과 모드를 바꿔도 배율을 주소에 유지하고 주소에서 복원한다', async ({
    page,
  }) => {
    const params = new URLSearchParams([
      ['repo', alpha],
      ['repo', empty],
      ['mode', 'world'],
      ['zoom', '80'],
    ]);
    await openTokenWorld(page, `/?${params}&other=1#map`);
    const zoom = page.getByRole('group', { name: '지도 배율 조절' });
    const percent = zoom.getByRole('button');
    await expect(percent).toHaveText('80%');
    const plain = (await zoom.boundingBox())!;
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setSafeAreaInsetsOverride', {
      insets: { top: 47, right: 20, bottom: 34, left: 10 },
    });
    await expect
      .poll(async () => (await zoom.boundingBox())?.x)
      .toBe(plain.x + 10);
    const safe = (await zoom.boundingBox())!;
    const legend = (await page.locator('.world-footer').boundingBox())!;
    expect(safe.y).toBe(plain.y - 34);
    expect(safe.y + safe.height).toBeCloseTo(legend.y + legend.height, 1);

    const tools = page.getByRole('button', { name: '상단 도구 열기' });
    await tools.tap();
    await page.getByRole('button', { name: '간단 모드' }).tap();
    await page.getByRole('button', { name: '저장소 관리' }).tap();
    const settings = page.getByRole('dialog', { name: '저장소 관리' });
    await settings.getByRole('button', { name: `${alpha} 왕국 잠들기` }).tap();
    await settings.getByRole('button', { name: '저장', exact: true }).tap();
    await expect(settings).toBeHidden();
    await expect(percent).toHaveText('80%');
    expect(new URL(page.url()).searchParams.get('zoom')).toBe('80');

    const shared = new URLSearchParams([
      ['repo', `~${alpha}`],
      ['repo', empty],
      ['mode', 'simple'],
      ['zoom', '80'],
    ]);
    const address = new URL(page.url()).searchParams;
    for (const key of ['repo', 'mode', 'zoom'])
      expect(address.getAll(key)).toEqual(shared.getAll(key));
    await page.goto(`/?${shared}`);
    await settled(page);
    await expect(percent).toHaveText('80%');
    await page.getByRole('button', { name: 'alpha · 잠든 왕국' }).tap();
    const kingdom = page.getByRole('dialog');
    await kingdom.getByRole('button', { name: '왕국 깨우기' }).tap();
    expect(new URL(page.url()).searchParams.get('zoom')).toBe('80');
    await kingdom.getByRole('button', { name: '닫기' }).tap();

    await page.evaluate(() => {
      const next = new URL(location.href);
      next.searchParams.set('zoom', '135');
      history.pushState(history.state, '', next);
      history.back();
    });
    await expect(page).toHaveURL(/zoom=80/);
    await page.evaluate(() => history.forward());
    await expect(percent).toHaveText('135%');
    await page.evaluate(() => history.back());
    await expect(percent).toHaveText('80%');
    await page.reload();
    await expect(percent).toHaveText('80%');
  });

  test('설치 앱의 핀치 미리보기는 재실행용 구성에 저장하지 않는다', async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'CDP 터치 입력을 사용합니다.');
    await emulateInstalledApp(page, true);
    await mockGitHub(page);
    await page.goto(`/?repo=${alpha}&zoom=80`);
    await settled(page);
    await expect.poll(() => storedPwaWorld(page)).toContain(alpha);
    const saved = await storedPwaWorld(page);
    const map = page.locator('.map-viewport');
    const box = (await page.locator('.kingdom').first().boundingBox())!;
    const x = Math.round(box.x + box.width / 2);
    const y = Math.round(box.y + box.height / 2);
    const points = (radius: number) => [
      { x: x - radius, y, id: 0 },
      { x: x + radius, y, id: 1 },
    ];
    const session = await page.context().newCDPSession(page);
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: points(28),
    });
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: points(50),
    });
    await expect(map).toHaveAttribute('data-pinching', '');
    expect(await storedPwaWorld(page)).toBe(saved);
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchCancel',
      touchPoints: [],
    });
    await page.goto('/');
    await expect(map).toHaveAttribute('data-map-zoom', '80');
  });
});

async function mockPwaRepositories(page: Page, denied = () => false) {
  await mockGitHub(page);
  await page.route('**/api/github?**', async (route) => {
    const request = route.request();
    const params = new URL(request.url()).searchParams;
    const repo = params.get('repo');
    if (
      params.get('measure') !== 'refresh' ||
      (repo !== alpha && repo !== empty)
    )
      return route.fallback();
    if (
      repo === alpha &&
      (denied() || request.headers().authorization !== `Bearer ${token}`)
    )
      return route.fulfill({
        status: 404,
        json: { error: '접근할 수 없는 저장소' },
      });
    return route.fulfill({
      json: {
        ...emptyReport,
        branchInventory: {
          ...emptyReport.branchInventory,
          private: repo === alpha,
        },
      },
    });
  });
}

for (const change of ['교체', '해제']) {
  test(`일반 탭의 토큰 ${change} 후 이전 설치 탭은 보호 항목을 다시 저장하지 않는다`, async ({
    page,
    context,
  }) => {
    await emulateInstalledApp(page);
    await page.addInitScript((value) => {
      const key = 'agentopia.github-settings';
      if (!localStorage.getItem(key))
        localStorage.setItem(key, JSON.stringify({ token: value }));
    }, token);
    await mockPwaRepositories(page);
    const unknown = 'octo/unconfirmed';
    const params = new URLSearchParams([
      ['repo', alpha],
      ['repo', empty],
      ['repo', `~${unknown}`],
    ]);
    await page.goto(`/?${params}`);
    await settled(page);
    await expect
      .poll(() => storedPwaWorld(page))
      .toContain(`"slug":"${empty}","private":false`);
    const previous = await storedPwaWorld(page);
    expect(previous).toContain(alpha);
    expect(previous).toContain(unknown);
    expect(previous).not.toContain(token);

    const browser = await context.newPage();
    await mockPwaRepositories(browser);
    await browser.goto(`/?repo=${empty}`);
    await settled(browser);
    await expandTools(browser);
    await browser.getByRole('button', { name: '토큰 접근 확인됨' }).click();
    const connect = browser.getByRole('dialog', { name: 'GitHub 연결' });
    if (change === '교체') {
      await connect.getByLabel('GitHub 토큰').fill('github_pat_ui_replacement');
      await connect.getByRole('button', { name: '토큰 변경' }).click();
    } else {
      await connect
        .getByRole('button', { name: '현재 토큰 연결 해제' })
        .click();
    }
    await expect.poll(() => storedPwaWorld(page)).not.toContain(alpha);
    const scrubbed = await storedPwaWorld(page);
    expect(scrubbed).not.toContain(unknown);
    expect(scrubbed).toContain(empty);
    await expandTools(page);
    await page.locator('.mode-switch').click();
    expect(await storedPwaWorld(page)).toBe(scrubbed);
    await page.goto('/');
    await settled(page);
    expect(repoParams(page)).toEqual([empty]);
  });
}

test('설치 앱에서 접근 권한을 잃은 왕국은 다음 실행에서 복원하지 않는다', async ({
  page,
}) => {
  let denied = false;
  await emulateInstalledApp(page);
  await page.addInitScript((value) => {
    if (!localStorage.getItem('agentopia.github-settings'))
      localStorage.setItem(
        'agentopia.github-settings',
        JSON.stringify({ token: value }),
      );
  }, token);
  await mockPwaRepositories(page, () => denied);
  await page.goto(`/?repo=${alpha}`);
  await settled(page);
  expect(await storedPwaWorld(page)).toContain(alpha);
  denied = true;
  await expandTools(page);
  await page.getByRole('button', { name: '새로 고침' }).click();
  await expect.poll(() => storedPwaWorld(page)).not.toContain(alpha);
  expect(repoParams(page)).toEqual([alpha]);
  await page.goto('/');
  await settled(page);
  expect(repoParams(page)).toEqual(['']);
});

test.describe('일반 탭과 설치 앱의 갱신 조율', () => {
  async function pauseClock(page: Page) {
    const time = new Date('2026-12-01T00:00:00Z');
    await page.clock.install({ time });
    await page.clock.pauseAt(new Date(time.getTime() + 1_000));
  }

  async function setVisibility(page: Page, visible: boolean) {
    await page.evaluate((visible) => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: visible ? 'visible' : 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));
      if (visible) window.dispatchEvent(new Event('focus'));
    }, visible);
  }

  for (const [mode, elapsed] of [
    ['설치 앱', 30_000],
    ['iOS 설치 앱', 100_000],
    ['일반 탭', 100_000],
  ] as const) {
    test(`복귀 시 공통 갱신 시각과 목록 재검증 일회성을 지킨다: ${mode}`, async ({
      page,
    }) => {
      if (mode !== '일반 탭')
        await emulateInstalledApp(page, mode === 'iOS 설치 앱');
      await pauseClock(page);
      const github = await mockGitHub(page);
      const queries = () => github.queries('report');
      await page.goto(`/?repo=${empty}&repo=~${alpha}`);
      await expect.poll(queries).toHaveLength(1);
      await settled(page);
      expect(queries()[0].revalidateLists).toBeUndefined();
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await setVisibility(page, false);
      await page.clock.fastForward(elapsed);
      expect(queries()).toHaveLength(1);
      await setVisibility(page, true);
      if (elapsed < 60_000) {
        await page.clock.fastForward(59_999 - elapsed);
        expect(queries()).toHaveLength(1);
        await page.clock.fastForward(1);
      }
      await expect.poll(queries).toHaveLength(2);
      await settled(page);
      expect(queries()[1].revalidateLists).toBe(
        mode === '일반 탭' ? undefined : '1',
      );
      expect(queries()[1].refresh).toBeUndefined();
      await page.clock.fastForward(89_999);
      expect(queries()).toHaveLength(2);
      await page.clock.fastForward(1);
      await expect.poll(queries).toHaveLength(3);
      expect(queries()[2].revalidateLists).toBeUndefined();
      expect(queries().every(({ repo }) => repo === empty)).toBe(true);
    });
  }

  test('다른 창의 갱신이 끝날 때까지 복귀 재검증을 보류한다', async ({
    page,
    context,
  }) => {
    await emulateInstalledApp(page);
    await pauseClock(page);
    const github = await mockGitHub(page);
    const queries = () => github.queries('report');
    await page.goto(`/?repo=${empty}`);
    await expect.poll(queries).toHaveLength(1);
    await settled(page);
    await setVisibility(page, false);
    await page.clock.fastForward(60_000);

    const peer = await context.newPage();
    await mockGitHub(peer);
    await peer.goto('/?repo=');
    const lockName = 'agentopia.refresh-round:anonymous';
    await peer.evaluate(
      (name) =>
        new Promise<void>((acquired) => {
          void navigator.locks.request(
            name,
            () =>
              new Promise<void>((release) => {
                window.addEventListener(
                  'release-refresh-lock',
                  () => release(),
                  {
                    once: true,
                  },
                );
                acquired();
              }),
          );
        }),
      lockName,
    );
    await setVisibility(page, true);
    await expect(page.locator('.refresh-button')).toHaveAccessibleDescription(
      /다음 자동 갱신까지 약 1초/,
    );
    expect(queries()).toHaveLength(1);

    await peer.evaluate(() =>
      window.dispatchEvent(new Event('release-refresh-lock')),
    );
    // Browser lock release is asynchronous and independent of the fake clock.
    await expect
      .poll(() =>
        page.evaluate(async (name) => {
          const { held } = await navigator.locks.query();
          return held?.some((lock) => lock.name === name) ?? false;
        }, lockName),
      )
      .toBe(false);
    await page.clock.fastForward(999);
    expect(queries()).toHaveLength(1);
    await page.clock.fastForward(1);
    await expect.poll(queries).toHaveLength(2);
    expect(queries()[1].revalidateLists).toBe('1');
  });

  test('한도 확인 중 안내를 구분하고 다음 리포트에 복귀 재검증을 적용한다', async ({
    page,
  }) => {
    await emulateInstalledApp(page);
    await pauseClock(page);
    await mockGitHub(page);
    const reset = Date.parse('2026-12-01T00:01:01Z') / 1000;
    const reports: (string | null)[] = [];
    let finishCheck!: () => void;
    const hold = new Promise<void>((resolve) => {
      finishCheck = resolve;
    });
    await page.route('**/api/github?**', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.has('quota')) {
        await hold;
        return route.fulfill({
          json: { core: { limit: 1000, remaining: 1000, reset: reset + 3600 } },
        });
      }
      if (params.get('measure') !== 'refresh') return route.fallback();
      reports.push(params.get('revalidateLists'));
      return route.fulfill({
        headers:
          reports.length === 1
            ? {
                'X-Agentopia-GitHub-Usage': JSON.stringify({
                  core: { limit: 1000, remaining: 0, reset },
                  refresh: { consumed: 4 },
                }),
              }
            : {},
        json: emptyReport,
      });
    });
    await page.goto(`/?repo=${empty}`);
    await expect.poll(() => reports).toEqual([null]);
    await settled(page);
    const button = page.getByRole('button', { name: '새로 고침' });
    try {
      await setVisibility(page, false);
      await page.clock.fastForward(30_000);
      await setVisibility(page, true);
      await page.clock.fastForward(30_000);
      await expect(button).toHaveAttribute('title', 'GitHub API 한도 확인 중');
      await expect(button).toHaveAccessibleDescription(
        'GitHub API 한도 확인 중',
      );
      expect(reports).toEqual([null]);
    } finally {
      finishCheck();
    }
    await settled(page);
    await page.clock.fastForward(89_999);
    expect(reports).toEqual([null]);
    await page.clock.fastForward(1);
    await expect.poll(() => reports).toEqual([null, '1']);
  });

  for (const action of ['닫기', '숨기기', '동결', '활성 유지', '미지원']) {
    test(`활성 화면 우선 갱신과 독립 월드의 조회 복구: ${action}`, async ({
      page,
      context,
    }) => {
      await page.addInitScript((unsupported) => {
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          value: 'visible',
        });
        document.hasFocus = () => true;
        if (unsupported)
          Object.defineProperty(navigator, 'locks', { value: undefined });
      }, action === '미지원');
      const browserGitHub = await mockGitHub(page);
      await page.goto(`/?repo=${alpha}`);
      await expect.poll(() => browserGitHub.count('report', alpha)).toBe(1);
      await settled(page);

      const app = await context.newPage();
      await emulateInstalledApp(app);
      await app.addInitScript((unsupported) => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden' });
        if (unsupported)
          Object.defineProperty(navigator, 'locks', { value: undefined });
      }, action === '미지원');
      await pauseClock(app);
      const gitHub = await mockGitHub(app);
      await app.goto(`/?repo=${alpha}&repo=${empty}`);
      const counts = () => [
        gitHub.count('report', alpha),
        gitHub.count('report', empty),
      ];
      await expect.poll(counts).toEqual([1, 1]);
      await settled(app);
      expect(repoParams(page)).toEqual([alpha]);
      expect(repoParams(app)).toEqual([alpha, empty]);
      expect(browserGitHub.count('report', empty)).toBe(0);

      await app.clock.fastForward(180_000);
      if (action !== '미지원') {
        await expect(
          app.locator('.refresh-button'),
        ).toHaveAccessibleDescription(/다음 자동 갱신까지 약 15초/);
        expect(counts()).toEqual([1, 1]);
        if (action === '닫기') await page.close();
        else if (action === '동결')
          await page.evaluate(() =>
            document.dispatchEvent(new Event('freeze')),
          );
        else if (action === '숨기기')
          await page.evaluate(() => {
            Object.defineProperty(document, 'visibilityState', {
              value: 'hidden',
            });
            document.dispatchEvent(new Event('visibilitychange'));
          });
        await app.clock.fastForward(15_000);
      }
      await expect.poll(counts).toEqual([2, 2]);
    });
  }

  test('진행 중인 회차와 겹치지 않고 탭 종료 후 다시 조회한다', async ({
    page,
    context,
  }) => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await mockGitHub(page);
    await page.route('**/api/github?**', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get('measure') !== 'refresh') return route.fallback();
      await held;
      if (!page.isClosed()) await route.fulfill({ json: emptyReport });
    });
    try {
      const started = page.waitForRequest(
        (request) =>
          new URL(request.url()).searchParams.get('measure') === 'refresh',
      );
      await page.goto(`/?repo=${alpha}`);
      await started;
      const app = await context.newPage();
      await emulateInstalledApp(app);
      await pauseClock(app);
      const gitHub = await mockGitHub(app);
      await app.goto(`/?repo=${alpha}`);
      await expect(app.locator('.refresh-button')).toHaveAccessibleDescription(
        /다음 자동 갱신까지 약 1초/,
      );
      expect(gitHub.count('report', alpha)).toBe(0);
      await page.close();
      await app.clock.fastForward(1_000);
      await expect.poll(() => gitHub.count('report', alpha)).toBe(1);
    } finally {
      release();
    }
  });

  test('예산 수치만 공유하고 이전 인증의 제한은 적용하지 않는다', async ({
    page,
    context,
  }) => {
    await page.addInitScript((token) => {
      localStorage.setItem(
        'agentopia.github-settings',
        JSON.stringify({ token }),
      );
    }, token);
    await mockGitHub(page);
    const reset = Math.floor(Date.now() / 1000) + 3600;
    const core = { limit: 5000, remaining: 0, reset };
    const graphql = { limit: 5000, remaining: 4000, reset };
    await page.route('**/api/github?**', (route) => {
      const request = route.request();
      const params = new URL(request.url()).searchParams;
      if (
        params.get('measure') !== 'refresh' ||
        request.headers().authorization !== `Bearer ${token}`
      )
        return route.fallback();
      return route.fulfill({
        headers: {
          'X-Agentopia-GitHub-Usage': JSON.stringify({
            core: { ...core, repository: alpha },
            graphql,
            refresh: { consumed: 1, graphqlPoints: 1 },
            target: alpha,
          }),
        },
        json: {
          ...emptyReport,
          branchInventory: { ...emptyReport.branchInventory, private: true },
          refreshTicket: 'v2.synthetic.private.ticket',
        },
      });
    });
    await page.goto(`/?repo=${alpha}`);
    await expect
      .poll(() =>
        page.evaluate(() =>
          JSON.parse(
            localStorage.getItem('agentopia.refresh-budget.v1') ?? 'null',
          ),
        ),
      )
      .toEqual({
        scope: expect.stringMatching(/^(?:\d{1,10}-){3}\d{1,10}$/),
        quotas: { core, graphql },
      });

    const app = await context.newPage();
    await emulateInstalledApp(app);
    const gitHub = await mockGitHub(app);
    await app.goto(`/?repo=${empty}`);
    await expect(app.locator('.refresh-button')).toHaveAccessibleDescription(
      /다음 재시도까지/,
    );
    expect(gitHub.count('report')).toBe(0);
    expect(repoParams(app)).toEqual([empty]);

    await page.close();
    const replacement = 'github_pat_ui_replacement';
    await app.evaluate((token) => {
      const worldRevision = crypto
        .getRandomValues(new Uint32Array(4))
        .join('-');
      localStorage.setItem(
        'agentopia.github-settings',
        JSON.stringify({ token, worldRevision }),
      );
    }, replacement);
    await app.reload();
    await expect
      .poll(() => gitHub.calls.filter(({ kind }) => kind === 'report'))
      .toContainEqual(
        expect.objectContaining({
          repo: empty,
          authorization: `Bearer ${replacement}`,
        }),
      );
  });
});

for (const failure of ['손상', '접근 실패']) {
  test(`PWA 복원 저장소 ${failure} 시 기존 기본 월드로 시작한다`, async ({
    page,
  }) => {
    await emulateInstalledApp(page);
    await mockGitHub(page);
    await page.addInitScript(
      ({ failure, key }) => {
        if (failure === '손상') {
          localStorage.setItem(key, '{');
          return;
        }
        const getItem = Storage.prototype.getItem;
        const setItem = Storage.prototype.setItem;
        Storage.prototype.getItem = function (name) {
          if (name === key)
            throw new DOMException('Storage blocked', 'SecurityError');
          return getItem.call(this, name);
        };
        Storage.prototype.setItem = function (name, value) {
          if (name === key)
            throw new DOMException('Storage blocked', 'SecurityError');
          setItem.call(this, name, value);
        };
      },
      { failure, key: pwaWorldKey },
    );
    const first = page.waitForRequest(
      (request) =>
        new URL(request.url()).searchParams.get('repo') === defaultRepo,
    );
    await page.goto('/');
    await first;
    await settled(page);
    expect(new URL(page.url()).search).toBe('');
    await expect(page.locator('.kingdom-region')).toHaveAccessibleName(
      'agentopia',
    );
  });
}
