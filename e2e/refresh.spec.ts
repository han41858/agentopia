import type { Locator } from '@playwright/test';
import type { Report } from '../server/model.ts';
import {
  added,
  alpha,
  alphaReport,
  empty,
  emptyReport,
  noPlaza,
} from './fixtures.ts';
import { mockGitHub, openWorld, seedSettings, settled } from './github.ts';
import type { Call } from './github.ts';
import { expect, test } from './test.ts';

const summary = (calls: Call[]) =>
  calls.map((call) => `${call.kind} ${call.repo}`).sort();

type PoseWork = { documentReads: number; scopeReads: number; writes: string[] };

function installPoseProbe() {
  let documentReads = 0;
  let scopeReads = 0;
  const writes: string[] = [];
  const documentAnimations = document.getAnimations;
  const elementAnimations = Element.prototype.getAnimations;
  document.getAnimations = function () {
    documentReads++;
    return documentAnimations.call(this);
  };
  Element.prototype.getAnimations = function (options) {
    if (options?.subtree) scopeReads++;
    return elementAnimations.call(this, options);
  };

  const poseIn = (style: string | null) =>
    /(?:^|;)\s*--motion-pose:\s*([^;]+)/.exec(style ?? '')?.[1];
  const recordWrites = (records: MutationRecord[]) => {
    const next = new Map<Element, string | undefined>();
    for (const { target, oldValue } of records.reverse()) {
      if (!(target instanceof Element)) continue;
      const prior = poseIn(oldValue);
      const after = next.has(target)
        ? next.get(target)
        : poseIn(target.getAttribute('style'));
      next.set(target, prior);
      if (prior === after) continue;
      writes.push(
        target.matches('.kingdom-region') ? 'kingdom' : target.localName,
      );
    }
  };
  const observer = new MutationObserver(recordWrites);
  observer.observe(document, {
    subtree: true,
    attributes: true,
    attributeFilter: ['style'],
    attributeOldValue: true,
  });
  Object.assign(window, {
    takePoseWork(): PoseWork {
      recordWrites(observer.takeRecords());
      const result = { documentReads, scopeReads, writes: writes.splice(0) };
      documentReads = 0;
      scopeReads = 0;
      return result;
    },
  });
}

function takePoseWork(): PoseWork {
  const read: (() => PoseWork) | undefined = Reflect.get(
    window,
    'takePoseWork',
  );
  if (!read) throw new Error('자세 계측기가 설치되지 않았습니다.');
  return read();
}

const noPoseWork = { documentReads: 0, scopeReads: 0, writes: [] };

for (const mode of ['world', 'simple'] as const) {
  test(`왕국 반복 애니메이션과 관찰 대상의 수명을 관리한다 (${mode})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.addInitScript(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: 'visible',
      });
      const targets = new Map<IntersectionObserver, Set<Element>>();
      const listeners = new Set<EventListenerOrEventListenerObject>();
      const count = () => {
        const root = document.documentElement;
        if (!root) return;
        root.dataset.observedKingdoms = String(
          [...targets.values()].reduce((sum, items) => sum + items.size, 0),
        );
        root.dataset.visibilityListeners = String(listeners.size);
      };
      const observer = IntersectionObserver.prototype;
      const { observe, unobserve, disconnect } = observer;
      observer.observe = function (target) {
        observe.call(this, target);
        if (!target.classList.contains('kingdom-region')) return;
        const items = targets.get(this) ?? new Set<Element>();
        items.add(target);
        targets.set(this, items);
        count();
      };
      observer.unobserve = function (target) {
        unobserve.call(this, target);
        const items = targets.get(this);
        items?.delete(target);
        if (items?.size === 0) targets.delete(this);
        count();
      };
      observer.disconnect = function () {
        disconnect.call(this);
        targets.delete(this);
        count();
      };
      const events = EventTarget.prototype;
      const { addEventListener, removeEventListener } = events;
      events.addEventListener = function (type, listener, options) {
        addEventListener.call(this, type, listener, options);
        if (this === document && type === 'visibilitychange' && listener) {
          listeners.add(listener);
          count();
        }
      };
      events.removeEventListener = function (type, listener, options) {
        removeEventListener.call(this, type, listener, options);
        if (this === document && type === 'visibilitychange' && listener) {
          listeners.delete(listener);
          count();
        }
      };
    });
    let gate: Promise<void> | undefined;
    const github = await mockGitHub(page, {
      hold: ({ kind, repo }) =>
        kind === 'report' && repo === alpha ? gate : undefined,
    });
    const params = new URLSearchParams();
    params.append('repo', alpha);
    params.append('repo', empty);
    params.set('mode', mode);
    await page.goto(`/?${params}`);
    await settled(page);

    const regions = page.locator('.kingdom-region');
    expect(new URL(page.url()).searchParams.getAll('repo')).toEqual([
      alpha,
      empty,
    ]);
    await expect(regions).toHaveCount(2);

    // Use a clipped, nested scroller so a kingdom can be outside the map's
    // visible area even when the map itself is inside the window.
    await page.addStyleTag({
      content: `
        .map-viewport { height: 160px !important; overflow: auto !important; }
        .kingdoms > .kingdom-region {
          width: 100%;
          max-width: 100%;
          min-block-size: 260px;
        }
      `,
    });
    const viewport = page.locator('.map-viewport');
    const active = page.getByRole('region', { name: /alpha/i });
    const root = page.locator('html');
    const palace = active.locator('.kingdom');
    const palaceClick = () =>
      palace.evaluateHandle((node) => {
        // The palace receives a fresh inline onClick on every KingdomRegion
        // render. DOM identity alone would miss renders that reuse the node.
        const key = Object.keys(node).find((key) =>
          key.startsWith('__reactProps$'),
        );
        const props = key
          ? (Reflect.get(node, key) as { onClick?: unknown } | undefined)
          : undefined;
        if (typeof props?.onClick !== 'function')
          throw new Error('Cannot find the committed palace click handler');
        return props.onClick;
      });
    const withoutKingdomRender = async (
      action: string,
      update: () => Promise<void>,
    ) => {
      const before = await palaceClick();
      try {
        await update();
        const after = await palaceClick();
        try {
          const unchanged = await after.evaluate(
            (current, prior) => current === prior,
            before,
          );
          expect(unchanged, `${action}: alpha 왕국이 다시 렌더링됨`).toBe(true);
        } finally {
          await after.dispose();
        }
      } finally {
        await before.dispose();
      }
    };
    const scroll = (end: boolean) =>
      viewport.evaluate((node, end) => {
        node.scrollTop = end ? node.scrollHeight : 0;
      }, end);
    // Decorative loops stay paused CSS animations. The shared pose clock
    // moves their delay only while the kingdom is visible.
    const poses = () =>
      active.evaluate((node) =>
        node
          .getAnimations({ subtree: true })
          .filter((item) => item.effect?.getTiming().iterations === Infinity)
          .map((item) => {
            const target = (item.effect as KeyframeEffect | null)?.target;
            return item.playState === 'paused' && target
              ? getComputedStyle(target).animationDelay
              : item.playState;
          }),
      );
    const motion = async (state: 'running' | 'paused') => {
      if (state === 'paused') {
        await expect
          .poll(async () => {
            const current = await poses();
            return (
              current.length > 0 && current.every((delay) => delay === '0s')
            );
          })
          .toBe(true);
        return;
      }
      let previous: string | undefined;
      await expect
        .poll(
          async () => {
            const current = await poses();
            const key = current.join();
            const advanced =
              previous !== undefined &&
              current.length > 0 &&
              current.every((delay) => delay === '-0.5s') &&
              key !== previous;
            previous = key;
            return advanced;
          },
          { intervals: [100] },
        )
        .toBe(true);
    };
    const visibility = (value: 'visible' | 'hidden') =>
      page.evaluate((value) => {
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          value,
        });
        document.dispatchEvent(new Event('visibilitychange'));
      }, value);
    const configure = (slugs: string[]) =>
      page.evaluate((slugs) => {
        const url = new URL(location.href);
        url.searchParams.delete('repo');
        for (const slug of slugs) url.searchParams.append('repo', slug);
        history.replaceState(history.state, '', url);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }, slugs);

    await expect(root).toHaveAttribute('data-observed-kingdoms', '2');
    const listenerCount = await root.getAttribute('data-visibility-listeners');
    expect(Number(listenerCount)).toBeGreaterThanOrEqual(2);
    await scroll(false);
    await motion('running');
    await scroll(true);
    await motion('paused');
    await scroll(false);
    await motion('running');

    const size = () =>
      viewport.evaluate((node) => [node.scrollWidth, node.scrollHeight]);
    const visibleSize = await size();
    await visibility('hidden');
    await motion('paused');
    await expect(root).toHaveAttribute('data-observed-kingdoms', '0');
    expect(await size()).toEqual(visibleSize);
    await visibility('visible');
    await motion('running');

    await withoutKingdomRender('왕국 순서 변경', async () => {
      await configure([empty, alpha]);
      await expect(regions.first()).toContainText('empty');
      await scroll(false);
      await motion('paused');
    });
    await expect(root).toHaveAttribute('data-observed-kingdoms', '2');
    await configure([alpha, empty]);
    await expect(regions.first()).toContainText('alpha');
    await scroll(false);
    await motion('running');

    for (let cycle = 0; cycle < 3; cycle++) {
      const before = github.count('report', alpha);
      await visibility('hidden');
      await motion('paused');
      await configure([empty]);
      await expect(regions).toHaveCount(1);
      await expect(root).toHaveAttribute('data-observed-kingdoms', '0');
      await visibility('visible');
      await expect(root).toHaveAttribute('data-observed-kingdoms', '1');
      let release = () => {};
      gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      try {
        await configure([alpha, empty]);
        await expect(regions).toHaveCount(2);
        await expect.poll(() => github.count('report', alpha)).toBe(before + 1);
        await expect(active.locator('.facility-marker')).toHaveCount(0);
        await expect(root).toHaveAttribute('data-observed-kingdoms', '2');
      } finally {
        release();
        gate = undefined;
      }
      await settled(page);
      await scroll(false);
      await motion('running');
      const emptyBefore = github.count('report', empty);
      await withoutKingdomRender(`동일 보고서 갱신 ${cycle + 1}`, async () => {
        await page.getByRole('button', { name: '새로 고침' }).click();
        await expect.poll(() => github.count('report', alpha)).toBe(before + 2);
        await expect
          .poll(() => github.count('report', empty))
          .toBe(emptyBefore + 1);
        await settled(page);
      });
      await expect(root).toHaveAttribute('data-observed-kingdoms', '2');
      expect(await root.getAttribute('data-visibility-listeners')).toBe(
        listenerCount,
      );
    }

    await active.locator('.kingdom').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const glyph = '[data-road-issue="1"] .adventurer-glyph.develop';
    await dialog.evaluate((node, selector) => {
      // 왕궁 팝업에는 작업 캐릭터가 없으므로 합성 지도 데이터의 그림을 복제합니다.
      const source = document.querySelector(selector);
      if (!source) throw new Error('팝업 자세 확인 대상 없음');
      node.appendChild(source.cloneNode(true));
    }, glyph);
    await expect
      .poll(
        () =>
          dialog.evaluate((node, selector) => {
            const delay = (root: ParentNode, query: string) => {
              const target = root.querySelector(query);
              return target && getComputedStyle(target).animationDelay;
            };
            return [
              delay(node, '.adventurer-avatar'),
              delay(document, `${selector} .adventurer-avatar`),
            ];
          }, glyph),
        { intervals: [100] },
      )
      .toEqual(['-0.5s', '-0.5s']);

    await scroll(true);
    await motion('paused');
    const popupPose = () =>
      dialog
        .locator('.adventurer-avatar')
        .evaluate((node) => getComputedStyle(node).animationDelay);
    const previous = await popupPose();
    await expect.poll(popupPose, { intervals: [100] }).not.toBe(previous);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await scroll(false);
    await motion('running');
  });
}

for (const width of [360, 1280]) {
  for (const mode of ['world', 'simple'] as const) {
    test(`${width}px ${mode}: 부활 점선은 900ms 후 만료되고 복귀해도 재생되지 않는다`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      const time = new Date('2026-11-22T03:00:00Z');
      await page.clock.install({ time });
      await page.clock.pauseAt(new Date(time.getTime() + 1_000));
      await page.addInitScript(() => {
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          value: 'visible',
        });
      });
      await openWorld(page, [alpha], mode);
      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        mode,
      );
      if (width === 360)
        await page.getByRole('button', { name: '상단 도구 열기' }).click();

      const original = alphaReport.quests.find(({ number }) => number === 5)!;
      let state: 'open' | 'closed' = 'closed';
      let title = original.title;
      let requests = 0;
      await page.route('**/api/github?**', (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (
          params.get('repo') !== alpha ||
          params.get('measure') !== 'refresh' ||
          params.get('refresh') !== '1'
        )
          return route.fallback();
        requests++;
        return route.fulfill({
          json: {
            ...alphaReport,
            quests: alphaReport.quests.map((quest) =>
              quest.number === original.number
                ? {
                    ...quest,
                    title,
                    state,
                    stage: state === 'open' ? 'idle' : 'complete',
                  }
                : quest,
            ),
          },
        });
      });
      const marker = page.getByRole('button', { name: /^이슈 #5 · / });
      const glyph = marker.locator('.monster-glyph');
      const ring = marker.locator('.monster-revival');
      const refresh = async () => {
        const expected = requests + 1;
        await page.getByRole('button', { name: '새로 고침' }).click();
        await expect.poll(() => requests).toBe(expected);
        await settled(page);
      };
      const reopen = async () => {
        state = 'open';
        await refresh();
        await expect(marker).toHaveAccessibleName(/이슈 다시 열림/);
      };
      const close = async () => {
        state = 'closed';
        await refresh();
        await expect(marker).toHaveCount(0);
      };
      const visibility = (value: 'visible' | 'hidden') =>
        page.evaluate((value) => {
          Object.defineProperty(document, 'visibilityState', { value });
          document.dispatchEvent(new Event('visibilitychange'));
        }, value);
      const staticRing = async () => {
        await expect(ring).toBeVisible();
        await expect(ring).toHaveCSS('transform', 'none');
        await expect(ring).toHaveCSS('opacity', '1');
        expect(await ring.evaluate((node) => node.getAnimations().length)).toBe(
          0,
        );
      };

      // The snapshot infers reopening from the prior closed report.
      await expect(marker).toHaveCount(0);
      await reopen();
      await expect(marker.locator('.party-pulse')).toBeAttached();
      await staticRing();
      await page.clock.runFor(450);
      title = '갱신된 재오픈 과제';
      await refresh();
      await expect(marker).toHaveAttribute('title', `이슈 #5 · ${title}`);
      await staticRing();
      await page.clock.runFor(449);
      await staticRing();
      await page.clock.runFor(1);
      await expect(ring).toBeHidden();
      await refresh();
      await expect(ring).toBeHidden();

      await close();
      const outside = await page.addStyleTag({
        content:
          '.monster-marker[data-road-issue="5"] { transform: translateY(-200vh); }',
      });
      await reopen();
      await expect(glyph).not.toBeInViewport();
      await expect(ring).toBeHidden();
      await outside.evaluate((node) => node.parentNode?.removeChild(node));
      await expect(glyph).toBeInViewport();
      await expect(ring).toBeHidden();

      await close();
      await reopen();
      await staticRing();
      await visibility('hidden');
      await expect(ring).toBeHidden();
      await visibility('visible');
      await expect(glyph).toBeInViewport();
      await expect(ring).toBeHidden();

      await close();
      await visibility('hidden');
      await reopen();
      await expect(ring).toBeHidden();
      await visibility('visible');
      await expect(glyph).toBeInViewport();
      await expect(ring).toBeHidden();
    });
  }
}

