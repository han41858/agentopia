import type { Locator } from '@playwright/test';
import { makeForges, makeQuests, repositoryRegion } from '../server/model.ts';
import type {
  Comment,
  Issue,
  Pull,
  PullQuest,
  Quest,
  Run,
} from '../server/model.ts';
import { alpha, alphaReport, empty, emptyReport, noPlaza } from './fixtures.ts';
import { mockGitHub, openWorld, seedSettings, settled } from './github.ts';
import { expect, labels, test } from './test.ts';

const moneyFlow = 'han41858/money-flow';

function moneyFlowProgressReport() {
  const url = `https://github.com/${moneyFlow}`;
  const startedAt = '2026-11-19T15:50:00Z';
  const updatedAt = '2026-11-19T18:03:00Z';
  const head = 'a'.repeat(40);
  const pull: Pull = {
    number: 194,
    state: 'open',
    title: 'Money Flow #191 구현',
    html_url: `${url}/pull/194`,
    draft: true,
    body: 'Closes #191',
    head: { ref: 'ai/issue-191', sha: head, repo: { full_name: moneyFlow } },
    updated_at: updatedAt,
  };
  const checkpoints = [
    {
      number: 193,
      run: 46827716232,
      commentId: 7340148608,
      status: 'developing',
      heading: '**AI 개발 · 1차 실행 · 개발 중**',
      summary: 'Codex 개발 후보 2회차입니다.',
      entries: [],
    },
    {
      number: 191,
      run: 46827716231,
      commentId: 7340106422,
      status: 'reviewing',
      heading: '**AI 개발 · 1차 실행 · 리뷰 중**',
      summary: '',
      entries: [
        '- 15:52 개발 중 · Codex 개발 후보 1회차입니다.',
        `- 18:03 리뷰 중 · PR #194의 현재 HEAD를 Claude가 검토합니다. · [PR #194](${pull.html_url})`,
      ],
    },
  ];
  const issues: Issue[] = checkpoints.map(({ number }) => ({
    number,
    state: 'open',
    title: `Money Flow #${number}`,
    html_url: `${url}/issues/${number}`,
    labels: [],
  }));
  const runs: Run[] = checkpoints.map(({ number, run }) => ({
    id: run,
    run_attempt: 1,
    path: '.github/workflows/ai-development.yml',
    name: 'AI development',
    display_title: `AI development for Issue #${number}`,
    status: 'in_progress',
    conclusion: null,
    html_url: `${url}/actions/runs/${run}`,
    head_sha: head,
    head_branch: 'dev',
    event: 'issues',
    created_at: startedAt,
    run_started_at: startedAt,
    updated_at: updatedAt,
    pull_requests: [],
  }));
  const comments: Comment[] = checkpoints.map((checkpoint) => {
    const { number, run, commentId, status, heading, summary, entries } =
      checkpoint;
    const state = Buffer.from(
      JSON.stringify({
        common: {
          version: 1,
          issue: number,
          runId: run,
          attempt: 1,
          status,
          updatedAt,
          developer: 'codex',
          ...(status === 'reviewing'
            ? { reviewer: 'claude', pullNumber: pull.number, head }
            : {}),
        },
      }),
    ).toString('base64');
    return {
      body: [
        heading,
        summary,
        '',
        '**진행 기록**',
        '',
        `**1차 실행** · [Actions](${url}/actions/runs/${run}/attempts/1)`,
        '',
        ...entries,
        '',
        `<!-- money-flow-ai-state:${state} -->`,
      ].join('\n'),
      user: { login: 'github-actions[bot]' },
      issue_url: `https://api.github.com/repos/${moneyFlow}/issues/${number}`,
      html_url: `${url}/issues/${number}#issuecomment-${commentId}`,
      created_at: startedAt,
      updated_at: updatedAt,
    };
  });
  // Feed the browser a report built from raw checkpoints. Roles come from the
  // record's fields. The progress wording in the comment is not read.
  return {
    ...emptyReport,
    quests: makeQuests(
      repositoryRegion(moneyFlow),
      issues,
      [pull],
      runs,
      comments,
      new Map(),
      [],
    ),
  };
}

