import type { Page } from '@playwright/test';
import type { PullQuest, Quest, Report } from '../server/model.ts';
import {
  alpha,
  alphaReport,
  denied,
  noPlaza,
  noPlazaReport,
} from './fixtures.ts';
import { mockGitHub, settled } from './github.ts';
import { expect, test } from './test.ts';

type BadgeCall = number | 'clear';

declare global {
  interface Window {
    badgeCalls: BadgeCall[];
    setWindowActive: (active: boolean, event: 'focus' | 'visibility') => void;
  }
}

/**
 * Badging API를 기록용 함수로 바꾸고 창의 활성 상태를 조작할 수 있게 합니다.
 * 실제 앱 아이콘 배지는 확인하지 않습니다.
 */
async function stubBadge(
  page: Page,
  options: {
    active?: boolean;
    support?: 'resolve' | 'reject' | 'missing';
  } = {},
) {
  await page.addInitScript(
    ({ active, support }) => {
      let current = active;
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => (current ? 'visible' : 'hidden'),
      });
      document.hasFocus = () => current;
      window.setWindowActive = (next, event) => {
        current = next;
        if (event === 'focus') window.dispatchEvent(new Event('focus'));
        else document.dispatchEvent(new Event('visibilitychange'));
      };

      window.badgeCalls = [];
      const prototype = Navigator.prototype as Partial<Navigator>;
      delete prototype.setAppBadge;
      delete prototype.clearAppBadge;
      if (support === 'missing') return;
      const answer = () =>
        support === 'reject'
          ? Promise.reject(new DOMException('거절', 'NotAllowedError'))
          : Promise.resolve();
      Object.defineProperty(navigator, 'setAppBadge', {
        configurable: true,
        value: (count: number) => {
          window.badgeCalls.push(count);
          return answer();
        },
      });
      Object.defineProperty(navigator, 'clearAppBadge', {
        configurable: true,
        value: () => {
          window.badgeCalls.push('clear');
          return answer();
        },
      });
    },
    { active: options.active ?? true, support: options.support ?? 'resolve' },
  );
}

/** 왕국 갱신 응답을 테스트가 바꿀 수 있는 값으로 대신합니다. */
async function openBadgeWorld(
  page: Page,
  repositories: string[],
  replies: Record<string, () => Report | number>,
) {
  await mockGitHub(page);
  await page.route('**/api/github?**', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const reply = replies[params.get('repo') ?? ''];
    if (
      !reply ||
      ['heritage', 'activity', 'summary', 'repository', 'owner'].some((key) =>
        params.has(key),
      )
    )
      return route.fallback();
    const body = reply();
    if (typeof body === 'number')
      return route.fulfill({ status: body, json: { error: '일시 오류' } });
    await route.fulfill({ json: body });
  });
  const params = new URLSearchParams(
    repositories.map((slug) => ['repo', slug]),
  );
  await page.goto(`/?${params}`);
  await settled(page);
}

async function refresh(page: Page) {
  const button = page.getByRole('button', { name: '새로 고침' });
  const request = page.waitForRequest((request) =>
    new URL(request.url()).searchParams.has('refresh'),
  );
  await button.click();
  await request;
  await settled(page);
}

// 배지 코드가 남기는 오류만 모읍니다. 네트워크가 없는 검사 환경에서는 배지와
// 무관한 리소스 요청 실패가 콘솔에 남으므로 제외합니다.
function collectErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    if (message.text().startsWith('Failed to load resource')) return;
    errors.push(message.text());
  });
  return errors;
}

const badgeCalls = (page: Page) => page.evaluate(() => window.badgeCalls);
const lastBadge = async (page: Page) => (await badgeCalls(page)).at(-1);

function alphaWith(
  quests: Record<number, Partial<Quest>>,
  forges: Record<number, Partial<PullQuest>>,
): Report {
  return {
    ...alphaReport,
    quests: alphaReport.quests.map((quest) => ({
      ...quest,
      ...quests[quest.number],
    })),
    forges: alphaReport.forges!.map((pull) => ({
      ...pull,
      ...forges[pull.number],
    })),
  };
}

const ciFailed = { kind: 'failed', ciFailed: true } as const;
const preview = {
  kind: 'preview',
  previewUrl: 'https://agentopia-preview.vercel.app',
} as const;