for (const { mode, reducedMotion, width } of [
  { mode: 'world', reducedMotion: 'no-preference', width: 1280 },
  { mode: 'world', reducedMotion: 'no-preference', width: 360 },
  { mode: 'simple', reducedMotion: 'no-preference', width: 1280 },
  { mode: 'simple', reducedMotion: 'no-preference', width: 360 },
  { mode: 'world', reducedMotion: 'reduce', width: 1280 },
  { mode: 'simple', reducedMotion: 'reduce', width: 1280 },
] as const) {
  test(`PR·이슈 변경 강조의 표시와 만료를 유지한다 (${mode}, ${reducedMotion}, ${width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ reducedMotion });
    await openWorld(page, [alpha], mode);
    // Narrow screens collapse the header tools.
    const tools = page.getByRole('button', { name: '상단 도구 열기' });
    if (await tools.isVisible()) await tools.click();
    const refresh = page.getByRole('button', { name: '새로 고침' });
    const switchMode = page.getByRole('button', { name: '간단 모드' });
    const responsePromise = page.waitForResponse((response) => {
      const params = new URL(response.url()).searchParams;
      return params.get('refresh') === '1' && params.get('branches') === '1';
    });
    await refresh.click();
    const response = await responsePromise;
    const body = (await response.json()) as Report | { report: Report };
    const report = 'report' in body ? body.report : body;
    await settled(page);

    const pulls = (report.forges ?? report.pullQuests ?? []).map((pull) => ({
      ...pull,
      stage: pull.stage === 'ci' ? ('developing' as const) : ('ci' as const),
    }));
    const updated: Report = {
      ...report,
      forges: pulls,
      quests: report.quests.map((quest) => {
        if (quest.number === 1) {
          return {
            ...quest,
            stage: quest.stage === 'developing' ? 'ci' : 'developing',
          };
        }
        if (quest.number === 2) {
          // Change the failed issue's activity without clearing its failure.
          return {
            ...quest,
            issueComments: 1,
            activity: {
              commits: 0,
              issueComments: 1,
              pullComments: 0,
              reviews: 0,
              participants: 1,
            },
          };
        }
        return quest;
      }),
    };
    const reportPath = new URL(response.url()).pathname;
    await page.route(
      (url) =>
        url.pathname === reportPath && url.searchParams.get('refresh') === '1',
      (route) =>
        route.fulfill({
          json: 'report' in body ? { ...body, report: updated } : updated,
        }),
    );

    const pulseSelector =
      '.facility-marker .party-pulse, .expedition .party-pulse';
    const pulses = page.locator(pulseSelector);
    await expect
      .poll(() =>
        pulses.evaluateAll((nodes) =>
          nodes.every((node) => getComputedStyle(node).opacity === '0'),
        ),
      )
      .toBe(true);

    // Freeze the highlight timers on render so overlap, flash phases and
    // expiry can be checked without racing them.
    const paused = page.evaluate((selector) => {
      return new Promise<number>((resolve) => {
        const observer = new MutationObserver(() => {
          const nodes = [...document.querySelectorAll(selector)];
          if (!nodes.length) return;
          observer.disconnect();
          for (const node of nodes) {
            const timers = node.getAnimations({ subtree: true });
            // Each timer only waits out its delay: an interpolated or
            // per-frame animation would have a duration.
            if (
              timers.length !== 5 ||
              timers.some(
                (timer) =>
                  !(timer instanceof CSSAnimation) ||
                  timer.effect?.getComputedTiming().duration !== 0,
              )
            )
              throw new Error('강조 타이머가 길이 없는 다섯 단계가 아닙니다.');
            for (const timer of timers) {
              timer.pause();
              timer.currentTime = 100;
            }
          }
          resolve(nodes.length);
        });
        observer.observe(document.querySelector('.map-viewport')!, {
          childList: true,
          subtree: true,
        });
      });
    }, pulseSelector);
    await refresh.click();
    expect(await paused).toBeGreaterThanOrEqual(3);
    await settled(page);

    const pr = page.getByRole('button', { name: /^PR #11 · / });
    const issue = page.getByRole('button', { name: /^이슈 #1 / });
    const failed = page.getByRole('button', { name: /^이슈 #2 / });
    const changedPulses = [pr, issue, failed].map((marker) =>
      marker.locator('.party-pulse'),
    );
    const seek = async (time: number) => {
      for (const pulse of changedPulses) {
        await pulse.evaluate((node, time) => {
          const timers = node.getAnimations();
          if (
            timers.length !== 5 ||
            timers.some((timer) => timer.playState !== 'paused')
          ) {
            throw new Error(
              '모드 전환 또는 동일 갱신이 강조 타이머를 바꿨습니다.',
            );
          }
          for (const timer of timers) timer.currentTime = time;
        }, time);
      }
    };

    // The flash box exists only in world mode with motion allowed; its
    // opacity is null when the pseudo-element is not generated.
    const flashBox = (pulse: Locator) =>
      pulse.evaluate((node) => {
        const style = getComputedStyle(node, '::before');
        return style.content === 'none' ? null : style.opacity;
      });
    const expectFlashPhases = async () => {
      // Two 375ms flashes, each followed by a 375ms gap, switch only at the
      // boundaries: no intermediate opacity exists on either side.
      for (const [time, opacity] of [
        [0, '1'],
        [374, '1'],
        [375, '0'],
        [749, '0'],
        [750, '1'],
        [1124, '1'],
        [1125, '0'],
        [1499, '0'],
      ] as const) {
        await seek(time);
        for (const pulse of changedPulses) {
          expect(await flashBox(pulse)).toBe(opacity);
          await expect(pulse).toHaveCSS('opacity', '1');
        }
      }
      await seek(100);

      // Hidden documents and off-screen kingdoms lose the visibility mark,
      // which removes the flash box while the timer keeps its position.
      const region = page.locator('.kingdom-region').first();
      await expect(region).toHaveAttribute('data-kingdom-visible', '');
      await region.evaluate((node) =>
        node.removeAttribute('data-kingdom-visible'),
      );
      for (const pulse of changedPulses) {
        expect(await flashBox(pulse)).toBeNull();
      }
      await region.evaluate((node) =>
        node.setAttribute('data-kingdom-visible', ''),
      );
      await seek(100);
    };

    const expectInteraction = async () => {
      for (const { marker, state, style } of [
        { marker: issue, state: 'selected', style: 'solid' },
        { marker: pr, state: 'related', style: 'dashed' },
        { marker: failed, state: 'related', style: 'dashed' },
      ]) {
        await expect(marker).toHaveAttribute('data-highlight', state);
        await expect(marker).toHaveCSS('outline-style', style);
        await expect(marker).toHaveCSS('outline-color', 'rgb(250, 233, 167)');
        // Pixel sizes follow the map scale on narrow screens.
        if (width === 1280)
          await expect(marker).toHaveCSS('outline-offset', '1px');
      }
      await expect(failed).not.toHaveClass(/\bblocked\b/);
      await expect(failed.locator('.monster-recovery')).toHaveCount(0);
    };

    const expectOverlap = async (displayMode: 'world' | 'simple') => {
      await issue.hover();
      expect(await issue.evaluate((node) => node.matches(':hover'))).toBe(true);
      await expectInteraction();

      await page.mouse.move(2, 2);
      await issue.focus();
      await expect(issue).toBeFocused();
      await expectInteraction();

      for (const pulse of changedPulses) {
        await expect(pulse).toHaveCSS('opacity', '1');
        await expect(pulse).toHaveCSS('pointer-events', 'none');
        if (width === 1280) await expect(pulse).toHaveCSS('top', '3px');
        if (displayMode === 'simple' || reducedMotion === 'reduce') {
          await expect(pulse).toHaveCSS('border-top-style', 'dotted');
          await expect(pulse).toHaveCSS(
            'border-top-color',
            'rgb(208, 187, 255)',
          );
        } else {
          await expect(pulse).toHaveCSS('border-top-width', '0px');
          const flash = await pulse.evaluate((node) => {
            const style = getComputedStyle(node, '::before');
            return {
              opacity: style.opacity,
              visibility: style.visibility,
              background: style.backgroundColor,
            };
          });
          expect(flash.opacity).toBe('1');
          expect(flash.visibility).toBe('visible');
          expect(flash.background).not.toBe('rgba(0, 0, 0, 0)');
        }
        if (displayMode === 'simple' || reducedMotion === 'reduce') {
          expect(await flashBox(pulse)).toBeNull();
        }
      }
      if (displayMode === 'world' && reducedMotion === 'no-preference')
        await expectFlashPhases();
    };

    await expectOverlap(mode);
    await switchMode.click();
    await expectOverlap(mode === 'world' ? 'simple' : 'world');

    await seek(1499);
    for (const pulse of changedPulses) {
      await expect(pulse).toHaveCSS('opacity', '1');
    }
    await seek(1500);
    for (const pulse of changedPulses) {
      await expect(pulse).toHaveCSS('opacity', '0');
    }
    await expect(issue).toBeFocused();
    await expectInteraction();

    await refresh.click();
    await settled(page);
    await seek(1500);
    for (const pulse of changedPulses) {
      await expect(pulse).toHaveCSS('opacity', '0');
    }
  });
}

test.describe('갱신 요청 수', () => {
  test('첫 로드는 저장소마다 왕국 1회, 유산 1회만 요청한다', async ({
    page,
  }) => {
    const github = await openWorld(page, [alpha, noPlaza]);
    await expect(page.locator('.heritage-slot')).toHaveCount(3);

    expect(summary(github.calls)).toEqual([
      `heritage ${alpha}`,
      `heritage ${noPlaza}`,
      `report ${alpha}`,
      `report ${noPlaza}`,
    ]);
    for (const call of github.calls.filter(({ kind }) => kind === 'report')) {
      expect(call.params.get('branches')).toBe('1');
      expect(call.params.has('refresh')).toBe(false);
    }
  });

  test('새로 고침 단추는 저장소마다 강제 갱신 1회만 더 보낸다', async ({
    page,
  }) => {
    const github = await openWorld(page, [alpha, noPlaza]);
    await expect(page.locator('.heritage-slot')).toHaveCount(3);
    const before = github.calls.length;

    await page.getByRole('button', { name: '새로 고침' }).click();
    await expect.poll(() => github.calls.length).toBe(before + 2);
    await settled(page);

    const extra = github.calls.slice(before);
    expect(summary(extra)).toEqual([`report ${alpha}`, `report ${noPlaza}`]);
    for (const call of extra) {
      expect(call.params.get('refresh')).toBe('1');
      expect(call.params.get('branches')).toBe('1');
    }
    await expect(page.locator('.facility-marker')).toHaveCount(4);
  });

  for (const shortcut of ['F5', 'Control+r', 'Meta+r']) {
    test(`${shortcut}: 화면은 유지하고 저장소마다 강제 갱신한다`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 480, height: 320 });
      const github = await openWorld(page, [alpha, noPlaza]);
      await expect(page.locator('.heritage-slot')).toHaveCount(3);
      await page.getByRole('button', { name: /PR #11/ }).click();
      const dialog = page.getByRole('dialog', { name: 'PR #11' });
      await expect(dialog).toBeVisible();

      // 지도 영역 자체가 아니라 문서가 스크롤됩니다.
      const offset = await page.evaluate(() => {
        window.scrollTo({ top: 100, behavior: 'instant' });
        return window.scrollY;
      });
      expect(offset).toBeGreaterThan(0);

      const before = github.calls.length;
      let navigations = 0;
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) navigations++;
      });
      await page.keyboard.press(shortcut);
      await expect.poll(() => github.calls.length).toBe(before + 2);
      await settled(page);

      const extra = github.calls.slice(before);
      expect(summary(extra)).toEqual([`report ${alpha}`, `report ${noPlaza}`]);
      for (const call of extra) {
        expect(call.params.get('refresh')).toBe('1');
        expect(call.params.get('branches')).toBe('1');
      }
      expect(navigations).toBe(0);
      await expect(dialog).toBeVisible();
      await expect(page.locator('[data-display-mode="world"]')).toHaveCount(1);
      await expect(page.locator('.facility-marker')).toHaveCount(4);
      expect(await page.evaluate(() => window.scrollY)).toBe(offset);
    });
  }

  test('입력 중에도 갱신할 수 있고 비대상 키와 반복 입력은 요청하지 않는다', async ({
    page,
  }) => {
    const github = await openWorld(page, [alpha], 'simple');
    await page.getByRole('button', { name: '저장소 관리' }).click();
    const dialog = page.getByRole('dialog');
    const input = dialog.locator('input').first();
    await input.press('r');
    await expect(input).toHaveValue('r');
    const before = github.count('report');

    // 실제 강력 새로고침은 브라우저마다 전달 여부가 다릅니다.
    // 합성 이벤트로 앱의 취소 여부와 요청만 검사합니다.
    for (const [init, prevented] of [
      [{ key: 'R', ctrlKey: true, shiftKey: true }, false],
      [{ key: 'R', metaKey: true, shiftKey: true }, false],
      [{ key: 'F5', shiftKey: true }, false],
      [{ key: 'F5', ctrlKey: true }, false],
      [{ key: 'F5', metaKey: true }, false],
      [{ key: 'r', ctrlKey: true, metaKey: true }, false],
      [{ key: 'r', ctrlKey: true, altKey: true }, false],
      [{ key: 'x', ctrlKey: true }, false],
      [{ key: 'r' }, false],
      [{ key: 'F5', repeat: true }, true],
      [{ key: 'r', ctrlKey: true, repeat: true }, true],
      [{ key: 'r', metaKey: true, repeat: true }, true],
    ] as const) {
      const canceled = await input.evaluate(
        (node, init) =>
          !node.dispatchEvent(
            new KeyboardEvent('keydown', {
              ...init,
              bubbles: true,
              cancelable: true,
            }),
          ),
        init,
      );
      expect(canceled, JSON.stringify(init)).toBe(prevented);
    }
    await settled(page);
    expect(github.count('report')).toBe(before);

    await page.keyboard.press('Control+r');
    await expect.poll(() => github.count('report')).toBe(before + 1);
    await settled(page);
    expect(github.queries('report').slice(before)).toEqual([
      { repo: alpha, measure: 'refresh', refresh: '1', branches: '1' },
    ]);
    await expect(dialog).toBeVisible();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('r');
    await expect(page.locator('[data-display-mode="simple"]')).toHaveCount(1);
  });

  test('모든 왕국의 자동 갱신은 공통 간격을 늘리고 한 왕국의 변화로 되돌린다', async ({
    page,
  }) => {
    const time = new Date('2026-11-22T03:00:00Z');
    await page.clock.install({ time });
    await page.clock.pauseAt(new Date(time.getTime() + 1_000));
    const github = await mockGitHub(page);
    await seedSettings(page, [empty, added]);
    await page.goto('/');
    await settled(page);
    const refresh = page.getByRole('button', { name: '새로 고침' });
    const counts = () => [
      github.count('report', empty),
      github.count('report', added),
    ];
    const expectWait = (seconds: number) =>
      expect(refresh).toHaveAttribute(
        'title',
        `다음 자동 갱신까지 약 ${seconds}초`,
      );
    expect(counts()).toEqual([1, 1]);
    await expectWait(60);
    await page.clock.fastForward(60_000);
    await expect.poll(counts).toEqual([2, 2]);
    // 브랜치 목록은 2분에 한 번만 다시 확인합니다.
    for (const call of github.queries('report').slice(2)) {
      expect(call.branches).toBeUndefined();
      expect(call.refresh).toBeUndefined();
    }
    await expectWait(90);
    await page.clock.fastForward(90_000);
    await expect.poll(counts).toEqual([3, 3]);
    await expectWait(135);
    expect(github.count('heritage')).toBe(2);

    // 한 왕국에만 진행 중이지 않은 새 이슈를 추가합니다.
    const changedReport: Report = {
      ...emptyReport,
      quests: [
        {
          number: 1,
          title: '새 과제',
          url: `https://github.com/${added}/issues/1`,
          stage: 'idle',
          state: 'open',
          pulls: [],
          runs: [],
        },
      ],
    };
    let changedRequests = 0;
    await page.route('**/api/github?**', (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get('repo') !== added || params.get('measure') !== 'refresh')
        return route.fallback();
      changedRequests++;
      return route.fulfill({ json: changedReport });
    });
    const requests = () => [github.count('report', empty), changedRequests];
    await page.clock.fastForward(135_000);
    await expect.poll(requests).toEqual([4, 1]);
    await expectWait(60);
    await page.clock.fastForward(59_999);
    expect(requests()).toEqual([4, 1]);
    await page.clock.fastForward(1);
    await expect.poll(requests).toEqual([5, 2]);
    await expectWait(90);

    const fill = refresh.locator('.refresh-fill');
    let expected = [5, 2];
    for (const [elapsed, next] of [
      [90_000, 135],
      [135_000, 202.5],
      [202_500, 300],
      [300_000, 300],
    ]) {
      await page.clock.fastForward(elapsed - 1);
      await expect(refresh).toHaveAttribute('aria-busy', 'false');
      expect(requests()).toEqual(expected);
      await page.clock.fastForward(1);
      expected = expected.map((count) => count + 1);
      await expect.poll(requests).toEqual(expected);
      await expect(fill).toHaveCSS('animation-duration', `${next}s`);
    }
  });
});

