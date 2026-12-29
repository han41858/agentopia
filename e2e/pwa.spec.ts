import type { Page } from '@playwright/test';
import { alpha, empty } from './fixtures.ts';
import { mockGitHub, openWorld, settled } from './github.ts';
import { expect, test } from './test.ts';

const token = 'github_pat_ui_test';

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
  test(`${mode}: Safe Area와 월드 상자 밖의 스크롤 끝까지 문서 배경을 유지한다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 400 });
    await openWorld(page, [], mode);
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setSafeAreaInsetsOverride', {
      insets: { top: 47, right: 20, bottom: 34, left: 10 },
    });
    const root = page.locator('html');
    const world = page.locator('.world');
    await expect(world).toHaveCSS('padding-bottom', '34px');
    await expect(root).toHaveCSS(
      'background-color',
      mode === 'world' ? 'rgb(33, 62, 44)' : 'rgb(24, 35, 44)',
    );
    await expect(root).toHaveCSS(
      'background-image',
      mode === 'world' ? /^url\(.*url\(.*radial-gradient\(/ : 'none',
    );
    await expect(world).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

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
});