// 포함: 이슈 #1의 중단 요청, PR #11의 프리뷰 승인 대기, PR #12의 CI 실패.
// PR #12의 상태는 이슈 #2의 pullRecovery로도 기록되지만 한 번만 셉니다.
const mixed = alphaWith(
  {
    1: { issueRecoveryBadge: { kind: 'stopped', stopRequested: true } },
    2: { stage: 'idle', pullRecovery: { number: 12, badge: ciFailed } },
    3: { issueRecoveryBadge: { kind: 'waiting', stageLabel: '순서 대기' } },
    4: { issueRecoveryBadge: { kind: 'unverified' } },
  },
  {
    11: { stage: 'idle', adventurers: [], recoveryBadge: preview },
    12: { recoveryBadge: ciFailed },
    13: { recoveryBadge: { kind: 'waiting', stageLabel: '머지 대기' } },
  },
);
const calm = alphaWith(
  { 2: { stage: 'idle' } },
  {
    11: { recoveryBadge: { kind: 'waiting', stageLabel: '리뷰 대기' } },
    12: { stage: 'idle', recoveryBadge: { kind: 'repairing' } },
  },
);
const single = alphaWith(
  { 2: { stage: 'idle' } },
  // 원인이 확인된 한도·시간 초과 중단(주황 경고)도 셉니다.
  {
    12: {
      recoveryBadge: {
        kind: 'stopped',
        stageLabel: '시간 초과',
        limited: true,
      },
    },
  },
);
const noPlazaStopped: Report = {
  ...noPlazaReport,
  quests: noPlazaReport.quests.map((quest) => ({
    ...quest,
    issueRecoveryBadge: { kind: 'failed' as const },
  })),
};