test('오래 숨긴 탭은 최대 간격으로 조회하고 다시 보이면 지난 대기를 반영한다', async ({
  page,
}) => {
  const time = new Date('2026-11-22T03:00:00Z');
  await page.clock.install({ time });
  await page.clock.pauseAt(new Date(time.getTime() + 1_000));
  await page.addInitScript(() => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
  });
  const github = await openWorld(page, [empty]);
  const count = () => github.count('report', empty);
  let rounds = 1;
  expect(count()).toBe(rounds);
  for (const delay of [180_000, 270_000, 405_000, 607_500, 900_000, 900_000]) {
    await page.clock.fastForward(delay - 1);
    expect(count()).toBe(rounds);
    await page.clock.fastForward(1);
    await expect.poll(count).toBe(++rounds);
    await settled(page);
  }

  await page.clock.fastForward(300_000);
  expect(count()).toBe(rounds);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(count).toBe(rounds + 1);
  await settled(page);
  expect(github.queries('report').every((query) => !query.refresh)).toBe(true);
});

for (const [mode, base] of [
  ['인증', 20],
  ['익명', 60],
] as const) {
  test(`${mode}: 변경 없는 활성 왕국과 조용한 왕국이 공통 회차에 참여한다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const time = new Date('2026-11-22T03:00:00Z');
    await page.clock.install({ time });
    await page.clock.pauseAt(new Date(time.getTime() + 1_000));
    await page.addInitScript(
      ({ token, repos }) => {
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          value: 'visible',
        });
        localStorage.setItem(
          'agentopia.github-settings',
          JSON.stringify({
            version: 2,
            token,
            repositories: repos.map((slug) => ({ slug, private: false })),
          }),
        );
      },
      {
        token: mode === '인증' ? 'github_pat_ui_test' : '',
        repos: [alpha, empty],
      },
    );
    const activeReport: Report = {
      ...emptyReport,
      quests: [
        {
          number: 1,
          title: '진행 중인 과제',
          url: `https://github.com/${alpha}/issues/1`,
          stage: 'developing',
          state: 'open',
          pulls: [],
          runs: [],
        },
      ],
    };
    let state: 'active' | 'quiet' | 'warning' | 'requestFailure' | 'failure' =
      'active';
    const calls: { repo: string; forced: boolean; unchanged: boolean }[] = [];
    await mockGitHub(page);
    await page.route('**/api/github?**', (route) => {
      const request = route.request();
      const params = new URL(request.url()).searchParams;
      const repo = params.get('repo');
      if (
        params.get('measure') !== 'refresh' ||
        (repo !== alpha && repo !== empty)
      )
        return route.fallback();

      const active = repo === alpha && state === 'active';
      const failed = repo === alpha && state === 'failure';
      const requestFailed = repo === alpha && state === 'requestFailure';
      const report = active ? activeReport : emptyReport;
      const warnings =
        (repo === alpha && state === 'warning') || requestFailed
          ? ['Actions']
          : [];
      // 같은 왕국과 브랜치·이력 조회 범위의 이전 본문에만 변경 없음을 보냅니다.
      const variant = active ? 'a' : repo === alpha ? 'b' : 'c';
      const branches = params.has('branches');
      const history = params.has('history');
      const reportRevision =
        `${variant}${Number(branches)}${Number(history)}`.padEnd(64, '0');
      const unchanged =
        !failed &&
        request.headers()['x-agentopia-report-revision'] === reportRevision;
      calls.push({ repo, forced: params.has('refresh'), unchanged });
      if (failed)
        return route.fulfill({
          status: 502,
          json: { error: 'GitHub 일시 오류' },
        });
      const { updatedAt } = report;
      return route.fulfill({
        ...(requestFailed
          ? { headers: { 'X-Agentopia-Refresh-Failure': 'request' } }
          : {}),
        json: unchanged
          ? { reportUnchanged: true, reportRevision, updatedAt, warnings }
          : { ...report, reportRevision, warnings },
      });
    });

    await page.goto('/');
    await settled(page);
    const refresh = page.getByRole('button', { name: '새로 고침' });
    const fill = refresh.locator('.refresh-fill');
    const issue = page.getByRole('button', { name: /^이슈 #1 · / });
    const expectWait = (seconds: number) =>
      expect(fill).toHaveCSS('animation-duration', `${seconds}s`);
    const expectPair = (before: number) => {
      const round = calls.slice(before);
      expect(round.map(({ repo }) => repo).sort()).toEqual([alpha, empty]);
      expect(round.every(({ forced }) => !forced)).toBe(true);
      return round;
    };
    const nextRound = async (seconds: number) => {
      await expectWait(seconds);
      const before = calls.length;
      await page.clock.fastForward(seconds * 1_000 - 1);
      await expect(refresh).toHaveAttribute('aria-busy', 'false');
      expect(calls).toHaveLength(before);
      await page.clock.fastForward(1);
      await expect.poll(() => calls.length).toBe(before + 2);
      await settled(page);
      return expectPair(before);
    };

    expectPair(0);
    await expect(issue).toBeVisible();
    await nextRound(base);
    // 세 번째 회차는 익명일 때 첫 회차, 인증일 때 두 번째 회차의 본문을 재사용합니다.
    const unchangedRound = await nextRound(base);
    expect(unchangedRound.every(({ unchanged }) => unchanged)).toBe(true);
    await expect(issue).toBeVisible();
    await expect(refresh).toHaveAttribute('data-status', 'success');

    state = 'quiet';
    await nextRound(base);
    await expect(issue).toHaveCount(0);
    await nextRound(base);

    state = 'warning';
    await nextRound(base * 1.5);
    await expect(refresh).toHaveAttribute('data-status', 'partial');
    // A repeated warning remains visible but does not pin the wait to base.
    await nextRound(base);
    await expect(refresh).toHaveAttribute('data-status', 'partial');
    state = 'quiet';
    await nextRound(base * 1.5);
    await expect(refresh).toHaveAttribute('data-status', 'success');

    state = 'failure';
    await nextRound(base * 2.25);
    await expect(refresh).toHaveAttribute('data-status', 'partial');
    state = 'quiet';
    await nextRound(base);
    await expect(refresh).toHaveAttribute('data-status', 'success');

    // 경고 문구가 같아도 실제 실패가 반복되면 기본 간격으로 재시도합니다.
    state = 'requestFailure';
    await nextRound(base * 1.5);
    await expect(refresh).toHaveAttribute('data-status', 'partial');
    await nextRound(base);
    await expect(refresh).toHaveAttribute('data-status', 'partial');
    state = 'quiet';
    await nextRound(base);
    await expect(refresh).toHaveAttribute('data-status', 'success');
    if (base === 20) {
      await nextRound(30);
      await nextRound(45);
      await expectWait(67.5);
    }
  });
}

