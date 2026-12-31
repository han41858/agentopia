import type { Locator } from '@playwright/test';
import { makeQuests, repositoryRegion } from '../server/model.ts';
import type { Comment, Run, SubIssue, SubIssueList } from '../server/model.ts';
import { alpha, alphaHeritage, alphaReport } from './fixtures.ts';
import { mockGitHub, openWorld, seedSettings, settled } from './github.ts';
import { expect, test } from './test.ts';

async function expectWorkflowRunTime(time: Locator, startedAt: string) {
  await expect(time).toHaveAttribute('datetime', startedAt);
  const localTime = await time.evaluate((_, value) => {
    return new Date(value).toLocaleString('ko-KR', {
      dateStyle: 'medium',
      timeStyle: 'short',
      hour12: false,
    });
  }, startedAt);
  await expect(time).toHaveText(localTime);
}

async function expectWorkflowRunRows(rows: Locator) {
  for (const [index, row] of (await rows.all()).entries()) {
    await expect(row).toHaveCSS('border-top-width', '0px');
    await expect(row).toHaveCSS(
      'margin-block-start',
      index === 0 ? '0px' : '4px',
    );
    await expect(row).toHaveCSS('margin-block-end', '0px');
    expect(
      await row.evaluate((node) => {
        const rowBox = node.getBoundingClientRect();
        const boxes = Array.from(node.children, (child) =>
          child.getBoundingClientRect(),
        );
        const center = boxes[0].top + boxes[0].height / 2;
        return boxes.every(
          (box, index) =>
            Math.abs(box.top + box.height / 2 - center) < 1 &&
            box.left >= (boxes[index - 1]?.right ?? rowBox.left) &&
            box.right <= rowBox.right + 1,
        );
      }),
    ).toBe(true);
  }
}

async function detailTextStyle(locator: Locator) {
  return locator.evaluate((node) => {
    const { fontFamily, fontSize, fontWeight, lineHeight, color } =
      getComputedStyle(node);
    return { fontFamily, fontSize, fontWeight, lineHeight, color };
  });
}

async function detailAlignment(dialog: Locator) {
  return dialog.evaluate((node) => {
    const heading = node.querySelector('.dialog-heading h2')!;
    const header = heading.querySelector('.dialog-title-link') ?? heading;
    const body = node.querySelector('.dialog-body')!;
    const first = body.querySelector('h3, h4')!;
    const close = node.querySelector('button[aria-label="닫기"]')!;
    const closeBox = close.getBoundingClientRect();
    const popupBox = node.getBoundingClientRect();
    const headerBox = header.getBoundingClientRect();
    const bodyBox = body.getBoundingClientRect();
    const firstBox = first.getBoundingClientRect();
    return {
      popupWidth: popupBox.width,
      headerX: headerBox.left,
      headerY: headerBox.top,
      headerHeight: headerBox.height,
      closeInset: popupBox.right - closeBox.right,
      closeBottom: closeBox.bottom,
      bodyTop: bodyBox.top,
      bodyWidth: body.clientWidth,
      bodyScrollWidth: body.scrollWidth,
      firstX: firstBox.left,
      firstRight: firstBox.right,
      firstY: firstBox.top - bodyBox.top + body.scrollTop,
      firstHeight: firstBox.height,
      scrollHeight: body.scrollHeight,
      clientHeight: body.clientHeight,
    };
  });
}