test.describe('앱 아이콘 배지', () => {
  test('확인·조치가 필요한 작업만 한 번씩 세고 갱신 때 다시 계산한다', async ({
    page,
  }) => {
    let reply: Report | number = mixed;
    await stubBadge(page);
    await openBadgeWorld(page, [alpha, denied], { [alpha]: () => reply });

    const kingdom = page.getByRole('region', { name: 'alpha' });
    await expect(
      kingdom.locator('.facility-marker[data-recovery]'),
    ).toHaveCount(3);
    // 모든 왕국의 첫 응답 전에는 쓰지 않으므로 기록은 최종 집계 하나입니다.
    expect(await badgeCalls(page)).toEqual([3]);

    reply = calm;
    await refresh(page);
    expect(await badgeCalls(page)).toEqual([3, 'clear']);

    reply = single;
    await refresh(page);
    expect(await badgeCalls(page)).toEqual([3, 'clear', 1]);

    // 조회가 실패하면 직전 상태는 ‘확인 중’이 되어 집계에서 빠집니다.
    reply = 502;
    await refresh(page);
    await expect(
      page.getByRole('button', { name: /^PR #12 · / }),
    ).toHaveAttribute('data-recovery', 'unverified');
    expect(await badgeCalls(page)).toEqual([3, 'clear', 1, 'clear']);

    reply = single;
    await refresh(page);
    expect(await lastBadge(page)).toBe(1);
  });

  test('처음부터 조회에 실패한 왕국만 있으면 배지를 지운다', async ({
    page,
  }) => {
    await stubBadge(page);
    await openBadgeWorld(page, [denied], {});
    expect(await badgeCalls(page)).toEqual(['clear']);
  });

  test('Badging API가 없으면 아무것도 하지 않는다', async ({ page }) => {
    const consoleErrors = collectErrors(page);
    await stubBadge(page, { support: 'missing' });
    await openBadgeWorld(page, [alpha], { [alpha]: () => mixed });

    expect(await page.evaluate(() => 'setAppBadge' in navigator)).toBe(false);
    await expect(page.locator('.facility-marker')).toHaveCount(3);
    expect(await badgeCalls(page)).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('배지 요청이 거절돼도 오류 없이 계속 동작한다', async ({ page }) => {
    const consoleErrors = collectErrors(page);
    let reply = mixed;
    await stubBadge(page, { support: 'reject' });
    await openBadgeWorld(page, [alpha], { [alpha]: () => reply });
    expect(await badgeCalls(page)).toEqual([3]);

    reply = calm;
    await refresh(page);
    expect(await badgeCalls(page)).toEqual([3, 'clear']);
    await expect(page.locator('.facility-marker')).toHaveCount(3);
    await expect(page.locator('.error-boundary')).toHaveCount(0);
    expect(consoleErrors).toEqual([]);
  });

  for (const event of ['visibility', 'focus'] as const) {
    test(`비활성 창은 배지를 쓰지 않고 활성화되면 쓴다 (${event})`, async ({
      page,
    }) => {
      let reply = mixed;
      await stubBadge(page, { active: false });
      await openBadgeWorld(page, [alpha], { [alpha]: () => reply });
      expect(await badgeCalls(page)).toEqual([]);

      reply = single;
      await refresh(page);
      expect(await badgeCalls(page)).toEqual([]);

      await page.evaluate(
        (event) => window.setWindowActive(true, event),
        event,
      );
      expect(await badgeCalls(page)).toEqual([1]);
    });
  }

  test('활성 창의 월드만 배지를 갱신한다', async ({ page, context }) => {
    let reply = mixed;
    await stubBadge(page);
    await openBadgeWorld(page, [alpha], { [alpha]: () => reply });
    expect(await badgeCalls(page)).toEqual([3]);

    // 비활성 중에 끝난 갱신은 배지를 쓰지 않습니다.
    await page.evaluate(() => window.setWindowActive(false, 'visibility'));
    reply = single;
    await refresh(page);
    await expect(page.locator('.facility-marker[data-recovery]')).toHaveCount(
      1,
    );
    expect(await badgeCalls(page)).toEqual([3]);

    const other = await context.newPage();
    const otherErrors: string[] = [];
    other.on('pageerror', (error) => otherErrors.push(String(error)));
    await stubBadge(other, { active: false });
    let otherReply = noPlazaStopped;
    await openBadgeWorld(other, [noPlaza], { [noPlaza]: () => otherReply });
    expect(await badgeCalls(other)).toEqual([]);

    // 다른 월드의 창이 활성화되면 그 창만 자신의 집계를 씁니다.
    await other.evaluate(() => window.setWindowActive(true, 'focus'));
    expect(await badgeCalls(other)).toEqual([1]);
    reply = mixed;
    await refresh(page);
    await expect(page.locator('.facility-marker[data-recovery]')).toHaveCount(
      3,
    );
    expect(await badgeCalls(page)).toEqual([3]);

    // 다시 활성화된 창은 비활성 중에 바뀐 집계를 곧바로 쓰고, 비활성이 된
    // 창은 더 쓰지 않습니다.
    await other.evaluate(() => window.setWindowActive(false, 'visibility'));
    await page.evaluate(() => window.setWindowActive(true, 'visibility'));
    expect(await badgeCalls(page)).toEqual([3, 3]);
    otherReply = noPlazaReport;
    await refresh(other);
    await expect(other.locator('.monster-marker[data-recovery]')).toHaveCount(
      0,
    );
    expect(await badgeCalls(other)).toEqual([1]);
    expect(otherErrors).toEqual([]);
  });
});

test('잠든 왕국을 배지에서 빼고 깨운 뒤에는 최신 조회 결과를 사용한다', async ({
  page,
}) => {
  let reply = single;
  let reads = 0;
  await stubBadge(page);
  await openBadgeWorld(page, [alpha], {
    [alpha]: () => {
      reads++;
      return reply;
    },
  });
  await expect.poll(() => lastBadge(page)).toBe(1);
  const beforeSleep = reads;
  const palace = page
    .getByRole('region', { name: 'alpha', exact: true })
    .locator('.kingdom');
  await page.getByRole('button', { name: '저장소 관리' }).click();
  const settings = page.getByRole('dialog', { name: '저장소 관리' });
  await settings.getByRole('button', { name: `${alpha} 왕국 잠들기` }).click();
  expect(await lastBadge(page)).toBe(1);
  await settings.getByRole('button', { name: '저장', exact: true }).click();
  await expect.poll(() => lastBadge(page)).toBe('clear');
  expect(reads).toBe(beforeSleep);
  reply = calm;
  await palace.click();
  const detail = page.getByRole('dialog', { name: alpha });
  await detail.getByRole('button', { name: '왕국 깨우기' }).click();
  await detail.getByRole('button', { name: '닫기' }).click();
  await expect(palace).not.toHaveAttribute('aria-label', 'alpha · 잠든 왕국');
  await expect(page.getByRole('button', { name: '새로 고침' })).toHaveAttribute(
    'aria-busy',
    'false',
  );
  expect(reads).toBe(beforeSleep + 1);
  expect((await badgeCalls(page)).slice(1)).not.toContain(1);
});