for (const { count, mode, width, busy } of [
  { count: 1, mode: 'world', width: 390, busy: 0 },
  { count: 5, mode: 'simple', width: 1280, busy: 0 },
  { count: 10, mode: 'world', width: 1280, busy: 1 },
  { count: 20, mode: 'simple', width: 390, busy: 1 },
  { count: 30, mode: 'world', width: 1280, busy: 30 },
] as const) {
  test(`활성 왕국 ${count}개의 최초·자동·수동 공통 갱신 (${mode}, ${width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const time = new Date('2026-11-22T03:00:00Z');
    await page.clock.install({ time });
    await page.clock.pauseAt(new Date(time.getTime() + 1_000));
    await page.addInitScript(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: 'visible',
      });
    });

    const repos = Array.from(
      { length: count },
      (_, index) => `fixture/kingdom-${String(index).padStart(2, '0')}`,
    );
    const dormant = 'fixture/sleeping';
    const calls: { repo: string; forced: boolean }[] = [];
    await mockGitHub(page);
    await page.route('**/api/github?**', (route) => {
      const params = new URL(route.request().url()).searchParams;
      const repo = params.get('repo') ?? '';
      expect(repo).not.toBe(dormant);
      if (params.get('measure') !== 'refresh') return route.fallback();
      calls.push({ repo, forced: params.has('refresh') });
      if (repos.indexOf(repo) >= 0 && repos.indexOf(repo) < busy) {
        const report: Report = {
          ...emptyReport,
          quests: [
            {
              number: 1,
              title: '진행 중인 과제',
              url: `https://github.com/${repo}/issues/1`,
              stage: 'developing',
              state: 'open',
              pulls: [],
              runs: [],
            },
          ],
        };
        return route.fulfill({ json: report });
      }
      return route.fulfill({ json: emptyReport });
    });

    const query = new URLSearchParams({ mode });
    for (const repo of [...repos, `~${dormant}`]) query.append('repo', repo);
    await page.goto(`/?${query}`);

    const expectRound = async (round: number, forced: boolean) => {
      await expect.poll(() => calls.length).toBe(round * count);
      await settled(page);
      const batch = calls.slice((round - 1) * count);
      expect(batch.map(({ repo }) => repo).sort()).toEqual(repos);
      expect(batch.every((call) => call.forced === forced)).toBe(true);
    };

    await expectRound(1, false);
    const fill = page.locator(
      width === 390
        ? '.header-bookmark .refresh-fill'
        : '.refresh-button .refresh-fill',
    );
    await expect(fill).toHaveCSS('animation-duration', '60s');
    await page.clock.fastForward(59_999);
    expect(calls).toHaveLength(count);
    await page.clock.fastForward(1);
    await expectRound(2, false);
    if (width === 390)
      await page.getByRole('button', { name: '상단 도구 열기' }).click();
    await page.getByRole('button', { name: '새로 고침' }).click();
    await expectRound(3, true);
  });
}

test('편집 목록을 저장해도 유지한 왕국의 진행 중인 조회를 다시 시작하지 않는다', async ({
  page,
}) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const github = await mockGitHub(page, {
    hold: ({ kind, repo }) =>
      kind === 'report' && repo === alpha ? held : undefined,
  });
  await seedSettings(page, [alpha, noPlaza]);
  await page.goto('/');
  const open = page.getByRole('button', { name: '저장소 관리' });
  const dialog = page.getByRole('dialog', { name: '저장소 관리' });
  const save = dialog.getByRole('button', { name: '저장', exact: true });
  try {
    await expect.poll(() => github.count('report')).toBe(2);
    await open.click();
    await dialog
      .getByRole('button', { name: /alpha 순서 변경/ })
      .press('ArrowDown');
    await save.click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('.kingdom-region').first()).toHaveAttribute(
      'aria-label',
      'noplaza',
    );
    expect(github.count('report')).toBe(2);
    await open.click();
    await dialog.getByLabel('GitHub 계정 또는 저장소').fill(added);
    await dialog.getByRole('button', { name: '추가', exact: true }).click();
    await dialog.getByRole('button', { name: `${noPlaza} 제거` }).click();
    await save.click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('.refresh-button')).toHaveAttribute(
      'aria-busy',
      'true',
    );
    expect(github.count('report', added)).toBe(0);
    expect(github.count('report', alpha)).toBe(1);
    expect(github.count('report', noPlaza)).toBe(1);
  } finally {
    release();
  }
  await expect.poll(() => github.count('report', added)).toBe(1);
  await settled(page);
  await expect(
    page
      .getByRole('region', { name: 'alpha', exact: true })
      .getByRole('button', { name: /^이슈 #1 · / }),
  ).toBeVisible();
  expect(github.count('report', alpha)).toBe(1);
});

test('왕국을 제거하거나 재정렬해도 기다린 시간을 유지하고 새 왕국만 즉시 조회한다', async ({
  page,
}) => {
  const time = new Date('2026-11-22T03:00:00Z');
  await page.clock.install({ time });
  await page.clock.pauseAt(new Date(time.getTime() + 1_000));
  const github = await mockGitHub(page);
  await seedSettings(page, [empty, added]);
  await page.goto('/');
  await settled(page);
  const configure = (slugs: string[]) =>
    page.evaluate((slugs) => {
      const url = new URL(location.href);
      url.searchParams.delete('repo');
      for (const slug of slugs) url.searchParams.append('repo', slug);
      history.replaceState(history.state, '', url);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }, slugs);
  const refresh = page.locator('.refresh-button');
  const fill = refresh.locator('.refresh-fill');
  await page.clock.fastForward(60_000);
  await expect.poll(() => github.count('report')).toBe(4);
  await expect(refresh).toHaveAttribute('title', '다음 자동 갱신까지 약 90초');
  // 기본 간격은 이미 지났지만 늘어난 공통 간격은 아직 끝나지 않았습니다.
  await page.clock.fastForward(72_000);
  await configure([added, empty]);
  await expect(page.locator('.kingdom-region').first()).toContainText('added');
  await configure([empty]);
  await expect(page.locator('.kingdom-region')).toHaveCount(1);
  await expect(fill).toHaveCSS('animation-duration', '90s');
  await expect(refresh).toHaveAttribute('title', '다음 자동 갱신까지 약 18초');
  expect(github.count('report')).toBe(4);

  await configure([empty, added]);
  await expect.poll(() => github.count('report', added)).toBe(3);
  await settled(page);
  await expect(fill).toHaveCSS('animation-duration', '90s');
  await expect(refresh).toHaveAttribute('title', '다음 자동 갱신까지 약 18초');
  await page.clock.fastForward(17_999);
  expect(github.count('report', empty)).toBe(2);
  expect(github.count('report', added)).toBe(3);
  await page.clock.fastForward(1);
  await expect.poll(() => github.count('report', empty)).toBe(3);
  await expect.poll(() => github.count('report', added)).toBe(4);
});