test.describe('상세 창', () => {
  for (const width of [1280, 411, 320]) {
    const touch = width < 640;
    test.describe(`${width}px의 휴면 왕궁 상세`, () => {
      test.use({ viewport: { width, height: 800 }, hasTouch: touch });

      for (const mode of ['world', 'simple'] as const) {
        test(`${mode}: 헤더 휴면 전환·닫기·제거`, async ({ page }) => {
          await page.clock.install();
          const github = await mockGitHub(page);
          const openSleepingWorld = (slug: string) =>
            page.goto(`/?${new URLSearchParams({ repo: `~${slug}`, mode })}`);
          await openSleepingWorld(alpha);
          await expect(page.locator('[data-display-mode]')).toHaveAttribute(
            'data-display-mode',
            mode,
          );
          const activate = (button: Locator) =>
            touch ? button.tap() : button.press('Enter');
          const palace = page.getByRole('button', {
            name: 'alpha · 잠든 왕국',
          });
          await activate(palace);
          const dialog = page.getByRole('dialog', { name: alpha });
          const header = dialog.locator('.dialog-heading');
          const buttons = header.getByRole('button');
          const toggle = buttons.nth(0);
          const remove = buttons.nth(1);
          const close = buttons.nth(2);
          const notice = dialog.getByText(/GitHub 기록을 조회하지 않습니다/);
          const history = dialog.getByRole('heading', { name: /배포 기록/ });

          async function expectToggle(action: string, glyph: 'moon' | 'sun') {
            await expect(toggle).toBeVisible();
            await expect(toggle).toHaveAccessibleName(action);
            await expect(toggle).toHaveAttribute('title', action);
            await expect(toggle).toHaveText('');
            await expect(toggle.locator(`svg.lucide-${glyph}`)).toBeVisible();
            await expect(
              dialog.getByRole('button', { name: /^왕국 (깨우기|잠들기)$/ }),
            ).toHaveCount(1);
          }

          const link = header.getByRole('link', { name: alpha });
          await expect(link).toHaveAttribute(
            'href',
            `https://github.com/${alpha}`,
          );
          await expect(dialog.getByRole('link')).toHaveCount(1);
          await expect(buttons).toHaveCount(3);
          await expectToggle('왕국 깨우기', 'moon');
          await expect(remove).toHaveAccessibleName('월드맵에서 제거');
          await expect(close).toHaveAccessibleName('닫기');
          await expect(notice).toBeVisible();
          await page.clock.fastForward(120_000);
          expect(github.calls).toHaveLength(0);

          await activate(toggle);
          await expectToggle('왕국 잠들기', 'sun');
          await expect(notice).toHaveCount(0);
          expect(new URL(page.url()).searchParams.get('repo')).toBe(alpha);
          await expect(history).toBeVisible();
          expect(github.count('report', alpha)).toBe(1);

          if (touch) await toggle.tap();
          else {
            await expect(toggle).toBeFocused();
            await page.keyboard.press('Space');
          }
          await expectToggle('왕국 깨우기', 'moon');
          await expect(notice).toBeVisible();
          await expect(history).toHaveCount(0);
          expect(new URL(page.url()).searchParams.get('repo')).toBe(
            `~${alpha}`,
          );
          await page.clock.fastForward(120_000);
          expect(github.count('report', alpha)).toBe(1);

          await activate(remove);
          const confirm = page.getByRole('dialog', { name: '월드맵에서 제거' });
          await activate(confirm.getByRole('button', { name: '취소' }));
          await expect(confirm).toBeHidden();
          await expectToggle('왕국 깨우기', 'moon');
          await activate(close);
          await expect(dialog).toBeHidden();
          await activate(palace);
          await activate(remove);
          await activate(
            confirm.getByRole('button', { name: '제거', exact: true }),
          );
          await expect(confirm).toBeHidden();
          expect(new URL(page.url()).searchParams.get('repo')).toBe('');
          await expect(page.locator('.kingdom-region')).toHaveCount(0);

          const longName = `alpha-${'long'.repeat(22)}`;
          const longSlug = `${alpha.split('/')[0]}/${longName}`;
          await openSleepingWorld(longSlug);
          await page
            .getByRole('button', { name: `${longName} · 잠든 왕국` })
            .press('Enter');
          const longHeader = page
            .getByRole('dialog', { name: longSlug })
            .locator('.dialog-heading');
          const title = longHeader.getByRole('link', { name: longSlug });
          await expect(title).toHaveAttribute(
            'href',
            `https://github.com/${longSlug}`,
          );
          await expect(title).toBeInViewport({ ratio: 1 });
          const longButtons = longHeader.getByRole('button');
          await expect(longButtons).toHaveCount(3);
          for (const button of await longButtons.all()) {
            const size = touch ? '44px' : '36px';
            await expect(button).toHaveCSS('width', size);
            await expect(button).toHaveCSS('height', size);
            await expect(button).toBeInViewport({ ratio: 1 });
          }
          const [linkBox, wakeBox, removeBox, closeBox] = await longHeader
            .locator('a, button')
            .evaluateAll((nodes) =>
              nodes.map((node) => {
                const { left, right, top } = node.getBoundingClientRect();
                return { left, right, top };
              }),
            );
          expect(linkBox.right).toBeGreaterThan(linkBox.left);
          expect(wakeBox.left).toBeGreaterThan(linkBox.right);
          expect(removeBox.left).toBeGreaterThan(wakeBox.right);
          expect(closeBox.left).toBeGreaterThan(removeBox.right);
          expect(removeBox.left - wakeBox.right).toBeCloseTo(
            closeBox.left - removeBox.right,
          );
          expect(wakeBox.top).toBe(removeBox.top);
          expect(removeBox.top).toBe(closeBox.top);
        });
      }
    });
  }

  for (const mode of ['world', 'simple'] as const) {
    for (const width of [1280, 320]) {
      test(`공통 머리글과 본문 기준선: ${mode}, ${width}px`, async ({
        page,
      }, testInfo) => {
        await page.setViewportSize({ width, height: 720 });
        await mockGitHub(page);
        const repoName = `alpha-${'long'.repeat(22)}`;
        const repo =
          mode === 'world' ? `${alpha.split('/')[0]}/${repoName}` : alpha;
        await seedSettings(page, [repo], mode);
        const report = structuredClone(alphaReport);
        if (mode === 'world') {
          const release = report.releases[0];
          release.url = `https://github.com/${repo}/releases/tag/${release.title}`;
          report.releases.push(
            ...Array.from({ length: 22 }, (_, index) => ({
              ...release,
              title: `test-release-${index}`,
              url: `https://github.com/${repo}/releases/tag/test-release-${index}`,
              at: '2026-10-01T01:00:00Z',
            })),
          );
        }
        const pull = report.forges!.find(({ number }) => number === 12)!;
        const issue = report.quests.find(({ number }) => number === 2)!;
        const history = report.forges!.find(({ merged }) => merged)!;
        pull.title = `🐛 도로: ${'가'.repeat(1250)}`;
        issue.title = `경로 겹침: ${'나'.repeat(1250)}`;
        issue.url = `https://github.com/${repo}/issues/2`;
        issue.runs = pull.runs;
        issue.automationStatus = {
          title: 'GitHub Actions 상태 기록',
          url: `${issue.url}#issuecomment-120`,
          status: 'needs_human',
        };
        issue.evidence = issue.automationStatus;
        report.forges!.push(
          ...Array.from({ length: 20 }, (_, index) => ({
            ...history,
            number: 100 + index,
          })),
        );
        await page.route('**/api/github?**', (route) => {
          const params = new URL(route.request().url()).searchParams;
          if (params.get('repo') !== repo) return route.fallback();
          if (repo !== alpha && params.has('heritage')) {
            return route.fulfill({ json: alphaHeritage });
          }
          if (repo !== alpha && params.has('repository')) {
            return route.fulfill({ json: { slug: repo, private: false } });
          }
          if (
            ['summary', 'activity', 'heritage', 'repository', 'owner'].some(
              (key) => params.has(key),
            )
          ) {
            return route.fallback();
          }
          return route.fulfill({ json: report });
        });
        await page.goto('/');
        await settled(page);
        await expect(page.locator('[data-display-mode]')).toHaveAttribute(
          'data-display-mode',
          mode,
        );

        await page.getByRole('button', { name: /^개발 광장/ }).click();
        const plaza = page.getByRole('dialog', { name: '개발 광장' });
        const plazaHeading = plaza.getByRole('heading', { level: 2 });
        const plazaSection = plaza.getByRole('heading', { name: '작업중' });
        const plazaRow = plaza.getByRole('link', { name: /\bPR #12\b/ });
        await expect(plazaRow).toBeVisible();
        const headerStyle = await detailTextStyle(plazaHeading);
        const sectionStyle = await detailTextStyle(plazaSection);
        const rowStyle = await detailTextStyle(plazaRow.locator('strong'));
        const metaStyle = await detailTextStyle(plazaRow.locator('small'));
        const plazaBox = await detailAlignment(plaza);
        const historyList = plaza
          .getByRole('region', { name: '작업 이력' })
          .getByRole('list');
        await historyList.getByRole('link').last().scrollIntoViewIfNeeded();
        await expect
          .poll(() => historyList.evaluate((node) => node.scrollTop))
          .toBeGreaterThan(0);
        await expect(plazaHeading).toBeInViewport();
        await expect(
          plaza.getByRole('button', { name: '닫기' }),
        ).toBeInViewport();

        // Preserve the stacked-dialog fixture for the shared layout checks.
        // The plaza-card tests exercise the real map click with the plaza closed.
        await page
          .locator('.facility-marker')
          .filter({ hasText: 'PR #12' })
          .dispatchEvent('click');
        const pr = page.getByRole('dialog', { name: 'PR #12' });
        const prTitle = pr.getByRole('heading', { level: 3 });
        await expect(prTitle).toHaveText(pull.title);
        const titleStyle = await detailTextStyle(prTitle);
        const linkedIssue = pr.getByRole('link', {
          name: '이슈 #2',
          exact: true,
        });
        await expect(linkedIssue).toHaveAttribute(
          'href',
          `https://github.com/${repo}/issues/2`,
        );

        const measurements = [];
        for (const dialog of [
          pr,
          page.getByRole('dialog', { name: '이슈 #2' }),
        ]) {
          const heading = dialog.getByRole('heading', { level: 2 });
          const title = dialog.getByRole('heading', { level: 3 });
          const section = dialog.getByRole('heading', {
            name: 'GitHub Actions',
          });
          const runs = dialog.getByRole('list', {
            name: 'GitHub Actions 실행 목록',
          });
          await expect(section).toBeVisible();
          const headerLink = heading.getByRole('link');
          expect(await detailTextStyle(headerLink)).toEqual(headerStyle);
          expect(await detailTextStyle(title)).toEqual(titleStyle);
          expect(await detailTextStyle(section)).toEqual(sectionStyle);
          expect(
            await detailTextStyle(runs.getByRole('link', { name: 'CI' })),
          ).toEqual(rowStyle);
          expect(await detailTextStyle(runs.locator('time'))).toEqual(
            metaStyle,
          );
          await expect(title).toHaveCSS('text-align', 'left');

          const box = await detailAlignment(dialog);
          if (dialog !== pr) {
            const badge = dialog.getByRole('link', {
              name: 'GitHub Actions 상태 기록 · needs_human',
            });
            await expect(badge).toHaveAttribute(
              'href',
              issue.automationStatus.url,
            );
            await expect(headerLink).toHaveAttribute(
              'href',
              `https://github.com/${repo}/issues/2`,
            );
            await headerLink.focus();
            await page.keyboard.press('Tab');
            await expect(badge).toBeFocused();
            const layout = await dialog
              .locator('.dialog-heading')
              .evaluate((node) => {
                function rect(selector: string) {
                  const { top, left, right, bottom, height } = node
                    .querySelector(selector)!
                    .getBoundingClientRect();
                  return {
                    top,
                    left,
                    right,
                    bottom,
                    centerY: top + height / 2,
                  };
                }
                return {
                  title: rect('h2'),
                  badge: rect('[data-automation-status]'),
                  activity: rect('.issue-heading-activity'),
                  close: rect('button[aria-label="닫기"]'),
                  clientWidth: node.clientWidth,
                  scrollWidth: node.scrollWidth,
                };
              });
            await testInfo.attach(`이슈 제목줄 ${mode} ${width}px`, {
              body: JSON.stringify({ ...layout, body: box }),
              contentType: 'application/json',
            });
            expect(layout.scrollWidth).toBe(layout.clientWidth);
            expect(box.bodyScrollWidth).toBe(box.bodyWidth);
            expect(layout.title.right).toBeLessThanOrEqual(layout.badge.left);
            expect(layout.badge.right).toBeLessThanOrEqual(layout.close.left);
            expect(layout.badge.centerY).toBeCloseTo(layout.title.centerY, 0);
            expect(layout.close.centerY).toBeCloseTo(layout.title.centerY, 0);
            if (width === 320) {
              expect(layout.activity.top).toBeGreaterThanOrEqual(
                layout.close.bottom,
              );
              expect(layout.activity.left).toBeCloseTo(layout.title.left, 0);
            } else {
              expect(layout.activity.centerY).toBeCloseTo(
                layout.title.centerY,
                0,
              );
              expect(layout.badge.right).toBeLessThanOrEqual(
                layout.activity.left,
              );
              expect(layout.activity.right).toBeLessThanOrEqual(
                layout.close.left,
              );
            }
          }
          expect(box.popupWidth).toBeCloseTo(plazaBox.popupWidth, 0);
          expect(box.closeInset).toBeCloseTo(plazaBox.closeInset, 0);
          expect(box.headerX).toBeCloseTo(plazaBox.headerX, 0);
          expect(box.firstX).toBeCloseTo(box.headerX, 0);
          expect(box.firstRight).toBeCloseTo(plazaBox.firstRight, 0);
          expect(box.firstY).toBeCloseTo(plazaBox.firstY, 0);
          expect(box.firstHeight).toBeGreaterThan(
            2 * parseFloat(titleStyle.lineHeight),
          );
          expect(box.scrollHeight).toBeGreaterThan(box.clientHeight);
          for (const locator of [section, runs]) {
            const x = await locator.evaluate(
              (node) => node.getBoundingClientRect().left,
            );
            expect(x).toBeCloseTo(box.firstX, 0);
          }
          const scrollTop = await dialog
            .locator('.dialog-body')
            .evaluate((node) => {
              node.scrollTop = node.scrollHeight;
              return node.scrollTop;
            });
          expect(scrollTop).toBeGreaterThan(0);
          await expect(heading).toBeInViewport();
          if (dialog !== pr) {
            await expect(
              dialog.getByRole('link', {
                name: 'GitHub Actions 상태 기록 · needs_human',
              }),
            ).toBeInViewport({ ratio: 1 });
            await expect(
              dialog.getByRole('group', { name: '이슈 활동' }),
            ).toBeInViewport({ ratio: 1 });
          }
          await expect(
            dialog.getByRole('button', { name: '닫기' }),
          ).toBeInViewport();
          expect((await detailAlignment(dialog)).headerY).toBeCloseTo(
            box.headerY,
            0,
          );
          await runs.focus();
          await expect(runs).toBeFocused();
          await page.keyboard.press('Tab');
          await expect(runs.getByRole('link', { name: 'CI' })).toBeFocused();
          measurements.push({ ...box, scrollTop });
          if (dialog === pr) await linkedIssue.press('Enter');
          else await expect(title).toHaveText(issue.title);
        }
        const additionalMeasurements = [];
        if (mode === 'world') {
          await page
            .getByRole('dialog', { name: '이슈 #2' })
            .getByRole('button', { name: '닫기' })
            .click();
          await plaza.getByRole('button', { name: '닫기' }).click();
          await page.getByTitle(/^왕궁 · /).click();
          const palace = page.getByRole('dialog', { name: repo, exact: true });
          await expect(palace).toBeVisible();
          const repoLink = palace
            .getByRole('heading', { level: 2 })
            .getByRole('link');
          const releaseHeading = palace.getByRole('heading', {
            name: '배포 기록 (KST)',
            exact: true,
          });
          const release = palace.locator('.release-row').first();
          await expect(repoLink).toHaveAttribute(
            'href',
            `https://github.com/${repo}`,
          );
          await expect(repoLink).toHaveText(repo);
          expect(await detailTextStyle(repoLink)).toEqual(headerStyle);
          await expect(release).toHaveAttribute('href', report.releases[0].url);
          await expect(release.locator('.release-name')).toHaveText('v1.3.0');
          expect(await detailTextStyle(releaseHeading)).toEqual(sectionStyle);
          expect(
            await detailTextStyle(release.locator('.release-name')),
          ).toEqual(rowStyle);
          expect(await detailTextStyle(release.locator('time'))).toEqual(
            metaStyle,
          );

          const more = palace.getByRole('button', { name: /^더 보기/ });
          for (let pageIndex = 0; pageIndex < 3; pageIndex++) {
            await more.click();
          }
          const beforeScroll = await detailAlignment(palace);
          expect(beforeScroll.headerHeight).toBeGreaterThan(
            parseFloat(headerStyle.lineHeight),
          );
          expect(beforeScroll.scrollHeight).toBeGreaterThan(
            beforeScroll.clientHeight,
          );
          const close = palace.getByRole('button', { name: '닫기' });
          const remove = palace.getByRole('button', {
            name: '월드맵에서 제거',
          });
          const [nameBox, removeBox, closeBox] = await Promise.all([
            repoLink.boundingBox(),
            remove.boundingBox(),
            close.boundingBox(),
          ]);
          expect(nameBox!.x + nameBox!.width).toBeLessThanOrEqual(removeBox!.x);
          expect(removeBox!.x + removeBox!.width).toBeLessThanOrEqual(
            closeBox!.x,
          );
          expect(removeBox!.y + removeBox!.height).toBeLessThanOrEqual(
            beforeScroll.bodyTop,
          );
          const scrollTop = await palace
            .locator('.dialog-body')
            .evaluate((body) => {
              body.scrollTop = body.scrollHeight;
              return body.scrollTop;
            });
          expect(scrollTop).toBeGreaterThan(0);
          const afterScroll = await detailAlignment(palace);
          expect(afterScroll.headerY).toBeCloseTo(beforeScroll.headerY, 0);
          expect(afterScroll.closeBottom).toBeCloseTo(
            beforeScroll.closeBottom,
            0,
          );
          await expect(repoLink).toBeInViewport();
          await expect(close).toBeInViewport();
          additionalMeasurements.push({
            dialog: '왕궁',
            beforeScroll,
            afterScroll,
            scrollTop,
            nameBox,
            removeBox,
            closeBox,
          });
          await close.click();

          await page
            .getByRole('button', { name: '완공 기념비', exact: true })
            .click();
          const heritage = page.getByRole('dialog', { name: '완공 기념비' });
          const metric = heritage.locator('.heritage-total dt');
          const count = heritage.locator('.heritage-total dd');
          await expect(metric).toHaveText('머지된 PR');
          await expect(count).toHaveText('1,234');
          expect(await detailTextStyle(metric)).toEqual(sectionStyle);
          expect(await detailTextStyle(count)).toEqual(rowStyle);
          expect(
            await detailTextStyle(heritage.getByRole('heading', { level: 3 })),
          ).toEqual(titleStyle);
          expect(
            await detailTextStyle(heritage.getByRole('heading', { level: 2 })),
          ).toEqual(headerStyle);
          const heritageBox = await detailAlignment(heritage);
          additionalMeasurements.push({ dialog: '유산', box: heritageBox });

          for (const box of [beforeScroll, heritageBox]) {
            expect(box.popupWidth).toBeCloseTo(plazaBox.popupWidth, 0);
            expect(box.headerX).toBeCloseTo(plazaBox.headerX, 0);
            expect(box.firstX).toBeCloseTo(box.headerX, 0);
            expect(box.firstRight).toBeCloseTo(plazaBox.firstRight, 0);
            expect(box.firstY).toBeCloseTo(plazaBox.firstY, 0);
            expect(box.closeInset).toBeCloseTo(plazaBox.closeInset, 0);
            expect(box.closeBottom).toBeLessThanOrEqual(box.bodyTop);
            expect(box.bodyScrollWidth).toBeLessThanOrEqual(box.bodyWidth);
          }
        }
        expect(plazaBox.firstX).toBeCloseTo(plazaBox.headerX, 0);
        await testInfo.attach('상세 팝업 위치와 서체', {
          body: JSON.stringify(
            {
              plazaBox,
              measurements,
              additionalMeasurements,
              headerStyle,
              titleStyle,
              sectionStyle,
              rowStyle,
              metaStyle,
            },
            null,
            2,
          ),
          contentType: 'application/json',
        });
      });
    }
  }

  test('PR 시설: 상태와 활동을 보여 주고, 눌렀을 때만 기록을 조회한다', async ({
    page,
  }) => {
    const github = await mockGitHub(page);
    const report = structuredClone(alphaReport);
    const pull = report.forges?.find(({ number }) => number === 11);
    if (!pull) throw new Error('alphaReport에 PR #11 픽스처가 없습니다.');
    pull.activity = { commits: 1, partialCommits: true, pullComments: 2 };
    pull.activities = { commits: 3, reviews: 1 };
    await page.route('**/api/github?**', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (
        params.get('repo') !== alpha ||
        ['summary', 'activity', 'heritage', 'repository', 'reviews'].some(
          (key) => params.has(key),
        )
      )
        return route.fallback();
      await route.fulfill({ json: report });
    });
    await seedSettings(page, [alpha]);
    await page.goto('/');
    await settled(page);
    await page.getByRole('button', { name: /PR #11/ }).click();
    const dialog = page.getByRole('dialog', { name: 'PR #11' });

    await expect(
      dialog.getByRole('heading', { name: '✨ 지도: 새 시설 추가' }),
    ).toBeVisible();
    await expect(dialog.getByText('제작 중')).toHaveCount(0);
    await expect(dialog.getByText('AI 리뷰 결과 pass')).toBeVisible();
    await expect(dialog.getByText(/작성 ·|리뷰 기록 ·/)).toHaveCount(0);
    await expect(
      dialog.getByRole('button', { name: '커밋 3개' }),
    ).toBeVisible();
    await expect(
      dialog.getByRole('button', { name: '댓글 2개' }),
    ).toBeVisible();
    await expect(
      dialog.getByRole('button', { name: '리뷰 1개' }),
    ).toBeVisible();
    expect(github.count('activity')).toBe(0);

    await dialog.getByRole('button', { name: '커밋 3개' }).click();
    await expect(dialog.getByRole('link', { name: 'a1b2c3d' })).toBeVisible();
    await expect(dialog.getByText('시설 배치 계산 추가')).toBeVisible();

    // 종류를 바꾸면 그 종류의 기록으로 바뀝니다.
    await dialog.getByRole('button', { name: '리뷰 1개' }).click();
    await expect(dialog.getByText('배치 계산을 확인했습니다.')).toBeVisible();
    await expect(dialog.getByText('시설 배치 계산 추가')).toBeHidden();

    // 누른 종류만, 이 PR 번호로 한 번씩 조회합니다. 집계는 응답에 다 있었으므로
    // 창을 열 때 집계 요청은 없었습니다.
    expect(github.queries('activity')).toEqual([
      { repo: alpha, activity: 'commits', number: '11', page: '1' },
      { repo: alpha, activity: 'reviews', number: '11', page: '1' },
    ]);
    expect(github.count('summary')).toBe(0);

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  test('PR 시설: 집계가 없으면 한 번 조회해 채운다', async ({ page }) => {
    const github = await openWorld(page);
    await page.getByRole('button', { name: /PR #12/ }).click();
    const dialog = page.getByRole('dialog', { name: 'PR #12' });

    await expect(
      dialog.getByRole('button', { name: '커밋 2개' }),
    ).toBeVisible();
    await expect(
      dialog.getByRole('button', { name: '댓글 5개' }),
    ).toBeVisible();
    await expect(dialog.locator('.badge.failed')).toHaveCount(0);
    const runs = dialog.getByRole('list', { name: 'GitHub Actions 실행 목록' });
    const latest = runs.getByRole('listitem').first();
    await expect(latest.getByRole('link', { name: 'CI' })).toBeVisible();
    await expectWorkflowRunTime(latest.locator('time'), '2026-01-15T01:00:00Z');
    const failure = latest.locator('.workflow-run-status');
    await expect(failure).toBeVisible();
    await expect(failure).toHaveText('failure');
    await expect(latest).toHaveCSS('font-size', '11px');
    expect(github.queries('summary')).toEqual([
      {
        repo: alpha,
        summary: 'pull',
        number: '12',
        counts: 'commits,comments,reviews',
      },
    ]);
  });

  test('PR 시설: 닫으면 집계를 취소하고 실패를 0으로 표시하지 않는다', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const fetch = window.fetch;
      window.fetch = (input, options) => {
        if (String(input).includes('summary=pull')) {
          options?.signal?.addEventListener('abort', () => {
            document.documentElement.dataset.summaryAborted = 'true';
          });
        }
        return fetch(input, options);
      };
    });
    const github = await openWorld(page);
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    await page.route('**/api/github?**', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get('summary') !== 'pull') return route.fallback();
      if (++calls === 1) {
        await held;
        await route.abort().catch(() => {});
        return;
      }
      await route.fulfill({ status: 502, json: { error: '집계 조회 실패' } });
    });
    const marker = page.getByRole('button', { name: /PR #12/ });
    const dialog = page.getByRole('dialog', { name: 'PR #12' });
    try {
      await marker.click();
      await expect.poll(() => calls).toBe(1);
      await expect(dialog.getByRole('status')).toHaveText(
        'GitHub 활동 집계 확인 중…',
      );
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(page.locator('html')).toHaveAttribute(
        'data-summary-aborted',
        'true',
      );
    } finally {
      release();
    }
    await marker.click();
    await expect(dialog.getByRole('status')).toHaveText(
      '일부 활동을 조회하지 못했습니다.',
    );
    await expect(
      dialog.getByRole('button', { name: '커밋', exact: true }),
    ).toHaveText('—');
    expect(calls).toBe(2);
    expect(github.count('activity')).toBe(0);
  });

  for (const { timezoneId, date, times } of [
    {
      timezoneId: 'Asia/Seoul',
      date: '2026. 1. 15.',
      times: ['01:30', '01:23', '01:23', '01:01'],
    },
    {
      timezoneId: 'America/Los_Angeles',
      date: '2026. 1. 14.',
      times: ['08:30', '08:23', '08:23', '08:01'],
    },
  ]) {
    test.describe(`브라우저 시간대: ${timezoneId}`, () => {
      test.use({ timezoneId });

      test('이슈와 PR 팝업에서 최신 Actions 실행을 현지 시각으로 표시한다', async ({
        page,
      }) => {
        const report = structuredClone(alphaReport);
        const runs = [
          {
            title: 'CI',
            status: 'success',
            startedAt: '2026-01-14T16:30:00Z',
          },
          {
            title: 'CI',
            status: 'in_progress',
            startedAt: '2026-01-14T16:23:45Z',
          },
          {
            title: 'CI',
            status: 'failure',
            startedAt: '2026-01-14T16:23:05Z',
          },
          {
            title: 'AI development',
            status: 'cancelled',
            startedAt: '2026-01-14T16:01:00Z',
          },
          { title: 'AI development', status: 'queued' },
          {
            title: 'AI development',
            status: 'skipped',
            startedAt: 'invalid',
          },
        ].map((run, index) => ({
          ...run,
          url: `https://github.com/${alpha}/actions/runs/${400 + index}`,
        }));
        const issue = report.quests.find(({ number }) => number === 1)!;
        issue.runs = runs;
        issue.evidence = runs[3]!;
        report.forges!.find(({ number }) => number === 12)!.runs = runs;
        await seedSettings(page, [alpha]);
        await mockGitHub(page);
        await page.route('**/api/github?**', (route) =>
          new URL(route.request().url()).searchParams.has('branches')
            ? route.fulfill({ json: report })
            : route.fallback(),
        );
        await page.goto('/');

        for (const [button, name] of [
          [/^이슈 #1 /, '이슈 #1'],
          [/PR #12/, 'PR #12'],
        ] as const) {
          await page.getByRole('button', { name: button }).click();
          const dialog = page.getByRole('dialog', { name });
          const list = dialog.getByRole('list', {
            name: 'GitHub Actions 실행 목록',
          });
          const rows = list.getByRole('listitem');
          await expect(rows).toHaveCount(runs.length);
          await expect(list.locator('time')).toHaveText(
            times.map((time) => `${date} ${time}`),
          );
          await expect(list.locator('.workflow-run-status')).toHaveText(
            runs.map(({ status }) => status),
          );
          if (name === '이슈 #1') {
            await expect(
              rows.nth(3).getByText('근거', { exact: true }),
            ).toBeVisible();
          }
          for (const [index, run] of runs.entries()) {
            const row = rows.nth(index);
            await expect(
              row.getByRole('link', { name: run.title }),
            ).toHaveAttribute('href', run.url);
            if (index < times.length) {
              await expect(row.locator('time')).toHaveAttribute(
                'datetime',
                run.startedAt!,
              );
            } else {
              await expect(row.locator('time')).toHaveCount(0);
              await expect(row.getByText('—', { exact: true })).toBeVisible();
            }
          }
          await page.keyboard.press('Escape');
          await expect(dialog).toBeHidden();
        }
      });
    });
  }

  test('좁은 PR 팝업은 CI 상태와 실행 목록을 캐릭터 없이 표시한다', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    const report = structuredClone(alphaReport);
    const forge = report.forges!.find(({ number }) => number === 12)!;
    forge.stage = 'ci';
    forge.quality = 'ci';
    forge.runs[0]!.status = 'in_progress';
    forge.runs.push(
      ...Array.from({ length: 9 }, (_, index) => ({
        title: `이전 CI ${index + 1}`,
        url: `https://github.com/${alpha}/actions/runs/${300 + index}`,
        status: 'success',
      })),
    );
    await seedSettings(page, [alpha]);
    await mockGitHub(page);
    await page.route('**/api/github?**', (route) =>
      new URL(route.request().url()).searchParams.has('branches')
        ? route.fulfill({ json: report })
        : route.fallback(),
    );
    await page.goto('/');
    await page.getByRole('button', { name: /PR #12/ }).click();
    const dialog = page.getByRole('dialog', { name: 'PR #12' });
    await expect(dialog.getByText('품질 시험', { exact: true })).toHaveCount(0);
    await expect(dialog.locator('.badge img')).toHaveCount(0);
    const list = dialog.getByRole('list', { name: 'GitHub Actions 실행 목록' });
    const rows = list.getByRole('listitem');
    await expect(rows).toHaveCount(10);
    const row = rows.filter({ hasText: 'in_progress' });
    await expect(row.getByRole('link', { name: 'CI' })).toBeVisible();
    expect(
      await row.evaluate((node) => node.scrollWidth <= node.clientWidth),
    ).toBe(true);
    await expectWorkflowRunRows(rows);

    const lastLink = rows.last().getByRole('link', { name: '이전 CI 9' });
    await expect(lastLink).not.toBeInViewport();
    await list.hover();
    await page.mouse.wheel(0, 800);
    await expect
      .poll(() => list.evaluate((node) => node.scrollTop))
      .toBeGreaterThan(0);
    await expect(lastLink).toBeInViewport({ ratio: 1 });
  });

  test('PR 시설에서 연결된 이슈로 넘어간다', async ({ page }) => {
    await openWorld(page);
    await page.getByRole('button', { name: /PR #11/ }).click();
    await page
      .getByRole('dialog', { name: 'PR #11' })
      .getByRole('link', { name: '이슈 #1' })
      .click();

    await expect(page.getByRole('dialog', { name: 'PR #11' })).toBeHidden();
    await expect(
      page
        .getByRole('dialog', { name: '이슈 #1' })
        .getByRole('heading', { name: '상위 과제: 지도 개편' }),
    ).toBeVisible();
  });

  for (const mode of ['world', 'simple'] as const) {
    for (const length of ['짧은', '긴'] as const) {
      test(`이슈 제목: ${mode} 모드에서 ${length} 제목을 본문 왼쪽에 정렬한다`, async ({
        page,
      }) => {
        const report = structuredClone(alphaReport);
        const quest = report.quests.find(({ number }) => number === 1)!;
        quest.reason = '지도 개편 작업을 진행하고 있습니다.';
        quest.title =
          length === '긴'
            ? `✨ Map layout regression: ${'WideIdentifier'.repeat(14)}`
            : `✨ ${quest.title}`;
        await mockGitHub(page);
        await seedSettings(page, [alpha], mode);
        await page.route('**/api/github?**', (route) => {
          const params = new URL(route.request().url()).searchParams;
          return params.get('repo') === alpha && params.has('branches')
            ? route.fulfill({ json: report })
            : route.fallback();
        });
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto('/');
        await settled(page);
        await page.getByRole('button', { name: /^이슈 #1 / }).click();
        const dialog = page.getByRole('dialog', { name: '이슈 #1' });
        const heading = dialog.getByRole('heading', {
          level: 3,
          name: quest.title,
          exact: true,
        });
        await expect(heading).toBeVisible();

        for (const viewport of [
          { width: 1280, height: 800 },
          { width: 320, height: 720 },
        ]) {
          await page.setViewportSize(viewport);
          await expect(heading).toHaveCSS('text-align', 'left');
          const geometry = await heading.evaluate((node) => {
            const body = node.closest('.dialog-body')!;
            const popup = node.closest('dialog')!.getBoundingClientRect();
            const reason = body.querySelector('.reason')!;
            const content = reason.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(node);
            return {
              popup: { left: popup.left, right: popup.right },
              content: { left: content.left, right: content.right },
              bodyWidth: body.clientWidth,
              bodyScrollWidth: body.scrollWidth,
              lines: Array.from(range.getClientRects(), ({ left, right }) => ({
                left,
                right,
              })),
            };
          });
          await test.info().attach(`issue-title-${viewport.width}px`, {
            body: JSON.stringify({ viewport, ...geometry }, null, 2),
            contentType: 'application/json',
          });

          const { popup, content, lines, bodyWidth, bodyScrollWidth } =
            geometry;
          expect(popup.left).toBeGreaterThanOrEqual(0);
          expect(popup.right).toBeLessThanOrEqual(viewport.width);
          expect(bodyScrollWidth).toBeLessThanOrEqual(bodyWidth);
          const leftInset = content.left - popup.left;
          const rightInset = popup.right - content.right;
          expect(leftInset).toBeGreaterThan(0);
          expect(rightInset).toBeGreaterThan(0);
          expect(Math.abs(leftInset - rightInset)).toBeLessThan(1);
          if (length === '짧은') {
            expect(lines).toHaveLength(1);
          } else {
            expect(lines.length).toBeGreaterThan(1);
          }
          for (const line of lines) {
            expect(Math.abs(line.left - content.left)).toBeLessThan(1);
            expect(line.right).toBeLessThanOrEqual(content.right + 1);
          }
        }

        await expect(
          dialog.getByRole('link', { name: '이슈 #1', exact: true }),
        ).toHaveAttribute('href', quest.url);
        await dialog.getByRole('button', { name: '이슈 댓글 4개' }).click();
        await expect(
          dialog.getByText('지도 개편 범위를 정리했습니다.'),
        ).toBeVisible();
        await dialog.getByRole('button', { name: '닫기' }).click();
        await expect(dialog).toBeHidden();
      });
    }
  }

  test('몬스터: 상태와 활동 집계를 먼저 보여 주고 선택한 기록만 조회한다', async ({
    page,
  }) => {
    const github = await openWorld(page);
    await page.getByRole('button', { name: /^이슈 #1 / }).click();
    const dialog = page.getByRole('dialog', { name: '이슈 #1' });

    const counters = dialog.getByRole('group', { name: '이슈 활동' });
    const headingColor = await dialog
      .locator('.dialog-heading')
      .evaluate((node) => getComputedStyle(node).color);
    for (const name of [
      '고유 커밋 3개',
      '이슈 댓글 4개',
      'PR 댓글 2개',
      '리뷰 1개',
    ]) {
      const counter = counters.getByRole('button', { name, exact: true });
      await expect(counter).toBeVisible();
      await expect(counter).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(counter).toHaveCSS('color', headingColor);
      await expect(counter.locator('svg')).toHaveCSS('stroke', headingColor);
      await expect(counter).toHaveAttribute('aria-expanded', 'false');
    }
    expect(github.count('activity')).toBe(0);
    const title = dialog.getByRole('link', { name: '이슈 #1', exact: true });
    await expect(title).toHaveAttribute('href', /issues\/1$/);
    await expect(title.locator('svg')).toHaveCount(0);
    await expect(
      dialog.getByRole('heading', { name: '모험가 파티' }),
    ).toHaveCount(0);
    await expect(
      dialog.getByRole('link', { name: /PR #11 · ✨ 지도: 새 시설 추가/ }),
    ).toBeVisible();
    const issueComments = counters.getByRole('button', {
      name: '이슈 댓글 4개',
    });
    await issueComments.focus();
    await expect(issueComments).toBeFocused();
    await issueComments.press('Enter');
    await expect(issueComments).toHaveAttribute('aria-expanded', 'true');
    await expect(issueComments).toHaveCSS(
      'background-color',
      'rgba(0, 0, 0, 0)',
    );
    await expect(dialog.locator('.activity-entry')).toHaveCount(2);
    const issueComment = dialog.getByText('지도 개편 범위를 정리했습니다.');
    await expect(issueComment).toBeVisible();
    await expect(dialog.getByText('시설 배치부터 진행합니다.')).toBeVisible();

    const commits = counters.getByRole('button', { name: '고유 커밋 3개' });
    const commitLink = dialog.getByRole('link', { name: 'a1b2c3d' });
    await commits.click();
    await expect(commits).toHaveAttribute('aria-expanded', 'true');
    await expect(issueComments).toHaveAttribute('aria-expanded', 'false');
    await expect(issueComment).toBeHidden();
    await expect(commitLink).toBeVisible();
    await commits.click();
    await expect(commits).toHaveAttribute('aria-expanded', 'false');
    await expect(commitLink).toBeHidden();
    await commits.click();
    await expect(commitLink).toBeVisible();

    const reviews = counters.getByRole('button', { name: '리뷰 1개' });
    await reviews.click();
    await expect(reviews).toHaveAttribute('aria-expanded', 'true');
    await expect(commits).toHaveAttribute('aria-expanded', 'false');
    await expect(commitLink).toBeHidden();
    await expect(dialog.getByText('배치 계산을 확인했습니다.')).toBeVisible();

    expect(github.queries('activity')).toEqual([
      { repo: alpha, activity: 'comments', number: '1', page: '1' },
      { repo: alpha, activity: 'commits', number: '11', page: '1' },
      { repo: alpha, activity: 'reviews', number: '11', page: '1' },
    ]);
    // 집계가 응답에 다 있었으므로 창을 열 때 집계 요청은 없었습니다.
    expect(github.count('summary')).toBe(0);

    await dialog.getByRole('button', { name: '닫기' }).click();
    await expect(dialog).toBeHidden();
  });

  const issueUrl = (number: number) =>
    `https://github.com/${alpha}/issues/${number}`;
  const child = (
    number: number,
    state: string,
    stateReason?: string,
  ): SubIssue => ({
    number,
    title: `하위 작업 ${number}`,
    url: issueUrl(number),
    state,
    stateReason,
  });
  const done = [200, 201, 202, 203].map((number) =>
    child(number, 'closed', 'completed'),
  );
  const open = child(201, 'open');
  const notPlanned = child(202, 'closed', 'not_planned');
  const unknown = child(203, 'closed', nullReason());

  function nullReason() {
    return undefined;
  }

  const three = child(3, 'closed', 'completed');
  const seven = child(7, 'open');
  const twelve = child(12, 'open');
  const twenty = child(20, 'open');
  const initialUpdate = { ...twelve, title: '초기 갱신 #12' };
  const updatedTwelve = {
    ...child(12, 'closed', 'completed'),
    title: '갱신된 하위 작업 12',
  };
  const otherTwelve = {
    ...twelve,
    title: '다른 저장소의 하위 작업 12',
    url: `https://github.com/${alpha}-other/issues/12`,
  };

  const subIssueCases: {
    name: string;
    initial: SubIssueList;
    remaining?: SubIssueList;
    expectedItems?: SubIssue[];
    heading?: string;
    statuses: string[];
    closed?: boolean;
    mobile?: boolean;
    mode?: 'world' | 'simple';
  }[] = [
    {
      name: '#199의 완료된 자식 네 개를 모두 연결한다',
      initial: { items: done },
      heading: '서브 이슈 · 4/4 완료',
      statuses: ['완료', '완료', '완료', '완료'],
      mobile: true,
    },
    {
      name: '간단 모드에서 #199의 완료된 자식 네 개를 모두 연결한다',
      initial: { items: done },
      heading: '서브 이슈 · 4/4 완료',
      statuses: ['완료', '완료', '완료', '완료'],
      mobile: true,
      mode: 'simple',
    },
    {
      name: '닫힌 상위 이슈의 상세에서 첫 페이지를 불러온다',
      initial: { items: [], nextPage: 1 },
      remaining: { items: done },
      heading: '서브 이슈 · 4/4 완료',
      statuses: ['완료', '완료', '완료', '완료'],
      closed: true,
    },
    {
      name: '팝업을 열 때 나머지를 조회하고 종료 사유를 구분한다',
      initial: { items: [done[0]!], nextPage: 2 },
      remaining: { items: [open, notPlanned, unknown] },
      heading: '서브 이슈 · 1/4 완료',
      statuses: ['완료', '열림', '계획 없음', '닫힘 · 종료 사유 미확인'],
    },
    {
      name: '자식이 없는 것으로 확인되면 섹션을 생략한다',
      initial: { items: [] },
      statuses: [],
    },
    {
      name: '부분 조회에서는 기존 링크와 새로 확보한 링크를 유지한다',
      initial: { items: [done[0]!], nextPage: 2 },
      remaining: { items: [open], nextPage: 3 },
      heading: '서브 이슈',
      statuses: ['완료', '열림'],
    },
    ...(['world', 'simple'] as const).flatMap((mode) => [
      {
        name: `초기 목록에서 URL 중복을 제거하고 번호순으로 정렬한다: ${mode}`,
        mode,
        initial: { items: [twelve, three, twenty, initialUpdate] },
        expectedItems: [three, initialUpdate, twenty],
        heading: '서브 이슈 · 1/3 완료',
        statuses: ['완료', '열림', '열림'],
      },
      {
        name: `추가 조회 내용을 반영하고 번호와 URL순으로 재정렬한다: ${mode}`,
        mode,
        initial: { items: [twelve, three, twenty], nextPage: 2 },
        remaining: { items: [seven, updatedTwelve, otherTwelve] },
        expectedItems: [three, seven, otherTwelve, updatedTwelve, twenty],
        heading: '서브 이슈 · 2/5 완료',
        statuses: ['완료', '열림', '열림', '완료', '열림'],
      },
    ]),
  ];

  for (const fixture of subIssueCases) {
    test(`서브 이슈: ${fixture.name}`, async ({ page }) => {
      await mockGitHub(page);
      const mode = fixture.mode ?? 'world';
      await seedSettings(page, [alpha], mode);
      const report = structuredClone(alphaReport);
      const parent = report.quests.find(({ number }) => number === 1)!;
      const items = fixture.expectedItems ?? [
        ...fixture.initial.items,
        ...(fixture.remaining?.items ?? []),
      ];
      report.quests = [
        {
          ...parent,
          number: 199,
          url: issueUrl(199),
          state: fixture.closed ? 'closed' : parent.state,
          stage: fixture.closed ? 'complete' : parent.stage,
          subIssueCount: fixture.remaining?.nextPage ? 4 : items.length,
          subIssues: fixture.initial,
        },
      ];
      if (fixture.closed) {
        const pull = report.forges!.find(({ number }) => number === 11)!;
        pull.issues = [199];
      }
      const lookups: Record<string, string>[] = [];
      await page.route('**/api/github?**', async (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (params.get('repo') !== alpha) return route.fallback();
        if (params.has('subIssues')) {
          lookups.push(Object.fromEntries(params));
          return route.fulfill({
            json: fixture.remaining ?? { items: [], nextPage: 1 },
          });
        }
        if (
          ['summary', 'activity', 'heritage', 'repository', 'reviews'].some(
            (key) => params.has(key),
          )
        )
          return route.fallback();
        await route.fulfill({ json: report });
      });

      await page.goto('/');
      await settled(page);
      await expect(
        page.getByRole('button', { name: '간단 모드' }),
      ).toHaveAttribute('aria-pressed', String(mode === 'simple'));
      expect(lookups).toEqual([]);
      if (fixture.closed) {
        await page.getByRole('button', { name: /PR #11/ }).click();
        await page
          .getByRole('dialog', { name: 'PR #11' })
          .getByRole('link', { name: '이슈 #199' })
          .click();
      } else {
        await page.getByRole('button', { name: /^이슈 #199 / }).click();
      }
      const dialog = page.getByRole('dialog', { name: '이슈 #199' });
      await expect(dialog).toBeVisible();
      const section = dialog.getByRole('region', { name: '서브 이슈' });
      if (fixture.heading) {
        if (fixture.mobile)
          await page.setViewportSize({ width: 390, height: 844 });
        await expect(
          section.getByRole('heading', { name: fixture.heading, exact: true }),
        ).toBeVisible();
        if (fixture.remaining?.nextPage)
          await expect(section.getByRole('status')).toHaveText(
            '서브 이슈를 일부만 확인했습니다.',
          );
        const links = section.getByRole('link');
        await expect(links).toHaveCount(items.length);
        for (const [index, item] of items.entries()) {
          const link = links.nth(index);
          await expect(link).toHaveAccessibleName(
            new RegExp(`#${item.number} · ${item.title}$`),
          );
          await expect(link).toHaveAttribute('href', item.url);
          await expect(
            link.getByRole('img', {
              name: fixture.statuses[index],
              exact: true,
            }),
          ).toBeVisible();
          if (fixture.mobile) await link.click({ trial: true });
        }
      } else {
        await expect(section).toHaveCount(0);
      }
      const pageNumber = String(fixture.initial.nextPage);
      expect(lookups).toEqual(
        fixture.remaining
          ? [{ repo: alpha, subIssues: '199', page: pageNumber }]
          : [],
      );
    });
  }

  for (const mode of ['world', 'simple'] as const) {
    for (const touch of [false, true]) {
      test.describe(`서브 이슈 간격: ${mode}, ${touch ? '터치' : '데스크톱'}`, () => {
        test.use({
          hasTouch: touch,
          viewport: touch
            ? { width: 320, height: 420 }
            : { width: 1280, height: 720 },
        });

        test('같은 여섯 항목을 입력 방식에 맞춰 표시한다', async ({
          page,
          context,
        }) => {
          await mockGitHub(page);
          await seedSettings(page, [alpha], mode);
          const items = [
            ...done,
            child(204, 'open'),
            { ...child(205, 'open'), title: 'x'.repeat(48) },
          ];
          const report = structuredClone(alphaReport);
          const parent = report.quests.find(({ number }) => number === 1)!;
          report.quests = [
            {
              ...parent,
              number: 122,
              url: issueUrl(122),
              subIssueCount: items.length,
              subIssues: { items },
            },
          ];
          await page.route('**/api/github?**', async (route) => {
            const params = new URL(route.request().url()).searchParams;
            if (
              params.get('repo') !== alpha ||
              ['summary', 'activity', 'heritage', 'repository', 'reviews'].some(
                (key) => params.has(key),
              )
            )
              return route.fallback();
            await route.fulfill({ json: report });
          });

          await page.goto('/');
          await settled(page);
          await expect(page.locator('[data-display-mode]')).toHaveAttribute(
            'data-display-mode',
            mode,
          );
          await page.getByRole('button', { name: /^이슈 #122 / }).click();
          const dialog = page.getByRole('dialog', { name: '이슈 #122' });
          const section = dialog.getByRole('region', { name: '서브 이슈' });
          const heading = section.getByRole('heading', {
            name: '서브 이슈 · 4/6 완료',
          });
          await expect(heading).toBeVisible();
          const links = section.getByRole('link');
          await expect(links).toHaveCount(6);
          const headingBox = (await heading.boundingBox())!;
          const firstBox = (await links.first().boundingBox())!;
          const headingGap = firstBox.y - (headingBox.y + headingBox.height);
          expect(headingGap).toBeGreaterThanOrEqual(0);
          expect(headingGap).toBeLessThanOrEqual(4);

          if (!touch) {
            const heights = await section.getByRole('list').evaluate((list) => {
              const links = Array.from(
                list.querySelectorAll<HTMLAnchorElement>('li > a'),
              );
              const rowHeights = links.map(
                (link) => link.getBoundingClientRect().height,
              );
              const compact = list.getBoundingClientRect().height;
              // Measure the former 44px minimum with the same data and viewport.
              for (const link of links) link.style.minHeight = '44px';
              const previous = list.getBoundingClientRect().height;
              for (const link of links) link.style.removeProperty('min-height');
              return { compact, previous, rowHeights };
            });
            console.log('서브 이슈 데스크톱 높이 (px)', {
              mode,
              headingGap,
              ...heights,
            });
            expect(heights.compact).toBeLessThan(heights.previous);
            for (const height of heights.rowHeights) {
              expect(height).toBeGreaterThanOrEqual(24);
              expect(height).toBeLessThan(44);
            }
            await links.last().focus();
            await expect(links.last()).toBeFocused();
            return;
          }

          const rowHeights = await links.evaluateAll((nodes) =>
            nodes.map((node) => node.getBoundingClientRect().height),
          );
          for (const height of rowHeights)
            expect(height).toBeGreaterThanOrEqual(44);

          const last = links.last();
          const glyph = last.getByRole('img', { name: '열림' });
          await expect(glyph).toBeVisible();
          const title = last.locator('span').last();
          await expect(title).toHaveText(`#205 · ${items[5].title}`);
          const titleLayout = await title.evaluate((node) => {
            const box = node.getBoundingClientRect();
            return {
              height: box.height,
              lineHeight: parseFloat(getComputedStyle(node).lineHeight),
              left: box.left,
              right: box.right,
              scrollWidth: node.scrollWidth,
              clientWidth: node.clientWidth,
            };
          });
          console.log('서브 이슈 터치 레이아웃 (px)', {
            mode,
            headingGap,
            rowHeights,
            titleLayout,
          });
          expect(titleLayout.height).toBeGreaterThan(titleLayout.lineHeight);
          expect(titleLayout.scrollWidth).toBeLessThanOrEqual(
            titleLayout.clientWidth,
          );
          const glyphBox = (await glyph.boundingBox())!;
          const linkBox = (await last.boundingBox())!;
          expect(glyphBox.x + glyphBox.width).toBeLessThan(titleLayout.left);
          expect(titleLayout.right).toBeLessThanOrEqual(
            linkBox.x + linkBox.width,
          );

          const header = dialog.locator('.dialog-heading');
          const headerTop = (await header.boundingBox())!.y;
          const scrollTop = await dialog
            .locator('.dialog-body')
            .evaluate((body) => {
              body.scrollTop = body.scrollHeight;
              return body.scrollTop;
            });
          expect(scrollTop).toBeGreaterThan(0);
          expect((await header.boundingBox())!.y).toBeCloseTo(headerTop);

          const url = issueUrl(205);
          await context.route(url, (route) =>
            route.fulfill({ body: 'Sub-issue' }),
          );
          const [popup] = await Promise.all([
            page.waitForEvent('popup'),
            last.tap(),
          ]);
          await expect(popup).toHaveURL(url);
        });
      });
    }
  }

  test('몬스터: PR별로 기록을 열고 근거와 실행 링크를 중복 표시하지 않는다', async ({
    page,
  }) => {
    const github = await mockGitHub(page);
    await seedSettings(page, [alpha]);
    const report = structuredClone(alphaReport);
    const issue = report.quests.find((item) => item.number === 1)!;
    const failedIssue = report.quests.find((item) => item.number === 2)!;
    const repoUrl = `https://github.com/${alpha}`;
    const comment = {
      title: '개입 근거 댓글',
      body: 'PR #12에서 확인한 변경 사항입니다.',
      url: `${repoUrl}/pull/12#issuecomment-120`,
    };
    issue.stage = 'attention';
    issue.evidence = { title: comment.title, url: comment.url };
    issue.adventurers = [
      { agent: 'codex', roles: ['develop'], active: 'develop' },
      { agent: 'claude', roles: ['review'] },
    ];
    issue.pulls = [
      { ...issue.pulls[0]!, activities: { comments: 1 } },
      {
        number: 12,
        title: '후속 변경',
        url: `${repoUrl}/pull/12`,
        activities: { comments: 1 },
      },
    ];
    issue.runs = [];

    const failedRun = {
      title: '실패한 CI · 전체 실행 이름이 좁은 화면에서 말줄임되는 긴 작업',
      url: `${repoUrl}/actions/runs/201`,
      status: 'failure',
      startedAt: '2026-01-15T01:00:00Z',
    };
    const previousRun = {
      title: '이전 CI',
      url: `${repoUrl}/actions/runs/200`,
      status: 'success',
    };
    failedIssue.evidence = failedRun;
    failedIssue.runs = [
      failedRun,
      previousRun,
      ...[
        'queued',
        'in_progress',
        'cancelled',
        'skipped',
        'future_status',
        'action_required',
        'stale',
        'success',
      ].map((status, index) => ({
        title: `실행 ${index + 1}`,
        url: `${repoUrl}/actions/runs/${199 - index}`,
        status,
      })),
    ];

    const sourceQueries: Record<string, string>[] = [];
    await page.route('**/api/github?**', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.has('branches')) {
        await route.fulfill({ json: report });
      } else if (
        params.get('activity') === 'comments' &&
        params.get('number') === '12'
      ) {
        sourceQueries.push(Object.fromEntries(params));
        await route.fulfill({ json: { entries: [comment] } });
      } else {
        await route.fallback();
      }
    });
    await page.goto('/');
    await settled(page);

    await page.getByRole('button', { name: /^이슈 #1 / }).click();
    const dialog = page.getByRole('dialog', { name: '이슈 #1' });
    await expect(dialog.getByRole('img', { name: '개입 필요' })).toHaveCount(0);
    const rpgStatus = /모험가 전투|모험가 검토|출정 준비|재전투/;
    await expect(dialog.getByText(rpgStatus)).toHaveCount(0);
    await expect(dialog.getByTitle(rpgStatus)).toHaveCount(0);
    await expect(dialog.getByRole('img', { name: rpgStatus })).toHaveCount(0);
    for (const name of ['Codex', 'Claude']) {
      const adventurer = dialog.getByRole('img', { name, exact: true });
      await expect(adventurer).toHaveCount(0);
    }

    const evidence = dialog.locator(`a[href="${comment.url}"]`);
    await expect(evidence).toBeVisible();
    await expect(
      dialog.getByText('GitHub Actions', { exact: true }),
    ).toHaveCount(0);
    await dialog.getByRole('button', { name: 'PR 댓글 2개' }).click();
    await expect(
      dialog.getByText('PR #11 · 댓글', { exact: true }),
    ).toBeVisible();
    const secondSource = dialog.getByText('PR #12 · 댓글', { exact: true });
    await expect(secondSource).toBeVisible();
    expect(github.count('activity')).toBe(0);
    expect(sourceQueries).toEqual([]);

    await secondSource.click();
    const body = dialog.getByText(comment.body, { exact: true });
    await expect(body).toBeVisible();
    await expect(dialog.getByText('위에 표시된 근거 기록')).toBeVisible();
    await expect(evidence).toHaveCount(1);
    await secondSource.click();
    await expect(body).toBeHidden();
    await secondSource.click();
    await expect(body).toBeVisible();
    expect(github.count('activity')).toBe(0);
    expect(sourceQueries).toEqual([
      { repo: alpha, activity: 'comments', number: '12', page: '1' },
    ]);
    await dialog.getByRole('button', { name: '닫기' }).click();
    await expect(dialog).toBeHidden();

    await page.setViewportSize({ width: 320, height: 640 });
    await page.getByRole('button', { name: /^이슈 #2 / }).click();
    const failed = page.getByRole('dialog', { name: '이슈 #2' });
    await expect(failed.getByText('품질 시험이 실패했습니다.')).toBeVisible();
    const actions = failed.getByRole('region', { name: 'GitHub Actions' });
    const list = actions.getByRole('list', {
      name: 'GitHub Actions 실행 목록',
    });
    const rows = list.getByRole('listitem');
    const failedLink = failed.locator(`a[href="${failedRun.url}"]`);
    const previousLink = list.getByRole('link', { name: previousRun.title });
    await expect(actions.locator('summary, button')).toHaveCount(0);
    await expect(list).toBeVisible();
    await expect(rows).toHaveCount(10);
    await expect(failedLink).toBeVisible();
    await expect(failedLink).toHaveCount(1);
    await expect(failedLink).toHaveAccessibleName(failedRun.title);
    await expect(failedLink).toHaveAttribute('title', failedRun.title);
    const runName = failedLink.locator('span');
    await expect(runName).toHaveCSS('text-overflow', 'ellipsis');
    expect(
      await runName.evaluate((node) => node.scrollWidth > node.clientWidth),
    ).toBe(true);
    const failedRow = rows.filter({ hasText: failedRun.title });
    await expect(failedRow.getByText('근거', { exact: true })).toBeVisible();
    await expect(previousLink).toBeVisible();
    await expect(previousLink).toHaveAttribute('href', previousRun.url);
    await expect(rows.nth(1).getByText('—', { exact: true })).toBeVisible();
    const startedAt = failedRow.locator('time');
    await expectWorkflowRunTime(startedAt, failedRun.startedAt);
    const badges = list.locator('.workflow-run-status');
    await expect(badges).toHaveText([
      'failure',
      'success',
      'queued',
      'in_progress',
      'cancelled',
      'skipped',
      'future_status',
      'action_required',
      'stale',
      'success',
    ]);
    const badgeColors = [
      ['rgb(80, 38, 53)', 'rgb(255, 206, 215)'],
      ['rgb(26, 64, 43)', 'rgb(192, 241, 210)'],
      ['rgb(75, 56, 18)', 'rgb(255, 226, 160)'],
      ['rgb(23, 57, 84)', 'rgb(197, 231, 255)'],
      ['rgb(66, 52, 81)', 'rgb(234, 216, 255)'],
      ['rgb(45, 59, 66)', 'rgb(216, 228, 233)'],
      ['rgb(54, 50, 65)', 'rgb(236, 230, 244)'],
      ['rgb(75, 56, 18)', 'rgb(255, 226, 160)'],
      ['rgb(80, 38, 53)', 'rgb(255, 206, 215)'],
    ];
    for (const [index, [background, foreground]] of badgeColors.entries()) {
      await expect(badges.nth(index)).toHaveCSS('background-color', background);
      await expect(badges.nth(index)).toHaveCSS('color', foreground);
    }
    await expectWorkflowRunRows(rows);

    await expect(startedAt).toBeInViewport({ ratio: 1 });
    await expect(
      failedRow.getByText('failure', { exact: true }),
    ).toBeInViewport({ ratio: 1 });
    expect(await list.evaluate((node) => node.scrollWidth)).toBe(
      await list.evaluate((node) => node.clientWidth),
    );
    const lastRow = rows.last();
    const lastLink = lastRow.getByRole('link', { name: '실행 8', exact: true });
    await expect(lastLink).not.toBeInViewport();
    await list.hover();
    await page.mouse.wheel(0, 800);
    await expect
      .poll(() => list.evaluate((node) => node.scrollTop))
      .toBeGreaterThan(0);
    await expect(lastLink).toBeInViewport({ ratio: 1 });
    await expect(lastRow.getByText('—', { exact: true })).toBeInViewport({
      ratio: 1,
    });
    await expect(lastRow.getByText('success', { exact: true })).toBeInViewport({
      ratio: 1,
    });
    await expect(lastLink).toHaveAttribute(
      'href',
      `${repoUrl}/actions/runs/192`,
    );
  });

  for (const status of ['reviewing', 'recovering']) {
    test(`몬스터: 자동화 단계 ${status}와 실행 상태를 각각 표시한다`, async ({
      page,
    }) => {
      await mockGitHub(page);
      await seedSettings(page, [alpha]);
      const report = structuredClone(alphaReport);
      const issue = report.quests.find((item) => item.number === 1)!;
      const repoUrl = `https://github.com/${alpha}`;
      issue.automationStatus = {
        title: 'GitHub Actions 상태 기록',
        url: `${repoUrl}/issues/1#issuecomment-120`,
        status,
      };
      issue.evidence = issue.automationStatus;
      issue.runs = [
        {
          title: 'CI',
          url: `${repoUrl}/actions/runs/201`,
          status: 'success',
        },
      ];
      issue.activity = { ...issue.activity!, issueComments: 0 };
      await page.route('**/api/github?**', async (route) => {
        if (new URL(route.request().url()).searchParams.has('branches')) {
          await route.fulfill({ json: report });
        } else {
          await route.fallback();
        }
      });
      await page.goto('/');
      await settled(page);
      await page.getByRole('button', { name: /^이슈 #1 / }).click();

      const dialog = page.getByRole('dialog', { name: '이슈 #1' });
      const stage = dialog.locator('.dialog-heading').getByRole('link', {
        name: `GitHub Actions 상태 기록 · ${status}`,
      });
      await expect(stage).toHaveAttribute('href', issue.automationStatus.url);
      await expect(stage).toHaveClass('workflow-run-status');
      await expect(stage).toHaveText(status);
      await expect(
        dialog.locator('.dialog-body').getByRole('link', {
          name: /GitHub Actions 상태 기록/,
        }),
      ).toHaveCount(0);
      await expect(stage).toHaveCSS('background-color', 'rgb(23, 57, 84)');
      await expect(stage).toHaveCSS('color', 'rgb(197, 231, 255)');
      const runStatus = dialog
        .getByRole('region', { name: 'GitHub Actions' })
        .locator('.workflow-run-status');
      await expect(runStatus).toHaveText('success');
      await expect(runStatus).toHaveCSS('background-color', 'rgb(26, 64, 43)');

      const counter = dialog.getByRole('img', { name: '이슈 댓글 0개' });
      const headingColor = await dialog
        .locator('.dialog-heading')
        .evaluate((node) => getComputedStyle(node).color);
      await expect(counter).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(counter).toHaveCSS('color', headingColor);
      await expect(counter.locator('svg')).toHaveCSS('stroke', headingColor);
    });
  }

  test('몬스터: 실패한 이슈는 사유를 보여 주고, 없는 집계는 이슈로 조회한다', async ({
    page,
  }) => {
    const github = await openWorld(page);
    await page.getByRole('button', { name: /^이슈 #2 / }).click();
    const dialog = page.getByRole('dialog', { name: '이슈 #2' });

    await expect(dialog.getByText('품질 시험이 실패했습니다.')).toBeVisible();
    await expect(dialog.locator('[data-automation-status]')).toHaveCount(0);
    await expect(dialog.getByRole('img', { name: '실행 실패' })).toHaveCount(0);
    // 이슈 집계(댓글 6개)가 활동량에 반영됩니다. PR 집계 값(5)이면 실패합니다.
    await expect(
      dialog
        .getByRole('group', { name: '이슈 활동' })
        .locator('.activity-counter'),
    ).toHaveText(['0', '6', '0', '0']);
    expect(github.queries('summary')).toEqual([
      { repo: alpha, summary: 'issue', number: '2', counts: 'comments' },
    ]);
  });

  test('몬스터: 연결 PR의 고유 커밋을 동시 요청 한도 안에서 집계한다', async ({
    page,
  }) => {
    const github = await mockGitHub(page);
    await seedSettings(page, [alpha]);
    await page.addInitScript(() => {
      const fetch = window.fetch;
      let started = 0;
      window.fetch = (input, options) => {
        if (String(input).includes('summary=')) {
          document.documentElement.dataset.summaryRequests = String(++started);
        }
        return fetch(input, options);
      };
    });

    const report = structuredClone(alphaReport);
    const issue = report.quests.find(({ number }) => number === 2)!;
    issue.activity = { pullComments: 0, reviews: 1 };
    const forges = report.forges;
    if (!forges || forges.length < 3) {
      throw new Error('alphaReport에 PR 픽스처가 3개 이상 필요합니다.');
    }
    issue.pulls = forges
      .slice(0, 3)
      .map(({ number, title, url }) => ({ number, title, url }));
    const replies: Record<string, object> = {
      '2': { comments: 0 },
      '11': { commits: 2, shas: ['a', 'b'] },
      '12': { commits: 3, shas: ['b', 'c'] },
      '13': { commits: 1, shas: ['d'] },
    };
    const queries = [
      { repo: alpha, summary: 'issue', number: '2', counts: 'comments' },
      ...issue.pulls.map(({ number }) => ({
        repo: alpha,
        summary: 'pull',
        number: String(number),
        counts: 'shas',
      })),
    ];
    const calls: Record<string, string>[] = [];
    const sortedCalls = () =>
      [...calls].sort((a, b) => Number(a.number) - Number(b.number));
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/github?**', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.has('branches') && params.get('repo') === alpha) {
        return route.fulfill({ json: report });
      }
      if (!params.has('summary')) return route.fallback();
      calls.push(Object.fromEntries(params));
      await held;
      await route.fulfill({
        json: {
          ...replies[params.get('number') ?? ''],
          people: [],
          complete: false,
        },
      });
    });
    await page.goto('/');
    await settled(page);
    const counters = page
      .getByRole('dialog', { name: '이슈 #2' })
      .getByRole('group', { name: '이슈 활동' });
    try {
      await page.getByRole('button', { name: /^이슈 #2 / }).click();
      await expect.poll(sortedCalls).toEqual(queries.slice(0, 3));
      await expect(page.locator('html')).toHaveAttribute(
        'data-summary-requests',
        '3',
      );
      await expect(
        counters.getByRole('button', { name: '이슈 댓글 미확인' }),
      ).toHaveText('—');
    } finally {
      release();
    }
    await expect(
      counters.getByRole('button', { name: '고유 커밋 4개 이상' }),
    ).toHaveText('4+');
    await expect(counters.locator('.activity-counter')).toHaveText([
      '4+',
      '0',
      '0',
      '1',
    ]);
    expect(sortedCalls()).toEqual(queries);
    expect(github.count('activity')).toBe(0);
  });

  test('몬스터: 별도 성공은 실패 표시를 지우지 않고 재개 기록은 지운다', async ({
    page,
  }) => {
    const at = '2026-11-22T01:00:00Z';
    const issueUrl = `https://github.com/${alpha}/issues/78`;
    const title = '개발 자동화 상태 확인';
    const reason = 'Codex reached the output token limit.';
    const run = (id: number, overrides: Partial<Run> = {}): Run => ({
      id,
      run_attempt: 1,
      path: '.github/workflows/ai-development.yml',
      name: 'AI development',
      display_title: 'AI development for Issue #78',
      status: 'completed',
      conclusion: 'failure',
      html_url: `https://github.com/${alpha}/actions/runs/${id}`,
      head_sha: 'a'.repeat(40),
      head_branch: 'dev',
      event: 'issues',
      created_at: at,
      updated_at: at,
      run_started_at: at,
      pull_requests: [],
      ...overrides,
    });
    const failed = run(45528330850);
    const successful = run(45528331272, {
      conclusion: 'success',
      run_started_at: '2026-11-22T01:01:00Z',
    });
    const retry = run(successful.id + 1, {
      status: 'in_progress',
      conclusion: null,
      run_started_at: '2026-11-22T01:02:00Z',
    });
    const checkpoint = (
      id: number,
      state: Record<string, unknown>,
    ): Comment => ({
      body: `<!-- alpha-ai-state:${Buffer.from(
        JSON.stringify({
          common: {
            version: 1,
            issue: 78,
            attempt: 1,
            updatedAt: at,
            developer: 'codex',
            ...state,
          },
        }),
      ).toString('base64')} -->`,
      user: { login: 'github-actions[bot]' },
      issue_url: `https://api.github.com/repos/${alpha}/issues/78`,
      html_url: `${issueUrl}#issuecomment-${id}`,
      updated_at: at,
    });
    const failure = checkpoint(1, {
      status: 'failed',
      runId: failed.id,
      reasonCode: 'execution_failed',
      reason,
    });
    const recovery = checkpoint(2, {
      status: 'developing',
      phase: 'development',
      runId: retry.id,
    });
    const needsHuman = checkpoint(3, {
      status: 'needs_human',
      runId: failed.id,
      reasonCode: 'human_check',
    });
    let current = failure;
    await mockGitHub(page);
    await seedSettings(page, [alpha]);
    await page.route('**/api/github?**', async (route) => {
      if (!new URL(route.request().url()).searchParams.has('branches')) {
        await route.fallback();
        return;
      }
      const quests = makeQuests(
        repositoryRegion(alpha),
        [{ number: 78, state: 'open', title, html_url: issueUrl, labels: [] }],
        [],
        current === recovery
          ? [retry, successful, failed]
          : [successful, failed],
        current === recovery ? [recovery, failure] : [current],
        new Map(),
        [],
      );
      await route.fulfill({ json: { ...alphaReport, quests } });
    });
    await page.goto('/');
    await settled(page);

    const marker = page.getByRole('button', { name: /^이슈 #78 / });
    await expect(marker).toBeVisible();
    await expect(marker).toHaveAccessibleName(/실행 실패/);
    await expect(marker).toHaveAttribute('title', /사람 확인 필요/);
    await expect(marker.locator('.monster-recovery')).toHaveAttribute(
      'data-status',
      'stopped',
    );
    await marker.click();
    const dialog = page.getByRole('dialog', { name: '이슈 #78' });
    await expect(dialog.getByRole('img', { name: '실행 실패' })).toHaveCount(0);
    await expect(dialog.getByText(reason)).toBeVisible();
    const party = dialog.getByRole('region', { name: '파티' });
    await expect(
      party.getByText('— GitHub Actions', { exact: true }),
    ).toBeVisible();
    const actions = dialog.getByRole('region', { name: 'GitHub Actions' });
    await expect(actions.locator('.workflow-run-status')).toHaveText([
      'success',
      'failure',
    ]);
    const failureRow = actions.getByRole('listitem').filter({
      has: page.getByText('failure', { exact: true }),
    });
    await expect(failureRow.getByText('근거', { exact: true })).toBeVisible();
    const heading = dialog.locator('.dialog-heading');
    const failureBadge = heading.getByRole('link', {
      name: 'GitHub Actions 상태 기록 · failed',
    });
    await expect(failureBadge).toHaveText('failed');
    await expect(failureBadge).toHaveAttribute('href', failure.html_url);
    await dialog.getByRole('button', { name: '닫기' }).click();
    await expect(dialog).toBeHidden();

    current = recovery;
    await page.getByRole('button', { name: '새로 고침' }).click();
    await settled(page);
    await expect(marker).toHaveAccessibleName(/개발 중/);
    await expect(marker).not.toHaveAccessibleName(/실행 실패/);
    await expect(marker.locator('.monster-recovery')).toHaveCount(0);
    await marker.click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('img', { name: '실행 실패' })).toHaveCount(0);
    await expect(dialog.getByText(reason)).toHaveCount(0);
    const recoveryBadge = heading.getByRole('link', {
      name: 'GitHub Actions 상태 기록 · developing',
    });
    await expect(recoveryBadge).toHaveAttribute('href', recovery.html_url);
    await expect(recoveryBadge).toHaveText('developing');
    await expect(actions.locator('.workflow-run-status')).toHaveText([
      'in_progress',
      'success',
      'failure',
    ]);
    await dialog.getByRole('button', { name: '닫기' }).click();

    current = needsHuman;
    await page.getByRole('button', { name: '새로 고침' }).click();
    await settled(page);
    await marker.click();
    const needsHumanBadge = heading.getByRole('link', {
      name: 'GitHub Actions 상태 기록 · needs_human',
    });
    await expect(needsHumanBadge).toHaveAttribute('href', needsHuman.html_url);
    await expect(needsHumanBadge).toHaveText('needs_human');
    const body = dialog.locator('.dialog-body');
    await expect(body.locator('.reason')).toHaveCount(0);
    await expect(
      body.getByText(/실행 기록에 구체적인 중단 사유가 없습니다/),
    ).toHaveCount(0);
    await expect(
      body.getByRole('link', { name: /GitHub Actions 상태 기록/ }),
    ).toHaveCount(0);
    await expect(actions.locator('.workflow-run-status')).toHaveText([
      'success',
      'failure',
    ]);
  });

  for (const mode of ['world', 'simple'] as const) {
    for (const width of [1280, 411, 320]) {
      test(`개발 광장: PR 카드 배치와 키보드 링크 (${mode}, ${width}px)`, async ({
        page,
      }, testInfo) => {
        await page.setViewportSize({ width, height: 720 });
        await mockGitHub(page);
        await seedSettings(page, [alpha], mode);
        const report = structuredClone(alphaReport);
        const current = report.forges!.find(({ number }) => number === 12)!;
        const merged = report.forges!.find(({ number }) => number === 9)!;
        current.title = `🐛 도로: ${'경로 겹침과 지도 시설을 검토합니다. '.repeat(6).trim()}`;
        merged.title = `♻️ 서버: ${'나'.repeat(120)}`;
        await page.route('**/api/github?**', (route) => {
          const params = new URL(route.request().url()).searchParams;
          if (params.get('repo') !== alpha || !params.has('branches')) {
            return route.fallback();
          }
          return route.fulfill({ json: report });
        });
        await page.goto('/');
        await settled(page);
        await expect(page.locator('[data-display-mode]')).toHaveAttribute(
          'data-display-mode',
          mode,
        );
        await page.getByRole('button', { name: /^개발 광장/ }).click();
        const plaza = page.getByRole('dialog', { name: '개발 광장' });
        const currentCard = plaza.getByRole('link', { name: /PR #12\b/ });
        const historyCard = plaza
          .getByRole('region', { name: '작업 이력' })
          .getByRole('link', { name: /PR #9\b/ });
        await expect(currentCard).toHaveAttribute('href', current.url);
        await expect(historyCard).toHaveAttribute('href', merged.url);
        await expect(currentCard.locator('strong')).toHaveText(current.title);
        await expect(historyCard.locator('strong')).toHaveText(merged.title);

        async function measure(row: Locator) {
          return row.evaluate((card) => {
            function box(node: Element) {
              const { top, left, right, bottom, width, height } =
                node.getBoundingClientRect();
              return {
                top,
                left,
                right,
                bottom,
                width,
                height,
                centerX: left + width / 2,
                centerY: top + height / 2,
              };
            }
            const identity = card.querySelector('.quest-row-identity')!;
            const title = card.querySelector('.quest-row-title')!;
            const text = title.querySelector('strong')!;
            return {
              card: box(card),
              identity: box(identity),
              glyph: box(identity.querySelector('[role="img"]')!),
              number: box(identity.querySelector('small')!),
              title: box(title),
              text: box(text),
              lineHeight: parseFloat(getComputedStyle(text).lineHeight),
              clientWidth: card.clientWidth,
              scrollWidth: card.scrollWidth,
            };
          });
        }

        const layouts = await Promise.all([
          measure(currentCard),
          measure(historyCard),
        ]);
        await testInfo.attach(`PR 카드 배치 ${mode} ${width}px`, {
          body: JSON.stringify(layouts),
          contentType: 'application/json',
        });
        for (const layout of layouts) {
          expect(layout.identity.right).toBeLessThan(layout.title.left);
          expect(layout.title.right).toBeLessThan(layout.card.right);
          expect(layout.glyph.bottom).toBeLessThan(layout.number.top);
          expect(layout.glyph.centerX).toBeCloseTo(layout.number.centerX, 0);
          expect(layout.identity.centerY).toBeCloseTo(layout.card.centerY, 0);
          expect(layout.title.centerY).toBeCloseTo(layout.card.centerY, 0);
          expect(layout.text.height).toBeGreaterThan(layout.lineHeight);
          expect(layout.scrollWidth).toBe(layout.clientWidth);
        }
        expect(layouts[0].identity.width).toBe(layouts[1].identity.width);

        await page
          .context()
          .route(current.url, (route) =>
            route.fulfill({ body: 'GitHub PR #12' }),
          );
        await plaza.getByRole('link', { name: /PR #11\b/ }).focus();
        await page.keyboard.press('Tab');
        await expect(currentCard).toBeFocused();
        await expect(currentCard).toHaveCSS('outline-style', 'solid');
        await expect(currentCard).toHaveCSS('outline-width', '2px');
        const [popup] = await Promise.all([
          page.waitForEvent('popup'),
          page.keyboard.press('Enter'),
        ]);
        await popup.waitForURL(current.url);
        await popup.close();
        await expect(plaza).toBeVisible();

        await plaza.getByRole('button', { name: '닫기' }).click();
        await page
          .locator('.facility-marker')
          .filter({ hasText: 'PR #12' })
          .click();
        const detail = page.getByRole('dialog', { name: 'PR #12' });
        await expect(detail.getByRole('heading', { level: 3 })).toHaveText(
          current.title,
        );
      });
    }
  }

  test('개발 광장: 작업 중인 시설과 작업 이력을 나눠 보여 준다', async ({
    page,
  }) => {
    await openWorld(page);
    await page.getByRole('button', { name: '개발 광장 · dev' }).click();
    const dialog = page.getByRole('dialog', { name: '개발 광장' });

    const current = dialog.locator('.quest-tree').first();
    await expect(current.locator('.quest-row small')).toHaveText([
      'PR #11',
      'PR #12',
      'PR #13',
    ]);
    await expect(
      current
        .getByRole('link', { name: /PR #12\b/ })
        .locator('.quest-row-title .badge.failed'),
    ).toBeVisible();

    const history = dialog.getByRole('region', { name: '작업 이력' });
    await expect(
      history.getByRole('heading', { name: '작업 이력', exact: true }),
    ).toBeVisible();
    // 이력은 끝난 시각이 최근인 순서입니다.
    await expect(history.getByRole('link', { name: /PR #9\b/ })).toBeVisible();
    await expect(history.locator('.quest-row small')).toHaveText([
      'PR #9',
      'PR #8',
    ]);

    await expect(
      history
        .getByRole('link', { name: /PR #8\b/ })
        .locator('.quest-row-title .badge'),
    ).toHaveText('작업 취소');
    await expect(
      history.getByRole('link', { name: 'GitHub에서 종료된 PR 보기' }),
    ).toHaveAttribute(
      'href',
      `https://github.com/${alpha}/pulls?q=is%3Apr+is%3Aclosed`,
    );

    const card = current.getByRole('link', { name: /PR #13\b/ });
    const url = `https://github.com/${alpha}/pull/13`;
    await expect(card).toHaveAttribute('href', url);
    await expect(card.locator('svg.lucide-chevron-right')).toHaveCount(0);
    await page
      .context()
      .route(url, (route) => route.fulfill({ body: 'GitHub PR #13' }));
    for (const area of [
      card.getByRole('img'),
      card.locator('small'),
      card.locator('strong'),
    ]) {
      const [popup] = await Promise.all([
        page.waitForEvent('popup'),
        area.click(),
      ]);
      await popup.waitForURL(url);
      await popup.close();
    }
    await expect(dialog).toBeVisible();
  });

  test('좁은 광장에서 긴 작업 이력 끝까지 스크롤할 수 있다', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await mockGitHub(page);
    await seedSettings(page, [alpha]);
    const report = structuredClone(alphaReport);
    const facility = report.forges!.find((pull) => pull.merged)!;
    report.forges = Array.from({ length: 20 }, (_, index) => ({
      ...facility,
      number: 100 + index,
      url: `https://github.com/${alpha}/pull/${100 + index}`,
    }));
    await page.route('**/api/github?**', async (route) => {
      if (new URL(route.request().url()).searchParams.has('branches'))
        await route.fulfill({ json: report });
      else await route.fallback();
    });
    await page.goto('/');
    await settled(page);
    await page.getByRole('button', { name: '개발 광장 · dev' }).click();
    const dialog = page.getByRole('dialog', { name: '개발 광장' });
    await expect(dialog.getByText('조회된 PR이 없습니다.')).toBeVisible();
    const list = dialog
      .getByRole('region', { name: '작업 이력' })
      .getByRole('list');
    const last = list.getByRole('link').last();
    const url = `https://github.com/${alpha}/pull/119`;
    await expect(last).toHaveAttribute('href', url);
    await last.scrollIntoViewIfNeeded();
    await expect
      .poll(() => list.evaluate((el) => el.scrollTop))
      .toBeGreaterThan(0);
    await expect(last).toBeInViewport();
    await page
      .context()
      .route(url, (route) => route.fulfill({ body: 'GitHub PR #119' }));
    const [popup] = await Promise.all([
      page.waitForEvent('popup'),
      last.click(),
    ]);
    await popup.waitForURL(url);
    await popup.close();
    await expect(dialog).toBeVisible();
  });

  test('왕궁: 저장소 제목 링크에 키보드로 접근할 수 있다', async ({ page }) => {
    await openWorld(page);
    await page.getByTitle('왕궁 · main').click();
    const dialog = page.getByRole('dialog', { name: alpha });
    const heading = dialog.getByRole('heading', { name: alpha, exact: true });
    const link = heading.getByRole('link', { name: alpha, exact: true });
    const remove = dialog.getByRole('button', { name: '월드맵에서 제거' });
    const close = dialog.getByRole('button', { name: '닫기' });

    await expect(link).toHaveAttribute('href', `https://github.com/${alpha}`);
    await expect(heading.locator('svg')).toHaveCount(0);
    await expect(
      dialog.getByLabel('저장소로 이동', { exact: true }),
    ).toHaveCount(0);
    await expect(remove).toBeVisible();
    await expect(close).toBeVisible();

    const sleep = dialog.getByRole('button', { name: '왕국 잠들기' });
    await expect(link).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(sleep).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(remove).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
  });

  for (const width of [1280, 390, 320]) {
    for (const count of [2, 12]) {
      test(`왕궁: 배포 기록 ${count}개의 열 간격과 한 줄 표시 (${width}px)`, async ({
        page,
      }, testInfo) => {
        await page.setViewportSize({ width, height: 720 });
        const longTag = 'prod-0123456789abcdef0123456789abcdef01234567';
        const report = structuredClone(alphaReport);
        report.tags = report.tags!.slice(0, count);
        report.tags[1].name = longTag;
        await mockGitHub(page);
        await page.route('**/api/github?**', async (route) => {
          const params = new URL(route.request().url()).searchParams;
          if (
            params.get('repo') !== alpha ||
            ['summary', 'activity', 'heritage', 'repository', 'owner'].some(
              (key) => params.has(key),
            )
          )
            return route.fallback();
          await route.fulfill({ json: report });
        });
        await seedSettings(page, [alpha], 'world');
        await page.goto('/');
        await settled(page);
        await page.getByTitle('왕궁 · main').click();
        const dialog = page.getByRole('dialog', { name: alpha });
        const rows = dialog.locator('.release-row');

        await expect(
          dialog.getByRole('heading', { name: '배포 기록 (KST)', exact: true }),
        ).toBeVisible();
        await expect(rows).toHaveCount(Math.min(count, 10));
        // 릴리스와 같은 이름의 태그는 한 줄로 합치고, 시각은 KST로 적습니다.
        const releaseRow = rows.first();
        await expect(releaseRow.locator('.release-name')).toHaveText('v1.3.0');
        await expect(releaseRow.locator('.badge')).toHaveText('릴리스');
        await expect(releaseRow.locator('time')).toHaveText(/11\. 22\. 10:00/);
        await expect(releaseRow).toHaveAttribute(
          'href',
          report.releases[0].url,
        );
        const tagRow = rows.nth(1);
        const longName = tagRow.locator('.release-name');
        await expect(longName).toHaveText(longTag);
        await expect(tagRow).toHaveAttribute('title', `${longTag} · 태그`);
        await expect(tagRow).toHaveAttribute(
          'href',
          `https://github.com/${alpha}/tree/${longTag}`,
        );
        await expect(tagRow.locator('.badge')).toHaveText('태그 · 커밋');
        await expect(tagRow.locator('time')).toHaveText(/11\. 20\. 11:30/);
        await expect(longName).toHaveCSS('white-space', 'nowrap');
        await expect(longName).toHaveCSS('text-overflow', 'ellipsis');
        await expect(longName).toHaveCSS('overflow-x', 'hidden');

        const measure = () =>
          dialog.evaluate(async (node) => {
            await document.fonts.ready;
            const box = (element: Element) => {
              const { left, right, height } = element.getBoundingClientRect();
              return {
                left,
                right,
                height,
                lineHeight: parseFloat(getComputedStyle(element).lineHeight),
                width: element.clientWidth,
                scrollWidth: element.scrollWidth,
              };
            };
            const list = node.querySelector('.release-history')!;
            return {
              dialog: box(node),
              body: box(node.querySelector('.dialog-body')!),
              list: box(list),
              rows: Array.from(
                list.querySelectorAll('.release-row'),
                (row) => ({
                  row: box(row),
                  date: box(row.querySelector('time')!),
                  badge: box(row.querySelector('.badge')!),
                  name: box(row.querySelector('.release-name')!),
                }),
              ),
            };
          });

        const measurements = [await measure()];
        if (count > 10) {
          await dialog.getByRole('button', { name: '더 보기 (10/12)' }).click();
          await expect(rows).toHaveCount(count);
          measurements.push(await measure());
        }
        await expect(
          dialog.getByRole('button', { name: /더 보기/ }),
        ).toBeHidden();

        await testInfo.attach('배포 기록 요소 경계와 가로 넘침', {
          body: JSON.stringify({ viewport: page.viewportSize(), measurements }),
          contentType: 'application/json',
        });
        for (const layout of measurements) {
          for (const box of [layout.dialog, layout.body, layout.list]) {
            expect(box.scrollWidth).toBeLessThanOrEqual(box.width);
          }
          for (const [
            index,
            { row, date, badge, name },
          ] of layout.rows.entries()) {
            expect(row.scrollWidth).toBeLessThanOrEqual(row.width);
            expect(row.left).toBeCloseTo(layout.list.left, 0);
            expect(row.right).toBeCloseTo(layout.list.right, 0);
            expect(date.left - row.left).toBeCloseTo(6, 0);
            expect(row.right - name.right).toBeCloseTo(6, 0);
            expect(badge.left - date.right).toBeCloseTo(8, 0);
            // 짧은 배지 뒤에는 공유 열의 남는 너비만큼 간격이 더 생깁니다.
            expect(name.left - badge.right).toBeGreaterThanOrEqual(7.5);
            expect(badge.left).toBeCloseTo(layout.rows[0].badge.left, 0);
            expect(name.left).toBeCloseTo(layout.rows[0].name.left, 0);
            expect(date.height).toBeCloseTo(date.lineHeight, 0);
            expect(name.height).toBeCloseTo(name.lineHeight, 0);
            for (const box of [date, badge]) {
              expect(box.width).toBeGreaterThan(0);
              expect(box.scrollWidth).toBeLessThanOrEqual(box.width);
            }
            expect(name.width).toBeGreaterThan(0);
            // At 320px, even short names may truncate with wider system fonts.
            if (index === 1) {
              expect(name.left - badge.right).toBeCloseTo(8, 0);
              if (width < 1280)
                expect(name.scrollWidth).toBeGreaterThan(name.width);
            } else if (width > 320) {
              expect(name.scrollWidth).toBeLessThanOrEqual(name.width);
            }
          }
        }

        const times = await rows
          .locator('time')
          .evaluateAll((nodes) =>
            nodes.map((node) => node.getAttribute('datetime')),
          );
        expect(times).toHaveLength(count);
        expect(times).toEqual([...times].sort().reverse());
      });
    }
  }

  test('유산: 누적 합계와 집계 기준을 보여 준다', async ({ page }) => {
    await openWorld(page);
    await page.getByRole('button', { name: '완공 기념비' }).click();
    const dialog = page.getByRole('dialog', { name: '완공 기념비' });

    await expect(dialog.getByText('머지된 PR')).toBeVisible();
    await expect(dialog.locator('dd')).toHaveText('1,234');
    await expect(dialog.getByText(/GitHub 검색 인덱스 기준/)).toBeVisible();
  });

  test('브랜치 도로: 그 브랜치의 PR을 보여 준다', async ({ page }) => {
    await openWorld(page);
    await page.getByRole('button', { name: '브랜치 feature/facility' }).click();
    const dialog = page.getByRole('dialog', { name: 'feature/facility' });

    await expect(
      dialog.getByText('feature/facility', { exact: true }),
    ).toHaveCount(1);
    await expect(dialog.getByText('관측된 PR 대상 · dev')).toBeVisible();
    const link = dialog.getByRole('link', { name: /PR #11 · dev/ });
    await expect(link).toContainText('열림');
    await expect(link).toHaveAttribute(
      'href',
      `https://github.com/${alpha}/pull/11`,
    );
  });
});

test('프리뷰 승인 대기는 이슈와 PR에 돋보기와 프리뷰 링크를 표시한다', async ({
  page,
}) => {
  await mockGitHub(page);
  await seedSettings(page, [alpha]);
  const report = structuredClone(alphaReport);
  const issue = report.quests.find(({ number }) => number === 1)!;
  const pull = (report.forges ?? report.pullQuests)!.find(
    ({ number }) => number === 11,
  )!;
  const previewUrl = 'https://alpha-preview.vercel.app';
  issue.stage = 'idle';
  issue.issueRecoveryBadge = {
    kind: 'preview',
    previewUrl,
    stageLabel: '프리뷰 승인 대기',
  };
  pull.stage = 'idle';
  pull.recoveryBadge = { kind: 'preview', previewUrl };

  await page.route('**/api/github?**', async (route) => {
    if (new URL(route.request().url()).searchParams.has('branches')) {
      await route.fulfill({ json: report });
    } else {
      await route.fallback();
    }
  });
  await page.goto('/');
  await settled(page);

  for (const [marker, label] of [
    [/^이슈 #1 /, '프리뷰 승인 대기'],
    [/PR #11/, '프리뷰 승인 대기'],
  ] as const) {
    const button = page.getByRole('button', { name: marker }).first();
    const badge = button.locator('svg[data-status="preview"]');
    await expect(badge).toBeVisible();
    await expect(badge).toHaveClass(/lucide-search/);
    await expect(badge).toHaveAttribute('data-glyph', 'preview');
    await expect(button).toHaveAttribute('title', new RegExp(label));
    await expect(button).toHaveAccessibleName(new RegExp(label));
    await button.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText(label, { exact: true })).toBeVisible();
    await expect(
      dialog.getByRole('link', { name: '프리뷰 열기' }),
    ).toHaveAttribute('href', previewUrl);
    await page.keyboard.press('Escape');
  }
});