test.describe('왕국 기본 표시', () => {
  for (const width of [1280, 411, 320]) {
    test(`잠든 왕국의 밤 표현과 공통 성벽 (${width}px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      const github = await mockGitHub(page);
      for (const mode of ['world', 'simple'] as const) {
        const url = new URLSearchParams({ repo: `~${alpha}`, mode });
        await page.goto(`/?${url}`);
        await expect(page.locator('[data-display-mode]')).toHaveAttribute(
          'data-display-mode',
          mode,
        );
        const kingdom = page.getByRole('region', {
          name: 'alpha',
          exact: true,
        });
        const area = kingdom.locator('.sleeping-kingdom');
        const palace = area.getByRole('button', { name: 'alpha · 잠든 왕국' });
        const art = mode === 'world' ? 'svg' : 'img';
        const crest = palace.locator(`${art}[data-sprite="palace"]`);
        const moon = palace.locator('.lucide-moon');
        const name = palace.locator('.kingdom-label');
        const wall = area.locator(':scope > .kingdom-wall');
        const night = 'saturate(0.55) brightness(0.62)';
        await expect(crest).toBeVisible();
        await expect(crest).toHaveCSS('filter', night);
        await expect(wall).toBeVisible();
        await expect(wall).toHaveCSS('filter', night);
        await expect(wall.locator('.kingdom-wall-edge')).toHaveCSS(
          'visibility',
          mode === 'world' ? 'visible' : 'hidden',
        );
        await expect(wall.locator('.kingdom-wall-masonry')).toHaveCSS(
          'stroke-width',
          mode === 'world' ? '6px' : '1.5px',
        );
        const moonPath = moon.locator('path');
        const ivory = 'rgb(255, 240, 188)';
        await expect(moon).toBeVisible();
        await expect(moon).toHaveCSS('stroke', ivory);
        await expect(moonPath).toHaveCSS('fill', ivory);
        await expect(moon).toHaveAttribute('width', '14');
        await expect(moon).toHaveAttribute('height', '14');
        await expect(moon).toHaveAttribute('aria-hidden', 'true');
        await expect(name).toBeVisible();
        await expect(name).toHaveText('alpha');
        await expect(palace).toHaveAttribute('title', 'alpha · 잠든 왕국');
        await expect(kingdom.locator(':scope > *')).toHaveCount(1);
        await expect(area.locator(':scope > *')).toHaveCount(2);
        await expect(kingdom.getByRole('button')).toHaveCount(1);
        await expect(area).toHaveCSS('filter', 'none');
        await expect(palace).toHaveCSS('filter', 'none');
        const paddingInline = width <= 640 ? 16 : 24;
        await expect(area).toHaveCSS('padding', `20px ${paddingInline}px 34px`);
        await page.evaluate(() => document.fonts.ready.then(() => undefined));

        const layout = await palace.evaluate((button) => {
          const area = button.parentElement;
          const region = area?.parentElement;
          const art = button.querySelector('[data-sprite="palace"]');
          const moon = button.querySelector('.lucide-moon');
          const label = button.querySelector('.kingdom-label strong');
          if (
            !region ||
            !area ||
            !art ||
            !(button instanceof HTMLButtonElement) ||
            !(moon instanceof SVGSVGElement) ||
            !label
          ) {
            throw new Error('잠든 왕국의 구성 요소를 찾지 못했습니다.');
          }
          const sizes = () =>
            [region, area, button, art].map((element) => {
              const { width, height } = element.getBoundingClientRect();
              return [width, height];
            });
          const offsets = () => {
            const crest = art.getBoundingClientRect();
            const glyph = moon.getBoundingClientRect();
            return {
              top: glyph.top - crest.top,
              right: crest.right - glyph.right,
            };
          };
          const hit = button.getBoundingClientRect();
          const glyph = moon.getBoundingClientRect();
          const inside =
            glyph.left >= hit.left &&
            glyph.top >= hit.top &&
            glyph.right <= hit.right &&
            glyph.bottom <= hit.bottom;
          const normal = offsets();
          const withMoon = sizes();
          moon.style.display = 'none';
          const withoutMoon = sizes();
          moon.style.display = '';

          const original = label.textContent;
          const shortHeight = label.getBoundingClientRect().height;
          label.textContent = '긴왕국이름'.repeat(30);
          const wrapped = offsets();
          const wrappedHeight = label.getBoundingClientRect().height;
          label.textContent = original;

          return {
            inside,
            normal,
            wrapped,
            shortHeight,
            wrappedHeight,
            withMoon,
            withoutMoon,
            inlineSpace: area.offsetWidth - button.offsetWidth,
            blockSpace: area.offsetHeight - button.offsetHeight,
            viewBox: `0 0 ${area.offsetWidth} ${area.offsetHeight}`,
          };
        });
        expect(layout.inside).toBe(true);
        for (const offset of [layout.normal.top, layout.normal.right]) {
          expect(offset).toBeGreaterThanOrEqual(0);
          expect(offset).toBeLessThanOrEqual(14);
        }
        expect(layout.wrappedHeight).toBeGreaterThan(layout.shortHeight);
        expect(layout.wrapped.top).toBeCloseTo(layout.normal.top, 1);
        expect(layout.wrapped.right).toBeCloseTo(layout.normal.right, 1);
        expect(layout.withMoon).toEqual(layout.withoutMoon);
        expect(
          Math.abs(layout.inlineSpace - 2 * paddingInline),
        ).toBeLessThanOrEqual(1);
        expect(Math.abs(layout.blockSpace - 54)).toBeLessThanOrEqual(1);
        await expect(wall).toHaveAttribute('viewBox', layout.viewBox);

        url.set('zoom', '60');
        await page.goto(`/?${url}`);
        await expect(page.locator('.map-viewport')).toHaveAttribute(
          'data-map-zoom',
          '60',
        );
        await expect(moon).toBeVisible();
        await expect(moonPath).toHaveCSS('fill', ivory);
        expect(github.calls).toHaveLength(0);
      }
    });
  }

  for (const [mode, width] of [
    ['world', 1280],
    ['simple', 1280],
    ['world', 360],
    ['simple', 360],
  ] as const) {
    test(`${mode} ${width}px: 잠들고 깨우면 활성 표현이 돌아온다`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      const github = await mockGitHub(page);
      const url = new URLSearchParams([
        ['repo', alpha],
        ['repo', empty],
        ['mode', mode],
      ]);
      await page.goto(`/?${url}`);
      await settled(page);
      const kingdom = page.getByRole('region', { name: 'alpha', exact: true });
      const neighbor = page.getByRole('region', { name: 'empty', exact: true });
      const palace = kingdom.locator('.kingdom');
      const art = palace.locator('[data-sprite="palace"]');
      const wall = kingdom.locator('.kingdom-wall');
      const name = palace.locator('.kingdom-label');
      const moon = palace.locator('.lucide-moon');
      const issue = kingdom.getByRole('button', { name: /^이슈 #1 · / });
      const dialog = page.getByRole('dialog', { name: alpha });
      const night = 'saturate(0.55) brightness(0.62)';
      const activeArt = /^(none|drop-shadow\(.+\))$/;
      const expectWallFit = () =>
        expect
          .poll(() =>
            wall.evaluate((node) => {
              const area = node.parentElement;
              return (
                area !== null &&
                node.getAttribute('viewBox') ===
                  `0 0 ${area.offsetWidth} ${area.offsetHeight}` &&
                node.getAnimations().length === 0
              );
            }),
          )
          .toBe(true);

      await expect(issue).toBeVisible();
      await expect(art).toHaveCSS('filter', activeArt);
      await expect(wall).toHaveCSS('filter', 'none');
      await expectWallFit();
      const activeNameColor = await name.evaluate(
        (element) => getComputedStyle(element).color,
      );
      await palace.click();
      await dialog.getByRole('button', { name: '왕국 잠들기' }).click();
      await dialog.getByRole('button', { name: '닫기' }).click();
      await expect(art).toHaveCSS('filter', night);
      await expect(wall).toHaveCSS('filter', night);
      await expectWallFit();
      await expect(name).toHaveCSS('color', activeNameColor);
      await expect(issue).toHaveCount(0);
      await expect(neighbor.locator('[data-sprite="palace"]')).toHaveCSS(
        'filter',
        'none',
      );
      await expect(neighbor.locator('.kingdom-wall')).toHaveCSS(
        'filter',
        'none',
      );
      await expect(page.locator('.world')).toHaveCSS('filter', 'none');

      await moon.scrollIntoViewIfNeeded();
      const target = await moon.boundingBox();
      if (!target) throw new Error('달 글리프를 찾지 못했습니다.');
      await page.mouse.click(
        target.x + target.width / 2,
        target.y + target.height / 2,
      );
      await dialog.getByRole('button', { name: '왕국 깨우기' }).click();
      await dialog.getByRole('button', { name: '닫기' }).click();
      await expect.poll(() => github.count('report', alpha)).toBeGreaterThan(1);
      await expect(issue).toBeVisible();
      await expect(moon).toHaveCount(0);
      await expect(art).toHaveCSS('filter', activeArt);
      await expect(wall).toHaveCSS('filter', 'none');
      await expectWallFit();
      await expect(name).toHaveCSS('color', activeNameColor);
    });
  }

  test('왕궁, 유산, 도로, 시설, 몬스터를 응답대로 그린다', async ({ page }) => {
    await openWorld(page);
    const kingdom = page.getByRole('region', { name: 'alpha' });

    await expect(kingdom.getByTitle('왕궁 · main')).toBeVisible();

    // 집계가 0인 유산(기록 보관소)은 짓지 않습니다.
    const heritage = kingdom.getByRole('group', { name: 'alpha의 유산' });
    await expect
      .poll(() => labels(heritage.getByRole('button')))
      .toEqual(['완공 기념비', '영웅의 전당', '현자의 서고']);

    const roads = kingdom.getByRole('group', { name: '브랜치 도로망' });
    await expect(roads.locator('.branch-bridge')).toBeVisible();
    await expect
      .poll(() => labels(roads.getByRole('button')))
      .toEqual([
        '개발 광장 · dev',
        '브랜치 feature/facility',
        '브랜치 fix/road',
        '브랜치 docs/guide',
      ]);

    // 머지되거나 취소된 PR(#9, #8)은 시설로 남지 않고, 도로 순서대로 놓입니다.
    const facilities = kingdom
      .getByRole('list', { name: 'alpha 왕국 내부' })
      .locator('.facility-marker');
    await expect(facilities).toHaveText(['PR #11', 'PR #12', 'PR #13']);
    await expect(facilities.nth(0)).toHaveAttribute('data-facility', 'forge');
    await expect(facilities.nth(1)).toHaveAttribute('data-facility', 'wall');
    await expect(facilities.nth(2)).toHaveAttribute('data-facility', 'library');
    await expect(facilities.nth(0)).toHaveAccessibleName(/개발자 · 개발 중/);
    await expect(facilities.nth(1)).toHaveAccessibleName(/실행 실패/);
    await expect(facilities.nth(2)).toHaveAccessibleName(/초안/);

    // 닫힌 이슈(#5)는 몬스터로 나오지 않습니다.
    const monsters = kingdom
      .getByRole('list', { name: 'alpha 왕국 외부 몬스터' })
      .locator('.monster-marker');
    await expect(monsters).toHaveText(['#1', '#2', '#3', '#4']);
    await expect(monsters.nth(0)).toHaveClass(/boss-marker/);
    await expect(monsters.nth(3)).not.toHaveClass(/boss-marker/);
    await expect(
      kingdom
        .getByRole('list', { name: '이슈 #1의 하위 이슈' })
        .locator('.monster-marker'),
    ).toHaveText(['#2', '#3']);
  });

  for (const [mode, width] of [
    ['world', 1280],
    ['simple', 360],
  ] as const) {
    test(`${mode} ${width}px: 모션 감소에서도 부활 점선은 배치와 클릭을 바꾸지 않는다`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const time = new Date('2026-11-22T03:00:00Z');
      await page.clock.install({ time });
      await page.clock.pauseAt(new Date(time.getTime() + 1_000));
      const quest: Quest = {
        number: 5,
        title: '다시 열린 과제',
        url: `https://github.com/${alpha}/issues/5`,
        state: 'open',
        reopened: true,
        stage: 'idle',
        issueRecoveryBadge: { kind: 'pending' },
        adventurers: [{ agent: 'codex', roles: ['develop'] }],
        pulls: [],
        runs: [],
      };
      await mockGitHub(page);
      await page.route('**/api/github?**', (route) => {
        const params = new URL(route.request().url()).searchParams;
        return params.get('repo') === alpha &&
          params.get('measure') === 'refresh'
          ? route.fulfill({ json: { ...emptyReport, quests: [quest] } })
          : route.fallback();
      });
      await seedSettings(page, [alpha], mode);
      await page.goto('/');
      await settled(page);
      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        mode,
      );

      const marker = page.getByRole('button', { name: /^이슈 #5 · / });
      const ring = marker.locator('.monster-revival');
      await expect(marker).toHaveAccessibleName(/이슈 다시 열림/);
      await expect(ring).toBeVisible();
      await expect(ring).toHaveCSS('border-top-style', 'dashed');
      await expect(ring).toHaveCSS('animation-name', 'none');
      await expect(ring).toHaveCSS('pointer-events', 'none');
      const geometry = () =>
        marker.evaluate((node) => {
          const origin = node.getBoundingClientRect();
          return [
            node,
            ...node.querySelectorAll(
              '.monster-glyph, .monster-recovery, .adventurer-party',
            ),
          ].map((part) => {
            const { x, y, width, height } = part.getBoundingClientRect();
            return [x - origin.x, y - origin.y, width, height];
          });
        });
      const withRing = await geometry();
      expect(withRing).toHaveLength(4);
      await marker.locator('.monster-glyph').click();
      const dialog = page.getByRole('dialog', { name: '이슈 #5', exact: true });
      await expect(dialog).toBeVisible();
      await dialog.getByRole('button', { name: '닫기' }).click();
      await page.clock.runFor(900);
      await expect(ring).toBeHidden();
      expect(await geometry()).toEqual(withRing);
    });
  }

  for (const mode of ['world', 'simple'] as const) {
    test(`${mode} 모드의 광장 짐은 광장 조작을 가로채지 않는다`, async ({
      page,
    }) => {
      await mockGitHub(page);
      await page.route('**/api/github?**', async (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (
          params.get('repo') !== alpha ||
          params.get('measure') !== 'refresh'
        ) {
          await route.fallback();
          return;
        }
        await route.fulfill({
          json: {
            ...alphaReport,
            plazaBacklog: { palace: 'main', plaza: 'dev', commits: 12 },
          },
        });
      });
      await seedSettings(page, [alpha], mode);
      await page.goto('/');
      await settled(page);
      const kingdom = page.getByRole('region', { name: 'alpha', exact: true });
      const cargo = kingdom.locator('.plaza-cargo');
      await expect(cargo).toHaveAttribute('data-sprite', 'plazaCargo3');
      await expect(cargo).toHaveCSS('pointer-events', 'none');
      const plaza = kingdom.getByRole('button', { name: '개발 광장 · dev' });
      const dialog = page.getByRole('dialog', { name: '개발 광장' });

      await plaza.click();
      await expect(dialog.locator('.plaza-backlog')).toHaveText(
        'main에 반영되지 않은 dev 커밋 12개',
      );
      await dialog.getByRole('button', { name: '닫기' }).click();
      await expect(dialog).toBeHidden();
      await plaza.press('Enter');
      await expect(dialog).toBeVisible();
    });

    test(`${mode} 모드에서 PR·이슈 아이콘은 원래 제목을 툴팁으로 표시한다`, async ({
      page,
    }) => {
      await openWorld(page, [alpha], mode);
      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        mode,
      );
      const kingdom = page.getByRole('region', { name: 'alpha' });
      const markers = [
        ['이슈 #4', alphaReport.quests.find(({ number }) => number === 4)!],
        ['이슈 #1', alphaReport.quests.find(({ number }) => number === 1)!],
        ['PR #12', alphaReport.forges!.find(({ number }) => number === 12)!],
      ] as const;

      for (const [id, { title }] of markers) {
        const marker = kingdom.getByRole('button', {
          name: new RegExp(`^${id} · `),
        });
        await expect
          .poll(async () =>
            (await marker.getAttribute('title'))?.startsWith(
              `${id} · ${title}`,
            ),
          )
          .toBe(true);
        await expect(marker.locator('[title], svg title')).toHaveCount(0);
        await marker.click();

        const dialog = page.getByRole('dialog', { name: id, exact: true });
        await expect(
          dialog.getByRole('heading', { level: 3, name: title, exact: true }),
        ).toBeVisible();
        await dialog.getByRole('button', { name: '닫기' }).click();
        await expect(dialog).toBeHidden();
      }

      const working = kingdom.getByRole('button', { name: /^PR #11 · / });
      await expect(working).toHaveAccessibleName(/개발자 · 개발 중/);
      await expect(working).toHaveAttribute('title', /개발자 · 개발 중/);
      await expect(working.locator('.adventurer').first()).toBeAttached();
      await expect(working.locator('[title], svg title')).toHaveCount(0);
    });
  }

  for (const mode of ['world', 'simple'] as const) {
    test(`${mode} 모드에서 이슈 파티는 실행 시작부터 종료까지 현재 역할을 표시한다`, async ({
      page,
    }) => {
      await openWorld(page, [alpha], mode);
      const base = alphaReport.quests.find(({ number }) => number === 4)!;
      const codex = { agent: 'codex', roles: ['develop'] } as const;
      const claude = { agent: 'claude', roles: ['review'] } as const;
      const developers = { agent: codex.agent, roles: [...codex.roles] };
      const reviewers = { agent: claude.agent, roles: [...claude.roles] };
      let quest: Quest = {
        ...base,
        pulls: [],
        stage: 'queued',
        issueLeader: undefined,
        adventurers: [],
      };
      let forge: PullQuest = {
        ...alphaReport.forges!.find(({ number }) => number === 11)!,
        stage: 'idle',
        quality: undefined,
        ciParticipated: false,
        automationParticipated: false,
        adventurers: [reviewers],
      };
      await page.route('**/api/github?**', async (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (params.get('repo') !== alpha || params.has('heritage')) {
          await route.fallback();
          return;
        }
        await route.fulfill({
          json: {
            ...alphaReport,
            quests: alphaReport.quests.map((item) =>
              item.number === quest.number ? quest : item,
            ),
            forges: alphaReport.forges!.map((item) =>
              item.number === forge.number ? forge : item,
            ),
          },
        });
      });

      const marker = page.getByRole('button', { name: /^이슈 #4 · / });
      const party = marker.locator('.expedition-number + .adventurer-party');
      const leader = party.locator('.resting-party-leader');
      const moving = party.locator('.adventurer-glyph.active');
      await page.reload();
      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        mode,
      );
      await expect(marker).toHaveAccessibleName(/작업 대기 중/);
      await expect(party).toHaveCount(0);
      const facility = page.getByRole('button', { name: /^PR #11 · / });
      const facilityIdleLeader = facility.locator('.resting-party-leader');
      const facilityActiveLeader = facility.locator('.working-party-leader');
      const activeLeader = party.locator('.working-party-leader');
      await expect(facility).toHaveAccessibleName(/검토자 · 대기/);
      await expect(facility).not.toHaveAccessibleName(/GitHub Actions/);
      await expect(facilityIdleLeader).toHaveCount(0);
      await expect(facilityActiveLeader).toHaveCount(0);

      quest = { ...quest, stage: 'idle', adventurers: [reviewers] };
      await page.reload();
      await expect(marker).toHaveAccessibleName(/검토자 · 대기/);
      await expect(marker).not.toHaveAccessibleName(/GitHub Actions/);
      await expect(leader).toHaveCount(0);
      await expect(activeLeader).toHaveCount(0);

      quest = {
        ...quest,
        stage: 'developing',
        issueLeader: 'resting',
        adventurers: [],
      };
      await page.reload();
      await expect(marker).toHaveAccessibleName(/파티장 · 대기/);
      await expect(leader).toBeVisible();
      await expect(party.locator('.adventurer-glyph')).toHaveCount(0);

      const runUrl = `https://github.com/${alpha}/actions/runs/104`;
      const unassigned: Quest = {
        ...quest,
        workActive: true,
        issueLeader: 'active',
        issueAutomationRun: {
          title: 'AI development',
          url: runUrl,
          status: 'in_progress',
          label: '자동화 실행 중',
        },
        automationStatus: undefined,
      };
      const assigned: Quest = {
        ...unassigned,
        issueLeader: 'resting',
        issueAutomationRun: undefined,
        adventurers: [{ ...developers, active: 'develop' }],
      };
      const initialViewport = page.viewportSize();
      const initialForge = forge;
      const runningGlyph = marker.locator('.marker-running');
      for (const width of [390, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        quest = unassigned;
        forge = {
          ...initialForge,
          stage: 'ci',
          quality: 'ci',
          ciParticipated: true,
        };
        await page.reload();
        await expect(page.locator('[data-display-mode]')).toHaveAttribute(
          'data-display-mode',
          mode,
        );
        await expect(marker).toHaveAccessibleName(/파티장 · 자동화 실행 중/);
        await expect(marker).not.toHaveAccessibleName(/CI 실행 중/);
        await expect(activeLeader).toBeVisible();
        await expect(activeLeader).toHaveCSS('opacity', '1');
        await expect(
          facility.locator('[data-party-role="validator"][data-active]'),
        ).toBeVisible();
        await expect(moving).toHaveCount(0);

        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await expect(runningGlyph).toBeHidden();
        await expect
          .poll(() =>
            activeLeader.evaluate((leader) =>
              [leader, ...leader.querySelectorAll('*')].some(
                (element) => getComputedStyle(element).animationName !== 'none',
              ),
            ),
          )
          .toBe(true);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await expect(runningGlyph).toBeVisible();

        await marker.click();
        const dialog = page.getByRole('dialog', {
          name: '이슈 #4',
          exact: true,
        });
        const statusLink = dialog.getByRole('link', { name: /자동화 실행 중/ });
        await expect(statusLink).toHaveText('자동화 실행 중');
        await expect(statusLink).toHaveAttribute('href', runUrl);
        await dialog.getByRole('button', { name: '닫기' }).click();

        quest = assigned;
        forge = { ...initialForge, automationParticipated: true };
        await page.reload();
        await expect(marker).toHaveAccessibleName(/개발자 · 개발 중/);
        await expect(marker).not.toHaveAccessibleName(/자동화 실행 중/);
        await expect(activeLeader).toHaveCount(0);
        await expect(leader).toBeVisible();
        for (const idleLeader of [leader, facilityIdleLeader]) {
          await expect(idleLeader).toHaveCSS('opacity', '1');
          await expect(idleLeader).toHaveCSS('filter', 'none');
        }
        await expect(facility.locator('.adventurer-avatar')).toHaveCSS(
          'opacity',
          '1',
        );
        await expect(runningGlyph).toBeVisible();
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await expect(runningGlyph).toBeHidden();
      }
      if (initialViewport) await page.setViewportSize(initialViewport);
      forge = initialForge;
      quest = { ...assigned, workActive: undefined };
      await expect(marker).toHaveAccessibleName(/개발자 · 개발 중/);
      await expect(moving).toHaveCount(1);
      await expect(moving).toHaveClass(/codex active develop/);

      quest = {
        ...quest,
        stage: 'reviewing',
        adventurers: [developers, { ...reviewers, active: 'review' }],
      };
      await page.reload();
      await expect(marker).toHaveAccessibleName(
        /개발자 · 대기 · 검토자 · 리뷰 중/,
      );
      await expect(moving).toHaveCount(1);
      await expect(moving).toHaveClass(/claude active review/);

      quest = {
        ...quest,
        stage: 'returned',
        adventurers: [developers],
      };
      forge = { ...forge, automationParticipated: true };
      await page.reload();
      await expect(marker).toHaveAccessibleName(/개발자 · 대기/);
      await expect(marker).toHaveAccessibleName(/파티장 · 대기/);
      await expect(leader).toBeVisible();
      await expect(moving).toHaveCount(0);
      await expect(facility).toHaveAccessibleName(/파티장 · 대기/);
      await expect(facilityIdleLeader).toBeVisible();
      await expect(facilityActiveLeader).toHaveCount(0);

      quest = {
        ...quest,
        stage: 'reviewing',
        adventurers: [developers, { ...reviewers, active: 'review' }],
      };
      await page.reload();
      await expect(marker).toHaveAccessibleName(
        /개발자 · 대기 · 검토자 · 리뷰 중/,
      );
      await expect(leader).toBeVisible();
      await expect(moving).toHaveCount(1);
      await expect(moving).toHaveClass(/claude active review/);
      await expect(party.locator('.adventurer-glyph.codex')).toBeVisible();

      quest = {
        ...quest,
        stage: 'ci',
        issueCIStatus: 'waiting',
        issueLeader: 'resting',
        adventurers: [],
      };
      await page.reload();
      await expect(marker).toHaveAccessibleName(/GitHub Actions · CI 대기 중/);
      await expect(leader).toBeVisible();
      await expect(party.locator('[data-active]')).toHaveCount(0);

      quest = {
        ...quest,
        stage: 'failed',
        issueRecoveryBadge: { kind: 'failed' },
        issueCIStatus: 'running',
        issueLeader: 'active',
      };
      forge = {
        ...forge,
        stage: 'ci',
        quality: 'ci',
        ciParticipated: true,
        automationParticipated: false,
      };
      await page.reload();
      await expect(facility).toHaveAttribute('data-stage', 'ci');
      await expect(facility).toHaveAccessibleName(
        /GitHub Actions · CI 실행 중/,
      );
      await expect(facilityActiveLeader).toHaveCount(0);
      await expect(
        facility.locator('[data-party-role="validator"][data-active]'),
      ).toBeVisible();
      await expect(marker).toHaveAccessibleName(/GitHub Actions · CI 실행 중/);
      await expect(party).toBeVisible();
      await expect(activeLeader).toHaveCount(0);
      await expect(leader).toBeVisible();
      await expect(
        marker.locator('[data-party-role="validator"][data-active]'),
      ).toBeVisible();

      await expect(marker).not.toHaveClass(/blocked/);
      await expect(marker).not.toHaveAttribute('data-recovery', 'failed');
      const activeReviewer = { ...reviewers, active: 'review' } as const;
      quest = {
        ...quest,
        stage: 'reviewing',
        issueRecoveryBadge: undefined,
        issueCIStatus: undefined,
        adventurers: [activeReviewer],
      };
      forge = { ...forge, stage: 'reviewing', adventurers: [activeReviewer] };
      await page.reload();
      await expect(marker).toHaveAccessibleName(/이슈 열림 · 리뷰 중/);
      await expect(marker).toHaveAccessibleName(/검토자 · 리뷰 중/);
      await expect(marker).not.toHaveAccessibleName(/CI 실행 중/);
      await expect(activeLeader).toHaveCount(0);
      await expect(leader).toBeVisible();
      await expect(moving).toHaveClass(/claude active review/);
      await expect(facility).toHaveAttribute('data-stage', 'reviewing');
      await expect(facility).toHaveAccessibleName(
        /GitHub Actions · CI 실행 중/,
      );
      await expect(facilityActiveLeader).toHaveCount(0);
      await expect(
        facility.locator('[data-party-role="validator"][data-active]'),
      ).toBeVisible();
      await expect(facilityIdleLeader).toHaveCount(0);

      quest = {
        ...quest,
        stage: 'ci',
        issueCIStatus: 'passed',
        issueLeader: 'resting',
        adventurers: [],
      };
      forge = {
        ...forge,
        stage: 'idle',
        quality: undefined,
        adventurers: [reviewers],
      };
      await page.reload();
      await expect(facility).toHaveAccessibleName(
        /검토자 · 대기 · 검증자 · 대기/,
      );
      await expect(facilityIdleLeader).toHaveCount(0);
      await expect(facilityActiveLeader).toHaveCount(0);
      await expect(marker).toHaveAccessibleName(/GitHub Actions · CI 성공/);
      await expect(leader).toBeVisible();
      await expect(activeLeader).toHaveCount(0);
      await expect(party.locator('[data-active]')).toHaveCount(0);

      quest = {
        ...quest,
        stage: 'returned',
        issueCIStatus: undefined,
        issueLeader: undefined,
        adventurers: [developers, reviewers],
      };
      await page.reload();
      await expect(marker).toHaveAccessibleName(/작업 종료/);
      await expect(leader).toHaveCount(0);
      await expect(moving).toHaveCount(0);
      await expect(party.locator('.adventurer-glyph')).toHaveCount(2);
    });
  }

  test('모드 전환 후에도 파티 범례와 Money Flow의 현재 담당자를 표시한다', async ({
    page,
  }) => {
    const report = moneyFlowProgressReport();
    await mockGitHub(page);
    await page.route('**/api/github?**', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (
        params.get('repo') !== moneyFlow ||
        ['owner', 'heritage', 'summary', 'activity', 'repository'].some((key) =>
          params.has(key),
        )
      ) {
        await route.fallback();
        return;
      }
      await route.fulfill({ json: report });
    });
    await seedSettings(page, [alpha, moneyFlow], 'world');
    await page.goto('/');
    await settled(page);

    const display = page.locator('[data-display-mode]');
    const issue = page.getByRole('button', { name: /^이슈 #4 / });
    const developing = page.getByRole('button', { name: /^이슈 #193 · / });
    const reviewing = page.getByRole('button', { name: /^이슈 #191 · / });
    const expectParties = async () => {
      await expect(issue).toBeVisible();
      await expect(issue.locator('.adventurer-party')).toHaveCount(0);
      // This older checkpoint confirms participation but not the active role.
      await expect(developing).toHaveAccessibleName(/파티장 · 대기/);
      await expect(developing).not.toHaveAccessibleName(/개발자 ·/);
      await expect(developing.locator('.resting-party-leader')).toBeVisible();
      await expect(developing.locator('.adventurer-glyph.active')).toHaveCount(
        0,
      );
      await expect(reviewing).toHaveAccessibleName(/검토자 · 리뷰 중/);
      await expect(
        reviewing.locator('.adventurer-glyph.claude.active.review'),
      ).toBeVisible();
    };

    await expect(display).toHaveAttribute('data-display-mode', 'world');
    const legendToggle = page.getByRole('button', { name: '범례' });
    const worldLegend = page.getByRole('list', { name: '기본 파티 구성' });
    const legendNames = ['파티장', '기획자', '개발자', '검토자', '검증자'];
    await expect(legendToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(worldLegend).toBeHidden();
    await legendToggle.focus();
    await legendToggle.press('Enter');
    await expect(legendToggle).toBeFocused();
    await expect(legendToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(worldLegend.getByRole('listitem')).toHaveText(legendNames);
    for (const sprite of ['adventurerGrok', 'adventurerGemini']) {
      await expect(
        worldLegend.locator(`img[data-sprite="${sprite}"]`),
      ).toBeVisible();
    }
    await expectParties();

    const simpleMode = page.getByRole('button', { name: '간단 모드' });
    if (!(await simpleMode.isVisible())) {
      await page.locator('.header-bookmark').click();
    }
    await simpleMode.click();
    await expect(display).toHaveAttribute('data-display-mode', 'simple');
    const simpleLegend = page.getByRole('list', { name: '활동 범례' });
    await expect(simpleLegend.getByRole('listitem')).toHaveText(legendNames);
    const badges = await simpleLegend.locator('img').evaluateAll((images) =>
      images.map((image) => {
        const svg = decodeURIComponent(image.getAttribute('src') ?? '');
        return svg.match(/<text\b[^>]*>([^<]+)<\/text>/)?.[1];
      }),
    );
    expect(badges).toEqual(['장', '기', '개', '검', '증']);
    await expectParties();

    await legendToggle.press('Space');
    await expect(legendToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(simpleLegend).toBeHidden();
  });

  for (const width of [390, 1280]) {
    for (const mode of ['world', 'simple'] as const) {
      test(`${width}px ${mode}: 현재 CI, 프리뷰와 부분 조회를 역할별로 표시한다`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 844 });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        const report = structuredClone(alphaReport);
        const running = report.forges!.find(({ number }) => number === 11)!;
        const preview = report.forges!.find(({ number }) => number === 12)!;
        const manual = report.forges!.find(({ number }) => number === 13)!;
        const issue = report.quests.find(({ number }) => number === 1)!;
        running.stage = 'reviewing';
        running.quality = 'ci';
        running.partyRoles = [
          {
            role: 'validator',
            providers: [{ service: 'github' }],
            active: true,
          },
          { role: 'reviewer', providers: [{ service: 'codex' }], active: true },
          { role: 'leader', providers: [{ service: 'github' }] },
          {
            role: 'developer',
            providers: [{ service: 'claude', models: ['sample-development'] }],
          },
        ];
        preview.stage = 'idle';
        preview.partyRoles = running.partyRoles
          .filter(({ role }) => role !== 'developer')
          .map((member) => ({
            ...member,
            active: member.role === 'validator' ? true : undefined,
          }));
        preview.partyCIActive = true;
        preview.recoveryBadge = {
          kind: 'preview',
          previewUrl: 'https://alpha-preview.vercel.app',
        };
        manual.partyRoles = [];
        manual.adventurers = running.adventurers;
        issue.partyRoles = running.partyRoles.map(
          ({ active: _, ...member }) => member,
        );
        issue.issueRecoveryBadge = { kind: 'unverified' };
        await mockGitHub(page);
        await page.route('**/api/github?**', async (route) => {
          const params = new URL(route.request().url()).searchParams;
          if (
            params.get('repo') === alpha &&
            params.get('measure') === 'refresh'
          )
            await route.fulfill({ json: report });
          else await route.fallback();
        });
        await seedSettings(page, [alpha], mode);
        await page.goto('/');
        await settled(page);

        const partyRows = (marker: Locator) =>
          marker
            .locator('.adventurer-party-row')
            .evaluateAll((rows) =>
              rows.map((row) =>
                Array.from(row.children, (member) =>
                  member.getAttribute('data-party-role'),
                ),
              ),
            );
        const pr = page.getByRole('button', { name: /^PR #11 · / });
        expect(await partyRows(pr)).toEqual([
          ['leader', 'developer'],
          ['reviewer', 'validator'],
        ]);
        await expect(pr).toHaveAccessibleName(/CI 실행 중/);
        await expect(pr).toHaveAccessibleName(
          /파티장 · 대기 · 개발자 · 대기 · 검토자 · 리뷰 중 · 검증자 · 검증 중/,
        );
        await expect(pr).not.toHaveAccessibleName(
          /Claude|Codex|sample-development/,
        );
        await expect(pr).toHaveAttribute('title', /검증자 · 검증 중/);
        await expect(pr.locator('[data-party-role][data-active]')).toHaveCount(
          2,
        );
        await expect(pr.locator('.marker-running')).toBeVisible();
        await expect(
          pr.locator('[data-party-role="reviewer"] .adventurer-avatar'),
        ).toHaveAttribute('data-sprite', 'adventurerClaude');

        await pr.focus();
        await pr.press('Enter');
        const detail = page.getByRole('dialog', {
          name: 'PR #11',
          exact: true,
        });
        const sources = detail.getByRole('region', { name: '파티' });
        await expect(
          sources.getByText('Claude · sample-development'),
        ).toBeVisible();
        await expect(sources.getByText('— Codex')).toBeVisible();
        await expect(
          sources.getByText('— GitHub Actions', { exact: true }),
        ).toHaveCount(2);
        await page.keyboard.press('Escape');
        await expect(detail).toBeHidden();

        const waiting = page.getByRole('button', { name: /^PR #12 · / });
        await expect(waiting.locator('[data-glyph="preview"]')).toBeVisible();
        await expect(waiting).toHaveAccessibleName(/프리뷰 승인 대기/);
        const monster = page.getByRole('button', { name: /^이슈 #1 · / });
        expect(await partyRows(waiting)).toEqual([
          ['leader'],
          ['reviewer', 'validator'],
        ]);
        expect(await partyRows(monster)).toEqual([
          ['leader', 'developer'],
          ['reviewer', 'validator'],
        ]);
        await expect(
          waiting.locator('[data-party-role][data-active]'),
        ).toHaveCount(1);
        await expect(waiting).toHaveAccessibleName(
          /검토자 · 대기 · 검증자 · 검증 중/,
        );
        await expect(monster.locator('[data-active]')).toHaveCount(0);
        await expect(monster.locator('.marker-running')).toHaveCount(0);

        await waiting.focus();
        await waiting.press('Enter');
        const previewDetail = page.getByRole('dialog', {
          name: 'PR #12',
          exact: true,
        });
        const previewParty = previewDetail.getByRole('region', {
          name: '파티',
        });
        await expect(previewParty.getByText('검증자 · 검증 중')).toBeVisible();
        await expect(previewParty.getByText('검토자 · 대기')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(previewDetail).toBeHidden();
        await expect(
          page
            .getByRole('button', { name: /^PR #13 · / })
            .locator('.adventurer-party'),
        ).toHaveCount(0);
        await expect(
          page.locator('.kingdoms [data-sprite="adventurerGemini"]'),
        ).toHaveCount(0);
      });
    }
  }

  test('사이트 아이콘과 홈 화면 아이콘을 제공한다', async ({ page }) => {
    await openWorld(page);
    for (const [selector, type] of [
      ['link[rel="icon"][type="image/svg+xml"]', 'image/svg+xml'],
      ['link[rel="icon"][type="image/png"]', 'image/png'],
      ['link[rel="apple-touch-icon"]', 'image/png'],
    ]) {
      const href = await page.locator(selector).getAttribute('href');
      expect(href).toBeTruthy();
      const response = await page.request.get(href!);
      expect(response.status()).toBe(200);
      expect(response.headers()['content-type']).toContain(type);
    }
  });

  for (const mode of ['world', 'simple'] as const) {
    test(`${mode}: 이슈의 직속 부모와 자식만 강조한다`, async ({ page }) => {
      await openWorld(page, [alpha], mode);
      const hierarchy = [
        { number: 199 },
        { number: 200, parent: 199 },
        { number: 201, parent: 199 },
        { number: 202, parent: 199 },
        { number: 203, parent: 199 },
        { number: 204, parent: 200 },
        { number: 205 },
        { number: 206, parent: 205 },
      ];
      const quests = hierarchy.map(({ number, parent }): Quest => ({
        ...alphaReport.quests[0],
        number,
        parent,
        title: `관계 테스트 ${number}`,
        url: `https://github.com/${alpha}/issues/${number}`,
        state: 'open',
        stage: 'idle',
        subIssueCount: undefined,
        workPull: undefined,
        pulls: [],
        adventurers: [],
      }));
      await page.route('**/api/github?**', async (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (
          params.get('repo') !== alpha ||
          ['owner', 'heritage', 'summary', 'activity', 'repository'].some(
            (key) => params.has(key),
          )
        ) {
          await route.fallback();
          return;
        }
        await route.fulfill({
          json: { ...alphaReport, quests: [...alphaReport.quests, ...quests] },
        });
      });
      await page.reload();

      const kingdom = page.getByRole('region', { name: 'alpha', exact: true });
      const issue = (number: number) =>
        kingdom.getByRole('button', {
          name: new RegExp(`^이슈 #${number} · `),
        });
      const related = kingdom.locator('[data-highlight="related"]');
      const palace = kingdom.getByRole('button', {
        name: 'alpha',
        exact: true,
      });

      await issue(199).hover();
      await expect(issue(199)).toHaveAttribute('data-highlight', 'selected');
      await expect(related).toHaveText(['#200', '#201', '#202', '#203']);

      await issue(200).focus();
      await expect(issue(200)).toBeFocused();
      await expect(issue(200)).toHaveAttribute('data-highlight', 'selected');
      await expect(related).toHaveText(['#199', '#204']);

      await issue(205).hover();
      await expect(issue(205)).toHaveAttribute('data-highlight', 'selected');
      await expect(related).toHaveText(['#206']);
      await page.mouse.move(2, 2);
      await expect(related).toHaveText(['#199', '#204']);

      await issue(201).focus();
      await expect(issue(201)).toHaveAttribute('data-highlight', 'selected');
      await expect(related).toHaveText(['#199']);
      await issue(204).hover();
      await palace.focus();
      await expect(related).toHaveText(['#200']);
      await page.mouse.move(2, 2);
      await expect(kingdom.locator('[data-highlight]')).toHaveCount(0);

      const facility = kingdom.getByRole('button', { name: /^PR #11 · / });
      await facility.hover();
      await expect(facility).toHaveAttribute('data-highlight', 'selected');
      await expect(issue(1)).toHaveAttribute('data-highlight', 'related');
      await issue(1).hover();
      await expect(facility).toHaveAttribute('data-highlight', 'related');
      await expect(issue(2)).toHaveAttribute('data-highlight', 'related');
      await expect(issue(199)).not.toHaveAttribute('data-highlight');

      await issue(202).click();
      await expect(
        page.getByRole('dialog', { name: '이슈 #202', exact: true }),
      ).toBeVisible();
    });
  }

  for (const mode of ['world', 'simple'] as const) {
    for (const width of [390, 1280]) {
      test(`${mode} ${width}px: PR·이슈 연결선이 같은 경로로 가려진 구간을 드러낸다`, async ({
        page,
      }, testInfo) => {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await openWorld(page, [alpha], mode);
        await page.route('**/api/github?**', async (route) => {
          const params = new URL(route.request().url()).searchParams;
          if (
            params.get('repo') !== alpha ||
            ['owner', 'heritage', 'summary', 'activity', 'repository'].some(
              (key) => params.has(key),
            )
          ) {
            await route.fallback();
            return;
          }
          await route.fulfill({
            json: {
              ...alphaReport,
              // Keep hierarchy highlighting separate from line occlusion by
              // using an independent issue as the blocked endpoint.
              quests: alphaReport.quests
                .filter(({ number }) => number <= 4)
                .map((quest) =>
                  quest.number === 4
                    ? { ...quest, released: false, pulls: [] }
                    : quest,
                ),
              forges: alphaReport.forges!.map((pull) =>
                pull.number === 12 ? { ...pull, issues: [3, 4] } : pull,
              ),
            },
          });
        });
        await page.reload();
        await expect(page.locator('[data-display-mode]')).toHaveAttribute(
          'data-display-mode',
          mode,
        );
        const kingdom = page.getByRole('region', {
          name: 'alpha',
          exact: true,
        });
        const issue = (number: number) =>
          kingdom.locator(`[data-road-issue="${number}"]`);
        const road = (pull: number, target: number) =>
          kingdom.locator(`[data-road-key="pr-${pull}-issue-${target}"]`);
        const blocked = road(12, 4);
        const clear = road(12, 3);
        const target = issue(4);
        const occluders = [1, 2];
        const unrelated = road(11, 1);
        const pull = kingdom.getByRole('button', { name: /^PR #12 · / });
        await expect(blocked).toBeAttached();
        await expect(clear).toBeAttached();
        await expect(unrelated).toBeAttached();

        // Pin the real click targets relative to the measured PR marker so the
        // collision is reproducible in both modes regardless of sprite size.
        await kingdom.evaluate((region) => {
          if (!(region instanceof HTMLElement))
            throw new Error('왕국 영역이 없습니다.');
          region.style.paddingBottom = '240px';
          const area = region.getBoundingClientRect();
          const facility = region
            .querySelector('[data-road-pr="12"]')!
            .getBoundingClientRect();
          const x = facility.left + facility.width / 2;
          function place(number: number, centerX: number, top: number) {
            const marker = region.querySelector(
              `[data-road-issue="${number}"]`,
            );
            if (!(marker instanceof HTMLElement))
              throw new Error(`이슈 #${number} 마커가 없습니다.`);
            const rect = marker.getBoundingClientRect();
            // Convert scaled screen distances to CSS layout pixels.
            const scaleX = rect.width / marker.offsetWidth;
            const scaleY = rect.height / marker.offsetHeight;
            const dx = (centerX - rect.left - rect.width / 2) / scaleX;
            const dy = (top - rect.top) / scaleY;
            marker.style.translate = `${dx}px ${dy}px`;
            return marker.getBoundingClientRect();
          }
          const side = x < area.left + area.width / 2 ? 1 : -1;
          const clearTarget = place(3, x + side * 100, facility.bottom + 22);
          // Keep both blockers between the anchors without overlapping them.
          const parent = place(
            1,
            x,
            Math.max(facility.bottom + 95, clearTarget.bottom + 24),
          );
          const ordinary = place(2, x, parent.bottom + 24);
          const blockedTarget = place(4, x, ordinary.bottom + 44);
          const extra = Math.max(0, blockedTarget.bottom + 12 - area.bottom);
          region.style.paddingBottom = `${240 + extra}px`;
          // Trigger the same remeasurement as a change to the marker list.
          region
            .querySelector('[data-road-issue="1"]')!
            .closest('ul')!
            .append(document.createComment('measure pinned markers'));
        });

        const layer = kingdom.locator('.branch-road-lines-highlight');
        const overlay = (number: number) =>
          layer.locator(`[data-road-highlight-key="pr-12-issue-${number}"]`);
        const otherPull = kingdom.getByRole('button', { name: /^PR #11 · / });
        const palace = kingdom.getByTitle('왕궁 · main');
        const dimmed = kingdom.locator('.branch-road-lines [data-dimmed]');
        const geometry = (line: typeof blocked) =>
          line.evaluate((element, markerNumbers) => {
            const path = element as unknown as SVGPathElement;
            const region = path.closest('.kingdom-region')!;
            const origin = region.getBoundingClientRect();
            const svg = path.ownerSVGElement!;
            const matrix = path.getScreenCTM()!;
            const length = path.getTotalLength();
            const steps = Math.max(1, Math.ceil(length * 2));
            const mask = path.closest('[mask]')?.getAttribute('mask');
            const cutouts = [
              ...svg.querySelectorAll<SVGRectElement>(
                'mask rect[fill="black"]',
              ),
            ].map((rect) => rect.getBBox());
            const markers = markerNumbers.map((number) => {
              const rect = region
                .querySelector(`[data-road-issue="${number}"]`)!
                .getBoundingClientRect();
              let clearance = Infinity;
              let masked = false;
              for (let index = 0; index <= steps; index++) {
                const point = path.getPointAtLength((length * index) / steps);
                const { x, y } = point.matrixTransform(matrix);
                const distance = Math.max(
                  rect.left - x,
                  x - rect.right,
                  rect.top - y,
                  y - rect.bottom,
                );
                clearance = Math.min(clearance, distance);
                if (mask && distance < -3) {
                  masked ||= cutouts.some(
                    (box) =>
                      point.x > box.x &&
                      point.x < box.x + box.width &&
                      point.y > box.y &&
                      point.y < box.y + box.height,
                  );
                }
              }
              return {
                number,
                clearance,
                masked,
                x: rect.left - origin.left,
                y: rect.top - origin.top,
                width: rect.width,
                height: rect.height,
              };
            });
            return {
              markers,
              mask,
              path: path.getAttribute('d'),
              zIndex: Number(getComputedStyle(svg).zIndex),
            };
          }, occluders);
        await expect
          .poll(async () =>
            (await geometry(blocked)).markers.map(({ masked }) => masked),
          )
          .toEqual([true, true]);
        const overview = await geometry(blocked);
        const defaultPath = overview.path!;
        const clearPath = (await clear.getAttribute('d'))!;
        await testInfo.attach('기본 연결선과 두 중간 마커 측정값', {
          body: JSON.stringify(overview, null, 2),
          contentType: 'application/json',
        });

        async function expectOverview() {
          await expect(layer).toHaveCount(0);
          await expect(blocked).toHaveAttribute('data-active', 'false');
          await expect(blocked).toHaveAttribute('d', defaultPath);
          await expect(clear).toHaveAttribute('d', clearPath);
          await expect(dimmed).toHaveCount(0);
          await expect(pull).not.toHaveAttribute('data-highlight');
          await expect(target).not.toHaveAttribute('data-highlight');
          await expect(issue(3)).not.toHaveAttribute('data-highlight');
        }

        async function expectInspection(fromPull: boolean) {
          await expect(pull).toHaveAttribute(
            'data-highlight',
            fromPull ? 'selected' : 'related',
          );
          await expect(target).toHaveAttribute(
            'data-highlight',
            fromPull ? 'related' : 'selected',
          );
          if (fromPull) {
            await expect(issue(3)).toHaveAttribute('data-highlight', 'related');
            await expect(overlay(3)).toHaveAttribute('d', clearPath);
          } else {
            await expect(issue(3)).not.toHaveAttribute('data-highlight');
            await expect(clear).toHaveAttribute('data-dimmed', 'true');
          }
          for (const marker of [...occluders.map(issue), otherPull]) {
            await expect(marker).not.toHaveAttribute('data-highlight');
          }
          await expect(layer.locator('path')).toHaveCount(fromPull ? 2 : 1);
          await expect(overlay(4)).toHaveAttribute('d', defaultPath);
          await expect(overlay(4)).toHaveCSS('pointer-events', 'none');
          await expect(blocked).toHaveAttribute('d', defaultPath);
          await expect(clear).toHaveAttribute('d', clearPath);
          await expect(unrelated).toHaveCSS('opacity', '0.55');
        }

        async function expectRevealed(label: string) {
          const highlighted = await geometry(overlay(4));
          expect(highlighted.mask).toBeUndefined();
          expect(highlighted.zIndex).toBeGreaterThan(overview.zIndex);
          for (const marker of highlighted.markers) {
            expect(marker.clearance).toBeLessThan(-3);
            expect(marker.masked).toBe(false);
          }
          await testInfo.attach(label, {
            body: JSON.stringify(highlighted, null, 2),
            contentType: 'application/json',
          });
        }

        await pull.hover();
        await expectInspection(true);
        await expectRevealed('PR 호버 강조선 측정값');
        await page.mouse.move(2, 2);
        await expectOverview();

        await target.hover();
        await expectInspection(false);
        await page.mouse.move(2, 2);
        await expectOverview();

        await target.focus();
        await expect(target).toBeFocused();
        await expectInspection(false);
        await expectRevealed('이슈 포커스 강조선 측정값');
        await palace.focus();
        await expectOverview();

        await pull.focus();
        await expect(pull).toBeFocused();
        await expectInspection(true);
        await palace.focus();
        await expectOverview();

        await pull.focus();
        await expectInspection(true);
        await issue(2).click();
        await expect(
          page.getByRole('dialog', { name: '이슈 #2', exact: true }),
        ).toBeVisible();
      });
    }
  }

  test('시설에 올리면 연결된 몬스터를 함께 강조한다', async ({ page }) => {
    await openWorld(page);
    const facility = page.getByRole('button', { name: /PR #11/ });
    const linked = page.getByRole('button', { name: /^이슈 #1 / });
    const other = page.getByRole('button', { name: /^이슈 #4 / });

    await facility.hover();
    await expect(facility).toHaveAttribute('data-highlight', 'selected');
    await expect(linked).toHaveAttribute('data-highlight', 'related');
    await expect(other).not.toHaveAttribute('data-highlight');

    await page.mouse.move(2, 2);
    await expect(linked).not.toHaveAttribute('data-highlight');
  });
});

for (const width of [360, 1280]) {
  for (const mode of ['world', 'simple'] as const) {
    test(`${width}px ${mode}: 초안 PR 시설만 밝은 2px 점선으로 구분하고 크기는 같다`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await openWorld(page, [alpha], mode);
      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        mode,
      );
      const cores = page
        .getByRole('region', { name: 'alpha', exact: true })
        .locator('.facility-marker .facility-core');
      await expect(cores).toHaveCount(3);
      const measured = await cores.evaluateAll((elements) =>
        elements.map((element) => {
          const style = getComputedStyle(element);
          const box = element.getBoundingClientRect();
          const child = element.firstElementChild?.getBoundingClientRect();
          return {
            draft: element.getAttribute('data-draft'),
            outline: `${style.outlineStyle} ${style.outlineColor}`,
            // Small screens scale the map, so the width is not exactly 2px.
            width: parseFloat(style.outlineWidth),
            offset: parseFloat(style.outlineOffset),
            border: `${style.borderTopStyle} ${style.borderTopWidth}`,
            opacity: style.opacity,
            size: [box.width, box.height],
            // The art keeps its place inside the box.
            inset: child ? [child.left - box.left, child.top - box.top] : null,
          };
        }),
      );
      const [open, , draft] = measured;
      expect(draft.draft).toBe('true');
      expect(draft.outline).toBe('dashed rgb(200, 217, 210)');
      expect(draft.width).toBeGreaterThanOrEqual(1.5);
      expect(draft.width).toBeLessThanOrEqual(2);
      expect(draft.offset).toBeCloseTo(-draft.width, 3);
      expect(open.draft).toBe('false');
      expect(open.outline).toMatch(/^none /);
      expect(draft.border).toBe(open.border);
      expect(draft.size).toEqual(open.size);
      expect(draft.inset).toEqual(open.inset);
      expect(draft.opacity).toBe(open.opacity);
    });
  }
}

for (const viewport of ['desktop', 'mobile']) {
  test(`${viewport}: 단계 전환 배지의 단계 문구는 두 모드에서 읽을 수 있다`, async ({
    page,
  }) => {
    await page.setViewportSize(
      viewport === 'mobile'
        ? { width: 390, height: 844 }
        : { width: 1280, height: 720 },
    );
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openWorld(page);
    await page.route('**/api/github?**', async (route) => {
      const query = new URL(route.request().url()).searchParams;
      if (
        query.get('repo') !== alpha ||
        [...query.keys()].some((key) =>
          ['heritage', 'activity', 'summary'].includes(key),
        )
      )
        return route.fallback();
      await route.fulfill({
        json: {
          ...alphaReport,
          forges: alphaReport.forges!.map((pull) =>
            pull.number === 11
              ? {
                  ...pull,
                  stage: 'merging',
                  automationActive: true,
                  adventurers: [],
                  quality: undefined,
                }
              : pull.number === 12
                ? {
                    ...pull,
                    stage: 'idle',
                    recoveryBadge: {
                      kind: 'preview',
                      previewUrl: 'https://agentopia-preview.vercel.app',
                    },
                  }
                : pull,
          ),
          quests: alphaReport.quests.map((quest) => {
            if (quest.number === 1)
              return {
                ...quest,
                stage: 'ci',
                issueRecoveryBadge: {
                  kind: 'waiting',
                  stageLabel: '순서 대기',
                },
              };
            if (quest.number === 2)
              return {
                ...quest,
                stage: 'idle',
                issueRecoveryBadge: {
                  kind: 'preview',
                  previewUrl: 'https://agentopia-preview.vercel.app',
                },
              };
            if (quest.number === 3)
              return { ...quest, issueRecoveryBadge: { kind: 'unverified' } };
            if (quest.number === 4)
              return {
                ...quest,
                stage: 'returned',
                issueRecoveryBadge: {
                  kind: 'stopped',
                  stageLabel: '작업 종료 후 기록 없음',
                },
              };
            if (quest.number === 5)
              return {
                ...quest,
                title: '선행 작업이 있는 과제',
                state: 'open',
                stage: 'queued',
                issueLeader: 'resting',
                issueRecoveryBadge: {
                  kind: 'waiting',
                  stageLabel: '선행 작업 대기',
                },
              };
            return quest;
          }),
        },
      });
    });
    await page.reload();

    for (const mode of ['world', 'simple']) {
      if (mode === 'simple') {
        if (viewport === 'mobile')
          await page.locator('.header-bookmark').click();
        await page.getByRole('button', { name: '간단 모드' }).click();
      }
      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        mode,
      );
      await expect(
        page.getByRole('button', {
          name: /^PR #11 · .*GitHub Actions · 자동화 실행 중/,
        }),
      ).toBeVisible();
      const previewPR = page.getByRole('button', { name: /^PR #12 · / });
      await expect(previewPR).toHaveAccessibleName(/프리뷰 승인 대기/);
      await expect(previewPR.locator('[data-glyph="preview"]')).toBeVisible();
      for (const [number, kind, label, icon] of [
        [1, 'waiting', '순서 대기', /clock/],
        [2, 'preview', '프리뷰 승인 대기', /search/],
        [3, 'unverified', '확인 중', /circle-dashed/],
        [4, 'stopped', '작업 종료 후 기록 없음', /circle-(help|question-mark)/],
        [5, 'waiting', '선행 작업 대기', /clock/],
      ] as const) {
        const marker = page.getByRole('button', {
          name: new RegExp(`^이슈 #${number} · `),
        });
        await expect(marker).toHaveAccessibleName(new RegExp(label));
        await expect(marker).toHaveAttribute('title', new RegExp(label));
        await expect(marker).toHaveAttribute('data-recovery', kind);
        const badge = marker.locator('svg.monster-recovery');
        await expect(badge).toBeVisible();
        await expect(badge).toHaveAttribute('class', icon);
        if (number === 5) {
          await expect(badge).toHaveCSS('background-color', 'rgb(58, 63, 71)');
          await marker.click();
          const detail = page.getByRole('dialog', { name: '이슈 #5' });
          await expect(detail.getByText(label, { exact: true })).toBeVisible();
          await detail.getByRole('button', { name: '닫기' }).click();
        }
      }
    }
  });

  test(`${viewport}: PR의 머지 대기와 CI 실패는 PR에만 표시한다`, async ({
    page,
  }) => {
    await page.setViewportSize(
      viewport === 'mobile'
        ? { width: 390, height: 844 }
        : { width: 1280, height: 720 },
    );
    await openWorld(page);
    const kingdom = page.getByRole('region', { name: 'alpha' });
    const linked = (quest: Quest, number: number): Quest => ({
      ...quest,
      pulls: [
        {
          number,
          title: `PR ${number}`,
          url: `https://github.com/${alpha}/pull/${number}`,
        },
      ],
      adventurers: [],
      issueLeader: 'resting',
      issueRecoveryBadge: undefined,
    });
    await page.route('**/api/github?**', async (route) => {
      const query = new URL(route.request().url()).searchParams;
      if (
        query.get('repo') !== alpha ||
        [...query.keys()].some((k) =>
          ['heritage', 'activity', 'summary'].includes(k),
        )
      )
        return route.fallback();
      await route.fulfill({
        json: {
          ...alphaReport,
          quests: alphaReport.quests.map((quest) => {
            // Waits for the merge of PR #11.
            if (quest.number === 1)
              return { ...linked(quest, 11), stage: 'ci', workPull: 11 };
            // The CI of PR #12 failed.
            if (quest.number === 2)
              return { ...linked(quest, 12), stage: 'failed', reason: '' };
            // Stopped for its own reason, apart from any PR.
            if (quest.number === 3)
              return {
                ...quest,
                stage: 'attention',
                issueRecoveryBadge: {
                  kind: 'stopped',
                  reason: '요구사항 확인',
                },
              };
            return quest;
          }),
          forges: alphaReport.forges!.map((pull): PullQuest => {
            if (pull.number === 11)
              return {
                ...pull,
                stage: 'queued',
                adventurers: [],
                recoveryBadge: { kind: 'waiting', stageLabel: '머지 대기' },
              };
            if (pull.number === 12)
              return {
                ...pull,
                stage: 'queued',
                adventurers: [],
                recoveryBadge: {
                  kind: 'waiting',
                  stageLabel: '재시도 대기',
                  ciFailed: true,
                },
              };
            // A PR without an issue shows its own CI failure.
            if (pull.number === 13)
              return {
                ...pull,
                stage: 'failed',
                recoveryBadge: {
                  kind: 'failed',
                  reason: 'CI · failure',
                  ciFailed: true,
                },
              };
            return pull;
          }),
        },
      });
    });
    await page.reload();

    for (const mode of ['world', 'simple']) {
      if (mode === 'simple') {
        if (viewport === 'mobile')
          await page.locator('.header-bookmark').click();
        await page.getByRole('button', { name: '간단 모드' }).click();
      }
      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        mode,
      );
      for (const [number, description] of [
        [11, /^PR #11 · [^·]+ · 머지 대기$/],
        [12, /^PR #12 · [^·]+ · CI 실패 · 재시도 대기$/],
        [13, /^PR #13 · [^·]+ · CI 실패 · CI · failure$/],
      ] as const) {
        const marker = kingdom.locator(
          `[data-road-pr="${number}"] .facility-marker`,
        );
        await expect(marker).toHaveAttribute('title', description);
        await expect(marker).toHaveAccessibleName(/머지 대기|CI 실패/);
        await expect(marker.locator('svg.facility-recovery')).toHaveCount(1);
      }
      // The linked issues repeat neither the wait nor the failure.
      for (const number of [1, 2]) {
        const issue = kingdom.locator(`[data-road-issue="${number}"]`);
        await expect(issue).not.toHaveAttribute('data-recovery', /./);
        await expect(issue.locator('.monster-recovery')).toHaveCount(0);
        await expect(issue).not.toHaveAccessibleName(
          /머지 대기|CI 실패|재시도 대기|사람 확인 필요/,
        );
      }
      const stopped = kingdom.locator('[data-road-issue="3"]');
      await expect(stopped).toHaveAttribute('data-recovery', 'stopped');
      await expect(stopped).toHaveAttribute(
        'title',
        /사람 확인 필요 · 요구사항 확인/,
      );

      await kingdom.locator('[data-road-pr="12"] .facility-marker').click();
      const detail = page.getByRole('dialog', { name: 'PR #12' });
      await expect(detail.getByText('CI 실패', { exact: true })).toBeVisible();
      await expect(
        detail.getByText('재시도 대기', { exact: true }),
      ).toBeVisible();
      await detail.getByRole('button', { name: '닫기' }).click();

      await kingdom.locator('[data-road-issue="2"]').click();
      const issueDetail = page.getByRole('dialog', { name: '이슈 #2' });
      await expect(issueDetail.getByText('CI 실패')).toHaveCount(0);
      await expect(issueDetail.getByText('재시도 대기')).toHaveCount(0);
      await expect(
        issueDetail.getByRole('link', { name: /PR 12/ }),
      ).toBeVisible();
      await issueDetail.getByRole('button', { name: '닫기' }).click();
    }
  });

  test(`${viewport}: 상태 배지는 대상 그림 우측 상단에 고정되고 상태별 그림과 색으로 구분된다`, async ({
    page,
  }) => {
    // The narrowest supported width, where the markers stand closest.
    await page.setViewportSize(
      viewport === 'mobile'
        ? { width: 360, height: 780 }
        : { width: 1280, height: 720 },
    );
    await openWorld(page);
    const kingdom = page.getByRole('region', { name: 'alpha' });
    type Member = NonNullable<Quest['adventurers']>[number];
    const codex: Member = { agent: 'codex', roles: ['develop'] };
    const claude: Member = { agent: 'claude', roles: ['review'] };
    let second = false;
    await page.route('**/api/github?**', async (route) => {
      const query = new URL(route.request().url()).searchParams;
      if (
        query.get('repo') !== alpha ||
        [...query.keys()].some((k) =>
          ['heritage', 'activity', 'summary'].includes(k),
        )
      )
        return route.fallback();
      // Each target differs in the number of characters beside it.
      const issues: Record<number, Partial<Quest>> = {
        1: {
          stage: 'idle',
          adventurers: [],
          issueLeader: undefined,
          issueRecoveryBadge: { kind: 'pending', stageLabel: '실행 요청됨' },
        },
        2: {
          stage: 'complete',
          adventurers: [codex],
          issueLeader: 'resting',
          issueRecoveryBadge: { kind: 'waiting', stageLabel: '이슈 종료 대기' },
        },
        3: {
          stage: 'attention',
          adventurers: [codex, claude],
          issueLeader: 'resting',
          issueRecoveryBadge: {
            kind: 'stopped',
            reason: '중단 요청',
            stopRequested: true,
          },
        },
        4: {
          stage: 'attention',
          adventurers: [codex],
          // A stop with a confirmed limit, and one that awaits a judgment.
          issueRecoveryBadge: second
            ? {
                kind: 'stopped',
                stageLabel: '모델 요청 크기 상한 도달',
                reason: '요청 크기 초과',
                limited: true,
              }
            : { kind: 'stopped', reason: '요구사항 확인' },
        },
      };
      const pulls: Record<number, Partial<PullQuest>> = second
        ? {
            11: {
              stage: 'idle',
              adventurers: [codex, claude],
              ciParticipated: true,
              recoveryBadge: {
                kind: 'preview',
                previewUrl: 'https://alpha-preview.vercel.app',
              },
            },
            12: {
              stage: 'idle',
              adventurers: [],
              recoveryBadge: { kind: 'unverified' },
            },
            13: {
              stage: 'queued',
              adventurers: [codex],
              recoveryBadge: {
                kind: 'waiting',
                stageLabel: '재시도 대기',
                ciFailed: true,
              },
            },
          }
        : {
            11: {
              stage: 'queued',
              adventurers: [codex, claude],
              ciParticipated: true,
              recoveryBadge: { kind: 'waiting', stageLabel: '머지 대기' },
            },
            12: {
              stage: 'queued',
              adventurers: [],
              recoveryBadge: { kind: 'waiting', stageLabel: '재시도 대기' },
            },
            13: {
              stage: 'failed',
              adventurers: [codex],
              recoveryBadge: {
                kind: 'failed',
                reason: 'CI · failure',
                ciFailed: true,
              },
            },
          };
      await route.fulfill({
        json: {
          ...alphaReport,
          quests: alphaReport.quests.map((quest) => ({
            ...quest,
            ...issues[quest.number],
          })),
          forges: alphaReport.forges!.map((pull) => ({
            ...pull,
            ...pulls[pull.number],
          })),
        },
      });
    });

    const tones = {
      gray: 'rgb(58, 63, 71)',
      green: 'rgb(31, 74, 51)',
      yellow: 'rgb(70, 55, 30)',
      sky: 'rgb(37, 73, 87)',
      purple: 'rgb(85, 53, 99)',
      orange: 'rgb(74, 47, 23)',
      red: 'rgb(106, 42, 38)',
      slate: 'rgb(61, 70, 86)',
    };
    const check = async (
      cases: readonly (readonly [
        string,
        'monster' | 'facility',
        string,
        RegExp,
        keyof typeof tones,
        RegExp,
        number,
      ])[],
    ) => {
      for (const [target, kind, glyph, icon, tone, label, party] of cases) {
        const marker =
          kind === 'monster'
            ? kingdom.locator(`[data-road-issue="${target}"]`)
            : kingdom.locator(`[data-road-pr="${target}"] .facility-marker`);
        const badge = marker.locator(`svg.${kind}-recovery`);
        await expect(badge, target).toHaveCount(1);
        await expect(badge).toHaveAttribute('data-glyph', glyph);
        await expect(badge).toHaveClass(icon);
        await expect(badge).toHaveCSS('background-color', tones[tone]);
        await expect(badge).toHaveCSS('animation-name', 'none');
        await expect(marker).toHaveAttribute('title', label);
        await expect(marker).toHaveAccessibleName(label);
        await expect(marker.locator('.adventurer')).toHaveCount(party);
        await expect(marker.locator('.adventurer svg')).toHaveCount(0);

        const box = async (selector: string) =>
          (await marker.locator(selector).first().boundingBox())!;
        const badgeBox = (await badge.boundingBox())!;
        const art = await box(
          kind === 'monster' ? '.monster-glyph' : '.facility-sprite',
        );
        const where = `${target} ${glyph}`;
        // The upper right of the art, whatever stands beside the target.
        expect(badgeBox.x + badgeBox.width / 2, where).toBeGreaterThan(
          art.x + art.width / 2,
        );
        expect(badgeBox.y + badgeBox.height / 2, where).toBeLessThan(
          art.y + art.height / 2,
        );
        const markerBox = (await marker.boundingBox())!;
        expect(badgeBox.x, where).toBeGreaterThanOrEqual(markerBox.x - 4);
        expect(badgeBox.x + badgeBox.width, where).toBeLessThanOrEqual(
          markerBox.x + markerBox.width + 4,
        );
        const apart = (other: {
          x: number;
          y: number;
          width: number;
          height: number;
        }) =>
          badgeBox.x + badgeBox.width <= other.x ||
          other.x + other.width <= badgeBox.x ||
          badgeBox.y + badgeBox.height <= other.y ||
          other.y + other.height <= badgeBox.y;
        expect(apart(await box('.expedition-number')), where).toBe(true);
        for (const character of await marker.locator('.adventurer').all())
          expect(apart((await character.boundingBox())!), where).toBe(true);
      }
    };

    for (const mode of ['world', 'simple']) {
      second = false;
      await page.reload();
      if (mode === 'simple') {
        if (viewport === 'mobile')
          await page.locator('.header-bookmark').click();
        await page.getByRole('button', { name: '간단 모드' }).click();
      }
      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        mode,
      );
      await check([
        ['1', 'monster', 'wait', /lucide-clock/, 'gray', /실행 요청됨/, 0],
        ['2', 'monster', 'close', /circle-check/, 'green', /이슈 종료 대기/, 2],
        [
          '3',
          'monster',
          'pause',
          /lucide-pause/,
          'yellow',
          /사람 확인 필요 · 중단 요청/,
          3,
        ],
        [
          '4',
          'monster',
          'intervention',
          /circle-(help|question-mark)/,
          'purple',
          /사람 확인 필요 · 요구사항 확인/,
          1,
        ],
        ['11', 'facility', 'merge', /git-merge/, 'green', /머지 대기/, 3],
        ['12', 'facility', 'retry', /refresh-cw/, 'yellow', /재시도 대기/, 0],
        [
          '13',
          'facility',
          'ci-failed',
          /circle-x/,
          'red',
          /CI 실패 · CI · failure/,
          1,
        ],
      ]);
      // A click on the target still opens its details.
      await kingdom.locator('[data-road-pr="13"] .facility-marker').click();
      const detail = page.getByRole('dialog', { name: 'PR #13' });
      await expect(detail.getByText('CI 실패', { exact: true })).toBeVisible();
      await detail.getByRole('button', { name: '닫기' }).click();

      second = true;
      await page.reload();
      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        mode,
      );
      await check([
        [
          '4',
          'monster',
          'limit',
          /triangle-alert/,
          'orange',
          /모델 요청 크기 상한 도달 · 요청 크기 초과/,
          1,
        ],
        [
          '11',
          'facility',
          'preview',
          /lucide-search/,
          'sky',
          /프리뷰 승인 대기/,
          3,
        ],
        [
          '12',
          'facility',
          'unverified',
          /circle-dashed/,
          'slate',
          /확인 중/,
          0,
        ],
        [
          '13',
          'facility',
          'ci-failed',
          /circle-x/,
          'red',
          /CI 실패 · 재시도 대기/,
          1,
        ],
      ]);
    }
  });

  test(`${viewport}: 이슈와 PR의 복구·중단 글리프는 모드 전환 후에도 유지된다`, async ({
    page,
  }, testInfo) => {
    if (viewport === 'mobile') {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
    } else {
      await page.setViewportSize({ width: 1280, height: 720 });
    }
    await openWorld(page);
    const kingdom = page.getByRole('region', { name: 'alpha' });
    const unbadgedArt = kingdom.locator(
      '.monster-marker:not([data-recovery]) .monster-marker-art',
    );
    await expect(unbadgedArt.first()).toBeVisible();
    const unbadgedWidths = await unbadgedArt.evaluateAll((elements) =>
      elements.map((element) => ({
        art: element.getBoundingClientRect().width,
        glyph: element.querySelector('.monster-glyph')!.getBoundingClientRect()
          .width,
      })),
    );
    await testInfo.attach('배지 없는 이슈의 그림 영역과 글리프 너비', {
      body: JSON.stringify(unbadgedWidths, null, 2),
      contentType: 'application/json',
    });
    for (const { art, glyph } of unbadgedWidths) {
      expect(glyph).toBeGreaterThan(0);
      expect(art).toBe(glyph);
    }

    let kind: 'waiting' | 'repairing' = 'waiting';
    const stopped = { kind: 'stopped', reason: '편집 충돌 확인' };
    const adventurers = [{ agent: 'codex', roles: ['develop'] }];
    await page.route('**/api/github?**', async (route) => {
      const query = new URL(route.request().url()).searchParams;
      if (
        query.get('repo') !== alpha ||
        [...query.keys()].some((k) =>
          ['heritage', 'activity', 'summary'].includes(k),
        )
      )
        return route.fallback();
      const recovery = { kind };
      const stage = kind === 'waiting' ? 'queued' : 'revising';
      await route.fulfill({
        json: {
          ...alphaReport,
          quests: alphaReport.quests.map((quest) => {
            if (quest.number === 1)
              return {
                ...quest,
                stage,
                adventurers:
                  kind === 'repairing'
                    ? [
                        {
                          agent: 'codex',
                          roles: ['develop'],
                          active: 'develop',
                        },
                      ]
                    : adventurers,
                issueRecoveryBadge:
                  kind === 'waiting'
                    ? { ...recovery, stageLabel: '순서 대기' }
                    : recovery,
              };
            if (quest.number === 4)
              return {
                ...quest,
                stage: 'attention',
                pulls: [],
                adventurers: [
                  { agent: 'codex', roles: ['develop'], fallen: true },
                  { agent: 'claude', roles: ['review'] },
                ],
                issueRecoveryBadge: stopped,
              };
            if (quest.number === 2 || quest.number === 3)
              return {
                ...quest,
                ...(quest.number === 3
                  ? {
                      stage: 'failed',
                      reason: '테스트 실패',
                      adventurers: [],
                      issueLeader: undefined,
                    }
                  : { issueRecoveryBadge: { kind: 'unverified' } }),
              };
            return quest;
          }),
          forges: alphaReport.forges!.map((pull) => {
            if (pull.number === 11)
              return {
                ...pull,
                stage,
                adventurers:
                  kind === 'repairing'
                    ? [
                        {
                          agent: 'codex',
                          roles: ['develop'],
                          active: 'develop',
                        },
                      ]
                    : adventurers,
                recoveryBadge: recovery,
              };
            if (pull.number === 12)
              return {
                ...pull,
                stage: 'attention',
                adventurers,
                recoveryBadge: { ...stopped, stageLabel: '충돌 해결 필요' },
              };
            if (pull.number === 13)
              return {
                ...pull,
                stage: 'failed',
                adventurers: [{ ...adventurers[0]!, fallen: true }],
                recoveryBadge: { kind: 'failed' },
              };
            return pull;
          }),
        },
      });
    });
    await page.reload();

    for (const mode of ['world', 'simple']) {
      if (mode === 'simple') {
        if (viewport === 'mobile')
          await page.locator('.header-bookmark').click();
        await page.getByRole('button', { name: '간단 모드' }).click();
      }
      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        mode,
      );
      for (const name of ['이슈 #4', 'PR #13']) {
        const fallenAvatar = kingdom
          .getByRole('button', { name: new RegExp(`^${name} · `) })
          .locator('.adventurer-glyph.fallen .adventurer-avatar');
        await expect(fallenAvatar).toHaveCSS('opacity', '1');
        await expect(fallenAvatar).toHaveCSS('filter', 'grayscale(0.75)');
        await expect(fallenAvatar).not.toHaveCSS('transform', 'none');
      }
      const badgeBackgrounds = {
        wait: 'rgb(58, 63, 71)',
        retry: 'rgb(70, 55, 30)',
        intervention: 'rgb(85, 53, 99)',
        unverified: 'rgb(61, 70, 86)',
      };
      for (const [name, kind, status, description, icon, glyph] of [
        ['이슈 #1', 'monster', 'waiting', /순서 대기/, /clock/, 'wait'],
        [
          '이슈 #2',
          'monster',
          'unverified',
          /확인 중/,
          /circle-dashed/,
          'unverified',
        ],
        [
          '이슈 #4',
          'monster',
          'stopped',
          /사람 확인 필요 · 편집 충돌 확인/,
          /circle-(help|question-mark)/,
          'intervention',
        ],
        ['PR #11', 'facility', 'waiting', /재시도 대기/, /refresh-cw/, 'retry'],
        [
          'PR #12',
          'facility',
          'stopped',
          /충돌 해결 필요 · 편집 충돌 확인/,
          /circle-(help|question-mark)/,
          'intervention',
        ],
        [
          'PR #13',
          'facility',
          'failed',
          /사람 확인 필요/,
          /circle-(help|question-mark)/,
          'intervention',
        ],
      ] as const) {
        const marker = page.getByRole('button', {
          name: new RegExp(`^${name} · `),
        });
        await expect(marker).toHaveAttribute('data-recovery', status);
        await expect(marker).toHaveAttribute('title', description);
        await expect(marker).toHaveAccessibleName(description);
        await expect(marker).not.toHaveClass(/blocked/);
        const badge = marker.locator(`svg.${kind}-recovery`);
        await expect(badge).toBeVisible();

        // The badge stays on the art of its target, never on a character.
        await expect(marker.locator('.adventurer svg')).toHaveCount(0);
        const anchor = marker.locator(
          kind === 'monster' ? '.monster-glyph' : '.facility-sprite',
        );
        await expect(badge).toHaveClass(icon);
        await expect(badge).toHaveAttribute(
          'data-status',
          status === 'failed' ? 'stopped' : status,
        );
        await expect(badge).toHaveAttribute('data-glyph', glyph);
        await expect(badge).toHaveCSS(
          'background-color',
          badgeBackgrounds[glyph],
        );
        await expect(badge).toHaveCSS('animation-name', 'none');
        const artBox = (await anchor.boundingBox())!;
        const glyphBox = (await badge.boundingBox())!;
        expect(glyphBox.y + glyphBox.height / 2).toBeLessThan(
          artBox.y + artBox.height / 2,
        );
        expect(glyphBox.x + glyphBox.width / 2).toBeGreaterThan(
          artBox.x + artBox.width / 2,
        );
      }
      await kingdom.getByRole('button', { name: /^이슈 #1 · / }).click();
      const issueDetail = page.getByRole('dialog', { name: '이슈 #1' });
      await expect(
        issueDetail.getByText('순서 대기', { exact: true }),
      ).toBeVisible();
      await issueDetail.getByRole('button', { name: '닫기' }).click();

      await kingdom.locator('[data-road-pr="12"] .facility-marker').click();
      const detail = page.getByRole('dialog', { name: 'PR #12' });
      await expect(
        detail.getByText('충돌 해결 필요', { exact: true }),
      ).toBeVisible();
      await expect(detail.getByText('편집 충돌 확인')).toBeVisible();
      await detail.getByRole('button', { name: '닫기' }).click();

      const failed = kingdom.locator('[data-road-issue="3"]');
      await expect(failed.locator('.monster-recovery')).toHaveCount(0);
      await expect(failed).not.toHaveAttribute('title', /사람 확인 필요/);

      await expect(kingdom.locator('svg.monster-recovery')).toHaveCount(3);
      const markers = await kingdom
        .locator('.monster-marker, .facility-marker')
        .evaluateAll((elements) => {
          const bounds = (element: Element) => {
            const { left, top, right, bottom } =
              element.getBoundingClientRect();
            return { left, top, right, bottom };
          };
          return elements.map((element) => {
            const badge = element.querySelector('svg.monster-recovery');
            return {
              name: element.textContent?.trim(),
              box: bounds(element),
              badge: badge ? bounds(badge) : null,
              contents: Array.from(
                element.querySelectorAll('.monster-glyph, .expedition-number'),
                (target) => ({
                  name: target.className,
                  box: bounds(target),
                  isArt: target.matches('.monster-glyph'),
                }),
              ),
            };
          });
        });
      await testInfo.attach(`${mode} 이슈 배지와 이슈·PR 마커 경계 상자`, {
        body: JSON.stringify(markers, null, 2),
        contentType: 'application/json',
      });

      for (const marker of markers) {
        const { badge, box, name } = marker;
        if (!badge) continue;
        const label = `${mode} ${name} 배지`;
        expect(badge.right, label).toBeGreaterThan(badge.left);
        expect(badge.bottom, label).toBeGreaterThan(badge.top);
        expect(badge.left, label).toBeGreaterThanOrEqual(box.left);
        expect(badge.top, label).toBeGreaterThanOrEqual(box.top);
        expect(badge.right, label).toBeLessThanOrEqual(box.right);
        expect(badge.bottom, label).toBeLessThanOrEqual(box.bottom);

        const isDisjoint = (target: typeof box) =>
          badge.right <= target.left ||
          target.right <= badge.left ||
          badge.bottom <= target.top ||
          target.bottom <= badge.top;

        for (const target of marker.contents) {
          const { left, right, top, bottom } = target.box;
          if (left === right || top === bottom) continue;
          expect(
            isDisjoint(target.box),
            `${label}는 자기 마커의 그림에만 겹친다 (${target.name})`,
          ).toBe(!target.isArt);
        }
        for (const other of markers) {
          if (other === marker) continue;
          expect(
            isDisjoint(other.box),
            `${label}와 ${other.name} 마커는 겹치지 않는다`,
          ).toBe(true);
        }
      }
      for (const next of ['repairing', 'waiting'] as const) {
        kind = next;
        await page.reload();
        const pull = kingdom.locator('[data-road-pr="11"] .facility-marker');
        const issue = kingdom.locator('[data-road-issue="1"]');
        for (const marker of [issue, pull]) {
          await expect(marker).toHaveAttribute('data-recovery', kind);
          await expect(marker.locator('.adventurer-avatar')).toHaveCSS(
            'opacity',
            '1',
          );
          await expect(
            marker.locator('.monster-recovery, .facility-recovery'),
          ).toHaveCount(kind === 'waiting' ? 1 : 0);
        }
        if (kind === 'repairing') {
          for (const marker of [issue, pull]) {
            if (viewport === 'desktop') {
              await expect(
                marker.locator('.adventurer-glyph.active .adventurer-avatar'),
              ).not.toHaveCSS('animation-name', 'none');
              await expect(marker.locator('.marker-running')).toBeHidden();
            } else {
              await expect(marker.locator('.marker-running')).toBeVisible();
            }
          }
        }
      }
    }
  });
}

for (const mode of ['world', 'simple'] as const) {
  for (const width of [1280, 390]) {
    test(`${mode} ${width}px: 수동 중단된 이슈의 실제 원인을 배지와 상세에 표시한다`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      const repo = `https://github.com/${alpha}`;
      const stamp = '2026-11-19T10:00:00Z';
      const head = 'a'.repeat(40);
      const cases = [
        {
          issue: 1,
          glyph: 'intervention',
          phase: 'publication',
          reasonCode: 'pr_changed',
          reason: '게시 전에 PR이 변경되었습니다.',
          label: '중단됨 · 사람 확인 필요',
        },
        {
          issue: 2,
          glyph: 'limit',
          phase: 'development',
          reasonCode: 'budget_exhausted',
          reason: '이번 실행의 자동 처리 예산을 모두 사용했습니다.',
          label: '자동 처리 한도 소진',
        },
      ];
      const issues: Issue[] = cases.map(({ issue }) => ({
        number: issue,
        title: `중단 사유 예제 ${issue}`,
        state: 'open',
        html_url: `${repo}/issues/${issue}`,
        labels: [{ name: 'ai:stop' }],
      }));
      const pulls: Pull[] = cases.map(({ issue }) => ({
        number: 10 + issue,
        title: `PR 예제 ${issue}`,
        state: 'open',
        draft: false,
        html_url: `${repo}/pull/${10 + issue}`,
        body: `Closes #${issue}`,
        head: {
          ref: `ai/issue-${issue}`,
          sha: issue === 1 ? head : 'b'.repeat(40),
          repo: { full_name: alpha },
        },
        updated_at: stamp,
      }));
      const comments: Comment[] = cases.map(
        ({ issue, phase, reasonCode, reason }) => {
          const record = Buffer.from(
            JSON.stringify({
              common: {
                version: 1,
                issue,
                status: issue === 1 ? 'needs_human' : 'failed',
                runId: 100 + issue,
                attempt: 1,
                head,
                pullNumber: 10 + issue,
                phase,
                reasonCode,
                reason,
                updatedAt: stamp,
              },
            }),
          ).toString('base64');
          return {
            body: `<!-- alpha-ai-state:${record} -->`,
            user: { login: 'github-actions[bot]' },
            issue_url: `https://api.github.com/repos/${alpha}/issues/${issue}`,
            html_url: `${repo}/issues/${issue}#issuecomment-${issue}`,
            updated_at: stamp,
          };
        },
      );
      const runs: Run[] = pulls.map((pull, index) => ({
        id: 300 + index,
        run_attempt: 1,
        name: 'CI',
        display_title: 'CI',
        path: '.github/workflows/ci.yml',
        event: 'pull_request',
        status: index === 0 ? 'completed' : 'in_progress',
        conclusion: index === 0 ? 'success' : null,
        html_url: `${repo}/actions/runs/${300 + index}`,
        head_sha: pull.head.sha,
        head_branch: pull.head.ref,
        pull_requests: [{ number: pull.number }],
        created_at: '2026-11-19T10:01:00Z',
        updated_at: '2026-11-19T10:01:00Z',
      }));
      const region = repositoryRegion(alpha);
      const quests = makeQuests(
        region,
        issues,
        pulls,
        runs,
        comments,
        new Map(),
        [],
      );
      const forges = makeForges(region, pulls, runs, new Map(), quests);
      await mockGitHub(page);
      await page.route('**/api/github?**', async (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (params.get('repo') !== alpha || params.get('measure') !== 'refresh')
          return route.fallback();
        await route.fulfill({ json: { ...alphaReport, quests, forges } });
      });
      await seedSettings(page, [alpha], mode);
      await page.goto('/');
      await settled(page);
      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        mode,
      );
      const kingdom = page.getByRole('region', { name: 'alpha' });
      const facility = kingdom.locator('[data-road-pr="11"] .facility-marker');
      await expect(facility).toBeVisible();
      await expect(facility.locator('.facility-recovery')).toHaveCount(0);
      const running = kingdom.locator('[data-road-pr="12"] .facility-marker');
      await expect(running).toHaveAccessibleName(/CI 실행 중/);
      await expect(running.locator('.facility-recovery')).toHaveCount(0);
      for (const { issue, glyph, reason, label } of cases) {
        const marker = kingdom.locator(`[data-road-issue="${issue}"]`);
        await expect(marker.locator('.monster-recovery')).toHaveAttribute(
          'data-glyph',
          glyph,
        );
        const text = `${label} · ${reason}`;
        const name = new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        await expect(marker).toHaveAttribute('title', name);
        await expect(marker).toHaveAccessibleName(name);
        await marker.click();
        const dialog = page.getByRole('dialog', { name: `이슈 #${issue}` });
        await expect(dialog.getByText(label, { exact: true })).toBeVisible();
        await expect(dialog.getByText(reason, { exact: true })).toBeVisible();
        await expect(dialog.getByText(/ai:stop 라벨/)).toHaveCount(0);
        await dialog.getByRole('button', { name: '닫기' }).click();
      }
    });

    test(`${mode} ${width}px: 이슈 배지 유무와 관계없이 마커 너비가 같다`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      const quests = Array.from({ length: 11 }, (_, index): Quest => {
        const number = 20 + index;
        return {
          number,
          title: `배지 배치 테스트 ${number}`,
          url: `https://github.com/${alpha}/issues/${number}`,
          state: 'open',
          stage: 'idle',
          parent:
            number === 30 ? 29 : number > 20 && number < 29 ? 20 : undefined,
          issueRecoveryBadge: number <= 26 ? { kind: 'pending' } : undefined,
          adventurers: [{ agent: 'codex', roles: ['develop'] }],
          pulls: [],
          runs: [],
        };
      });
      await mockGitHub(page);
      await page.route('**/api/github?**', async (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (params.get('repo') !== alpha || params.get('measure') !== 'refresh')
          return route.fallback();
        await route.fulfill({ json: { ...alphaReport, quests } });
      });
      await seedSettings(page, [alpha], mode);
      await page.goto('/');
      await settled(page);
      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        mode,
      );

      const kingdom = page.getByRole('region', { name: 'alpha', exact: true });
      const marker = (number: number) =>
        kingdom.locator(`[data-road-issue="${number}"]`);
      await expect(marker(20)).toHaveClass(/\bboss-marker\b/);
      await expect(marker(29)).toHaveClass(/\bboss-marker\b/);
      const widths = new Map<number, number>();
      for (const { number, issueRecoveryBadge } of quests) {
        const issue = marker(number);
        await expect(issue).toBeVisible();
        const box = (await issue.boundingBox())!;
        widths.set(number, box.width);
        expect(box.width).toBeGreaterThanOrEqual(43.9);
        expect(box.height).toBeGreaterThanOrEqual(43.9);

        const art = (await issue.locator('.monster-glyph').boundingBox())!;
        const label = (await issue
          .locator('.expedition-number')
          .boundingBox())!;
        const party = (await issue.locator('.adventurer-party').boundingBox())!;
        for (const part of [art, label, party]) {
          expect(part.x + part.width / 2).toBeCloseTo(box.x + box.width / 2, 0);
        }

        const badge = issue.locator('svg.monster-recovery');
        await expect(badge).toHaveCount(issueRecoveryBadge ? 1 : 0);
        if (!issueRecoveryBadge) continue;
        const icon = (await badge.boundingBox())!;
        expect(icon.x).toBeGreaterThanOrEqual(box.x);
        expect(icon.y).toBeGreaterThanOrEqual(box.y);
        expect(icon.x + icon.width).toBeLessThanOrEqual(box.x + box.width);
        expect(icon.y + icon.height).toBeLessThanOrEqual(box.y + box.height);
        expect(icon.x).toBeLessThan(art.x + art.width);
        expect(icon.x + icon.width).toBeGreaterThanOrEqual(art.x + art.width);
        expect(icon.y).toBeLessThanOrEqual(art.y);
        expect(icon.y + icon.height).toBeGreaterThan(art.y);
      }
      expect(widths.get(20)!).toBeCloseTo(widths.get(29)!, 1);
      for (let number = 21; number < 28; number++) {
        expect(widths.get(number)!).toBeCloseTo(widths.get(28)!, 1);
      }
    });
  }
}

test.describe('PR 시설 분류', () => {
  for (const mode of ['world', 'simple'] as const) {
    for (const width of [1280, 390]) {
      test(`${mode} ${width}px: 제목 첫 GitMoji로 시설을 정하고 철거 현장을 모든 위치에 표시한다`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 900 });
        let title = '🔥 지도: 쓰지 않는 경로 제거';
        await mockGitHub(page);
        await page.route('**/api/github?**', async (route) => {
          const params = new URL(route.request().url()).searchParams;
          if (
            params.get('repo') !== alpha ||
            ['owner', 'heritage', 'summary', 'activity', 'repository'].some(
              (key) => params.has(key),
            )
          ) {
            await route.fallback();
            return;
          }
          await route.fulfill({
            json: {
              ...alphaReport,
              forges: alphaReport.forges!.map((item) =>
                item.number === 11 ? { ...item, title, adventurers: [] } : item,
              ),
            },
          });
        });
        await seedSettings(page, [alpha], mode);
        await page.goto('/');
        await settled(page);

        const kingdom = page.getByRole('region', { name: 'alpha' });
        const marker = kingdom.locator('[data-road-pr="11"] .facility-marker');
        const art = marker.locator('.facility-sprite');
        await expect(art).toHaveAttribute('data-sprite', 'demolitionSite');
        // 간단 모드는 모든 시설이 같은 기호를 쓰고, 작업 도구로 구분합니다.
        const source = await art.getAttribute('src');
        const neighbor = await kingdom
          .locator('[data-road-pr="12"] .facility-sprite')
          .getAttribute('src');
        if (mode === 'world') {
          expect(source).not.toBe(neighbor);
          expect(decodeURIComponent(source ?? '')).toContain('철거 현장');
        } else expect(source).toBe(neighbor);
        const size = await art.boundingBox();
        const other = await kingdom
          .locator('[data-road-pr="12"] .facility-sprite')
          .boundingBox();
        expect(size?.width).toBe(other?.width);
        expect(size?.height).toBe(other?.height);

        await marker.click();
        const dialog = page.getByRole('dialog');
        await expect(
          dialog.getByRole('img', { name: '철거 현장' }),
        ).toBeVisible();
        await expect(
          dialog.locator('[data-sprite="demolitionSite"]'),
        ).toBeVisible();
        await dialog.getByRole('button', { name: '닫기' }).click();

        // 담당 캐릭터가 없는 개발 중 시설은 곡괭이 작업 도구를 보입니다.
        await expect(
          marker.locator('.facility-tool.lucide-pickaxe'),
        ).toHaveCount(1);

        // 광장의 PR 목록도 같은 분류를 씁니다.
        await kingdom.getByRole('button', { name: '개발 광장 · dev' }).click();
        const row = dialog
          .locator('.quest-row')
          .filter({ hasText: 'PR #11' })
          .first();
        await expect(row.getByRole('img', { name: '철거 현장' })).toBeVisible();
        await expect(row.locator('[data-sprite="demolitionSite"]')).toHaveCount(
          1,
        );
        await dialog.getByRole('button', { name: '닫기' }).click();

        // 제목이 바뀌면 새 분류를 따르고, 등록되지 않은 이모지는 기본 공방입니다.
        title = '🤖 자동화: 실행 제어 정리';
        await page.reload();
        await settled(page);
        await expect(art).toHaveAttribute('data-sprite', 'controlTower');
        title = '🌱 지도: 분류되지 않는 작업';
        await page.reload();
        await settled(page);
        await expect(art).toHaveAttribute(
          'data-sprite',
          'architectureWorkshop',
        );
      });
    }
  }
});

test.describe('왕국 테마', () => {
  const fallback = { gold: 'rgb(242, 184, 75)', shade: 'rgb(201, 138, 38)' };
  const heritage = [
    '완공 기념비',
    '영웅의 전당',
    '현자의 서고',
    '기록 보관소',
  ] as const;

  test('왕궁과 유산 장식만 왕국마다 다른 색으로 칠한다', async ({ page }) => {
    await mockGitHub(page);
    // 네 유산을 모두 가장 작은 등급으로 짓습니다.
    await page.route('**/api/github?**', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (!params.has('heritage')) {
        await route.fallback();
        return;
      }
      const record = { count: 1, source: 'github' };
      await route.fulfill({
        json: {
          mergedPulls: record,
          resolvedIssues: record,
          reviews: record,
          comments: record,
        },
      });
    });
    await seedSettings(page, [alpha, noPlaza]);
    await page.goto('/');
    await settled(page);

    const palettes = [];
    for (const name of ['alpha', 'noplaza']) {
      const kingdom = page.getByRole('region', { name, exact: true });
      await expect(
        kingdom
          .getByRole('group', { name: `${name}의 유산` })
          .getByRole('button'),
      ).toHaveCount(4);
      const palette = await kingdom.evaluate((node) => {
        const fills = (selector: string) =>
          [...node.querySelectorAll(selector)].map(
            (element) => getComputedStyle(element).fill,
          );
        const art = (metric: string) =>
          `.heritage-slot[data-metric="${metric}"] svg`;
        return {
          accent: getComputedStyle(node)
            .getPropertyValue('--kingdom-accent')
            .trim(),
          roof: fills('.kingdom-crest .kingdom-roof'),
          roofShadow: fills('.kingdom-crest .kingdom-roof-shadow'),
          // 지붕 외의 금색 띠는 기존 색을 유지합니다.
          band: fills('.kingdom-crest rect[fill="#f2b84b"]'),
          monument: fills(`${art('mergedPulls')} [class^="kingdom-"]`),
          hall: fills(`${art('resolvedIssues')} [class^="kingdom-"]`),
          sage: fills(`${art('reviews')} [class^="kingdom-"]`),
          archive: fills(`${art('comments')} [class^="kingdom-"]`),
        };
      });
      expect(palette.roof).toHaveLength(3);
      expect(new Set(palette.roof).size).toBe(1);
      expect(palette.roofShadow).toHaveLength(2);
      expect(new Set(palette.roofShadow).size).toBe(1);
      expect(palette.roof[0]).not.toBe(fallback.gold);
      expect(palette.roofShadow[0]).not.toBe(fallback.shade);
      expect(palette.band).toEqual([fallback.gold]);
      for (const decoration of [
        palette.monument,
        palette.hall,
        palette.sage,
        palette.archive,
      ]) {
        expect(decoration.length).toBeGreaterThan(0);
        expect(decoration).not.toContain(fallback.gold);
        expect(decoration).not.toContain(fallback.shade);
      }
      palettes.push(palette);
    }
    expect(palettes[0].roof[0]).not.toBe(palettes[1].roof[0]);
    expect(palettes[0].monument).not.toEqual(palettes[1].monument);

    // 왕궁마다 자기 문 그라디언트를 참조합니다.
    const gates = await page
      .locator('svg[data-sprite="palace"]')
      .evaluateAll((svgs) =>
        svgs.map((svg) => {
          const reference = svg
            .querySelector('[fill^="url(#"]')
            ?.getAttribute('fill')
            ?.slice(5, -1);
          return {
            reference,
            own: Boolean(reference && svg.querySelector(`#${reference}`)),
          };
        }),
      );
    expect(gates).toHaveLength(3);
    expect(gates.every(({ own }) => own)).toBe(true);
    expect(new Set(gates.map(({ reference }) => reference)).size).toBe(3);

    // 왕국 밖의 머리글 왕궁은 기존 색을 사용합니다.
    await expect(page.locator('.crest .kingdom-roof').first()).toHaveCSS(
      'fill',
      fallback.gold,
    );

    // 상세 화면의 유산은 같은 왕국의 월드맵과 같은 색입니다.
    const kingdom = page.getByRole('region', { name: 'noplaza', exact: true });
    await kingdom.getByRole('button', { name: '완공 기념비' }).click();
    const dialog = page.getByRole('dialog', { name: '완공 기념비' });
    await expect(dialog).toBeVisible();
    expect(
      await dialog
        .locator('.facility-detail [class^="kingdom-"]')
        .evaluateAll((nodes) =>
          nodes.map((node) => getComputedStyle(node).fill),
        ),
    ).toEqual(palettes[1].monument);

    await page.reload();
    await settled(page);
    const simpleMode = page.getByRole('button', { name: '간단 모드' });
    if (!(await simpleMode.isVisible())) {
      await page.locator('.header-bookmark').click();
    }
    await simpleMode.click();
    await expect(page.locator('[data-display-mode]')).toHaveAttribute(
      'data-display-mode',
      'simple',
    );
    await expect(
      page.locator('.crest img[data-sprite="palace"]').first(),
    ).not.toHaveAttribute('srcset', /.+/);

    expect(palettes[0].accent).not.toBe(palettes[1].accent);
    for (const [index, name] of ['alpha', 'noplaza'].entries()) {
      const region = page.getByRole('region', { name, exact: true });
      const palace = region.locator('img[data-sprite="palace"]');
      const heritage = region.locator('.heritage-slot img');
      const symbols = region.locator('img[srcset]');
      await expect(palace).toHaveCount(1);
      await expect(heritage).toHaveCount(4);
      await expect(symbols).toHaveCount(5);

      const accent = palettes[index].accent;
      expect(accent).not.toBe('');
      for (const image of [palace, ...(await heritage.all())]) {
        await expect(image).toHaveAttribute('srcset', /^data:image\/svg\+xml,/);
        const svg = await image.evaluate(async (node) => {
          if (!(node instanceof HTMLImageElement)) {
            throw new Error('왕궁과 유산 기호는 이미지여야 합니다.');
          }
          await node.decode();
          return decodeURIComponent(
            node.currentSrc.slice(node.currentSrc.indexOf(',') + 1),
          );
        });
        expect(svg).toContain(
          `fill: color-mix(in oklch, #294455 40%, ${accent});`,
        );
        expect(svg).toContain(
          `stroke: color-mix(in oklch, #9cbbc9 55%, ${accent});`,
        );
      }
    }
  });

  test('간단 모드는 기존 등급별 유산 아이콘을 유지한다', async ({ page }) => {
    await openWorld(page, [alpha], 'simple');
    const kingdom = page.getByRole('region', { name: 'alpha', exact: true });
    const icons = kingdom.locator('.heritage-slot img');
    await expect(icons).toHaveCount(3);
    await expect(kingdom.locator('.heritage-slot svg')).toHaveCount(0);
    for (const icon of await icons.all()) {
      await expect(icon).toHaveAttribute('srcset', /^data:image\/svg\+xml,/);
      await expect(icon).toHaveCSS('transition-duration', '0s');
    }
  });
});

test.describe('왕궁 브랜치 워크플로 실패', () => {
  const failedRun = {
    title: 'CI',
    url: `https://github.com/${alpha}/actions/runs/77`,
    status: 'failure',
    startedAt: '2026-11-22T02:00:00Z',
    workflow: '.github/workflows/ci.yml',
  };

  test('마지막 워크플로가 실패한 왕궁에만 균열을 겹치고 성공하면 걷어낸다', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockGitHub(page);
    let failing = true;
    await page.route('**/api/github?**', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      const report =
        params.get('repo') === alpha &&
        !['owner', 'heritage', 'summary', 'activity', 'repository'].some(
          (key) => params.has(key),
        );
      if (!report) {
        await route.fallback();
        return;
      }
      await route.fulfill({
        json: {
          ...alphaReport,
          branchWorkflows: [
            // 왕궁(main)이 아닌 브랜치의 실패는 왕궁에 나타나지 않습니다.
            { branch: 'dev', failures: [failedRun], pending: [] },
            ...(failing
              ? [{ branch: 'main', failures: [failedRun], pending: [] }]
              : []),
          ],
        },
      });
    });
    await seedSettings(page, [alpha, noPlaza]);
    await page.goto('/');
    await settled(page);

    const kingdom = page.getByRole('region', { name: 'alpha', exact: true });
    const palace = kingdom.getByTitle('왕궁 · main');
    const crack = kingdom.locator('[data-sprite="palaceCrack"]');
    const mode = page.locator('[data-display-mode]');
    await expect(palace).toHaveAttribute('data-health', 'failure');
    await expect(crack).toHaveCount(1);
    const worldCrackSrc = await crack.evaluate((image) => {
      if (!(image instanceof HTMLImageElement)) {
        throw new Error('왕궁 균열은 이미지여야 합니다.');
      }
      return image.src;
    });

    async function expectWorldCrack() {
      await expect(mode).toHaveAttribute('data-display-mode', 'world');
      await expect(crack).not.toHaveAttribute('srcset');
      await expect(crack).toHaveJSProperty('currentSrc', worldCrackSrc);
    }

    async function expectSimpleCrack() {
      await expect(mode).toHaveAttribute('data-display-mode', 'simple');
      await expect(crack).toHaveAttribute('srcset', /^data:image\/svg\+xml,/);
      const source = (await crack.getAttribute('srcset')) ?? '';
      await expect(crack).toHaveJSProperty('currentSrc', source);
      const accent = await crack.evaluate((image) =>
        getComputedStyle(image).getPropertyValue('--kingdom-accent').trim(),
      );
      expect(accent).not.toBe('');
      expect(decodeURIComponent(source)).toContain(
        `stroke: color-mix(in oklch, #9cbbc9 55%, ${accent});`,
      );
    }

    await expectWorldCrack();
    await expect(
      page
        .getByRole('region', { name: 'noplaza', exact: true })
        .locator('[data-sprite="palaceCrack"]'),
    ).toHaveCount(0);

    // 균열은 왕궁 그림과 같은 자리에 같은 크기로 겹칩니다.
    const art = kingdom.locator('svg[data-sprite="palace"]');
    expect(await crack.boundingBox()).toEqual(await art.boundingBox());
    expect((await art.boundingBox())?.width).toBe(96);

    // 균열이 클릭을 가로채지 않고, 팝업에서 원인 실행을 확인할 수 있습니다.
    await crack.click({ force: true });
    const dialog = page.getByRole('dialog', { name: alpha });
    const failures = dialog.getByRole('region', {
      name: '왕궁 브랜치 워크플로 실패',
    });
    await expect(failures.getByRole('link', { name: 'CI' })).toHaveAttribute(
      'href',
      failedRun.url,
    );
    await expect(failures.locator('.workflow-run-status')).toHaveText(
      'failure',
    );
    await expect(failures.locator('time')).toHaveAttribute(
      'datetime',
      failedRun.startedAt,
    );
    await expect(
      dialog.getByRole('heading', { name: '배포 기록 (KST)', exact: true }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    const modeSwitch = page.getByRole('button', { name: '간단 모드' });
    await modeSwitch.click();
    await expectSimpleCrack();
    expect(await crack.boundingBox()).toEqual(
      await kingdom.locator('img[data-sprite="palace"]').boundingBox(),
    );

    await modeSwitch.click();
    await expectWorldCrack();

    await modeSwitch.click();
    await expect(mode).toHaveAttribute('data-display-mode', 'simple');
    await page.reload();
    await settled(page);
    await expectSimpleCrack();

    failing = false;
    await page.getByRole('button', { name: '새로 고침' }).click();
    await settled(page);
    await expect(crack).toHaveCount(0);
    await expect(palace).not.toHaveAttribute('data-health');
  });

  for (const width of [390, 1280]) {
    test(`비공개로 확인된 왕궁에만 자물쇠를 겹친다 (${width}px)`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await mockGitHub(page);
      let branchesFail = false;
      await page.route('**/api/github?**', async (route) => {
        const params = new URL(route.request().url()).searchParams;
        const repo = params.get('repo');
        const report =
          (repo === alpha || repo === empty) &&
          !['owner', 'heritage', 'summary', 'activity', 'repository'].some(
            (key) => params.has(key),
          );
        if (!report) {
          // noplaza의 응답에는 공개 여부가 없어 미확인으로 남습니다.
          await route.fallback();
          return;
        }
        if (repo === empty) {
          await route.fulfill({
            json: {
              ...emptyReport,
              branchInventory: {
                ...emptyReport.branchInventory,
                private: true,
              },
            },
          });
          return;
        }
        const { branchInventory, ...rest } = alphaReport;
        await route.fulfill({
          json: {
            ...rest,
            ...(branchesFail
              ? { warnings: ['브랜치 목록'] }
              : { branchInventory: { ...branchInventory, private: true } }),
            branchWorkflows: [
              { branch: 'main', failures: [failedRun], pending: [] },
            ],
          },
        });
      });
      await page.addInitScript(() => {
        if (localStorage.getItem('agentopia.github-settings')) return;
        localStorage.setItem(
          'agentopia.github-settings',
          JSON.stringify({
            version: 2,
            token: 'synthetic-token',
            repositories: [],
          }),
        );
      });
      const world = new URLSearchParams([
        ['repo', alpha],
        ['repo', noPlaza],
        ['repo', empty],
      ]);
      await page.goto(`/?${world}`);
      await settled(page);

      const tools = page.getByRole('button', { name: '상단 도구 열기' });
      // 깨어 있을 때 비공개로 확인된 왕국과 미확인 왕국을 함께 잠재웁니다.
      await expect(
        page
          .getByRole('region', { name: 'empty', exact: true })
          .locator('[data-sprite="palaceLock"]'),
      ).toHaveCount(1);
      if (await tools.isVisible()) await tools.click();
      await page.getByRole('button', { name: '저장소 관리' }).click();
      const settings = page.getByRole('dialog', { name: '저장소 관리' });
      for (const slug of [noPlaza, empty])
        await settings
          .getByRole('button', { name: `${slug} 왕국 잠들기` })
          .click();
      await settings.getByRole('button', { name: '저장', exact: true }).click();
      await expect(settings).toBeHidden();
      await settled(page);

      const mode = page.locator('[data-display-mode]');
      const region = (name: string) =>
        page.getByRole('region', { name, exact: true });
      const lock = (name: string) =>
        region(name).locator('[data-sprite="palaceLock"]');
      const palace = region('alpha').getByRole('button', {
        name: 'alpha · 비공개 저장소',
        exact: true,
      });
      const asleep = region('empty').getByRole('button', {
        name: 'empty · 잠든 왕국 · 비공개 저장소',
        exact: true,
      });

      async function expectLocks(art: 'svg' | 'img') {
        // 공개 왕국과 비공개로 확인되지 않은 왕국은 기존 그대로입니다.
        await expect(lock('noplaza')).toHaveCount(0);
        // 토큰 연결 중 미확인이라 보호용으로만 비공개 처리된 잠든 왕국입니다.
        await expect(
          region('noplaza').getByRole('button', {
            name: 'noplaza · 잠든 왕국',
            exact: true,
          }),
        ).toBeVisible();
        await expect(
          region('noplaza').locator('button.kingdom'),
        ).not.toHaveAttribute('data-private');
        await expect(palace).toHaveAttribute(
          'title',
          '왕궁 · main · 비공개 저장소',
        );
        // 균열·달과 함께 보이고, 왕궁 그림과 같은 상자를 씁니다.
        await expect(
          region('alpha').locator('[data-sprite="palaceCrack"]'),
        ).toHaveCount(1);
        await expect(asleep.locator('.lucide-moon')).toBeVisible();
        for (const [name, button] of [
          ['alpha', palace],
          ['empty', asleep],
        ] as const) {
          await expect(lock(name)).toHaveCount(1);
          expect(await lock(name).boundingBox()).toEqual(
            await button.locator(`${art}[data-sprite="palace"]`).boundingBox(),
          );
          await expect(lock(name)).toHaveCSS('pointer-events', 'none');
          await expect(lock(name)).toHaveCSS('animation-name', 'none');
        }
        // 자물쇠는 별도 조작 대상이 아니며 왕궁 버튼 크기를 바꾸지 않습니다.
        await expect(region('alpha').getByRole('button')).toHaveCount(
          await region('alpha').locator('button').count(),
        );
      }

      await expect(mode).toHaveAttribute('data-display-mode', 'world');
      await expectLocks('svg');
      await expect(lock('alpha')).not.toHaveAttribute('srcset');

      if (await tools.isVisible()) await tools.click();
      await page.getByRole('button', { name: '간단 모드' }).click();
      await expect(mode).toHaveAttribute('data-display-mode', 'simple');
      await expectLocks('img');
      await expect(lock('alpha')).toHaveAttribute(
        'srcset',
        /^data:image\/svg\+xml,/,
      );

      // 자물쇠 위를 눌러도 왕궁이 열립니다.
      await lock('alpha').click({ force: true });
      await expect(page.getByRole('dialog', { name: alpha })).toBeVisible();
      await page.keyboard.press('Escape');

      // 저장소 관리의 왕국 목록도 같은 판정으로 왕궁에 자물쇠를 겹칩니다.
      for (const display of ['simple', 'world'] as const) {
        if (display === 'world') {
          if (await tools.isVisible()) await tools.click();
          await page.getByRole('button', { name: '간단 모드' }).click();
          await expect(mode).toHaveAttribute('data-display-mode', 'world');
        }
        if (await tools.isVisible()) await tools.click();
        await page.getByRole('button', { name: '저장소 관리' }).click();
        const dialog = page.getByRole('dialog', { name: '저장소 관리' });
        const row = (slug: string) =>
          dialog.locator(`li[data-repository="${slug}"]`);
        const glyphLock = (slug: string) =>
          row(slug).locator(
            '.repository-edit-glyph [data-sprite="palaceLock"]',
          );
        await expect(glyphLock(noPlaza)).toHaveCount(0);
        const plain = await row(noPlaza).boundingBox();
        for (const slug of [alpha, empty]) {
          await expect(glyphLock(slug)).toBeVisible();
          await expect(glyphLock(slug)).toHaveCSS('pointer-events', 'none');
          // 목록의 높이와 정렬은 그대로입니다.
          const box = await row(slug).boundingBox();
          expect(box?.height).toBe(plain?.height);
          expect(box?.x).toBe(plain?.x);
          expect(
            await row(slug).locator('.repository-edit-glyph').boundingBox(),
          ).toMatchObject({ width: 22, height: 22 });
        }
        // 비공개 문구나 조작 대상을 따로 늘리지 않습니다.
        await expect(row(alpha).getByRole('button')).toHaveCount(
          await row(noPlaza).getByRole('button').count(),
        );
        await expect(row(alpha)).not.toContainText('비공개');
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
      }

      // 브랜치 조회에 실패한 갱신은 비공개를 확인하지 못하므로 자물쇠를 걷고,
      // 다시 확인되면 돌려놓습니다. 이미 잠든 왕국의 확인 이력은 그대로입니다.
      const refresh = async () => {
        if (await tools.isVisible()) await tools.click();
        await page.getByRole('button', { name: '새로 고침' }).click();
        await settled(page);
      };
      branchesFail = true;
      await refresh();
      await expect(lock('alpha')).toHaveCount(0);
      await expect(
        region('alpha').locator('button.kingdom'),
      ).not.toHaveAttribute('data-private');
      await expect(lock('empty')).toHaveCount(1);

      // 확인이 걷힌 채 잠들면 지도와 저장소 관리 모두 자물쇠를 되살리지 않습니다.
      const toggleSleep = async (action: '잠들기' | '깨우기') => {
        if (await tools.isVisible()) await tools.click();
        await page.getByRole('button', { name: '저장소 관리' }).click();
        await settings
          .getByRole('button', { name: `${alpha} 왕국 ${action}` })
          .click();
        await settings
          .getByRole('button', { name: '저장', exact: true })
          .click();
        await expect(settings).toBeHidden();
        await settled(page);
      };
      await toggleSleep('잠들기');
      await expect(
        region('alpha').getByRole('button', {
          name: 'alpha · 잠든 왕국',
          exact: true,
        }),
      ).toBeVisible();
      await expect(lock('alpha')).toHaveCount(0);
      if (await tools.isVisible()) await tools.click();
      await page.getByRole('button', { name: '저장소 관리' }).click();
      const glyphLocks = (slug: string) =>
        settings.locator(
          `li[data-repository="${slug}"] .repository-edit-glyph [data-sprite="palaceLock"]`,
        );
      await expect(glyphLocks(alpha)).toHaveCount(0);
      await expect(glyphLocks(empty)).toHaveCount(1);
      await page.keyboard.press('Escape');
      await expect(settings).toBeHidden();

      branchesFail = false;
      await toggleSleep('깨우기');
      await expect(lock('alpha')).toHaveCount(1);

      // 토큰을 해제하면 비공개 왕국이 지도에서 빠지고 자물쇠도 남지 않습니다.
      if (await tools.isVisible()) await tools.click();
      await page.getByRole('button', { name: '토큰 접근 확인됨' }).click();
      await page
        .getByRole('dialog', { name: 'GitHub 연결' })
        .getByRole('button', { name: '현재 토큰 연결 해제' })
        .click();
      await settled(page);
      await expect(page.locator('[data-sprite="palaceLock"]')).toHaveCount(0);
      await expect(page.locator('[data-private]')).toHaveCount(0);
    });
  }
});