for (const { mode, width, outcome } of [
  { mode: 'world', width: 1280, outcome: 'success' },
  { mode: 'simple', width: 320, outcome: 'success' },
  { mode: 'world', width: 1280, outcome: 'failure' },
  { mode: 'simple', width: 320, outcome: 'timeout' },
] as const) {
  test(`${width}px ${mode}: 전체 왕국 조회가 ${outcome}으로 끝난 뒤 다음 회차를 예약한다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const time = new Date('2026-11-22T03:00:00Z');
    await page.clock.install({ time });
    await page.clock.pauseAt(new Date(time.getTime() + 1_000));
    await page.addInitScript(
      ({ timeout }) => {
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          value: 'visible',
        });
        if (timeout) {
          Object.defineProperty(AbortSignal, 'any', {
            configurable: true,
            value: undefined,
          });
        }
      },
      { timeout: outcome === 'timeout' },
    );
    await mockGitHub(page);
    await seedSettings(page, [alpha, empty], mode);

    const calls: { repo: string | null; forced: boolean }[] = [];
    let release = () => {};
    const slow = new Promise<void>((resolve) => {
      release = resolve;
    });
    let releaseManual = () => {};
    const manual = new Promise<void>((resolve) => {
      releaseManual = resolve;
    });
    await page.route('**/api/github?**', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get('measure') !== 'refresh') return route.fallback();
      const repo = params.get('repo');
      const first = !calls.some((call) => call.repo === repo);
      const forced = params.has('refresh');
      calls.push({ repo, forced });
      if (outcome === 'failure' && repo === empty && forced) await manual;
      if (repo === empty && first) {
        if (outcome === 'timeout') return;
        await slow;
        if (outcome === 'failure') {
          return route.fulfill({
            status: 502,
            json: { error: 'GitHub 일시 오류' },
          });
        }
      }
      return route.fulfill({
        json: repo === alpha ? alphaReport : emptyReport,
      });
    });

    try {
      await page.goto('/');
      if (width === 320)
        await page.getByRole('button', { name: '상단 도구 열기' }).click();
      const refresh = page.locator('.refresh-button');
      const fill = refresh.locator('.refresh-fill');
      await expect.poll(() => calls.length).toBe(2);
      await expect(
        page.getByRole('button', { name: /^이슈 #1 · / }),
      ).toBeVisible();
      await expect(refresh).toHaveAttribute('aria-busy', 'true');
      await expect(fill).toHaveCount(0);

      if (outcome === 'failure') {
        await refresh.click();
        await refresh.click();
      }
      const dialog = page.getByRole('dialog', { name: empty });
      const error = dialog.getByText(
        outcome === 'timeout'
          ? '왕국 갱신 요청 시간이 초과되었습니다.'
          : 'GitHub 일시 오류',
        { exact: true },
      );
      if (outcome !== 'success') {
        await page
          .getByRole('region', { name: 'empty', exact: true })
          .locator('.kingdom')
          .click();
        await expect(
          dialog.getByText('배포 기록을 조회하고 있습니다.'),
        ).toBeVisible();
      }
      await page.clock.fastForward(61_000);
      await expect(refresh).toHaveAttribute('aria-busy', 'true');
      expect(calls).toHaveLength(2);

      if (outcome === 'timeout') {
        await page.clock.fastForward(58_999);
        await expect(refresh).toHaveAttribute('aria-busy', 'true');
        expect(calls).toHaveLength(2);
        await page.clock.fastForward(1);
      } else {
        release();
      }

      if (outcome === 'failure') {
        await expect.poll(() => calls.length).toBe(4);
        expect(calls.slice(2).filter(({ forced }) => forced)).toHaveLength(2);
        expect(
          calls
            .slice(2)
            .map(({ repo }) => repo)
            .sort(),
        ).toEqual([alpha, empty].sort());
        await expect(refresh).toHaveAttribute('aria-busy', 'true');
        await expect(error).toBeVisible();
        releaseManual();
      }
      await expect(refresh).toHaveAttribute('aria-busy', 'false');
      if (outcome === 'timeout') await expect(error).toBeVisible();
      await expect(fill).toHaveCSS('animation-duration', '60s');
      const before = outcome === 'failure' ? 4 : 2;
      await page.clock.fastForward(59_999);
      await expect(refresh).toHaveAttribute('aria-busy', 'false');
      expect(calls).toHaveLength(before);
      if (outcome === 'timeout') await expect(error).toBeVisible();
      await page.clock.fastForward(1);
      await expect.poll(() => calls.length).toBe(before + 2);
      expect(calls.slice(before).every(({ forced }) => !forced)).toBe(true);
      expect(
        calls
          .slice(before)
          .map(({ repo }) => repo)
          .sort(),
      ).toEqual([alpha, empty].sort());
      await expect(refresh).toHaveAttribute('aria-busy', 'false');
      if (outcome !== 'success') await expect(error).toBeHidden();

      if (outcome === 'success') {
        const visibility = (value: 'hidden' | 'visible') =>
          page.evaluate((value) => {
            Object.defineProperty(document, 'visibilityState', { value });
            document.dispatchEvent(new Event('visibilitychange'));
          }, value);
        const scale = () =>
          fill.evaluate(
            (node) => new DOMMatrix(getComputedStyle(node).transform).d,
          );
        await page.clock.fastForward(24_000);
        await expect.poll(scale).toBeCloseTo(0.4, 6);
        await visibility('hidden');
        await expect(fill).toHaveCSS('animation-duration', '180s');
        await expect.poll(scale).toBeCloseTo(0.1, 6);
        await expect(refresh).toHaveAttribute(
          'title',
          '다음 자동 갱신까지 약 156초',
        );
        await page.clock.fastForward(12_000);
        await expect.poll(scale).toBeCloseTo(0.2, 6);
        expect(calls).toHaveLength(4);
        await visibility('visible');
        await expect(fill).toHaveCSS('animation-duration', '60s');
        await expect.poll(scale).toBeCloseTo(0.6, 6);
        await expect(refresh).toHaveAttribute(
          'title',
          '다음 자동 갱신까지 약 24초',
        );
        await page.clock.fastForward(23_999);
        expect(calls).toHaveLength(4);
        await page.clock.fastForward(1);
        await expect.poll(() => calls.length).toBe(6);
        expect(
          calls
            .slice(4)
            .map(({ repo }) => repo)
            .sort(),
        ).toEqual([alpha, empty].sort());
      }
    } finally {
      release();
      releaseManual();
    }
  });
}

for (const width of [360, 1280]) {
  for (const mode of ['world', 'simple'] as const) {
    test(`${width}px ${mode}: 캐릭터와 도구가 500ms씩 고정된 두 자세를 유지한다`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      const time = new Date('2026-11-22T03:00:00Z');
      await page.clock.install({ time });
      await page.clock.pauseAt(new Date(time.getTime() + 1_000));
      await page.addInitScript(() => {
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          value: 'visible',
        });
      });
      await page.addInitScript(installPoseProbe);

      const report = structuredClone(alphaReport);
      const review = report.quests.find(({ number }) => number === 3)!;
      review.stage = 'reviewing';
      review.adventurers = [
        { agent: 'claude', roles: ['review'], active: 'review' },
      ];
      const ci = report.quests.find(({ number }) => number === 4)!;
      ci.stage = 'ci';
      ci.issueLeader = 'active';
      ci.issueCIStatus = 'running';
      ci.released = false;
      ci.pulls = [];
      const hammer = report.forges!.find(({ number }) => number === 12)!;
      hammer.stage = 'revising';
      hammer.workActive = true;
      hammer.runs = [];
      const scroll = report.forges!.find(({ number }) => number === 13)!;
      scroll.stage = 'reviewing';
      scroll.workActive = true;
      await mockGitHub(page);
      await page.route('**/api/github?**', (route) => {
        const params = new URL(route.request().url()).searchParams;
        return params.get('repo') === alpha &&
          params.get('measure') === 'refresh'
          ? route.fulfill({ json: report })
          : route.fallback();
      });
      await seedSettings(page, [alpha], mode);
      await page.goto('/');
      await settled(page);
      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        mode,
      );
      const region = page.locator('.kingdom-region');
      await expect(region).toHaveAttribute('data-kingdom-visible', '');
      const actors = [
        ['[data-road-issue="1"] .codex .adventurer-avatar', 'attack'],
        ['[data-road-issue="1"] .codex .adventurer-role', 'attack'],
        ['[data-road-issue="3"] .claude .adventurer-avatar', 'review-nod'],
        ['[data-road-issue="3"] .claude .adventurer-role', 'read-scroll'],
        [
          '[data-road-issue="4"] [data-party-role="validator"][data-active] .adventurer-avatar',
          'review-nod',
        ],
        [
          '[data-road-issue="4"] [data-party-role="validator"][data-active] .adventurer-role',
          'read-scroll',
        ],
        ['[data-road-pr="11"] .codex .adventurer-avatar', 'forge-test'],
        ['[data-road-pr="11"] .codex .adventurer-role', 'forge-hammer'],
        ['[data-road-pr="12"] .facility-tool', 'forge-hammer'],
        ['[data-road-pr="13"] .facility-tool', 'read-scroll'],
      ];
      const poses = () =>
        region.evaluate(
          (node, selectors) =>
            selectors.map((selector) => {
              const target = node.querySelector(selector);
              if (!target) throw new Error(`자세 확인 대상 없음: ${selector}`);
              const style = getComputedStyle(target);
              const { transform } = style;
              const neutral =
                transform === 'none' || new DOMMatrix(transform).isIdentity;
              return {
                name: style.animationName,
                duration: style.animationDuration,
                state: style.animationPlayState,
                transform: neutral ? 'none' : transform,
              };
            }),
          actors.map(([selector]) => selector),
        );
      const rest = actors.map(([, name]) => ({
        name,
        duration: '1s',
        state: 'paused',
        transform: 'none',
      }));
      expect(await poses()).toEqual(rest);
      await page.clock.runFor(499);
      expect(await poses()).toEqual(rest);
      await page.clock.runFor(1);
      const work = await poses();
      expect(work.map(({ transform }) => transform)).not.toContain('none');
      expect(work.map((pose) => ({ ...pose, transform: 'none' }))).toEqual(
        rest,
      );

      // 작업 자세에서 새 보고서를 반영해도 다음 전환은 밀리지 않습니다.
      await page.clock.runFor(250);
      if (width === 360) {
        await page.getByRole('button', { name: '상단 도구 열기' }).click();
      }
      review.title = '갱신된 리뷰 과제';
      report.updatedAt = '2026-11-22T03:00:01Z';
      await page.getByRole('button', { name: '새로 고침' }).click();
      await expect(region.locator('[data-road-issue="3"]')).toHaveAttribute(
        'title',
        /갱신된 리뷰 과제/,
      );
      await settled(page);
      expect(await poses()).toEqual(work);

      for (let phase = 1; phase < 20; phase++) {
        const [current, next] = phase % 2 ? [work, rest] : [rest, work];
        await page.clock.runFor(phase === 1 ? 249 : 499);
        expect(await poses(), `${phase}단계 유지`).toEqual(current);
        await page.clock.runFor(1);
        expect(await poses(), `${phase}단계 전환`).toEqual(next);
      }

      const measured = await page.evaluate(takePoseWork);
      expect(measured.documentReads).toBe(0);
      expect(measured.writes.length).toBeGreaterThanOrEqual(20);
      expect([...new Set(measured.writes)]).toEqual(['kingdom']);
      await page.clock.runFor(500);
      expect(await poses()).toEqual(work);
      expect(await page.evaluate(takePoseWork)).toEqual({
        ...noPoseWork,
        writes: ['kingdom'],
      });
      const expectClockStopped = async () => {
        await page.evaluate(takePoseWork);
        await page.clock.runFor(1_000);
        expect(await page.evaluate(takePoseWork)).toEqual(noPoseWork);
        expect(
          await region.evaluate((node) =>
            getComputedStyle(node).getPropertyValue('--motion-pose'),
          ),
        ).toBe('');
      };
      const outside = await page.addStyleTag({
        content: '.kingdom-region { transform: translateY(200vh); }',
      });
      await expect(region).not.toHaveAttribute('data-kingdom-visible', '');
      expect(await poses()).toEqual(rest);
      await expectClockStopped();
      await outside.evaluate((node) => {
        node.parentNode?.removeChild(node);
      });
      await expect(region).toHaveAttribute('data-kingdom-visible', '');
      expect(await poses()).toEqual(work);

      await page.emulateMedia({ reducedMotion: 'reduce' });
      await expect.poll(poses).toEqual(
        actors.map(() => ({
          name: 'none',
          duration: '0s',
          state: 'running',
          transform: 'none',
        })),
      );
      await expectClockStopped();
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await expect.poll(poses).toEqual(work);

      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await expect(region).not.toHaveAttribute('data-kingdom-visible', '');
      expect(await poses()).toEqual(rest);
      await expectClockStopped();
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', {
          value: 'visible',
        });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await expect(region).toHaveAttribute('data-kingdom-visible', '');
      expect(await poses()).toEqual(work);
      await page.clock.runFor(500);
      expect(await poses()).toEqual(rest);
    });
  }
}

test('반복 동작이 없으면 자세 시계가 쉬고 새 동작이 생기면 다시 움직인다', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const time = new Date('2026-11-22T03:00:00Z');
  await page.clock.install({ time });
  await page.clock.pauseAt(new Date(time.getTime() + 1_000));
  await page.addInitScript(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible' });
  });
  await page.addInitScript(installPoseProbe);
  await openWorld(page, [empty]);
  const region = page.locator('.kingdom-region');
  await expect(region).toHaveAttribute('data-kingdom-visible', '');
  const pose = () =>
    region.evaluate((node) =>
      getComputedStyle(node).getPropertyValue('--motion-pose'),
    );
  const expectIdle = async () => {
    expect(await pose()).toBe('');
    await page.evaluate(takePoseWork);
    await page.clock.runFor(1_500);
    expect(await page.evaluate(takePoseWork)).toEqual(noPoseWork);
    expect(await pose()).toBe('');
  };
  await expectIdle();

  const report = structuredClone(emptyReport);
  report.quests = [
    {
      number: 3,
      title: '작업 중인 과제',
      url: `https://github.com/${empty}/issues/3`,
      stage: 'developing',
      state: 'open',
      pulls: [],
      runs: [],
      adventurers: [{ agent: 'codex', roles: ['develop'], active: 'develop' }],
    },
  ];
  await page.route('**/api/github?**', (route) =>
    new URL(route.request().url()).searchParams.has('refresh')
      ? route.fulfill({ json: report })
      : route.fallback(),
  );
  const refresh = page.getByRole('button', { name: '새로 고침' });
  const actor = region.locator(
    '[data-road-issue="3"] .codex .adventurer-avatar',
  );
  await refresh.click();
  await expect(actor).toBeVisible();
  await expect
    .poll(async () => {
      await page.clock.runFor(500);
      return pose();
    })
    .toBe('-500ms');

  report.quests = [];
  report.updatedAt = '2026-11-22T03:00:02Z';
  await refresh.click();
  await expect(actor).toHaveCount(0);
  await settled(page);
  await expectIdle();
});

test('새로 고침 진행 표시는 매 프레임이 아니라 10단계로 차오른다', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.install({ time: new Date('2026-11-22T03:00:00Z') });
  // 익명 갱신 주기 60초를 6초 간격의 10단계로 나눕니다.
  await openWorld(page, [empty]);
  const fill = page.locator('.refresh-button .refresh-fill');
  await expect(fill).toHaveCSS('animation-play-state', 'paused');
  const scale = () =>
    fill.evaluate((node) => new DOMMatrix(getComputedStyle(node).transform).d);
  const values: number[] = [];
  for (let second = 0; second <= 13; second++) {
    values.push(await scale());
    await page.clock.runFor(1_000);
  }
  for (const value of values)
    expect(Math.abs(value * 10 - Math.round(value * 10))).toBeLessThan(1e-6);
  expect(values).toEqual([...values].sort((a, b) => a - b));
  expect(new Set(values).size).toBeGreaterThanOrEqual(2);
  expect(new Set(values).size).toBeLessThanOrEqual(4);
});

for (const width of [1280, 320, 360, 390, 411]) {
  for (const mode of ['world', 'simple'] as const) {
    test(`${width}px ${mode}: 노출된 조회 화살표만 네 자세를 순환하고 완료 후 진행률을 재개한다`, async ({
      page,
    }) => {
      const mobile = width !== 1280;
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      const time = new Date('2026-11-22T03:00:00Z');
      await page.clock.install({ time });
      await page.clock.pauseAt(new Date(time.getTime() + 1_000));
      await page.addInitScript(() => {
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          value: 'visible',
        });
      });
      await seedSettings(page, [alpha, empty], mode);

      let gate: Promise<void> | undefined;
      let release = () => {};
      const holdRound = () => {
        gate = new Promise<void>((resolve) => {
          release = resolve;
        });
      };
      const github = await mockGitHub(page, {
        hold: ({ kind, repo }) =>
          kind === 'report' && repo === empty ? gate : undefined,
      });
      const refresh = page.locator('.refresh-button');
      const icon = refresh.locator('svg');
      const bookmark = page.locator('.header-bookmark');
      const fills = page.locator('.refresh-button .refresh-fill');
      const bookmarkFill = bookmark.locator('.refresh-fill');
      const progress = mobile ? bookmarkFill : fills;
      const setTools = async (open: boolean) => {
        if (!mobile) return;
        if ((await bookmark.getAttribute('aria-expanded')) !== String(open)) {
          await bookmark.click();
        }
        await expect(bookmark).toHaveAttribute('aria-expanded', String(open));
      };
      const runningLoops = () =>
        page.evaluate(() =>
          document
            .getAnimations()
            .filter(
              (animation) =>
                animation.effect?.getTiming().iterations === Infinity &&
                animation.playState === 'running',
            )
            .map((animation) =>
              animation instanceof CSSAnimation
                ? animation.animationName
                : 'WAAPI',
            ),
        );
      const visibility = (value: 'visible' | 'hidden') =>
        page.evaluate((value) => {
          Object.defineProperty(document, 'visibilityState', { value });
          document.dispatchEvent(new Event('visibilitychange'));
        }, value);
      const poses = ['0deg', '90deg', '180deg', '270deg'];
      const rotation = () =>
        icon.evaluate((node) => getComputedStyle(node).rotate);
      const expectSpinning = async () => {
        await expect(icon).toHaveCSS('rotate', poses[0]);
        expect(await icon.evaluate((node) => node.getAnimations().length)).toBe(
          0,
        );
      };
      const expectStopped = async () => {
        await expect(icon).toHaveCSS('--refresh-pose', '');
        await page.clock.runFor(500);
        await expect(icon).toHaveCSS('rotate', 'none');
        await expect(icon).toHaveCSS('--refresh-pose', '');
      };
      const checkLoading = async (round: number, forced: boolean) => {
        await expect.poll(() => github.count('report', empty)).toBe(round);
        const requests = github.calls.filter(
          (call) => call.kind === 'report' && call.repo === empty,
        );
        expect(requests.at(-1)?.params.has('refresh')).toBe(forced);
        await expect(refresh).toHaveAttribute('aria-busy', 'true');
        await expect(fills).toHaveCount(0);
        await expect(bookmarkFill).toHaveCount(0);
        await setTools(true);
        await expect(icon).toBeVisible();
        await expect(refresh).toHaveCSS('cursor', 'progress');
        await expect(refresh).toHaveAccessibleDescription(/조회하고 있습니다/);
        await expect(refresh).toHaveCSS('background-color', 'rgb(21, 33, 47)');
        await expect(icon).toHaveCSS('color', 'rgb(188, 226, 255)');
        await expectSpinning();
        if (round === 1) {
          for (let phase = 0; phase < poses.length; phase++) {
            await page.clock.runFor(250);
            expect(await rotation()).toBe(poses[phase]);
            await page.clock.runFor(249);
            expect(await rotation()).toBe(poses[phase]);
            await page.clock.runFor(1);
            expect(await rotation()).toBe(poses[(phase + 1) % poses.length]);
          }
          await page.emulateMedia({ reducedMotion: 'reduce' });
          await expectStopped();
          await expect(icon).toHaveCSS('color', 'rgb(188, 226, 255)');
          await page.emulateMedia({ reducedMotion: 'no-preference' });
          await expectSpinning();
          await page.clock.runFor(500);
          expect(await rotation()).toBe(poses[1]);
          await visibility('hidden');
          await expectStopped();
          await visibility('visible');
          await expectSpinning();
        }
        await setTools(false);
        if (mobile) {
          await expect(refresh).toBeHidden();
          await expectStopped();
          const chevron = bookmark.locator('svg');
          await expect(chevron).toHaveCSS('color', 'rgb(156, 163, 175)');
          await expect(chevron).toHaveCSS('animation-name', 'none');
          await setTools(true);
          await expectSpinning();
          await page.clock.runFor(500);
          expect(await rotation()).toBe(poses[1]);
          await setTools(false);
        }
        await page.clock.runFor(1_000);
        await expect(refresh).toHaveAttribute('aria-busy', 'true');
        expect(await rotation()).toBe(mobile ? 'none' : poses[2]);
      };
      const completeRound = async () => {
        release();
        gate = undefined;
        await expect(refresh).toHaveAttribute('aria-busy', 'false');
        await expect(refresh).not.toHaveCSS('cursor', 'progress');
        await expect(icon).toHaveCSS('animation-name', 'none');
        await expect(icon).toHaveCSS('color', 'rgb(165, 225, 188)');
        await expect(progress).toHaveCSS('background-color', 'rgb(52, 73, 90)');
        await expect(progress).toHaveCSS('animation-play-state', 'paused');
        const duration = await progress.evaluate((node) => {
          const timing = node.getAnimations()[0]?.effect?.getTiming();
          if (typeof timing?.duration !== 'number') {
            throw new Error('단계식 진행률 애니메이션이 없습니다.');
          }
          return timing.duration;
        });
        const scale = () =>
          progress.evaluate(
            (node) => new DOMMatrix(getComputedStyle(node).transform).d,
          );
        const step = duration / 10;
        expect(await scale()).toBe(0);
        await page.clock.fastForward(step - 1);
        expect(await scale()).toBe(0);
        await page.clock.fastForward(1);
        expect(await scale()).toBeCloseTo(0.1, 6);
        expect(await rotation()).toBe('none');
        expect(await runningLoops()).toEqual([]);
        return duration - step;
      };

      try {
        holdRound();
        await page.goto('/');
        await expect(page.locator('[data-display-mode]')).toHaveAttribute(
          'data-display-mode',
          mode,
        );
        await checkLoading(1, false);
        const untilAuto = await completeRound();

        holdRound();
        await page.clock.fastForward(untilAuto);
        await checkLoading(2, false);
        await completeRound();

        holdRound();
        await setTools(true);
        await refresh.click();
        await checkLoading(3, true);
        await completeRound();
      } finally {
        release();
      }

      const active = page.getByRole('region', { name: /alpha/i });
      await expect
        .poll(() =>
          active.evaluate(
            (node) =>
              node
                .getAnimations({ subtree: true })
                .filter(
                  (animation) =>
                    animation.effect?.getTiming().iterations === Infinity &&
                    animation.playState === 'paused',
                ).length,
          ),
        )
        .toBeGreaterThan(0);
      await active.locator('.kingdom').click();
      await expect(page.getByRole('dialog')).toBeVisible();
      expect(await runningLoops()).toEqual([]);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);

      await setTools(true);
      await page.getByRole('button', { name: '저장소 관리' }).click();
      const order = page.getByRole('dialog', { name: '저장소 관리' });
      const row = order.locator('.repository-edit-list > li').first();
      const handle = row.locator('.repository-edit-handle');
      await handle.scrollIntoViewIfNeeded();
      const box = await handle.boundingBox();
      if (!box) throw new Error('드래그할 왕국 핸들이 없습니다.');

      // CSS/WAAPI 목록에는 드래그의 자바스크립트 프레임이 포함되지 않는다.
      await page.evaluate(() => {
        const root = document.documentElement;
        const request = window.requestAnimationFrame.bind(window);
        let count = 0;
        window.requestAnimationFrame = (callback) => {
          root.dataset.requestedFrames = String(++count);
          return request(callback);
        };
      });
      const frames = () =>
        page.locator('html').getAttribute('data-requested-frames');
      const beforeDrag = await frames();
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await expect(row).toHaveAttribute('data-dragging', 'true');
      await page.mouse.move(x, y + 10);
      await page.clock.runFor(64);
      expect(await frames()).not.toBe(beforeDrag);
      await page.mouse.up();
      await expect(order.locator('[data-dragging]')).toHaveCount(0);
      await page.clock.runFor(500);
      const afterDrag = await frames();
      await page.clock.runFor(500);
      expect(await frames()).toBe(afterDrag);
      expect(await runningLoops()).toEqual([]);
    });
  }
}

test.describe('모바일 책갈피의 갱신', () => {
  test.use({
    viewport: { width: 320, height: 800 },
    hasTouch: true,
    reducedMotion: 'no-preference',
  });

  test('개폐는 요청을 보내지 않고 새로 고침만 강제 갱신한다', async ({
    page,
  }) => {
    await page.clock.setFixedTime(new Date('2026-11-22T03:00:00Z'));
    const github = await mockGitHub(page);
    await seedSettings(page, [empty]);
    await page.goto('/');
    const refresh = page.locator('.refresh-button');
    await expect(refresh).toBeHidden();
    await expect(refresh).toHaveAttribute('aria-busy', 'false');
    expect(github.count('report')).toBe(1);
    const before = github.calls.length;
    const open = page.getByRole('button', { name: '상단 도구 열기' });
    await expect(open).toHaveAttribute('aria-expanded', 'false');
    const fill = page.locator('.header-bookmark .refresh-fill');
    const refreshFill = page.locator('.refresh-button .refresh-fill');
    await expect(fill).toHaveCSS('animation-duration', '60s');
    const progress = await fill.elementHandle();
    const refreshVisibility = () =>
      refresh.evaluate((node) => getComputedStyle(node).visibility);

    await open.tap();
    expect(await refreshVisibility()).toBe('visible');
    await expect(refreshFill).toHaveCSS('animation-duration', '60s');
    await page.getByRole('button', { name: '상단 도구 접기' }).tap();
    expect(await refreshVisibility()).toBe('hidden');
    await open.tap();
    expect(await refreshVisibility()).toBe('visible');
    await settled(page);
    expect(github.calls).toHaveLength(before);
    expect(await progress?.evaluate((node) => node.isConnected)).toBe(true);

    await page.getByRole('button', { name: '새로 고침' }).tap();
    await expect.poll(() => github.calls.length).toBe(before + 1);
    await settled(page);
    const extra = github.calls.slice(before);
    expect(summary(extra)).toEqual([`report ${empty}`]);
    expect(extra[0].params.get('refresh')).toBe('1');
  });
});

for (const [developer, reviewer] of [
  ['codex', 'claude'],
  ['claude', 'codex'],
] as const) {
  test(`PR 리뷰가 재개되면 캐릭터도 다시 움직인다 (${developer} 개발)`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });

    await mockGitHub(page);
    await seedSettings(page, [alpha]);
    const report = structuredClone(alphaReport);
    const pull = report.forges!.find((item) => item.number === 11)!;
    pull.adventurers = [];
    await page.route('**/api/github?**', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get('repo') === alpha && params.has('branches'))
        await route.fulfill({ json: report });
      else await route.fallback();
    });
    await page.goto('/');
    await settled(page);
    const marker = page.getByRole('button', { name: /PR #11/ });
    pull.automationParticipated = true;
    for (const reviewing of [false, true, false, true]) {
      const avatar = marker.locator(
        '[data-party-role="reviewer"] .adventurer-avatar',
      );
      pull.stage = reviewing ? 'reviewing' : 'idle';
      pull.adventurers = [
        {
          agent: reviewer,
          roles: ['review'],
          active: reviewing ? 'review' : undefined,
        },
        { agent: developer, roles: ['develop'] },
      ];
      await page.getByRole('button', { name: '새로 고침' }).click();
      const party = marker.locator('.adventurer-party .adventurer');
      await expect(party).toHaveCount(3);
      const leader = party.nth(0).locator('.resting-party-leader');
      await expect(leader).toHaveCount(1);
      await expect(leader).toHaveCSS('opacity', '1');
      await expect(leader).toHaveCSS('filter', 'none');
      await expect(party.nth(1)).toHaveAttribute(
        'data-party-role',
        'developer',
      );
      await expect(party.nth(2)).toHaveAttribute('data-party-role', 'reviewer');
      await expect(avatar).toHaveAttribute('data-sprite', 'adventurerClaude');
      const developerAvatar = party.nth(1).locator('.adventurer-avatar');
      await expect(developerAvatar).toHaveCSS('opacity', '1');
      await expect(developerAvatar).toHaveCSS('animation-name', 'none');
      await expect(avatar).toHaveCSS('opacity', '1');
      await expect(avatar).toHaveCSS(
        'animation-name',
        reviewing ? 'review-nod' : 'none',
      );
      if (reviewing)
        await expect(avatar).toHaveCSS('animation-iteration-count', 'infinite');
    }
  });
}

test('PR 없는 이슈에도 다음 갱신에서 작업 중인 담당자가 나타난다', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openWorld(page);
  const marker = page.locator('[data-road-issue="3"]');
  const avatar = marker.locator('.codex .adventurer-avatar');
  await expect(marker).toBeVisible();
  await expect(avatar).toHaveCount(0);
  const report = structuredClone(alphaReport);
  const issue = report.quests.find((item) => item.number === 3)!;
  issue.stage = 'developing';
  issue.adventurers = [
    { agent: 'codex', roles: ['develop'], active: 'develop' },
  ];
  await page.route('**/api/github?**', (route) =>
    new URL(route.request().url()).searchParams.has('refresh')
      ? route.fulfill({ json: report })
      : route.fallback(),
  );
  await page.getByRole('button', { name: '새로 고침' }).click();
  await expect(avatar).toBeVisible();
  await expect(avatar).toHaveCSS('animation-name', 'attack');
});

test('인증 갱신 캐시는 탭에만 남고 접근 거부 시 이전 왕국 데이터를 비운다', async ({
  page,
}) => {
  await mockGitHub(page);
  await page.addInitScript((repo) => {
    localStorage.setItem(
      'agentopia.github-settings',
      JSON.stringify({
        version: 2,
        token: 'github_pat_ui_test',
        repositories: [{ slug: repo, private: true }],
      }),
    );
  }, alpha);
  const requests: [string, string | null, string | undefined][] = [];
  const full = 'v2.signed.initial.fixture-payload';
  const renewal = 'v2.signed.renewed';
  let deny = false;
  await page.route('**/api/github?**', async (route) => {
    const req = route.request();
    if (new URL(req.url()).searchParams.get('measure') !== 'refresh')
      return route.fallback();
    requests.push([
      req.method(),
      req.postData(),
      req.headers()['x-agentopia-refresh-repeat'],
    ]);
    if (deny)
      return route.fulfill({
        status: 403,
        json: { error: '접근 권한이 없습니다.' },
      });
    const ticket =
      req.headers()['x-agentopia-cache-renewal'] === '1' &&
      req.method() === 'POST'
        ? { refreshTicketRenewal: renewal }
        : { refreshTicket: full };
    return route.fulfill({ json: { ...alphaReport, ...ticket } });
  });
  await page.goto('/');
  await expect(page.locator('.monster-marker').first()).toBeVisible();
  const refresh = page.getByRole('button', { name: '새로 고침' });
  await refresh.click();
  await expect.poll(() => requests.at(-1)).toEqual(['POST', full, '1']);
  deny = true;
  await refresh.click();
  await expect(page.locator('.monster-marker')).toHaveCount(0);
  await expect(page.locator('.facility-marker')).toHaveCount(0);
  expect(new URL(page.url()).searchParams.getAll('repo')).toEqual([alpha]);
  expect(page.url()).not.toContain('github_pat_ui_test');
  expect(requests).toEqual([
    ['GET', null, '0'],
    ['POST', full, '1'],
    ['POST', `${renewal}.fixture-payload`, '1'],
  ]);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(
    'fixture-payload',
  );
  await refresh.click();
  await expect.poll(() => requests.at(-1)).toEqual(['GET', null, '1']);
});

for (const mode of ['world', 'simple'] as const) {
  test(`같은 리포트를 재사용하고 부분 실패와 변경을 반영한다 (${mode})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await mockGitHub(page);
    await seedSettings(page, [alpha], mode);
    const rounds: { revision?: string; forced: boolean }[] = [];
    const version = 'a'.repeat(64);
    await page.route('**/api/github?**', async (route) => {
      const request = route.request();
      const params = new URL(request.url()).searchParams;
      if (params.get('measure') !== 'refresh') return route.fallback();
      rounds.push({
        revision: request.headers()['x-agentopia-report-revision'],
        forced: params.get('refresh') === '1',
      });
      if (rounds.length === 1)
        return route.fulfill({
          json: { ...alphaReport, reportRevision: version },
        });
      if (rounds.length === 2)
        return route.fulfill({
          json: {
            reportRevision: version,
            reportUnchanged: true,
            updatedAt: '2026-11-22T03:00:01Z',
            warnings: ['Actions'],
            unverified: { issues: [1], pulls: [11] },
          },
        });
      return route.fulfill({
        json: {
          ...alphaReport,
          reportRevision: 'b'.repeat(64),
          quests: alphaReport.quests.map((quest) =>
            quest.number === 1 ? { ...quest, title: '변경된 과제' } : quest,
          ),
        },
      });
    });
    await page.goto('/');
    await expect(page.locator('[data-display-mode]')).toHaveAttribute(
      'data-display-mode',
      mode,
    );
    const issue = page.getByRole('button', { name: /^이슈 #1 · / });
    await expect(issue).toHaveAccessibleName(/지도 개편/);
    const refresh = page.getByRole('button', { name: '새로 고침' });
    await refresh.click();
    await expect(issue).toHaveAttribute('data-recovery', 'unverified');
    await expect(issue).toHaveAccessibleName(/지도 개편/);
    await settled(page);
    await refresh.click();
    await expect(issue).toHaveAccessibleName(/변경된 과제/);
    await expect(issue).not.toHaveAttribute('data-recovery', 'unverified');
    expect(rounds).toEqual([
      { revision: 'none', forced: false },
      { revision: version, forced: true },
      { revision: version, forced: true },
    ]);
  });
}

test('리포트 복구 요청의 API 소비량은 같은 갱신 회차에 합산한다', async ({
  page,
}) => {
  await mockGitHub(page);
  await seedSettings(page, [alpha], 'simple');
  const revisions: (string | undefined)[] = [];
  const version = 'a'.repeat(64);
  await page.route('**/api/github?**', (route) => {
    const request = route.request();
    const params = new URL(request.url()).searchParams;
    if (params.get('measure') !== 'refresh') return route.fallback();
    revisions.push(request.headers()['x-agentopia-report-revision']);
    expect(request.headers()['x-agentopia-refresh-cycle']).toBeUndefined();
    const consumed = revisions.length === 1 ? 2 : 3;
    return route.fulfill({
      headers: {
        'X-Agentopia-GitHub-Usage': JSON.stringify({
          core: { used: 25, limit: 100 },
          target: 'report',
          cost: { coreRequests: consumed },
          refresh: { consumed, limit: 100 },
        }),
      },
      json:
        revisions.length === 1
          ? { reportUnchanged: true, reportRevision: version }
          : { ...alphaReport, reportRevision: version },
    });
  });

  await page.goto('/');
  await expect(page.getByRole('button', { name: /^이슈 #1 · / })).toBeVisible();
  await settled(page);
  expect(revisions).toEqual(['none', 'none']);
  await expect(
    page.getByRole('button', { name: /^GitHub API 사용량/ }),
  ).toHaveAccessibleName('GitHub API 사용량 +5.0% · 25.0%');

  await page.getByRole('button', { name: '새로 고침' }).click();
  await settled(page);
  expect(revisions).toEqual(['none', 'none', version]);
  await expect(
    page.getByRole('button', { name: /^GitHub API 사용량/ }),
  ).toHaveAccessibleName('GitHub API 사용량 +3.0% · 25.0%');
});

for (const width of [390, 1280]) {
  test(`${width}px: 갱신 실패를 확인 중으로 표시하고 다음 성공에서 복구한다`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await openWorld(page, [alpha]);
    const issue = page.getByRole('button', { name: /^이슈 #1 · / });
    let mode: 'partial' | 'failure' | 'success' = 'partial';
    let forced = 0;
    await page.route('**/api/github?**', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (
        params.get('repo') !== alpha ||
        params.get('refresh') !== '1' ||
        params.has('summary') ||
        params.has('activity') ||
        params.has('heritage')
      )
        return route.fallback();
      forced++;
      if (mode === 'failure')
        return route.fulfill({
          status: 502,
          json: { error: 'GitHub 일시 오류' },
        });
      return route.fulfill({
        json:
          mode === 'partial'
            ? {
                ...alphaReport,
                unverified: { issues: [1], pulls: [11] },
                warnings: ['Actions'],
              }
            : alphaReport,
      });
    });
    const refresh = page.getByRole('button', { name: '새로 고침' });
    const clickRefresh = async () => {
      if (width === 390) {
        const bookmark = page.locator('.header-bookmark');
        if ((await bookmark.getAttribute('aria-expanded')) === 'false')
          await page.getByRole('button', { name: '상단 도구 열기' }).click();
        await expect(page.locator('.header-tools')).toHaveAttribute(
          'data-open',
          'true',
        );
      }
      const expectedRequests = forced + 1;
      await refresh.click();
      await expect.poll(() => forced).toBe(expectedRequests);
      await settled(page);
    };
    const icon = refresh.locator('svg');
    const fill = refresh.locator('.refresh-fill');
    await clickRefresh();
    await expect(icon).toHaveCSS('color', 'rgb(230, 196, 136)');
    await expect(fill).toHaveCSS('background-color', 'rgb(52, 73, 90)');
    await expect(refresh).toHaveAccessibleDescription(/일부 GitHub 기록/);
    await expect(issue).toHaveAttribute('data-recovery', 'unverified');
    await expect(
      page.getByRole('button', { name: /^PR #11 · / }),
    ).toHaveAttribute('data-recovery', 'unverified');
    await issue.click();
    const dialog = page.getByRole('dialog', { name: '이슈 #1' });
    await expect(dialog.locator('time[datetime]').first()).toHaveAttribute(
      'datetime',
      alphaReport.updatedAt,
    );
    await dialog.getByRole('button', { name: '닫기' }).click();

    mode = 'failure';
    await clickRefresh();
    await expect(icon).toHaveCSS('color', 'rgb(255, 182, 173)');
    await expect(fill).toHaveCSS('background-color', 'rgb(52, 73, 90)');
    await expect(refresh).toHaveAccessibleDescription(/모든 왕국.*실패/);
    await expect(issue).toHaveAccessibleName(/확인 중/);
    mode = 'success';
    await clickRefresh();
    await expect(icon).toHaveCSS('color', 'rgb(165, 225, 188)');
    await expect(refresh).toHaveAccessibleDescription(/조회를 완료했습니다/);
    await expect(issue).not.toHaveAccessibleName(/확인 중/);
    expect(forced).toBe(3);
  });
}

test('잔여량이 0이면 초기화 뒤 확인된 할당량으로만 점진적으로 복귀한다', async ({
  page,
}) => {
  const time = new Date('2026-11-22T03:00:00Z');
  await page.clock.install({ time });
  await page.clock.pauseAt(new Date(time.getTime() + 1_000));
  await openWorld(page, [alpha, noPlaza], 'world');
  const refresh = page.getByRole('button', { name: '새로 고침' });
  const limit = 1_000;
  const reset = time.getTime() / 1000 + 121;
  let reports = 0;
  let checks = 0;
  await page.route('**/api/github?**', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.has('quota')) {
      checks++;
      return route.fulfill({
        json:
          checks === 1
            ? {}
            : { core: { limit, remaining: limit, reset: reset + 3600 } },
      });
    }
    if (params.get('measure') !== 'refresh') return route.fallback();
    reports++;
    if (checks === 2) return route.fulfill({ json: alphaReport });
    return route.fulfill({
      status: 429,
      headers: {
        'X-Agentopia-GitHub-Usage': JSON.stringify({
          core: { limit, remaining: 0, used: limit, reset },
        }),
      },
      json: {
        error: 'GitHub API 사용 한도에 도달했습니다.',
        rateLimited: true,
      },
    });
  });

  await refresh.click();
  await expect.poll(() => reports).toBe(2);
  await settled(page);
  await expect(refresh).toHaveAttribute('data-status', 'failed');
  await expect(refresh).toHaveAccessibleDescription(/다음 재시도까지 약 \d+초/);
  await expect(refresh.locator('svg')).toHaveCSS('animation-name', 'none');
  const usage = page.getByRole('button', { name: /GitHub API 사용량/ });
  await expect(usage).toContainText('100.0%');
  await usage.hover();
  await expect(page.getByRole('tooltip')).toContainText(
    'REST API 예산 재확인 대기',
  );
  await expect(page.getByRole('tooltip')).toContainText('120초');
  await refresh.click();
  await page.clock.fastForward(119_000);
  expect(checks).toBe(0);
  expect(reports).toBe(2);
  await page.clock.fastForward(1_000);
  await expect.poll(() => checks).toBe(1);
  await settled(page);
  await refresh.click();
  await page.clock.fastForward(29_000);
  expect(checks).toBe(1);
  expect(reports).toBe(2);
  await page.clock.fastForward(1_000);
  await expect.poll(() => checks).toBe(2);
  await settled(page);
  await usage.hover();
  await expect(page.getByRole('tooltip')).toContainText('점진적 복귀');
  await refresh.click();
  await page.clock.fastForward(89_000);
  expect(reports).toBe(2);
  await page.clock.fastForward(1_000);
  await expect.poll(() => reports).toBe(4);
  await settled(page);
});

test('제한 상태에서 시작하지 않은 왕국을 연기하고 다음 회차에서 우선 확인한다', async ({
  page,
}) => {
  const time = new Date('2026-11-22T03:00:00Z');
  await page.clock.install({ time });
  await page.clock.pauseAt(new Date(time.getTime() + 1_000));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { value: true });
  });
  await mockGitHub(page);
  await seedSettings(page, [alpha, empty, added], 'world');
  const reports: string[] = [];
  const limitedQueries: URLSearchParams[] = [];
  await page.route('**/api/github?**', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('measure') !== 'refresh') return route.fallback();
    reports.push(params.get('repo')!);
    if (params.has('limited')) limitedQueries.push(params);
    return route.fulfill({
      headers: {
        'X-Agentopia-GitHub-Usage': JSON.stringify({
          core: {
            limit: 1_000,
            remaining: 300,
            reset: time.getTime() / 1000 + 3601,
          },
          refresh: { consumed: 4 },
        }),
      },
      json: emptyReport,
    });
  });
  await page.goto('/');
  await expect.poll(() => reports.length).toBe(2);
  await settled(page);
  const usage = page.getByRole('button', { name: /GitHub API 사용량/ });
  await usage.hover();
  await expect(page.getByRole('tooltip')).toContainText('왕국 순환');
  await expect(page.getByRole('tooltip')).toContainText('288초');
  await page.evaluate(() => {
    for (const value of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value,
      });
      document.dispatchEvent(new Event('visibilitychange'));
    }
    window.dispatchEvent(new Event('focus'));
  });
  await page.getByRole('button', { name: '새로 고침' }).click();
  await page.clock.fastForward(287_000);
  expect(reports).toHaveLength(2);
  await page.clock.fastForward(1_000);
  await expect.poll(() => reports.length).toBe(3);
  await settled(page);
  expect(new Set(reports)).toEqual(new Set([alpha, empty, added]));
  expect(limitedQueries).toHaveLength(1);
  expect(limitedQueries[0].get('revalidateLists')).toBe('1');
  expect(limitedQueries[0].has('branches')).toBe(false);
  expect(limitedQueries[0].get('history')).toBe('cached');
});

test('Retry-After를 기다리며 양수 잔여량과 수동 갱신 제한을 유지한다', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2026-11-22T03:00:00Z') });
  await openWorld(page, [alpha], 'world');
  await settled(page);
  let requests = 0;
  await page.route('**/api/github?**', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('measure') !== 'refresh') return route.fallback();
    requests++;
    await route.fulfill({
      status: requests === 1 ? 429 : 200,
      headers: {
        ...(requests === 1 ? { 'Retry-After': '90' } : {}),
        'X-Agentopia-GitHub-Usage': JSON.stringify({
          core: { limit: 100, remaining: 28, used: 72 },
        }),
      },
      json:
        requests === 1
          ? { error: 'GitHub API 사용 한도에 도달했습니다.' }
          : alphaReport,
    });
  });
  const refresh = page.getByRole('button', { name: '새로 고침' });
  await refresh.click();
  await expect(page.locator('.github-usage-value')).toContainText('72.0%');
  await settled(page);
  await refresh.click();
  await settled(page);
  await expect(refresh).toHaveAttribute('data-status', 'failed');
  const configure = (slugs: string[]) =>
    page.evaluate((slugs) => {
      const url = new URL(location.href);
      url.searchParams.delete('repo');
      for (const slug of slugs) url.searchParams.append('repo', slug);
      history.replaceState(history.state, '', url);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }, slugs);
  await configure([alpha, empty]);
  // 아직 조회하지 않은 새 왕국은 실패로 집계하지 않는다.
  await expect(refresh).toHaveAttribute('data-status', 'partial');
  await expect(refresh).toHaveAccessibleDescription(/다음 재시도까지/);
  expect(requests).toBe(1);
  await configure([alpha]);
  await expect(refresh).toHaveAttribute('data-status', 'failed');
  await page.clock.fastForward(85_000);
  expect(requests).toBe(1);
  await page.clock.fastForward(6_000);
  await expect.poll(() => requests).toBe(2);
  await settled(page);
});

test('확인 시각과 장식 동작만 바뀌면 왕국 배치를 다시 측정하지 않는다', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    let reads = 0;
    const original = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function () {
      if (this.closest('.kingdoms')) reads++;
      return original.call(this);
    };
    Object.assign(window, {
      takeKingdomReads() {
        const count = reads;
        reads = 0;
        return count;
      },
    });
  });
  const takeReads = () =>
    page.evaluate(async () => {
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
      return (
        window as Window & { takeKingdomReads?: () => number }
      ).takeKingdomReads?.();
    });
  await mockGitHub(page);
  let report = alphaReport;
  await page.route(
    (url) =>
      url.pathname === '/api/github' && url.searchParams.get('repo') === alpha,
    async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.has('heritage') || params.has('repository'))
        return route.fallback();
      await route.fulfill({ json: report });
    },
  );

  const params = new URLSearchParams({ repo: alpha, mode: 'world' });
  await page.goto(`/?${params}`);
  await settled(page);
  expect(await takeReads()).toBeGreaterThan(0);
  // 글꼴 적용 등으로 크기가 바뀌면 범례 여백 계산이 다음 프레임에 한 번 더
  // 측정합니다. 첫 로드의 측정이 멎은 뒤를 기준으로 삼습니다.
  await expect.poll(takeReads).toBe(0);

  const refresh = async () => {
    const response = page.waitForResponse(
      (reply) => new URL(reply.url()).searchParams.get('refresh') === '1',
    );
    await page.getByRole('button', { name: '새로 고침' }).click();
    await response;
    await settled(page);
    return takeReads();
  };

  report = { ...alphaReport, updatedAt: '2026-12-01T00:00:00Z' };
  expect(await refresh()).toBe(0);

  const pose = () =>
    page
      .locator('.kingdom-region')
      .evaluate((region) =>
        getComputedStyle(region).getPropertyValue('--motion-pose'),
      );
  await expect.poll(pose).toMatch(/^(0ms|-500ms)$/);
  const previous = await pose();
  await expect.poll(pose, { intervals: [100] }).not.toBe(previous);
  expect(await takeReads()).toBe(0);

  report = {
    ...report,
    updatedAt: '2026-12-01T00:01:00Z',
    forges: [],
    branchPulls: [],
  };
  expect(await refresh()).toBeGreaterThan(0);
});

test('잠든 왕국은 조회하지 않고 왕궁에서 깨우면 즉시 최신 보고서를 조회한다', async ({
  page,
}) => {
  await page.clock.install();
  const github = await mockGitHub(page);
  await page.goto(
    `/?${new URLSearchParams({ repo: '~' + alpha, mode: 'simple' })}`,
  );
  const kingdom = page.getByRole('region', { name: 'alpha', exact: true });
  const palace = kingdom.getByRole('button', { name: 'alpha · 잠든 왕국' });
  await expect(palace).toBeVisible();
  const refresh = page.getByRole('button', { name: '새로 고침' });
  await expect(refresh).toBeDisabled();
  await expect(page.locator('.refresh-fill')).toHaveCount(0);
  await palace.click();
  const dialog = page.getByRole('dialog', { name: alpha });
  await expect(dialog.getByText('잠든 왕국')).toBeVisible();
  await page.clock.runFor(120_000);
  expect(github.calls.filter(({ repo }) => repo === alpha)).toHaveLength(0);
  await dialog.getByRole('button', { name: '왕국 깨우기' }).click();
  await expect.poll(() => github.count('report', alpha)).toBe(1);
  await dialog.getByRole('button', { name: '닫기' }).click();
  await expect(
    kingdom.getByRole('button', { name: /^이슈 #1 · / }),
  ).toBeVisible();
  expect(new URL(page.url()).searchParams.get('repo')).toBe(alpha);
  await kingdom.locator('.kingdom').click();
  await dialog.getByRole('button', { name: '왕국 잠들기' }).click();
  await dialog.getByRole('button', { name: '닫기' }).click();
  await expect(palace).toBeVisible();
  await expect(refresh).toBeDisabled();
  expect(new URL(page.url()).searchParams.get('repo')).toBe('~' + alpha);
  await page.clock.runFor(120_000);
  expect(github.count('report', alpha)).toBe(1);
});

test('잠든 왕국의 늦은 응답은 깨운 뒤에도 새 결과를 덮어쓰지 않는다', async ({
  page,
}) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let hold = false;
  const github = await mockGitHub(page, {
    hold: ({ kind, repo }) =>
      kind === 'report' && repo === alpha && hold ? held : undefined,
  });
  await seedSettings(page, [alpha, noPlaza]);
  await page.goto('/');
  await settled(page);
  const palace = page
    .getByRole('region', { name: 'alpha', exact: true })
    .locator('.kingdom');
  try {
    hold = true;
    await page.getByRole('button', { name: '새로 고침' }).click();
    await expect.poll(() => github.count('report', alpha)).toBe(2);
    await expect.poll(() => github.count('report', noPlaza)).toBe(2);
    await palace.click();
    const dialog = page.getByRole('dialog', { name: alpha });
    await dialog.getByRole('button', { name: '왕국 잠들기' }).click();
    await dialog.getByRole('button', { name: '닫기' }).click();
    await expect(palace).toHaveAttribute('aria-label', 'alpha · 잠든 왕국');
    await expect(
      page.getByRole('button', { name: '새로 고침' }),
    ).toHaveAttribute('aria-busy', 'false');
    hold = false;
    await palace.click();
    await page.getByRole('button', { name: '왕국 깨우기' }).click();
    await expect.poll(() => github.count('report', alpha)).toBe(3);
    await settled(page);
    expect(github.count('report', noPlaza)).toBe(2);
  } finally {
    release();
  }
});
