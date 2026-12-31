import type { Locator, Page } from '@playwright/test';
import type { PullQuest, Quest } from '../server/model.ts';
import {
  added,
  alpha,
  alphaHeritage,
  alphaReport,
  denied,
  empty,
  emptyReport,
  noPlaza,
  owner,
} from './fixtures.ts';
import { mockGitHub, openWorld, seedSettings, settled } from './github.ts';
import { expect, test } from './test.ts';

type Box = { x: number; y: number; width: number; height: number };

const layoutParty: NonNullable<Quest['partyRoles']> = [
  { role: 'leader', providers: [] },
  { role: 'developer', providers: [] },
  { role: 'reviewer', providers: [] },
  { role: 'validator', providers: [] },
];
const layoutRoles = layoutParty.map(({ role }) => role);

async function mockRefreshUsage(page: Page) {
  // 공통 모의 응답은 유지하고 alpha 갱신 응답에만 사용량을 넣습니다.
  await page.route('**/api/github?**', async (route) => {
    const { searchParams } = new URL(route.request().url());
    const otherQueries = [
      'owner',
      'heritage',
      'summary',
      'activity',
      'repository',
    ];
    if (
      searchParams.get('repo') !== alpha ||
      otherQueries.some((key) => searchParams.has(key))
    ) {
      await route.fallback();
      return;
    }
    await route.fulfill({
      headers: {
        'X-Agentopia-GitHub-Usage': JSON.stringify({
          core: { limit: 60, used: 15, remaining: 45 },
        }),
      },
      json: alphaReport,
    });
  });
}

function boxes(locator: Locator) {
  return locator.evaluateAll((nodes) =>
    nodes.map((node) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x, y, width, height };
    }),
  );
}

async function expectMarkerParty(marker: Locator, roles: readonly string[]) {
  await expect(marker).toHaveCount(1);
  const party = marker.locator('.adventurer-party');
  await expect(party).toHaveCount(roles.length ? 1 : 0);
  if (!roles.length) return;
  await expect(party.locator('.adventurer')).toHaveCount(roles.length);

  const { group, center, rows } = await party.evaluate((node) => {
    const map = node.closest('.map-viewport')!;
    const scale = Number(getComputedStyle(map).getPropertyValue('--map-scale'));
    function box(element: Element) {
      const { x, y, width, height } = element.getBoundingClientRect();
      return {
        x: x / scale,
        y: y / scale,
        width: width / scale,
        height: height / scale,
      };
    }
    const marker = box(node.parentElement!);
    return {
      group: box(node),
      center: marker.x + marker.width / 2,
      rows: Array.from(node.children, (row) =>
        Array.from(row.children, (member) => ({
          ...box(member),
          role: member.getAttribute('data-party-role'),
        })),
      ),
    };
  });
  const rowSizes = Array<number>(Math.floor(roles.length / 2)).fill(2);
  if (roles.length % 2) rowSizes.unshift(1);
  expect(rows.map((row) => row.length)).toEqual(rowSizes);
  const members = rows.flat();
  expect(members.map(({ role }) => role)).toEqual(roles);
  for (const { role, width, height } of members) {
    const size = role === 'leader' ? 32 : 28;
    expect(width).toBeCloseTo(size, 0);
    expect(height).toBeCloseTo(size, 0);
  }
  expect(group.x + group.width / 2).toBeCloseTo(center, 0);
  let widest = 0;
  let nextTop = group.y;
  for (const [left, right] of rows) {
    const last = right ?? left;
    const top = Math.min(left.y, last.y);
    widest = Math.max(widest, last.x + last.width - left.x);
    expect(top).toBeCloseTo(nextTop, 0);
    expect((left.x + last.x + last.width) / 2).toBeCloseTo(center, 0);
    if (right) {
      expect(right.x - left.x - left.width).toBeCloseTo(3, 0);
      expect(right.y + right.height / 2).toBeCloseTo(
        left.y + left.height / 2,
        0,
      );
    }
    nextTop = top + Math.max(left.height, last.height) + 3;
  }
  expect(group.width).toBeCloseTo(widest, 0);
  expect(group.y + group.height).toBeCloseTo(nextTop - 3, 0);
}

function afterKingdomLayout(page: Page) {
  return page.evaluate(async () => {
    // ResizeObserver reports after layout; the packing write is batched into
    // the following frame.
    for (let frame = 0; frame < 3; frame++)
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      );
  });
}

function relativeKingdomBoxes(flow: Locator) {
  return flow.evaluate((node) => {
    const origin = node.getBoundingClientRect();
    return Array.from(node.children, (child) => {
      const { x, y, width, height } = child.getBoundingClientRect();
      return { x: x - origin.x, y: y - origin.y, width, height };
    });
  });
}

function expectMasonryOrder(bounds: Box[]) {
  for (const [index, next] of bounds.entries()) {
    if (index === 0) continue;
    const previous = bounds[index - 1];
    expect(next.y).toBeGreaterThanOrEqual(previous.y);
    if (next.y === previous.y) expect(next.x).toBeGreaterThan(previous.x);
  }
}

function readScreenshotPixels(
  page: Page,
  png: string,
  points: [number, number][],
) {
  return page.evaluate(
    async ({ png, points }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('스크린샷을 읽을 수 없습니다.');
      context.drawImage(image, 0, 0);
      return points.map(([x, y]) =>
        Array.from(context.getImageData(x, y, 1, 1).data),
      );
    },
    { png, points },
  );
}

async function expectUsageBelowRefresh(page: Page) {
  const [refresh] = await boxes(page.locator('.refresh-button'));
  const [usage] = await boxes(page.locator('.refresh-usage'));
  expect(usage.y).toBeCloseTo(refresh.y + refresh.height, 1);
  expect(usage.x + usage.width).toBeCloseTo(refresh.x + refresh.width, 1);
}

function overlaps(a: Box, b: Box) {
  // 테두리가 맞닿는 정도(1px)는 겹침으로 보지 않습니다.
  return (
    a.x + a.width - 1 > b.x &&
    b.x + b.width - 1 > a.x &&
    a.y + a.height - 1 > b.y &&
    b.y + b.height - 1 > a.y
  );
}

function overlappingPairs(items: Box[]) {
  const pairs: [number, number][] = [];
  items.forEach((a, i) => {
    items.slice(i + 1).forEach((b, offset) => {
      if (overlaps(a, b)) pairs.push([i, i + 1 + offset]);
    });
  });
  return pairs;
}

/**
 * 성벽 안쪽 도형(위가 둥근 아치) 밖으로 모서리가 나간 요소의 이름을 돌려줍니다.
 * 화면 좌표를 성벽 SVG 좌표로 바꿔 판정하므로 지도 축소 배율과 무관합니다.
 */
function outsideWall(page: Page, selector: string) {
  return page.locator('.kingdom-area').evaluateAll((areas, selector) => {
    const outside: string[] = [];
    for (const area of areas) {
      const wall = area.querySelector<SVGSVGElement>('.kingdom-wall');
      const shape = wall?.querySelector<SVGPathElement>('defs path');
      const matrix = wall?.getScreenCTM()?.inverse();
      if (!shape || !matrix) throw new Error('성벽 도형을 찾지 못했습니다.');
      for (const node of area.querySelectorAll(selector)) {
        const box = node.getBoundingClientRect();
        // 유산 버튼의 위쪽 터치 영역은 성벽에 걸칠 수 있습니다. 보이는
        // 그림은 heritageArtGaps로 따로 검사합니다.
        const corners = [
          ...(node.matches('.heritage-slot')
            ? []
            : [
                [box.left, box.top],
                [box.right, box.top],
              ]),
          [box.left, box.bottom],
          [box.right, box.bottom],
        ];
        const inside = corners.every(([x, y]) =>
          shape.isPointInFill(new DOMPoint(x, y).matrixTransform(matrix)),
        );
        if (!inside)
          outside.push(node.getAttribute('aria-label') ?? node.className);
      }
    }
    return outside;
  }, selector);
}

for (const width of [1280, 411, 320]) {
  test.describe(`광장 짐과 지도 배치 (${width}px)`, () => {
    test.use({
      viewport: { width, height: 900 },
      hasTouch: width < 640,
      reducedMotion: 'reduce',
    });

    for (const mode of ['world', 'simple'] as const) {
      test(`${mode}: 최초 비교와 짐 단계 변경에도 배치가 유지된다`, async ({
        page,
      }) => {
        await mockGitHub(page);
        let commits: number | undefined;
        let reports = 0;
        await page.route('**/api/github?**', async (route) => {
          const params = new URL(route.request().url()).searchParams;
          const repo = params.get('repo');
          if (
            params.get('measure') !== 'refresh' ||
            (repo !== empty && repo !== alpha)
          ) {
            await route.fallback();
            return;
          }
          reports++;
          await route.fulfill({
            json: {
              ...(repo === alpha
                ? alphaReport
                : {
                    ...emptyReport,
                    branchInventory: {
                      defaultBranch: 'dev',
                      names: ['main', 'dev', 'topic'],
                      partial: false,
                    },
                  }),
              plazaBacklog:
                commits === undefined
                  ? undefined
                  : { palace: 'main', plaza: 'dev', commits },
            },
          });
        });
        await seedSettings(page, [empty, alpha], mode);
        await page.goto('/');
        await settled(page);
        await expect(page.locator('[data-display-mode]')).toHaveAttribute(
          'data-display-mode',
          mode,
        );
        // 빈 왕국의 광장을 좁혀 기존 대형 짐이 행의 오른쪽을 넘는 조건을 만듭니다.
        await page.addStyleTag({
          content: `
            .kingdom-region[aria-label='empty'] .branch-plaza {
              max-width: 104px;
              grid-template-columns: minmax(0, 1fr);
            }
          `,
        });
        if (width < 640) await page.locator('.header-bookmark').tap();
        const map = page.locator('.map-viewport');
        const narrow = page.getByRole('region', { name: 'empty', exact: true });
        await expect(narrow.locator('[data-road-key="topic"]')).toBeAttached();
        await expect(map.locator('.heritage-slot')).toHaveCount(3);
        const cargo = map.locator('.plaza-cargo');
        await expect(cargo).toHaveCount(0);

        const measure = () =>
          map.evaluate(async (node) => {
            await new Promise<void>((resolve) => {
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve()),
              );
            });
            const geometry = node.querySelectorAll(
              '.kingdom-region, .kingdom-area, .kingdom-wall, .branch-plaza, [data-road-role="plaza"], .branch-junction, .facility-marker',
            );
            return {
              scale: getComputedStyle(node).getPropertyValue('--map-scale'),
              scrollWidths: [
                document.documentElement.scrollWidth,
                node.scrollWidth,
                ...Array.from(geometry, (element) => element.scrollWidth),
              ],
              boxes: Array.from(geometry, (element) => {
                const { x, y, width, height } = element.getBoundingClientRect();
                return [x + scrollX, y + scrollY, width, height];
              }),
              roads: Array.from(
                node.querySelectorAll('[data-road-key]'),
                (path) => path.getAttribute('d'),
              ),
              walls: Array.from(
                node.querySelectorAll('.kingdom-wall'),
                (wall) => wall.getAttribute('viewBox'),
              ),
            };
          });
        const baseline = await measure();
        const refresh = page.locator('.refresh-button');
        for (const [count, stage] of [
          [0, 0],
          [1, 1],
          [5, 2],
          [10, 3],
          [0, 0],
        ]) {
          const previous = reports;
          commits = count;
          await refresh.click();
          await expect.poll(() => reports).toBeGreaterThan(previous);
          await settled(page);
          await expect(cargo).toHaveCount(stage ? 2 : 0);
          if (stage) {
            for (const pile of await cargo.all()) {
              await expect(pile).toHaveAttribute(
                'data-sprite',
                `plazaCargo${stage}`,
              );
            }
            const [pile] = await boxes(narrow.locator('.plaza-cargo'));
            const [plaza] = await boxes(narrow.locator('.branch-plaza'));
            expect(pile.width).toBeGreaterThan(0);
            expect(pile.x + pile.width).toBeLessThanOrEqual(
              plaza.x + plaza.width + 0.1,
            );
            expect(await outsideWall(page, '.plaza-cargo')).toEqual([]);
          }
          expect(await measure()).toEqual(baseline);
        }
      });
    }
  });
}

test.describe('모바일 하위 이슈 배치', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  for (const mode of ['world', 'simple'] as const) {
    test(`${mode}: 줄이 바뀐 하위 이슈도 부모 아래 가운데 정렬된다`, async ({
      page,
    }, testInfo) => {
      await openWorld(page, [alpha], mode);
      const childNumbers = Array.from(
        { length: 16 },
        (_, index) => 200 + index,
      );
      const quests = [199, ...childNumbers, 216, 217].map((number): Quest => ({
        ...alphaReport.quests[0],
        number,
        title: `모바일 배치 ${number}`,
        url: `https://github.com/${alpha}/issues/${number}`,
        state: 'open',
        stage: 'idle',
        parent: childNumbers.includes(number)
          ? 199
          : number === 217
            ? 216
            : undefined,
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
        await route.fulfill({ json: { ...alphaReport, quests } });
      });
      await page.reload();
      await settled(page);

      const kingdom = page.getByRole('region', { name: 'alpha', exact: true });
      const children = kingdom.getByRole('list', {
        name: '이슈 #199의 하위 이슈',
      });
      const issue = (number: number) =>
        kingdom.getByRole('button', {
          name: new RegExp(`^이슈 #${number} · `),
        });
      await expect(issue(199)).toBeVisible();
      await expect(issue(217)).toBeVisible();
      await expect(children.locator(':scope > li')).toHaveCount(
        childNumbers.length,
      );
      await expect(children).toHaveCSS('border-inline-start-width', '0px');
      await expect(children).toHaveCSS('padding-inline-start', '0px');

      const [parentBox] = await boxes(issue(199));
      const childBoxes = await boxes(children.locator(':scope > li'));
      const rows: Box[][] = [];
      for (const child of childBoxes) {
        const row = rows.find(([first]) => Math.abs(first.y - child.y) < 1);
        if (row) row.push(child);
        else rows.push([child]);
      }
      await testInfo.attach('부모와 하위 이슈의 줄별 위치', {
        body: JSON.stringify({ parentBox, rows }, null, 2),
        contentType: 'application/json',
      });
      expect(rows.length).toBeGreaterThan(1);
      expect(rows[0].length).toBeGreaterThan(1);
      for (const row of rows) {
        const left = Math.min(...row.map(({ x }) => x));
        const right = Math.max(...row.map(({ x, width }) => x + width));
        const parentCenter = parentBox.x + parentBox.width / 2;
        expect(Math.abs((left + right) / 2 - parentCenter)).toBeLessThanOrEqual(
          1,
        );
        expect(row[0].y + 1).toBeGreaterThanOrEqual(
          parentBox.y + parentBox.height,
        );
      }

      await issue(200).tap();
      await expect(
        page.getByRole('dialog', { name: '이슈 #200', exact: true }),
      ).toBeVisible();
    });
  }
});

function heritageArtGaps(area: Locator, expectHeritage = true) {
  return area.evaluate(async (node, expectHeritage) => {
    const wall = node.querySelector<SVGSVGElement>('.kingdom-wall');
    const shape = wall?.querySelector<SVGPathElement>('defs path');
    const palace = node.querySelector<HTMLImageElement | SVGSVGElement>(
      '.kingdom-crest',
    );
    const heritage = [
      ...node.querySelectorAll<HTMLImageElement | SVGSVGElement>(
        '.heritage-slot :is(img, svg)',
      ),
    ];
    const bridge = node.querySelector<HTMLImageElement>('.branch-bridge');
    const plaza = node.querySelector<HTMLImageElement>(
      '[data-road-role="plaza"] img',
    );
    if (!wall || !shape || !palace || (expectHeritage && !heritage.length))
      throw new Error('성벽, 유산 또는 왕궁 그림을 찾지 못했습니다.');
    const images: (HTMLImageElement | SVGSVGElement)[] = [palace, ...heritage];
    if (bridge && plaza) images.push(bridge, plaza);
    // 인라인 SVG 그림은 같은 크기의 이미지로 그려 투명 영역을 측정합니다.
    async function bitmap(art: HTMLImageElement | SVGSVGElement) {
      if (art instanceof HTMLImageElement) {
        await art.decode();
        return art;
      }
      const image = new Image();
      image.src = `data:image/svg+xml,${encodeURIComponent(
        new XMLSerializer().serializeToString(art),
      )}`;
      await image.decode();
      return image;
    }
    const sources = new Map(
      await Promise.all(
        images.map(async (art) => [art, await bitmap(art)] as const),
      ),
    );
    // 스타일 변경 뒤 ResizeObserver가 성벽 경로를 갱신할 때까지 기다립니다.
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
    const matrix = wall.getScreenCTM();
    if (!matrix) throw new Error('성벽의 화면 좌표를 찾지 못했습니다.');
    const inverse = matrix.inverse();

    function paintedColumns(art: HTMLImageElement | SVGSVGElement) {
      const canvas = document.createElement('canvas');
      // 이미지의 width처럼 지도 배율을 적용하기 전의 크기로 그립니다.
      const style = getComputedStyle(art);
      const width =
        art instanceof HTMLImageElement
          ? art.width
          : Math.round(parseFloat(style.width));
      const height =
        art instanceof HTMLImageElement
          ? art.height
          : Math.round(parseFloat(style.height));
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('그림의 투명 영역을 측정할 수 없습니다.');
      context.drawImage(sources.get(art)!, 0, 0, width, height);
      const { data } = context.getImageData(0, 0, width, height);
      const rect = art.getBoundingClientRect();
      const columns = Array.from({ length: width }, (_, x) => {
        let top = height;
        let bottom = 0;
        for (let y = 0; y < height; y++) {
          if (data[(y * width + x) * 4 + 3] < 16) continue;
          top = Math.min(top, y);
          bottom = y + 1;
        }
        if (!bottom) return undefined;
        return {
          x: rect.left + ((x + 0.5) * rect.width) / width,
          top: rect.top + (top * rect.height) / height,
          bottom: rect.top + (bottom * rect.height) / height,
        };
      });
      return { columns, rect };
    }

    const palaceArt = paintedColumns(palace);
    let above = Infinity;
    let below = Infinity;
    let heritageBottom = -Infinity;
    const heritagePaintInsets: { left: number; right: number }[] = [];
    for (const art of heritage) {
      const { columns, rect } = paintedColumns(art);
      const first = columns.findIndex(Boolean);
      if (first < 0) throw new Error('유산 그림의 보이는 영역이 없습니다.');
      let last = columns.length - 1;
      while (!columns[last]) last--;
      const columnWidth = rect.width / columns.length;
      heritagePaintInsets.push({
        left: first * columnWidth,
        right: (columns.length - 1 - last) * columnWidth,
      });
      for (const column of columns) {
        if (!column) continue;
        heritageBottom = Math.max(heritageBottom, column.bottom);
        const point = new DOMPoint(column.x, column.top).matrixTransform(
          inverse,
        );
        let low = 0;
        let high = wall.viewBox.baseVal.height / 2;
        // 경로 중심선 대신 6px 성벽 선의 안쪽을 보수적으로 측정합니다.
        for (let step = 0; step < 12; step++) {
          const y = (low + high) / 2;
          const inside = [-3, 3].every((offset) =>
            shape.isPointInFill(new DOMPoint(point.x + offset, y - 3)),
          );
          if (inside) high = y;
          else low = y;
        }
        above = Math.min(above, point.y - high);

        const palaceX = Math.floor(
          ((column.x - palaceArt.rect.left) / palaceArt.rect.width) *
            palaceArt.columns.length,
        );
        const palaceColumn = palaceArt.columns[palaceX];
        if (palaceColumn)
          below = Math.min(
            below,
            (palaceColumn.top - column.bottom) / matrix.d,
          );
      }
    }
    if (Number.isFinite(heritageBottom) && below === Infinity) {
      // Narrow bars may have no painted column in common with the palace.
      // Measure the vertical gap between the painted bounds in that case.
      const palaceTop = Math.min(
        ...palaceArt.columns.flatMap((column) => (column ? [column.top] : [])),
      );
      below = (palaceTop - heritageBottom) / matrix.d;
    }
    if (heritage.length && (!Number.isFinite(above) || !Number.isFinite(below)))
      throw new Error('유산 그림 위아래의 간격을 측정하지 못했습니다.');

    const label = node.querySelector('.kingdom-label strong');
    if (!label) throw new Error('왕궁 이름을 찾지 못했습니다.');
    const labelBox = label.getBoundingClientRect();
    const halfColumn = palaceArt.rect.width / palaceArt.columns.length / 2;
    const palaceInside =
      palaceArt.columns.some(Boolean) &&
      palaceArt.columns.every(
        (column) =>
          !column ||
          insideMasonry(
            column.x - halfColumn,
            column.top,
            column.x + halfColumn,
            column.bottom,
          ),
      ) &&
      insideMasonry(
        labelBox.left,
        labelBox.top,
        labelBox.right,
        labelBox.bottom,
      );

    function insideMasonry(
      left: number,
      top: number,
      right: number,
      bottom: number,
    ) {
      return [left, right].every((x) =>
        [top, bottom].every((y) => {
          const point = new DOMPoint(x, y).matrixTransform(inverse);
          // 6px 성벽 선에서 0.01px 더 안쪽을 검사합니다.
          return [-3.01, 3.01].every((dx) =>
            [-3.01, 3.01].every((dy) =>
              shape!.isPointInFill(new DOMPoint(point.x + dx, point.y + dy)),
            ),
          );
        }),
      );
    }

    function verticalPaint(image: HTMLImageElement) {
      const columns = paintedColumns(image).columns.flatMap((column) =>
        column ? [column] : [],
      );
      if (!columns.length) throw new Error('그림의 보이는 영역이 없습니다.');
      return {
        top: Math.min(...columns.map(({ top }) => top)),
        bottom: Math.max(...columns.map(({ bottom }) => bottom)),
      };
    }

    let bridgeGaps = null;
    if (bridge && plaza) {
      // 다리와 버튼의 투명한 여백은 겹칠 수 있으므로 그림끼리 비교합니다.
      const bridgeArt = verticalPaint(bridge);
      bridgeGaps = {
        palace: bridgeArt.top - labelBox.bottom,
        plaza: verticalPaint(plaza).top - bridgeArt.bottom,
      };
    }
    return {
      above,
      aboveScreen: above * matrix.d,
      below,
      palaceInside,
      bridgeGaps,
      heritagePaintInsets,
    };
  }, expectHeritage);
}

async function switchToSimple(page: Page, touch: boolean) {
  const modeSwitch = page.locator('.mode-switch');
  if (touch) {
    await page.getByRole('button', { name: '상단 도구 열기' }).tap();
    await modeSwitch.tap();
    await page.getByRole('button', { name: '상단 도구 접기' }).tap();
  } else {
    await modeSwitch.click();
  }
  await expect(page.locator('[data-display-mode]')).toHaveAttribute(
    'data-display-mode',
    'simple',
  );
}

// 터치 화면에서 누르는 요소의 최소 크기(src/styles.css의 --map-hit-size).
const touchTarget = 44;

function courtyardLayout(area: Locator) {
  return area.evaluate((node) => {
    const wall = node.querySelector<SVGSVGElement>('.kingdom-wall');
    const shape = wall?.querySelector<SVGPathElement>('defs path');
    const inverse = wall?.getScreenCTM()?.inverse();
    const map = node.closest('.map-viewport');
    const region = node.closest('.kingdom-region');
    if (!wall || !shape || !inverse || !map || !region)
      throw new Error('성벽 도형, 왕국 영역 또는 지도를 찾지 못했습니다.');
    const bounds = wall.getBoundingClientRect();
    const style = getComputedStyle(node);
    const round = (value: number) => Math.round(value * 10) / 10;
    const outside: string[] = [];
    const boxes = Array.from(
      node.querySelectorAll(
        '.kingdom, .heritage-slot, .branch-bridge, .facility-marker, .branch-roads button',
      ),
      (element) => {
        const rect = element.getBoundingClientRect();
        const palace = element.matches('.kingdom');
        const bridge = element.matches('.branch-bridge');
        // 왕궁 버튼 위쪽에는 투명한 그림 여백이 있어 실제 그림과 이름을 따로 검사합니다.
        // 유산 버튼의 위쪽 터치 영역도 성벽에 걸칠 수 있어 그림을 따로 검사합니다.
        const inside = [
          ...(element.matches('.heritage-slot')
            ? []
            : [
                [rect.left, rect.top],
                [rect.right, rect.top],
              ]),
          [rect.left, rect.bottom],
          [rect.right, rect.bottom],
        ].every(([x, y]) => {
          const point = new DOMPoint(x, y).matrixTransform(inverse);
          return [-3.01, 3.01].every((dx) =>
            [-3.01, 3.01].every((dy) =>
              shape.isPointInFill(new DOMPoint(point.x + dx, point.y + dy)),
            ),
          );
        });
        if (!inside && !palace)
          outside.push(element.getAttribute('aria-label') ?? element.className);
        const art = element.querySelector('.facility-sprite');
        const topInset =
          element.matches('.facility-marker') && art
            ? art.getBoundingClientRect().top - rect.top
            : 0;
        return {
          palace,
          bridge,
          topInset,
          x: round(rect.left - bounds.left),
          y: round(rect.top - bounds.top),
          width: rect.width,
          height: rect.height,
        };
      },
    );
    return {
      wallWidth: bounds.width,
      regionWidth: region.getBoundingClientRect().width,
      padding: [style.paddingLeft, style.paddingRight],
      boxes,
      outside,
      mapOverflow: map.scrollWidth - map.clientWidth,
      pageOverflow:
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    };
  });
}

function moatSideClearance(area: Locator) {
  return area.evaluate(async (node) => {
    const bridge = node.querySelector<HTMLImageElement>('.branch-bridge');
    const wall = node.querySelector<SVGSVGElement>('.kingdom-wall');
    const shape = wall?.querySelector<SVGPathElement>('defs path');
    const matrix = wall?.getScreenCTM();
    if (!bridge || !wall || !shape || !matrix)
      throw new Error('해자 그림 또는 성벽 좌표를 찾지 못했습니다.');
    await bridge.decode();

    const rect = bridge.getBoundingClientRect();
    const canvas = document.createElement('canvas');
    const width = (canvas.width = Math.ceil(rect.width));
    const height = (canvas.height = Math.ceil(rect.height));
    const context = canvas.getContext('2d');
    if (!context)
      throw new Error('해자 그림의 투명 영역을 측정할 수 없습니다.');
    context.drawImage(bridge, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);
    const inverse = matrix.inverse();
    const wallWidth = wall.viewBox.baseVal.width;
    let left = Infinity;
    let right = Infinity;
    for (let y = 0; y < height; y++) {
      const painted = Array.from({ length: width }, (_, x) => x).filter(
        (x) => data[(y * width + x) * 4 + 3] >= 16,
      );
      if (!painted.length) continue;
      const screenY = rect.top + ((y + 0.5) * rect.height) / height;
      const first = new DOMPoint(
        rect.left + (painted[0] * rect.width) / width,
        screenY,
      ).matrixTransform(inverse);
      const last = new DOMPoint(
        rect.left + ((painted[painted.length - 1] + 1) * rect.width) / width,
        screenY,
      ).matrixTransform(inverse);
      let outside = 0;
      let inside = wallWidth / 2;
      for (let step = 0; step < 14; step++) {
        const x = (outside + inside) / 2;
        if (shape.isPointInFill(new DOMPoint(x, first.y))) inside = x;
        else outside = x;
      }
      // The wall path is symmetric. Exclude the inner half of its 6px stroke.
      left = Math.min(left, (first.x - inside - 3) * matrix.a);
      right = Math.min(right, (wallWidth - inside - 3 - last.x) * matrix.a);
    }
    if (!Number.isFinite(left) || !Number.isFinite(right))
      throw new Error('해자 그림의 양끝을 측정하지 못했습니다.');
    return { left, right, size: [rect.width, rect.height] };
  });
}

function expectClearCourtyard(
  layout: Awaited<ReturnType<typeof courtyardLayout>>,
) {
  expect(layout.outside).toEqual([]);
  expect(layout.mapOverflow).toBeLessThanOrEqual(0);
  expect(layout.pageOverflow).toBeLessThanOrEqual(0);
  expect(
    overlappingPairs(
      layout.boxes
        .filter(({ bridge }) => !bridge)
        .map(({ x, y, width, height, topInset }) => ({
          x,
          y: y + topInset,
          width,
          height: height - topInset,
        })),
    ),
  ).toEqual([]);
  const palace = layout.boxes.find((box) => box.palace)!;
  expect(palace.width).toBeGreaterThanOrEqual(touchTarget - 0.1);
  expect(palace.height).toBeGreaterThanOrEqual(touchTarget - 0.1);
}

const legacyCourtyardSizing = `
  .kingdom-region { min-width: min(100%, 285px); }
  .kingdom-area {
    min-width: min(100%, 162px);
    padding-inline: clamp(22px, 5vw, 44px);
  }
  .kingdom-region:has(.heritage-slot),
  .kingdom-area:has(.heritage-slot) { min-width: min(100%, 261px); }
  .kingdom-area:has(.heritage-slot) { padding-inline: 28px; }
`;

test.describe('작은 왕국의 성벽과 지도 배치 폭', () => {
  test.use({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });

  test('작은 왕국 다섯 개가 데스크톱에서 한 줄에 놓인다', async ({
    page,
  }, testInfo) => {
    const repositories = [1, 2, 3, 4, 5].map(
      (index) => `${owner}/realm-${index}`,
    );
    await mockGitHub(page);
    await page.route('**/api/github?**', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      const index = repositories.indexOf(params.get('repo') ?? '');
      if (
        index === -1 ||
        ['owner', 'summary', 'activity', 'repository'].some((key) =>
          params.has(key),
        )
      ) {
        await route.fallback();
        return;
      }
      if (params.has('heritage')) {
        await route.fulfill({
          json:
            index % 2 === 0
              ? { mergedPulls: { count: 1, source: 'github' } }
              : {},
        });
        return;
      }
      await route.fulfill({ json: emptyReport });
    });
    await seedSettings(page, repositories, 'world');
    await page.goto('/');
    await settled(page);
    const regions = page.locator('.kingdoms > .kingdom-region');
    await expect(regions).toHaveCount(repositories.length);
    await expect(regions.locator('.heritage-slot')).toHaveCount(3);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));

    const measure = async () => {
      await afterKingdomLayout(page);
      const bounds = await boxes(regions);
      return {
        regions: bounds,
        firstRowCount: bounds.filter(({ y }) => Math.abs(y - bounds[0].y) < 1)
          .length,
      };
    };
    const after = await measure();
    const legacy = await page.addStyleTag({ content: legacyCourtyardSizing });
    const before = await measure();
    await legacy.evaluate((node) => {
      node.parentNode?.removeChild(node);
    });
    await testInfo.attach('변경 전후 데스크톱 왕국 배치', {
      body: JSON.stringify({ before, after }, null, 2),
      contentType: 'application/json',
    });
    expect(before.firstRowCount).toBeLessThan(repositories.length);
    expect(after.firstRowCount).toBe(repositories.length);
    expect(overlappingPairs(after.regions)).toEqual([]);
  });

  for (const [slots, bridge] of [
    [0, false],
    [1, false],
    [1, true],
  ] as const) {
    test(`유산 ${slots}개 · ${bridge ? '독립 브랜치' : '왕궁 브랜치'} 광장`, async ({
      page,
    }, testInfo) => {
      await openWorld(page, [empty], 'world');
      await page.route('**/api/github?**', async (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (params.get('repo') === empty && params.has('heritage')) {
          await route.fulfill({
            json: slots ? { mergedPulls: { count: 1, source: 'github' } } : {},
          });
        } else if (
          bridge &&
          params.get('repo') === empty &&
          !['owner', 'summary', 'activity', 'repository'].some((key) =>
            params.has(key),
          )
        ) {
          await route.fulfill({
            json: {
              ...alphaReport,
              quests: [],
              forges: [],
              branchInventory: {
                defaultBranch: 'dev',
                names: ['main', 'dev'],
                partial: false,
              },
              branchPulls: [],
              tags: [],
              releases: [],
            },
          });
        } else {
          await route.fallback();
        }
      });
      await page.reload();
      const area = page
        .getByRole('region', { name: 'empty', exact: true })
        .locator('.kingdom-area');
      await expect(area.locator('.kingdom')).toBeVisible();
      await expect(area.locator('.heritage-slot')).toHaveCount(slots);
      await expect(area.locator('.branch-bridge')).toHaveCount(1);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));

      const art = await heritageArtGaps(area, slots > 0);
      const after = await courtyardLayout(area);
      const legacy = await page.addStyleTag({ content: legacyCourtyardSizing });
      const before = await courtyardLayout(area);
      await legacy.evaluate((node) => {
        node.parentNode?.removeChild(node);
      });
      await testInfo.attach(
        '변경 전후 성벽·왕국 영역 폭, 좌우 여백과 그림 간격',
        {
          body: JSON.stringify({ before, after, art }, null, 2),
          contentType: 'application/json',
        },
      );
      expect(before.padding).toEqual(
        slots ? ['28px', '28px'] : ['44px', '44px'],
      );
      expect(after.padding).toEqual(['24px', '24px']);
      expect(after.wallWidth).toBeLessThan(before.wallWidth);
      expect(after.regionWidth).toBeLessThan(before.regionWidth);
      const sizeOfPalace = (layout: typeof after) => {
        const { width, height } = layout.boxes.find(({ palace }) => palace)!;
        return { width, height };
      };
      expect(sizeOfPalace(after)).toEqual(sizeOfPalace(before));
      expectClearCourtyard(after);
      expect(art.palaceInside).toBe(true);
      if (slots) {
        expect(art.above).toBeGreaterThan(0);
        expect(art.below).toBeGreaterThan(0);
      }
      if (bridge) {
        expect(art.bridgeGaps?.palace).toBeGreaterThan(0);
        // The existing world sprites leave a 4px painted gap.
        expect(art.bridgeGaps?.plaza).toBeCloseTo(4, 0);
      }
    });
  }
});

test.describe('크기 변경 시 성벽', () => {
  test.use({ hasTouch: false, reducedMotion: 'no-preference' });

  for (const width of [360, 1280]) {
    for (const mode of ['world', 'simple'] as const) {
      test(`${mode} ${width}px: 성벽이 보간 없이 맞춰진다`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.addInitScript(() => {
          const animate = Element.prototype.animate;
          Element.prototype.animate = function (keyframes, options) {
            // 갱신 완료 전에 취소되거나 끝난 애니메이션도 놓치지 않습니다.
            if (this.matches('.kingdom-wall'))
              document.documentElement.setAttribute('data-wall-animated', '');
            return animate.call(this, keyframes, options);
          };
        });
        await mockGitHub(page);
        let expanded = false;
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
          await route.fulfill({ json: expanded ? alphaReport : emptyReport });
        });
        await seedSettings(page, [alpha], mode);
        await page.goto('/');
        await settled(page);
        await expect(page.locator('[data-display-mode]')).toHaveAttribute(
          'data-display-mode',
          mode,
        );
        const area = page.locator('.kingdom-area');
        const wall = area.locator('.kingdom-wall');
        const facilities = area.locator('.facility-marker');
        const expectWallFit = () =>
          expect
            .poll(() =>
              wall.evaluate((node) => {
                if (!(node instanceof SVGSVGElement) || !node.parentElement)
                  return false;
                const { offsetWidth, offsetHeight } = node.parentElement;
                const masonry = node.querySelector('.kingdom-wall-masonry');
                if (!(masonry instanceof SVGUseElement)) return false;
                const bounds = masonry.getBBox();
                return (
                  node.getAttribute('viewBox') ===
                    `0 0 ${offsetWidth} ${offsetHeight}` &&
                  Math.abs(bounds.width - (offsetWidth - 16)) < 0.01 &&
                  Math.abs(bounds.height - (offsetHeight - 16)) < 0.01 &&
                  node.getAnimations().length === 0
                );
              }),
            )
            .toBe(true);

        await expect(facilities).toHaveCount(0);
        await expectWallFit();
        const before = await wall.getAttribute('viewBox');
        expanded = true;
        if (width === 360)
          await page.getByRole('button', { name: '상단 도구 열기' }).click();
        await page.getByRole('button', { name: '새로 고침' }).click();
        await expect(facilities).toHaveCount(3);
        await expectWallFit();
        expect(await wall.getAttribute('viewBox')).not.toBe(before);

        const map = page.locator('.map-viewport');
        await page.getByRole('button', { name: '지도 확대' }).click();
        await expect(map).toHaveAttribute('data-map-zoom', '110');
        await expectWallFit();
        await page.getByRole('button', { name: '지도 축소' }).click();
        await expect(map).toHaveAttribute('data-map-zoom', '100');
        await expectWallFit();
        expect(
          await page.locator('html').getAttribute('data-wall-animated'),
        ).toBeNull();
      });
    }
  }
});

for (const width of [320, 390, 1280]) {
  const touch = width <= 640;
  test.describe(`${width}px의 넓은 왕국 배치`, () => {
    test.use({
      viewport: { width, height: 900 },
      hasTouch: touch,
      reducedMotion: 'reduce',
    });

    for (const busy of [false, true]) {
      test(`${busy ? '콘텐츠가 많은' : '작은'} 왕국 두 개의 줄바꿈`, async ({
        page,
      }, testInfo) => {
        const repositories = [alpha, noPlaza];
        await mockGitHub(page);
        await page.route('**/api/github?**', async (route) => {
          const params = new URL(route.request().url()).searchParams;
          const repo = params.get('repo');
          if (!repo || !repositories.includes(repo)) return route.fallback();
          if (params.has('heritage')) {
            return route.fulfill({ json: alphaHeritage });
          }
          if (
            ['owner', 'repository', 'summary', 'activity'].some((key) =>
              params.has(key),
            )
          ) {
            return route.fallback();
          }

          const report = busy
            ? alphaReport
            : {
                ...emptyReport,
                branchInventory: {
                  defaultBranch: 'dev',
                  names: ['dev', 'main'],
                  partial: false,
                },
                branchPulls: [
                  { number: 7, base: 'main', head: 'dev', merged: true },
                ],
              };
          const quests = Array.from({ length: busy ? 8 : 1 }, (_, index) => {
            const number = index + 1;
            return {
              number,
              title: `배치 확인 이슈 ${number}`,
              url: `https://github.com/${repo}/issues/${number}`,
              stage: 'idle',
              state: 'open',
              pulls: [],
              runs: [],
            } satisfies Quest;
          });
          return route.fulfill({ json: { ...report, quests } });
        });
        await seedSettings(page, repositories, 'world');
        await page.goto('/');
        await settled(page);

        const regions = page.locator('.kingdom-region');
        const areas = regions.locator('.kingdom-area');
        const walls = areas.locator('.kingdom-wall');
        await expect(regions).toHaveCount(2);
        await expect(areas).toHaveCount(2);
        await expect(walls).toHaveCount(2);
        for (const region of [regions.first(), regions.last()]) {
          const area = region.locator('.kingdom-area');
          await expect(area.locator('.heritage-slot')).toHaveCount(3);
          await expect(area.locator('button.kingdom')).toBeVisible();
          await expect(area.locator('.branch-bridge')).toBeVisible();
          await expect(area.locator('[data-road-role="plaza"]')).toBeVisible();
          await expect(area.locator('.facility-marker')).toHaveCount(
            busy ? 3 : 0,
          );
          await expect(
            region.locator('.kingdom-fields .monster-marker'),
          ).toHaveCount(busy ? 8 : 1);
        }

        for (const mode of ['world', 'simple']) {
          if (mode === 'simple') await switchToSimple(page, touch);
          await expect(page.locator('[data-display-mode]')).toHaveAttribute(
            'data-display-mode',
            mode,
          );
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
          await afterKingdomLayout(page);
          const regionBoxes = await boxes(regions);
          expectMasonryOrder(regionBoxes);
          const areaBoxes = await boxes(areas);
          const wallBoxes = await boxes(walls);
          const viewport = await page.evaluate(() => ({
            width: document.documentElement.clientWidth,
            scrollWidth: document.documentElement.scrollWidth,
          }));
          const contentSizing = await regions.evaluateAll((nodes) =>
            nodes.map((region) => {
              const area = region.querySelector('.kingdom-area');
              const map = region.closest('.map-viewport');
              const kingdoms = region.closest('.kingdoms');
              if (!area || !map || !kingdoms) {
                throw new Error('왕국 또는 지도 영역을 찾지 못했습니다.');
              }
              const widths = (selector: string) =>
                Array.from(
                  region.querySelectorAll(selector),
                  (element) => element.getBoundingClientRect().width,
                );
              return {
                mapPaddingInline: getComputedStyle(map).paddingInline,
                columnGap: getComputedStyle(kingdoms).columnGap,
                areaPaddingInline: getComputedStyle(area).paddingInline,
                heritage: widths('.heritage-arc'),
                heritageSlots: widths('.heritage-slot'),
                palace: widths('button.kingdom'),
                bridge: widths('.branch-bridge'),
                plaza: widths('[data-road-role="plaza"]'),
                workshops: widths('.kingdom-workshops'),
                issues: widths('.kingdom-fields .monster-marker'),
              };
            }),
          );
          await testInfo.attach(`${width}px ${mode}: 왕국 두 개의 배치`, {
            body: JSON.stringify(
              { viewport, regionBoxes, areaBoxes, wallBoxes, contentSizing },
              null,
              2,
            ),
            contentType: 'application/json',
          });

          expect(viewport.scrollWidth).toBeLessThanOrEqual(viewport.width);
          for (const bounds of [regionBoxes, areaBoxes, wallBoxes]) {
            for (const box of bounds) {
              expect(box.x).toBeGreaterThanOrEqual(0);
              expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
            }
            expect(overlappingPairs(bounds)).toEqual([]);
            const [first, second] = bounds;
            if (!busy && (width === 390 || !touch)) {
              expect(first.y).toBeCloseTo(second.y, 1);
              const [left, right] = [...bounds].sort((a, b) => a.x - b.x);
              expect(left.x + left.width).toBeLessThanOrEqual(right.x);
            } else if (busy && touch) {
              expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
            }
          }
        }
      });
    }

    test('유산 4개와 여러 PR의 배치가 모드를 전환해도 유지된다', async ({
      page,
    }, testInfo) => {
      await openWorld(page, [alpha], 'world');
      await page.route('**/api/github?**', async (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (params.get('repo') !== alpha || !params.has('heritage')) {
          await route.fallback();
          return;
        }
        await route.fulfill({
          json: {
            mergedPulls: { count: 100_000, source: 'github' },
            resolvedIssues: { count: 10, source: 'github' },
            reviews: { count: 100, source: 'github' },
            comments: { count: 1, source: 'github' },
          },
        });
      });
      await page.reload();
      const kingdom = page.getByRole('region', { name: 'alpha', exact: true });
      const area = kingdom.locator('.kingdom-area');
      const roads = kingdom.getByRole('group', { name: '브랜치 도로망' });
      await expect(area.locator('.heritage-slot')).toHaveCount(4);
      await expect(area.locator('.facility-marker')).toHaveCount(3);
      await expect(roads.locator('.branch-bridge')).toBeVisible();
      const roadNames = [
        '개발 광장 · dev',
        '브랜치 feature/facility',
        '브랜치 fix/road',
        '브랜치 docs/guide',
      ];
      await expect(roads.getByRole('button')).toHaveCount(roadNames.length);
      for (const name of roadNames) {
        await expect(
          roads.getByRole('button', { name, exact: true }),
        ).toHaveCount(1);
      }
      await page.evaluate(() => document.fonts.ready.then(() => undefined));

      for (const mode of ['world', 'simple']) {
        if (mode === 'simple') await switchToSimple(page, touch);
        const art = await heritageArtGaps(area);
        const layout = await courtyardLayout(area);
        if (mode === 'world') {
          const after = await moatSideClearance(area);
          const baseline = await page.addStyleTag({
            content: '.kingdom-area { --kingdom-wall-inset: 0px !important; }',
          });
          const before = await moatSideClearance(area);
          await baseline.evaluate((node) => node.parentNode?.removeChild(node));
          await testInfo.attach(`${width}px: 해자 양끝과 성벽 사이 간격`, {
            body: JSON.stringify({ before, after }, null, 2),
            contentType: 'application/json',
          });
          expect(after.size).toEqual(before.size);
          expect(after.left).toBeGreaterThan(0);
          expect(after.right).toBeGreaterThan(0);
          expect(Math.abs(after.left - after.right)).toBeLessThan(1.5);
          expect(before.left - after.left).toBeGreaterThan(1);
          expect(before.right - after.right).toBeGreaterThan(1);
        }
        await testInfo.attach(`${width}px ${mode}: 성벽 안쪽 간격과 배치`, {
          body: JSON.stringify({ art, layout }, null, 2),
          contentType: 'application/json',
        });
        await testInfo.attach(`${width}px ${mode}: 성벽과 도로 연결`, {
          body: await kingdom.screenshot({ animations: 'disabled' }),
          contentType: 'image/png',
        });
        expectClearCourtyard(layout);
        expect(art.palaceInside).toBe(true);
        expect(art.above).toBeGreaterThan(0);
        expect(art.below).toBeGreaterThan(0);
        await expect(roads.locator('.branch-bridge')).toHaveCount(
          mode === 'world' ? 1 : 0,
        );
        if (mode === 'world') {
          expect(art.bridgeGaps?.palace).toBeGreaterThan(0);
          const scale = await area.evaluate((node) =>
            Number(getComputedStyle(node).getPropertyValue('--map-scale')),
          );
          expect(art.bridgeGaps!.plaza / scale).toBeCloseTo(4, 0);
        }
      }
    });
  });
}

test.describe('높은 데스크톱의 왕국 하나', () => {
  test.use({
    viewport: { width: 1280, height: 1400 },
    reducedMotion: 'reduce',
  });

  test('첫 성벽이 헤더 바로 아래에 놓인다', async ({ page }) => {
    await mockGitHub(page);
    await mockRefreshUsage(page);
    await seedSettings(page, [alpha]);
    await page.goto('/');
    const wall = page.locator('.kingdom-wall');
    const title = page.getByRole('heading', { name: 'Agentopia' });
    const usageValue = page.locator('.github-usage-value');
    await expect(wall).toHaveCount(1);
    await expect(wall).toBeVisible();
    await expect(usageValue).toBeVisible();
    await expect(usageValue).toContainText('25.0%');
    const [heading] = await boxes(title);
    expect(heading.y).toBeLessThanOrEqual(24);

    const [firstWall] = await boxes(wall);
    const headerItems = await boxes(
      page.locator(
        '.crest, .world-controls > button:visible, .github-usage-value:visible',
      ),
    );
    const headerBottom = Math.max(
      ...headerItems.map((box) => box.y + box.height),
    );
    const gap = firstWall.y - headerBottom;
    expect(gap).toBeGreaterThanOrEqual(12);
    expect(gap).toBeLessThanOrEqual(20);
  });
});

for (const width of [1280, 390, 320]) {
  const mobile = width <= 640;

  test.describe(`${width}px에서 스크롤하는 월드맵`, () => {
    test.use({
      // The compact mobile map still needs room for a full 220px scroll.
      viewport: { width, height: 550 },
      hasTouch: mobile,
      reducedMotion: 'reduce',
    });

    for (const mode of ['world', 'simple'] as const) {
      test(`${mode}: 스크롤 후에도 상단 도구가 같은 자리에서 동작한다`, async ({
        page,
      }, testInfo) => {
        const extra = Array.from(
          { length: 8 },
          (_, index) => `${owner}/fixed-header-scroll-layout-fixture-${index}`,
        );
        const repositories = [alpha, noPlaza, empty, denied, added, ...extra];
        await mockGitHub(page);
        await page.route('**/api/github?**', async (route) => {
          const params = new URL(route.request().url()).searchParams;
          if (
            !extra.includes(params.get('repo') ?? '') ||
            ['owner', 'heritage', 'summary', 'activity', 'repository'].some(
              (key) => params.has(key),
            )
          ) {
            await route.fallback();
            return;
          }
          await route.fulfill({ json: emptyReport });
        });
        await seedSettings(page, repositories, mode);
        await page.goto('/');
        await settled(page);
        await expect(page.locator('.kingdom-wall')).toHaveCount(
          repositories.length,
        );
        await page.evaluate(() => document.fonts.ready.then(() => undefined));

        const heading = page.locator('.world-heading');
        const title = page.getByRole('heading', { name: 'Agentopia' });
        const bookmark = page.locator('.header-bookmark');
        const buttons = page.locator('.world-controls > button');
        const wall = page.locator('.kingdom-wall').first();
        const tools = mobile ? bookmark : buttons;
        const [headingBefore] = await boxes(heading);
        const toolsBefore = await boxes(tools);
        const [wallBefore] = await boxes(wall);
        expect(await page.evaluate(() => window.scrollY)).toBe(0);
        const headerBottom = Math.max(
          headingBefore.y + headingBefore.height,
          ...toolsBefore.map((tool) => tool.y + tool.height),
        );
        expect(wallBefore.y).toBeGreaterThanOrEqual(headerBottom);
        if (mobile) {
          const after = wallBefore.y - headerBottom;
          const baseline = await page.addStyleTag({
            content: '.map-viewport { padding-block-start: 14px; }',
          });
          const [legacyWall] = await boxes(wall);
          const before = legacyWall.y - headerBottom;
          await baseline.evaluate((node) => node.parentNode?.removeChild(node));
          await testInfo.attach(
            `${width}px ${mode}: 헤더와 첫 성벽 사이 간격`,
            {
              body: JSON.stringify({ before, after }, null, 2),
              contentType: 'application/json',
            },
          );
          expect(after).toBeGreaterThan(0);
          expect(after / before).toBeGreaterThan(0.4);
          expect(after / before).toBeLessThan(0.7);
        }

        await page.evaluate(() => window.scrollTo(0, 220));
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(220);
        const [headingAfter] = await boxes(heading);
        const toolsAfter = await boxes(tools);
        const [wallAfter] = await boxes(wall);
        expect(headingAfter).toEqual(headingBefore);
        expect(toolsAfter).toEqual(toolsBefore);
        expect(wallBefore.y - wallAfter.y).toBeCloseTo(220, 0);

        const gapLeft = headingAfter.x + headingAfter.width;
        const gapRight = Math.min(...toolsAfter.map((tool) => tool.x));
        expect(gapRight).toBeGreaterThan(gapLeft);
        const mapReceivesPointer = await page.evaluate(
          ({ x, y }) =>
            !!document.elementFromPoint(x, y)?.closest('.map-viewport'),
          {
            x: (gapLeft + gapRight) / 2,
            y: headingAfter.y + headingAfter.height / 2,
          },
        );
        expect(mapReceivesPointer).toBe(true);

        let expanded: Box[] = [];
        let closed: Box[] = [];
        if (mobile) {
          await bookmark.tap();
          await expect(bookmark).toHaveAttribute('aria-expanded', 'true');
          await expect(buttons).toHaveCount(4);
          expanded = await boxes(buttons);
          const [anchor] = toolsBefore;
          expect(await boxes(bookmark)).toEqual(toolsBefore);
          expect(anchor.width).toBe(touchTarget);
          expect(anchor.height).toBe(touchTarget);
          // 도구는 책갈피 아래의 한 열에 놓입니다.
          for (const [index, button] of expanded.entries()) {
            const previous = index ? expanded[index - 1] : anchor;
            expect(button.x).toBe(expanded[0].x);
            expect(button.x + button.width).toBeLessThanOrEqual(width);
            expect(button.y).toBeGreaterThanOrEqual(
              previous.y + previous.height,
            );
            expect(button.y + button.height).toBeLessThanOrEqual(550);
          }
          expect(await boxes(wall)).toEqual([wallAfter]);
          await bookmark.tap();
          await expect(bookmark).toHaveAttribute('aria-expanded', 'false');
          closed = await boxes(bookmark);
          expect(closed).toEqual(toolsBefore);
          expect(await boxes(wall)).toEqual([wallAfter]);
          expect(await boxes(heading)).toEqual([headingBefore]);
          await expect(title).toBeInViewport({ ratio: 1 });
          await bookmark.tap();
        }

        const addRepository = page.getByRole('button', { name: '저장소 관리' });
        await expect(addRepository).toHaveAttribute('title', '저장소 관리');
        const repositoryIcon = addRepository.locator('svg.lucide-list-checks');
        await expect(repositoryIcon).toBeVisible();
        await expect(repositoryIcon).toHaveAttribute('width', '19');
        await expect(repositoryIcon).toHaveAttribute('height', '19');
        await expect(repositoryIcon).toHaveAttribute('aria-hidden', 'true');
        if (mobile) await addRepository.tap();
        else await addRepository.click();
        const dialog = page.getByRole('dialog', { name: '저장소 관리' });
        await expect(dialog).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        await expect(mobile ? bookmark : addRepository).toBeFocused();
        expect(await page.evaluate(() => window.scrollY)).toBe(220);

        await testInfo.attach('fixed-header-bounds', {
          contentType: 'application/json',
          body: JSON.stringify({
            width,
            mode,
            scrollY: 220,
            before: {
              heading: headingBefore,
              tools: toolsBefore,
              wall: wallBefore,
            },
            after: {
              heading: headingAfter,
              tools: toolsAfter,
              wall: wallAfter,
            },
            expanded,
            closed,
          }),
        });
      });
    }
  });
}

test.describe('월드맵 배치 순서', () => {
  test.use({
    viewport: { width: 1600, height: 1000 },
    reducedMotion: 'reduce',
  });

  test('브랜치와 이슈 연결을 따라 같은 순서를 두 모드에서 유지한다', async ({
    page,
  }) => {
    let shuffled = false;
    let failed = true;
    const arrange = <T>(items: T[]) =>
      shuffled ? [...items].reverse() : items;

    await mockGitHub(page);
    await page.route('**/api/github?**', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (
        params.get('repo') !== alpha ||
        ['owner', 'heritage', 'summary', 'activity', 'repository'].some((key) =>
          params.has(key),
        )
      ) {
        await route.fallback();
        return;
      }
      const forges = [100, 101, 99].map((number): PullQuest => ({
        number,
        title: `배치 테스트 PR ${number}`,
        url: `https://github.com/${alpha}/pull/${number}`,
        draft: false,
        stage: number === 99 ? (failed ? 'failed' : 'ci') : 'idle',
        recoveryBadge:
          number === 99 && failed ? { kind: 'stopped' } : undefined,
        issues: number === 99 ? [9, 10] : number === 100 ? [9, 15] : [],
        runs: [],
      }));
      const quests = [20, 10, 2, 9, 15].map((number): Quest => ({
        ...alphaReport.quests[0],
        number,
        title: `배치 테스트 이슈 ${number}`,
        url: `https://github.com/${alpha}/issues/${number}`,
        state: 'open',
        stage: number === 10 && failed ? 'failed' : 'idle',
        issueRecoveryBadge:
          number === 10 && failed ? { kind: 'stopped' } : undefined,
        parent: [10, 2, 9].includes(number) ? 20 : undefined,
        subIssueCount: number === 20 ? 3 : undefined,
        workPull: undefined,
        pulls: [],
        adventurers: [],
      }));
      await route.fulfill({
        json: {
          ...alphaReport,
          quests: arrange(quests),
          forges: arrange(forges),
          branchInventory: {
            defaultBranch: 'develop',
            names: arrange(['main', 'develop', 'a-topic', 'z-topic']),
            partial: false,
          },
          branchPulls: arrange(
            forges.map(({ number }) => ({
              number,
              base: 'develop',
              head: number === 100 ? 'a-topic' : 'z-topic',
              merged: false,
            })),
          ),
        },
      });
    });
    await seedSettings(page, [alpha]);
    await page.goto('/');
    await settled(page);

    const kingdom = page.getByRole('region', { name: 'alpha', exact: true });
    const children = kingdom.getByRole('list', {
      name: '이슈 #20의 하위 이슈',
    });
    const issue = (scope: Locator, number: number) =>
      scope.getByTitle(new RegExp(`^이슈 #${number} · `));
    const failure = kingdom.locator('[data-road-pr="99"] .facility-recovery');

    async function expectLeftToRight(label: string, markers: Locator[]) {
      const centers: number[] = [];
      for (const marker of markers) {
        await expect(marker).toBeVisible();
        const [box] = await boxes(marker);
        centers.push(box.x + box.width / 2);
      }
      for (let index = 1; index < centers.length; index++) {
        expect(
          centers[index],
          `${label} 중심 x: ${centers.join(', ')}`,
        ).toBeGreaterThan(centers[index - 1]);
      }
    }

    async function checkPlacement() {
      await expect(
        kingdom.locator('.branch-road-lines path').first(),
      ).toBeAttached();
      await expectLeftToRight('형제 브랜치 z-topic → a-topic', [
        kingdom.getByRole('button', { name: '브랜치 z-topic', exact: true }),
        kingdom.getByRole('button', { name: '브랜치 a-topic', exact: true }),
      ]);
      await expectLeftToRight(
        'PR 99 → 101 → 100',
        [99, 101, 100].map((number) =>
          kingdom.locator(`[data-road-pr="${number}"]`),
        ),
      );
      await expectLeftToRight('연결된 이슈 → 미연결 부모 이슈', [
        issue(kingdom, 15),
        issue(kingdom, 20),
      ]);
      await expectLeftToRight(
        '같은 PR에 연결된 하위 이슈 9 → 10 → 미연결 이슈 2',
        [9, 10, 2].map((number) => issue(children, number)),
      );
      const [parentBox] = await boxes(issue(kingdom, 20));
      const [childrenBox] = await boxes(children);
      const parentBottom = parentBox.y + parentBox.height;
      expect(
        childrenBox.y,
        `부모 이슈 아래 묶음: 부모 하단 y=${parentBottom}, 묶음 상단 y=${childrenBox.y}`,
      ).toBeGreaterThanOrEqual(parentBottom);
    }

    await expect(failure).toBeVisible();
    await checkPlacement();

    shuffled = true;
    failed = false;
    await page.locator('.refresh-button').click();
    await expect(failure).toHaveCount(0);
    await checkPlacement();

    await switchToSimple(page, false);
    await checkPlacement();
  });
});

for (const width of [1280, 360]) {
  const touch = width === 360;
  test.describe(`왕국 하단 여백 (${width}px)`, () => {
    test.use({
      viewport: { width, height: 844 },
      hasTouch: touch,
      reducedMotion: 'reduce',
    });

    for (const scenario of ['plaza', 'branches', 'list', 'pull'] as const) {
      test(`${scenario}: 두 모드에서 마지막 요소와 성벽 사이에 여유가 있다`, async ({
        page,
      }, testInfo) => {
        await mockGitHub(page);
        const hasPull = scenario === 'pull';
        const hasBranch = scenario !== 'plaza';
        const hasList = scenario === 'list';
        const forge: PullQuest = {
          number: 99,
          title: '하단 여백 테스트 PR',
          url: `https://github.com/${alpha}/pull/99`,
          draft: false,
          stage: 'idle',
          runs: [],
        };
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
              quests: [],
              forges: hasPull ? [forge] : [],
              branchInventory: {
                defaultBranch: 'dev',
                names: hasBranch ? ['main', 'dev', 'topic'] : ['main', 'dev'],
                partial: hasList,
              },
              branchPulls: hasPull
                ? [{ number: 99, base: 'dev', head: 'topic', merged: false }]
                : [],
            },
          });
        });
        await seedSettings(page, [alpha]);
        await page.goto('/');
        await settled(page);

        const area = page
          .getByRole('region', { name: 'alpha', exact: true })
          .locator('.kingdom-area');
        const roads = area.locator('.branch-roads');
        const plaza = roads.locator('[data-road-role="plaza"]');
        const branch = roads.locator('[data-road-role="road"]');
        const list = roads.getByRole('button', { name: '브랜치 목록' });
        const facility = area.locator('.facility-marker');
        const objects = '.branch-bridge, .branch-road-node, .facility-marker';
        async function measure() {
          // Wait for the wall's ResizeObserver after changing the bottom spacing.
          await expect
            .poll(() =>
              area.evaluate((node) => {
                if (!(node instanceof HTMLElement)) return false;
                const wall = node.querySelector<SVGSVGElement>('.kingdom-wall');
                return wall?.viewBox.baseVal.height === node.offsetHeight;
              }),
            )
            .toBe(true);
          return area.evaluate((node, selector) => {
            const wall = node.querySelector<SVGSVGElement>('.kingdom-wall');
            const shape = wall?.querySelector<SVGPathElement>('defs path');
            const masonry = wall?.querySelector('.kingdom-wall-masonry');
            const matrix = wall?.getScreenCTM()?.inverse();
            if (!shape || !masonry || !matrix) {
              throw new Error('성벽 도형을 찾지 못했습니다.');
            }
            const y = (value: number) =>
              new DOMPoint(0, value).matrixTransform(matrix).y;
            const outline = shape.getBBox();
            const wallBottom = outline.y + outline.height;
            const halfStroke =
              Number.parseFloat(getComputedStyle(masonry).strokeWidth) / 2;
            const rects = Array.from(node.querySelectorAll(selector), (item) =>
              item.getBoundingClientRect(),
            );
            const facility = node.querySelector('.facility-marker');
            const roadRects = facility ? rects.slice(0, -1) : rects;
            const roadBottom = Math.max(
              ...roadRects.map((rect) => rect.bottom),
            );
            const clearanceToCenterline = wallBottom - y(rects.at(-1)!.bottom);
            return {
              clearance: clearanceToCenterline - halfStroke,
              clearanceToCenterline,
              facilityGap: facility
                ? y(facility.getBoundingClientRect().top) - y(roadBottom)
                : null,
              artGap: facility
                ? y(
                    facility
                      .querySelector('.facility-sprite')!
                      .getBoundingClientRect().top,
                  ) - y(roadBottom)
                : null,
              geometry: rects.map((rect) => [
                rect.width * matrix.a,
                rect.height * matrix.d,
                y(rect.top) - y(rects[0].top),
              ]),
            };
          }, objects);
        }

        function expectSameGeometry(
          actual: Awaited<ReturnType<typeof measure>>['geometry'],
          expected: Awaited<ReturnType<typeof measure>>['geometry'],
        ) {
          expect(actual).toHaveLength(expected.length);
          for (const [index, row] of actual.entries()) {
            for (const [column, value] of row.entries()) {
              // Browser zoom rounds box positions before converting back to map pixels.
              expect(Math.abs(value - expected[index][column])).toBeLessThan(
                0.75,
              );
            }
          }
        }

        for (const mode of ['world', 'simple']) {
          if (mode === 'simple') await switchToSimple(page, touch);
          await expect(plaza).toBeVisible();
          await expect(roads.locator('.branch-bridge')).toHaveCount(
            mode === 'world' ? 1 : 0,
          );
          await expect(branch).toHaveCount(hasBranch ? 1 : 0);
          await expect(list).toHaveCount(hasList ? 1 : 0);
          await expect(facility).toHaveCount(hasPull ? 1 : 0);
          await expect(roads).toHaveCSS('margin-bottom', '0px');
          const current = await measure();
          expect(current.clearance).toBeGreaterThan(hasPull ? 0 : 5);
          await expect.poll(() => outsideWall(page, objects)).toEqual([]);

          let previous: Awaited<ReturnType<typeof measure>> | undefined;
          if (hasPull) {
            // One junction and one workshop keep their existing compact spacing.
            await expect(roads).toHaveCSS('row-gap', '0px');
            // The facility art comes up to the junction button, so only the
            // marker's own top padding lies under it.
            expect(current.artGap).not.toBeNull();
            expect(current.artGap!).toBeGreaterThanOrEqual(-0.1);
            expect(current.facilityGap!).toBeLessThan(0);
            expect(current.facilityGap!).toBeGreaterThanOrEqual(-3.1);
          } else {
            // Restore only the old bottom rules, keeping the data and viewport fixed.
            const baseline = await page.addStyleTag({
              content: `
                .kingdom-area:has(> .branch-roads > .branch-plaza):not(:has(> .kingdom-workshops)) {
                  padding-bottom: 34px;
                }
                .kingdom-area:not(:has(> .kingdom-workshops)) > .branch-roads:has(> .branch-plaza) {
                  margin-block-end: var(--branch-facility-gap, 11px);
                }
              `,
            });
            previous = await measure();
            await baseline.evaluate((node) => {
              node.parentNode?.removeChild(node);
            });
            expect(previous.clearance - current.clearance).toBeGreaterThan(12);
            expectSameGeometry(current.geometry, previous.geometry);
          }

          await testInfo.attach(`kingdom-bottom-${mode}`, {
            body: JSON.stringify({ width, scenario, current, previous }),
            contentType: 'application/json',
          });
        }
      });
    }
  });
}

test.describe('창 너비에 따른 왕국 배치', () => {
  test.use({ reducedMotion: 'reduce' });

  for (const mode of ['world', 'simple'] as const) {
    test(`${mode}: 순서를 지키면서 잠든 왕국 아래의 틈을 사용한다`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1280, height: 900 });
      const github = await mockGitHub(page);
      const params = new URLSearchParams({ repo: alpha, mode });
      for (const name of ['short', 'under', 'tail'])
        params.append('repo', `~sample/${name}`);
      await page.goto(`/?${params}`);
      await settled(page);
      const flow = page.locator('.kingdoms');
      const regions = flow.locator(':scope > .kingdom-region');
      await expect(regions).toHaveCount(4);
      await expect(regions.locator('.sleeping-kingdom')).toHaveCount(3);
      await expect(regions.first().locator('.kingdom-fields')).toBeVisible();
      await page.addStyleTag({
        content: `
          .kingdoms > [aria-label='alpha'] { width: 520px; min-height: 600px; }
          .kingdoms > [aria-label='short'] { width: 400px; min-height: 130px; }
          .kingdoms > [aria-label='under'] { width: 410px; min-height: 330px; }
          .kingdoms > [aria-label='tail'] { width: 210px; min-height: 180px; }
        `,
      });
      await afterKingdomLayout(page);
      const packed = await relativeKingdomBoxes(flow);
      const [wide, short, under, tail] = packed;
      const [container] = await boxes(flow);
      const { xGap, yGap } = await flow.evaluate((node) => {
        const style = getComputedStyle(node);
        return {
          xGap: parseFloat(style.columnGap),
          yGap: parseFloat(style.rowGap),
        };
      });
      expect(wide.width + short.width + under.width + 2 * xGap).toBeGreaterThan(
        container.width,
      );
      expect(under.width + tail.width + xGap).toBeLessThan(container.width);
      const rowHeight =
        Math.max(wide.height, short.height) +
        yGap +
        Math.max(under.height, tail.height);
      expect(container.height).toBeLessThan(rowHeight);
      expect(short.y).toBe(wide.y);
      expect(under.y).toBeCloseTo(short.y + short.height + yGap, 1);
      expect(under.y).toBeLessThan(wide.y + wide.height);
      expect(under.x).toBeCloseTo(short.x, 1);
      expect(tail.y).toBe(under.y);
      expect(wide.x).toBeCloseTo(container.width - tail.x - tail.width, 1);
      expectMasonryOrder(packed);
      expect(overlappingPairs(packed)).toEqual([]);
      for (const [index, a] of packed.entries()) {
        expect(a.x).toBeGreaterThanOrEqual(0);
        expect(a.x + a.width).toBeLessThanOrEqual(container.width);
        for (const b of packed.slice(index + 1)) {
          const horizontal = Math.max(b.x - a.x - a.width, a.x - b.x - b.width);
          const vertical = b.y - a.y - a.height;
          expect(
            Math.max(horizontal - xGap, vertical - yGap),
          ).toBeGreaterThanOrEqual(-0.05);
        }
      }
      expect(
        await page.evaluate(() => {
          const root = document.documentElement;
          return root.scrollWidth - root.clientWidth;
        }),
      ).toBe(0);

      const order = () =>
        regions.evaluateAll((nodes) =>
          nodes.map((node) => node.getAttribute('aria-label')),
        );
      expect(await order()).toEqual(['alpha', 'short', 'under', 'tail']);
      await regions.nth(1).locator('.kingdom').focus();
      for (const index of [2, 3]) {
        await page.keyboard.press('Tab');
        await expect(regions.nth(index).locator('.kingdom')).toBeFocused();
      }

      const reports = github.count('report', alpha);
      await page.getByRole('button', { name: '새로 고침' }).click();
      await expect.poll(() => github.count('report', alpha)).toBe(reports + 1);
      await settled(page);
      await afterKingdomLayout(page);
      expect(await relativeKingdomBoxes(flow)).toEqual(packed);

      await page.addStyleTag({
        content: `.kingdoms > [aria-label='short'] { min-height: 200px; }`,
      });
      await afterKingdomLayout(page);
      const resized = await relativeKingdomBoxes(flow);
      expect(resized[0]).toEqual(wide);
      expect(resized[1].x).toBe(short.x);
      expect(resized[1].y).toBe(short.y);
      expect(resized[2].y).toBeGreaterThan(under.y);
      expectMasonryOrder(resized);

      await page.evaluate(() => {
        const url = new URL(location.href);
        const repositories = url.searchParams.getAll('repo').reverse();
        url.searchParams.delete('repo');
        for (const repo of repositories) url.searchParams.append('repo', repo);
        history.replaceState(history.state, '', url);
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      await expect.poll(order).toEqual(['tail', 'under', 'short', 'alpha']);
      await afterKingdomLayout(page);
      const reordered = await relativeKingdomBoxes(flow);
      expectMasonryOrder(reordered);
      expect(overlappingPairs(reordered)).toEqual([]);
    });

    test(`${mode}: 넓은 창에서는 왕국 네 개가 한 줄에 놓인다`, async ({
      page,
    }) => {
      const repositories = [1, 2, 3, 4].map(
        (index) =>
          `${owner}/worldmap-responsive-layout-regression-fixture-${index}`,
      );
      await page.setViewportSize({ width: 3200, height: 800 });
      await mockGitHub(page);
      await page.route('**/api/github?**', async (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (
          !repositories.includes(params.get('repo') ?? '') ||
          ['owner', 'heritage', 'summary', 'activity', 'repository'].some(
            (key) => params.has(key),
          )
        ) {
          await route.fallback();
          return;
        }
        await route.fulfill({ json: emptyReport });
      });
      await seedSettings(page, repositories, mode);
      await page.goto('/');
      await settled(page);
      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        mode,
      );
      const areas = page.locator('.kingdoms > .kingdom-region > .kingdom-area');
      await expect(areas).toHaveCount(4);
      await page.evaluate(async () => {
        await document.fonts.ready;
      });

      await afterKingdomLayout(page);
      const wide = await boxes(areas);
      const columnGap = await page.locator('.kingdoms').evaluate((node) => {
        return Number.parseFloat(getComputedStyle(node).columnGap);
      });
      const regions = page.locator('.kingdoms > .kingdom-region');
      const requiredWidth =
        (await boxes(regions)).reduce((sum, box) => sum + box.width, 0) +
        (wide.length - 1) * columnGap;
      const [wideMap] = await boxes(page.locator('.kingdoms'));
      expect(columnGap).toBe(18);
      expect(requiredWidth).toBeLessThanOrEqual(wideMap.width + 1);
      for (const [index, box] of wide.entries()) {
        expect(box.y).toBeCloseTo(wide[0].y, 1);
        if (index > 0) expect(box.x).toBeGreaterThan(wide[index - 1].x);
      }
      expect(overlappingPairs(wide)).toEqual([]);
      const packed = await relativeKingdomBoxes(page.locator('.kingdoms'));
      const last = packed[packed.length - 1];
      expect(packed[0].x).toBeCloseTo(wideMap.width - last.x - last.width, 1);

      await page.setViewportSize({ width: 1200, height: 800 });
      await afterKingdomLayout(page);
      const [narrowMap] = await boxes(page.locator('.kingdoms'));
      expect(requiredWidth).toBeGreaterThan(narrowMap.width);
      const narrow = await boxes(areas);
      expect(narrow[3].y).toBeGreaterThan(narrow[0].y);
      expect(overlappingPairs(narrow)).toEqual([]);
      expectMasonryOrder(await boxes(regions));

      await page.setViewportSize({ width: 320, height: 800 });
      await afterKingdomLayout(page);
      const mobile = await boxes(areas);
      expectMasonryOrder(await boxes(regions));
      expect(overlappingPairs(mobile)).toEqual([]);
      for (const box of mobile) {
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(320);
      }
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
});

for (const width of [1280, 411, 390, 320]) {
  test.describe(`화면 폭 ${width}px · 범례 고정`, () => {
    test.use({
      viewport: { width, height: 560 },
      hasTouch: width < 640,
      reducedMotion: 'reduce',
    });

    for (const mode of ['world', 'simple'] as const) {
      test(`${mode}: 겹치지 않는 작은 지도에는 범례 여백이 없다`, async ({
        page,
      }) => {
        await openWorld(page, [empty], mode);
        await expect(page.locator('.kingdoms > .kingdom-region')).toHaveCount(
          1,
        );
        await expect(page.locator('.world')).toHaveCSS('padding-bottom', '0px');
        await expect(page.locator('.world-footer')).toBeInViewport({
          ratio: 1,
        });
        const [palace, legend] = await boxes(
          page.locator('.kingdoms .kingdom, .world-footer'),
        );
        expect(palace.y + palace.height).toBeLessThanOrEqual(legend.y);
      });

      test(`${mode}: 지도를 위아래로 스크롤해도 범례의 화면 가장자리 간격이 같다`, async ({
        page,
      }) => {
        const repositories = Array.from(
          { length: 24 },
          (_, index) => `${owner}/legend-scroll-${index}`,
        );
        await mockGitHub(page);
        await page.route('**/api/github?**', async (route) => {
          const params = new URL(route.request().url()).searchParams;
          if (
            !repositories.includes(params.get('repo') ?? '') ||
            ['owner', 'heritage', 'summary', 'activity', 'repository'].some(
              (key) => params.has(key),
            )
          ) {
            await route.fallback();
            return;
          }
          await route.fulfill({ json: emptyReport });
        });
        await seedSettings(page, [...repositories, alpha], mode);
        await page.goto('/');
        await settled(page);
        const displayMode = page.locator('[data-display-mode]');
        await expect(displayMode).toHaveAttribute('data-display-mode', mode);
        await expect(page.locator('.kingdoms > .kingdom-region')).toHaveCount(
          repositories.length + 1,
        );

        const footer = page.locator('.world-footer');
        const legendFor = (currentMode: 'world' | 'simple') =>
          footer.getByRole('list', {
            name: currentMode === 'simple' ? '활동 범례' : '기본 파티 구성',
          });
        const legend = legendFor(mode);
        const legendToggle = footer.getByRole('button', { name: '범례' });
        await expect(legend).toBeHidden();
        const collapsedHeight = (await footer.boundingBox())!.height;
        await legendToggle.click();
        await expect(legend).toBeVisible();
        expect((await footer.boundingBox())!.height).toBeGreaterThan(
          collapsedHeight,
        );
        const expectLegendStyle = async (currentMode: 'world' | 'simple') => {
          const simple = currentMode === 'simple';
          await expect(footer).toHaveCSS(
            'background-color',
            simple ? 'rgb(27, 22, 44)' : 'rgba(255, 255, 255, 0.2)',
          );
          await expect(footer).toHaveCSS('background-image', 'none');
          await expect(footer).toHaveCSS('opacity', '1');
          const rows = legendFor(currentMode).getByRole('listitem');
          const names = ['파티장', '기획자', '개발자', '검토자', '검증자'];
          await expect(rows).toHaveText(names);
          for (const index of names.keys()) {
            const row = rows.nth(index);
            await expect(row).toHaveCSS(
              'color',
              simple ? 'rgb(238, 233, 247)' : 'rgb(242, 242, 242)',
            );
            const icon = row.locator('img');
            await expect(icon).toBeVisible();
            await expect(icon).toHaveCSS('opacity', '1');
            if (simple) {
              await expect(icon).toHaveCSS('width', '24px');
              await expect(icon).toHaveCSS('height', '24px');
            }
          }
        };
        const measure = () =>
          footer.evaluate((node) => {
            const { right, bottom, width, height } =
              node.getBoundingClientRect();
            return {
              scrollY: window.scrollY,
              rightGap: document.documentElement.clientWidth - right,
              bottomGap: document.documentElement.clientHeight - bottom,
              width,
              height,
            };
          });

        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        await afterKingdomLayout(page);
        const before = await measure();
        await page.evaluate(() => {
          window.scrollTo(0, document.documentElement.scrollHeight);
        });
        const scrolled = await measure();
        await expect(legend).toBeInViewport({ ratio: 1 });
        await expectLegendStyle(mode);
        await page.evaluate(() => {
          window.scrollTo(0, 0);
        });
        const returned = await measure();
        await expect(legend).toBeInViewport({ ratio: 1 });

        console.log(
          `범례 위치 (px): ${JSON.stringify({
            width,
            mode,
            before,
            scrolled,
            returned,
          })}`,
        );
        expect(before.scrollY).toBe(0);
        expect(scrolled.scrollY).toBeGreaterThan(0);
        expect(returned.scrollY).toBe(0);
        const inset = Math.min(32, Math.max(12, width * 0.03));
        expect(before.rightGap).toBeCloseTo(inset, 1);
        expect(before.bottomGap).toBeCloseTo(inset, 1);
        for (const position of [scrolled, returned]) {
          expect(position.rightGap).toBeCloseTo(before.rightGap, 1);
          expect(position.bottomGap).toBeCloseTo(before.bottomGap, 1);
          expect(position.width).toBeCloseTo(before.width, 1);
          expect(position.height).toBeCloseTo(before.height, 1);
        }
        await expect(footer).toHaveCSS('position', 'fixed');

        const lastKingdom = page.locator('.kingdoms > .kingdom-region').last();
        const endGeometry = () =>
          page.evaluate(() => {
            const root = document.documentElement;
            window.scrollTo(0, root.scrollHeight);
            const legend = document
              .querySelector('.world-footer')!
              .getBoundingClientRect();
            const markers = Array.from(
              document.querySelectorAll(
                '.kingdoms :is(button, a[href], [role="button"], img, .adventurer-glyph)',
              ),
              (marker) => marker.getBoundingClientRect(),
            );
            return {
              scrollY: window.scrollY,
              legendTop: legend.top,
              clearance: parseFloat(
                getComputedStyle(document.querySelector('.world')!)
                  .paddingBottom,
              ),
              overlaps: markers.filter(
                (marker) =>
                  marker.width > 0 &&
                  marker.height > 0 &&
                  marker.left < legend.right &&
                  marker.right > legend.left &&
                  marker.top < legend.bottom &&
                  marker.bottom > legend.top,
              ).length,
            };
          });
        await expect.poll(async () => (await endGeometry()).overlaps).toBe(0);
        const end = await endGeometry();
        expect(end.scrollY).toBeGreaterThan(0);
        console.log(
          `지도 하단 (px): ${JSON.stringify({ width, mode, ...end })}`,
        );

        if (width === 411) {
          const largerLegend = await page.addStyleTag({
            content: '.world-footer { padding: 64px 140px; }',
          });
          await expect
            .poll(async () => (await endGeometry()).clearance)
            .toBeGreaterThan(end.clearance);
          await expect.poll(async () => (await endGeometry()).overlaps).toBe(0);
          console.log(
            `범례 패딩 변경 후: ${JSON.stringify(await endGeometry())}`,
          );
          await largerLegend.evaluate((node) =>
            node.parentNode?.removeChild(node),
          );
          await expect
            .poll(async () => (await endGeometry()).clearance)
            .toBeCloseTo(end.clearance, 0);
        }

        const buttonsAtEnd = lastKingdom.getByRole('button');
        const bottomIndex = await buttonsAtEnd.evaluateAll((buttons) => {
          let index = -1;
          let bottom = -Infinity;
          for (const [i, button] of buttons.entries()) {
            const rect = button.getBoundingClientRect();
            if (rect.height && rect.bottom > bottom) {
              index = i;
              bottom = rect.bottom;
            }
          }
          return index;
        });
        expect(bottomIndex).toBeGreaterThanOrEqual(0);
        const lastButton = buttonsAtEnd.nth(bottomIndex);
        await expect(lastButton).toBeInViewport({ ratio: 1 });
        if (width < 640) await lastButton.tap();
        else await lastButton.click();
        await expect(page.getByRole('dialog')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await page.evaluate(() => window.scrollTo(0, 0));

        const idleAvatar = page
          .locator(
            '.kingdoms .adventurer-glyph:not(.active) .adventurer-avatar',
          )
          .first();
        await expect(idleAvatar).toHaveCSS('opacity', '1');

        if (mode === 'world') {
          if (width < 640) {
            await page.locator('.header-bookmark').tap();
          }
          const modeSwitch = page.getByRole('button', { name: '간단 모드' });
          for (const nextMode of ['simple', 'world'] as const) {
            await modeSwitch.click();
            await expect(displayMode).toHaveAttribute(
              'data-display-mode',
              nextMode,
            );
            await expect(idleAvatar).toHaveCSS('opacity', '1');
            await expect(legendFor(nextMode)).toBeInViewport({ ratio: 1 });
            await expectLegendStyle(nextMode);
            const switched = await measure();
            console.log(
              `모드 전환 후 범례 위치 (px): ${JSON.stringify({
                viewportWidth: width,
                mode: nextMode,
                ...switched,
              })}`,
            );
            expect(switched.rightGap).toBeCloseTo(before.rightGap, 1);
            expect(switched.bottomGap).toBeCloseTo(before.bottomGap, 1);
            if (nextMode === 'world') {
              expect(switched.width).toBeCloseTo(before.width, 1);
              expect(switched.height).toBeCloseTo(before.height, 1);
            }
          }
        }
      });
    }
  });
}

test.describe('320px에서 작은 왕국 두 개의 배치', () => {
  test.use({
    viewport: { width: 320, height: 800 },
    hasTouch: true,
    reducedMotion: 'reduce',
  });

  test('작은 왕국 두 개는 같은 행에 놓인다', async ({ page }) => {
    const repositories = [`${owner}/a`, `${owner}/b`];
    await mockGitHub(page);
    await page.route('**/api/github?**', async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (
        !repositories.includes(params.get('repo') ?? '') ||
        ['owner', 'summary', 'activity', 'repository'].some((key) =>
          params.has(key),
        )
      ) {
        await route.fallback();
        return;
      }
      await route.fulfill({ json: params.has('heritage') ? {} : emptyReport });
    });
    await seedSettings(page, repositories, 'world');
    await page.goto('/');
    await settled(page);
    const regions = page.locator('.kingdoms > .kingdom-region');
    await expect(regions).toHaveCount(2);
    await expect(regions.locator('.kingdom')).toHaveCount(2);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await afterKingdomLayout(page);
    const [left, right] = await boxes(regions);
    expect(right.y).toBeCloseTo(left.y, 1);
    expect(right.x).toBeGreaterThanOrEqual(left.x + left.width);
    expect(right.x + right.width).toBeLessThanOrEqual(320);
  });
});

for (const width of [1280, 411, 390, 320]) {
  // 좁은 화면은 터치 기기로 실행해 `pointer: coarse` 전용 스타일까지 확인합니다.
  const touch = width < 640;

  test.describe(`화면 폭 ${width}px${touch ? ' · 터치' : ''}`, () => {
    // 성벽은 크기가 바뀔 때 잠깐 늘어나는 동작이 있어, 위치를 재는 테스트는
    // 동작 줄이기 설정으로 최종 배치만 봅니다.
    test.use({
      viewport: { width, height: 800 },
      hasTouch: touch,
      reducedMotion: 'reduce',
    });

    test.beforeEach(async ({ page }) => {
      if (touch) {
        await mockGitHub(page);
        await mockRefreshUsage(page);
        await seedSettings(page, [alpha, noPlaza]);
        await page.goto('/');
        // 도구를 펼치지 않고 초기 갱신이 끝날 때까지 기다립니다.
        await expect(page.locator('.refresh-button')).toHaveAttribute(
          'aria-busy',
          'false',
        );
        // 웹 글꼴이 늦게 적용되면 제목 너비와 성벽 높이가 측정 도중에 달라집니다.
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
      } else {
        await openWorld(page, [alpha, noPlaza]);
      }
      await expect(page.locator('.heritage-slot')).toHaveCount(3);
      expect(
        await page.evaluate(() => matchMedia('(pointer: coarse)').matches),
      ).toBe(touch);
    });

    function expectedWorldArtSize(
      tierSize: number,
      hitWidth: number,
      hitHeight: number,
    ) {
      return touch ? Math.min(tierSize + 4, hitWidth, hitHeight - 2) : tierSize;
    }

    async function compareHeritageSpacing(
      area: Locator,
      slotCount: number,
      mode: 'world' | 'simple',
      testInfo: import('@playwright/test').TestInfo,
    ) {
      const page = area.page();
      const arc = area.locator('.heritage-arc');
      const mobile = width <= 640;
      const gap = mobile ? 0 : 4;
      const baselineGap = mobile ? 3 : 4;
      await expect(arc.locator('.heritage-slot')).toHaveCount(slotCount);
      await expect(arc).toHaveCSS('column-gap', `${gap}px`);
      await expect(arc).toHaveCSS('row-gap', '4px');
      await page.evaluate(() => document.fonts.ready.then(() => undefined));

      const measure = (paintInsets: { left: number; right: number }[]) =>
        arc
          .evaluate(async (node) => {
            // 성벽이 새 광장 폭에 맞춰 갱신될 때까지 기다립니다.
            await new Promise<void>((resolve) => {
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve()),
              );
            });
            const palace = node.parentElement?.querySelector('.kingdom-crest');
            const map = node.closest('.map-viewport');
            if (!palace || !map)
              throw new Error('왕궁 또는 지도를 찾지 못했습니다.');
            const scale = Number(
              getComputedStyle(node).getPropertyValue('--map-scale'),
            );
            const center = (rect: DOMRect) => (rect.left + rect.right) / 2;
            const rows: { hit: DOMRect; art: DOMRect; tierSize: number }[][] =
              [];
            for (const slot of node.querySelectorAll('.heritage-slot')) {
              const art = slot.querySelector(
                '.heritage-building > :is(img, svg)',
              );
              if (!art) throw new Error('유산 그림을 찾지 못했습니다.');
              if (art instanceof HTMLImageElement) await art.decode();
              const hit = slot.getBoundingClientRect();
              const last = rows.at(-1);
              const entry = {
                hit,
                art: art.getBoundingClientRect(),
                tierSize: parseFloat(
                  getComputedStyle(slot).getPropertyValue(
                    '--heritage-art-size',
                  ),
                ),
              };
              if (last && Math.abs(last[0].hit.bottom - hit.bottom) < 0.5)
                last.push(entry);
              else rows.push([entry]);
            }
            const root = document.documentElement;
            return {
              mapScale: scale,
              pageOverflow: root.scrollWidth - root.clientWidth,
              mapOverflow: map.scrollWidth - map.clientWidth,
              rows: rows.map((row, index) => {
                const first = row[0].hit;
                const last = row[row.length - 1].hit;
                return {
                  centerOffset:
                    ((first.left + last.right) / 2 -
                      center(palace.getBoundingClientRect())) /
                    scale,
                  rowGap: index
                    ? (Math.min(...row.map(({ hit }) => hit.top)) -
                        rows[index - 1][0].hit.bottom) /
                      scale
                    : null,
                  hitSizes: row.map(({ hit }) => [hit.width, hit.height]),
                  artSizes: row.map(({ art }) => [art.width, art.height]),
                  slotArtInsets: row.map(({ hit, art }) => ({
                    left: (art.left - hit.left) / scale,
                    right: (hit.right - art.right) / scale,
                  })),
                  artPlacement: row.map(({ hit, art, tierSize }) => ({
                    tierSize,
                    centerOffset: (center(art) - center(hit)) / scale,
                    topInset: (art.top - hit.top) / scale,
                    bottomInset: (hit.bottom - art.bottom) / scale,
                  })),
                  hitGaps: row.slice(1).map(({ hit }, i) => {
                    return (hit.left - row[i].hit.right) / scale;
                  }),
                  artGaps: row.slice(1).map(({ art }, i) => {
                    return (art.left - row[i].art.right) / scale;
                  }),
                };
              }),
            };
          })
          .then((layout) => {
            // 버튼 안쪽 여백과 그림 자체의 투명 여백을 구분합니다.
            let offset = 0;
            const rows = layout.rows.map((row) => {
              const transparentArtInsets = paintInsets
                .slice(offset, offset + row.artSizes.length)
                .map(({ left, right }) => ({
                  left: left / layout.mapScale,
                  right: right / layout.mapScale,
                }));
              offset += row.artSizes.length;
              const paintedArtGaps = row.artGaps.map(
                (artGap, index) =>
                  artGap +
                  transparentArtInsets[index].right +
                  transparentArtInsets[index + 1].left,
              );
              return { ...row, transparentArtInsets, paintedArtGaps };
            });
            return { ...layout, rows };
          });
      const capture = async (state: 'before' | 'after') => {
        if (width !== 411) return;
        await testInfo.attach(`heritage-${slotCount}-${mode}-${state}`, {
          body: await area.screenshot({ animations: 'disabled', scale: 'css' }),
          contentType: 'image/png',
        });
      };

      const clearance = await heritageArtGaps(area);
      const after = await measure(clearance.heritagePaintInsets);
      await capture('after');
      const baseline = await page.addStyleTag({
        content: `.heritage-arc { column-gap: ${baselineGap}px; }`,
      });
      const baselineClearance = await heritageArtGaps(area);
      const before = await measure(baselineClearance.heritagePaintInsets);
      await capture('before');
      await baseline.evaluate((node) => {
        node.parentNode?.removeChild(node);
      });
      await testInfo.attach(`heritage-spacing-${slotCount}-${mode}`, {
        body: JSON.stringify(
          {
            width: page.viewportSize()?.width,
            baselineGap,
            gap,
            before,
            after,
            clearance,
          },
          null,
          2,
        ),
        contentType: 'application/json',
      });

      expect(after.pageOverflow).toBeLessThanOrEqual(0);
      expect(after.mapOverflow).toBeLessThanOrEqual(0);
      expect(clearance.above).toBeGreaterThan(0);
      expect(clearance.below).toBeGreaterThan(0);
      expect(after.rows.length).toBeLessThanOrEqual(before.rows.length);
      expect(after.rows.flatMap((row) => row.hitGaps).length).toBeGreaterThan(
        0,
      );
      if (width === 1280 || width === 411) {
        expect(after.rows).toHaveLength(1);
      }
      const assertRows = (layout: typeof after) => {
        for (const row of layout.rows) {
          expect(row.centerOffset).toBeCloseTo(0, 0);
          if (row.rowGap !== null) expect(row.rowGap).toBeCloseTo(4, 0);
          for (const hitGap of row.hitGaps) {
            expect(hitGap).toBeCloseTo(gap, 1);
          }
          if (mode === 'world') {
            for (const [index, placement] of row.artPlacement.entries()) {
              const { tierSize, centerOffset, topInset, bottomInset } =
                placement;
              const [hitWidth, hitHeight] = row.hitSizes[index];
              const [artWidth, artHeight] = row.artSizes[index];
              const minHitSize = touchTarget / layout.mapScale;
              expect(hitWidth / layout.mapScale).toBeCloseTo(
                Math.max(minHitSize, tierSize),
                0,
              );
              expect(hitHeight / layout.mapScale).toBeCloseTo(
                Math.max(minHitSize, tierSize + 2),
                0,
              );
              const expected = expectedWorldArtSize(
                tierSize,
                hitWidth / layout.mapScale,
                hitHeight / layout.mapScale,
              );
              expect(artWidth / layout.mapScale).toBeCloseTo(expected, 0);
              expect(artHeight / layout.mapScale).toBeCloseTo(expected, 0);
              expect(centerOffset).toBeCloseTo(0, 0);
              expect(topInset).toBeGreaterThanOrEqual(-0.1);
              expect(bottomInset).toBeCloseTo(2, 0);
            }
          }
          if (touch) {
            for (const [hitWidth, hitHeight] of row.hitSizes) {
              expect(hitWidth).toBeGreaterThanOrEqual(touchTarget - 0.1);
              expect(hitHeight).toBeGreaterThanOrEqual(touchTarget - 0.1);
            }
          }
        }
      };
      assertRows(after);
      if (width === 320 && slotCount === 4 && after.rows.length === 1) {
        // 기본 배치에서 모두 들어가면 같은 화면에서 가용 너비만 제한합니다.
        const constraint = await page.addStyleTag({
          content: '.heritage-arc { max-width: min(100%, 200px); }',
        });
        try {
          const wrappedClearance = await heritageArtGaps(area);
          const wrapped = await measure(wrappedClearance.heritagePaintInsets);
          expect(wrapped.rows.length).toBeGreaterThan(1);
          expect(wrapped.rows.flatMap((row) => row.hitSizes)).toHaveLength(4);
          assertRows(wrapped);
          await testInfo.attach(`heritage-wrap-${mode}`, {
            body: JSON.stringify({ width, wrapped }, null, 2),
            contentType: 'application/json',
          });
        } finally {
          await constraint.evaluate((node) => {
            node.parentNode?.removeChild(node);
          });
        }
      }
      for (const key of ['hitSizes', 'artSizes'] as const) {
        const beforeSizes = before.rows.flatMap((row) => row[key]);
        const afterSizes = after.rows.flatMap((row) => row[key]);
        for (const [index, [afterWidth, afterHeight]] of afterSizes.entries()) {
          expect(afterWidth).toBeCloseTo(beforeSizes[index][0], 0);
          expect(afterHeight).toBeCloseTo(beforeSizes[index][1], 0);
        }
      }
      const adjacentArtGaps = (layout: typeof after) => {
        let offset = 0;
        const result = new Map<number, number>();
        for (const row of layout.rows) {
          row.paintedArtGaps.forEach((artGap, index) => {
            result.set(offset + index, artGap);
          });
          offset += row.artSizes.length;
        }
        return result;
      };
      const previousGaps = adjacentArtGaps(before);
      const currentGaps = adjacentArtGaps(after);
      if (width === 411) {
        expect(previousGaps.size).toBe(slotCount - 1);
        expect(currentGaps.size).toBe(slotCount - 1);
      }
      for (const [index, currentGap] of currentGaps) {
        const previousGap = previousGaps.get(index);
        if (previousGap !== undefined) {
          expect(previousGap - currentGap).toBeCloseTo(baselineGap - gap, 0);
        }
      }
    }

    test('두 모드에서 유산 건물 세 개의 간격과 중앙 정렬을 확인한다', async ({
      page,
    }, testInfo) => {
      const area = page
        .getByRole('region', { name: 'alpha', exact: true })
        .locator('.kingdom-area');
      for (const mode of ['world', 'simple'] as const) {
        if (mode === 'simple') await switchToSimple(page, touch);
        await expect(page.locator('[data-display-mode]')).toHaveAttribute(
          'data-display-mode',
          mode,
        );
        await compareHeritageSpacing(area, 3, mode, testInfo);
      }
      if (width === 411) {
        const arc = area.locator('.heritage-arc');
        await page.setViewportSize({ width: 640, height: 800 });
        await expect(arc).toHaveCSS('column-gap', '0px');
        await page.setViewportSize({ width: 641, height: 800 });
        await expect(arc).toHaveCSS('column-gap', '4px');
      }
    });

    for (const mode of ['world', 'simple'] as const) {
      test(`${mode} 모드에서 유산의 성장 단계와 최대 크기 배치를 확인한다`, async ({
        page,
      }, testInfo) => {
        const viewportWidth = width === 390 ? 360 : width;
        if (viewportWidth !== width)
          await page.setViewportSize({ width: viewportWidth, height: 800 });
        await page.clock.install();
        const isAlphaHeritage = (url: URL) =>
          url.searchParams.get('repo') === alpha &&
          url.searchParams.has('heritage');
        const metrics = [
          'mergedPulls',
          'resolvedIssues',
          'comments',
          'reviews',
        ] as const;
        let counts = [13, 235, 101, 45_001];
        let releaseInitial!: () => void;
        const initial = new Promise<void>((resolve) => {
          releaseInitial = resolve;
        });
        await page.route(isAlphaHeritage, async (route) => {
          await initial;
          return route.fulfill({
            json: Object.fromEntries(
              metrics.map((metric, index) => [
                metric,
                { ...alphaHeritage[metric], count: counts[index] },
              ]),
            ),
          });
        });

        const kingdom = page.getByRole('region', {
          name: 'alpha',
          exact: true,
        });
        const area = kingdom.locator('.kingdom-area');
        const arc = kingdom.getByRole('group', { name: 'alpha의 유산' });
        const slots = arc.getByRole('button');
        try {
          await page.reload();
          const display = page.locator('[data-display-mode]');
          if (
            mode === 'simple' &&
            (await display.getAttribute('data-display-mode')) === 'world'
          ) {
            await switchToSimple(page, touch);
          }
          await expect(display).toHaveAttribute('data-display-mode', mode);
          await settled(page);
          await expect(area.locator('.kingdom')).toBeVisible();
          await expect(area.locator('.heritage-slot')).toHaveCount(0);
          // 동작 줄이기가 전환 회귀를 가리지 않게 합니다.
          await page.emulateMedia({ reducedMotion: 'no-preference' });
        } finally {
          releaseInitial();
        }

        const expectTiers = async (tiers: number[]) => {
          await expect(slots).toHaveCount(4);
          for (const [index, tier] of tiers.entries()) {
            const slot = slots.nth(index);
            await expect(slot).toHaveAttribute('data-metric', metrics[index]);
            await expect(slot).toHaveAttribute('data-tier', String(tier));
          }
        };
        const measure = () =>
          arc.evaluate((node) => {
            const buttons = [...node.querySelectorAll('button')];
            // 그림 크기는 이미지 로딩이나 애니메이션 종료를 기다리지 않고 읽습니다.
            const images = [
              ...node.querySelectorAll('.heritage-building > :is(img, svg)'),
            ];
            const origin = node.getBoundingClientRect();
            const scale = Number(
              getComputedStyle(node).getPropertyValue('--map-scale'),
            );
            return images.map((image, index) => {
              const rect = image.getBoundingClientRect();
              const button = buttons[index];
              const hit = button.getBoundingClientRect();
              return {
                src: image.getAttribute('src'),
                sprite: image.getAttribute('data-sprite'),
                transitionDuration: getComputedStyle(image).transitionDuration,
                scale,
                width: rect.width / scale,
                height: rect.height / scale,
                left: (rect.left - origin.left) / scale,
                right: (rect.right - origin.left) / scale,
                baseline: (rect.bottom - origin.top) / scale,
                top: (rect.top - origin.top) / scale,
                hitLeft: (hit.left - origin.left) / scale,
                hitRight: (hit.right - origin.left) / scale,
                hitTop: (hit.top - origin.top) / scale,
                hitBottom: (hit.bottom - origin.top) / scale,
                hitWidth: hit.width / scale,
                hitHeight: hit.height / scale,
                screenHitWidth: hit.width,
                screenHitHeight: hit.height,
              };
            });
          });

        await expectTiers([1, 3, 2, 5]);
        const mixed = await measure();
        await page.emulateMedia({ reducedMotion: 'reduce' });
        const [small, medium, , large] = mixed;
        expect(medium.height - small.height).toBeGreaterThan(10);
        expect(large.height - medium.height).toBeGreaterThan(10);
        const mixedGaps = mode === 'world' ? await heritageArtGaps(area) : null;
        if (mixedGaps) {
          expect(mixedGaps.above).toBeGreaterThan(0);
          expect(mixedGaps.below).toBeGreaterThan(0);
        }

        const monument = arc.getByRole('button', { name: '완공 기념비' });
        if (touch) await monument.tap();
        else await monument.click();
        const dialog = page.getByRole('dialog');
        await expect(dialog.locator('.heritage-total dd')).toHaveText('13');
        const detailArt = dialog.locator('.facility-detail > :is(img, svg)');
        if (small.src)
          await expect(detailArt).toHaveAttribute('src', small.src);
        else
          await expect(detailArt).toHaveAttribute(
            'data-sprite',
            small.sprite ?? '',
          );
        await dialog.getByRole('button', { name: '닫기' }).click();

        counts = [20_001, 20_001, 100_001, 45_001];
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        // 같은 건물에 다음 유산 조회 결과를 반영합니다.
        await page.clock.fastForward(30 * 60_000);
        await expectTiers([5, 5, 5, 5]);
        const maximum = await measure();
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await expect(area).toHaveCSS('padding-top', '28px');
        await afterKingdomLayout(page);
        const gaps = await heritageArtGaps(area);
        expect(gaps.aboveScreen).toBeGreaterThanOrEqual(1);
        expect(gaps.below).toBeGreaterThan(0);
        const roadPaths = kingdom.locator('.branch-road-lines path');
        await expect(roadPaths.first()).toBeAttached();
        const roads = await boxes(
          kingdom.locator('.branch-roads button, .branch-road-lines path'),
        );
        for (const art of await boxes(slots.locator('.facility-sprite'))) {
          expect(roads.some((road) => overlaps(art, road))).toBe(false);
        }
        await compareHeritageSpacing(area, 4, mode, testInfo);
        const layouts = [
          { buildings: mixed, artSizes: [36, 62, 49, 88] },
          { buildings: maximum, artSizes: [88, 88, 88, 88] },
        ];
        for (const { buildings, artSizes } of layouts) {
          for (const [index, building] of buildings.entries()) {
            expect(building.transitionDuration).toBe('0s');
            const artSize = artSizes[index];
            const minHitSize = touchTarget / building.scale;
            expect(building.hitWidth).toBeCloseTo(
              Math.max(minHitSize, artSize),
              0,
            );
            expect(building.hitHeight).toBeCloseTo(
              Math.max(minHitSize, artSize + 2),
              0,
            );
            if (touch) {
              expect(building.screenHitWidth).toBeGreaterThanOrEqual(
                touchTarget - 0.1,
              );
              expect(building.screenHitHeight).toBeGreaterThanOrEqual(
                touchTarget - 0.1,
              );
            }
            expect((building.left + building.right) / 2).toBeCloseTo(
              (building.hitLeft + building.hitRight) / 2,
              0,
            );
            expect(building.baseline).toBeCloseTo(building.hitBottom - 2, 0);

            if (mode === 'simple') {
              expect(building.width).toBeCloseTo(18, 0);
              if (artSize === 88) expect(building.height).toBeCloseTo(68, 0);
            } else {
              const expected = expectedWorldArtSize(
                artSize,
                building.hitWidth,
                building.hitHeight,
              );
              expect(building.width).toBeCloseTo(expected, 0);
              expect(building.height).toBeCloseTo(expected, 0);
              expect(building.left + 0.1).toBeGreaterThanOrEqual(
                building.hitLeft,
              );
              expect(building.right - 0.1).toBeLessThanOrEqual(
                building.hitRight,
              );
              expect(
                building.baseline - building.height + 0.1,
              ).toBeGreaterThanOrEqual(building.hitTop);
              expect(building.sprite).toBe(mixed[index].sprite);
            }

            if (index === 0) continue;
            const previous = buildings[index - 1];
            // 같은 행은 바닥선을 맞추고, 줄바꿈한 칸은 앞 행 아래에 놓입니다.
            if (Math.abs(building.hitBottom - previous.hitBottom) < 0.5) {
              expect(building.hitLeft - previous.hitRight).toBeCloseTo(
                touch ? 0 : 4,
                1,
              );
              expect(building.left).toBeGreaterThanOrEqual(
                previous.right - 0.1,
              );
              expect(building.baseline).toBeCloseTo(previous.baseline, 0);
            } else {
              expect(building.hitTop).toBeGreaterThan(previous.hitBottom);
            }
          }
        }
        if (mode === 'simple') {
          expect(small.height).toBeCloseTo(12, 0);
          for (const bar of [...mixed, ...maximum]) {
            const height = Math.round(bar.height);
            const svg = decodeURIComponent(bar.src ?? '');
            expect(svg).toContain(
              `<rect x="4.8" y="1" width="8.4" height="${height - 3}" rx="0.7" fill="#6c97a0"/>`,
            );
            expect(svg).toContain(`<path d="M0.6 ${height - 1}h16.8"/>`);
          }
        }
        await testInfo.attach(`heritage-growth-${mode}`, {
          body: JSON.stringify(
            { viewportWidth, mixed, mixedGaps, maximum, gaps },
            null,
            2,
          ),
          contentType: 'application/json',
        });
      });
    }

    test('두 모드에서 유산과 긴 저장소 이름 주변의 그림 여백을 줄인다', async ({
      page,
    }) => {
      const area = page
        .getByRole('region', { name: 'alpha', exact: true })
        .locator('.kingdom-area');

      const measure = () =>
        area.evaluate(async (node) => {
          const palace = node.querySelector<HTMLImageElement | SVGSVGElement>(
            '.kingdom-crest',
          );
          const bridge = node.querySelector<HTMLImageElement>('.branch-bridge');
          const plaza = node.querySelector<HTMLImageElement>(
            '[data-road-role="plaza"] img',
          );
          const button = node.querySelector('.kingdom');
          const name = node.querySelector('.kingdom-label strong');
          if (!palace || !plaza || !button || !name)
            throw new Error(
              '왕궁, 저장소 이름, 다리 또는 개발 광장을 찾지 못했습니다.',
            );
          await Promise.all([bridge?.decode(), plaza.decode()]);
          // 월드 모드의 인라인 SVG 왕궁은 같은 크기의 이미지로 그려 측정합니다.
          let palaceImage: HTMLImageElement;
          if (palace instanceof HTMLImageElement) palaceImage = palace;
          else {
            palaceImage = new Image();
            palaceImage.src = `data:image/svg+xml,${encodeURIComponent(
              new XMLSerializer().serializeToString(palace),
            )}`;
          }
          await palaceImage.decode();

          function paintedBounds(
            art: HTMLImageElement | SVGSVGElement,
            image: HTMLImageElement,
          ) {
            const rect = art.getBoundingClientRect();
            const canvas = document.createElement('canvas');
            const width = (canvas.width = Math.ceil(rect.width));
            const height = (canvas.height = Math.ceil(rect.height));
            const context = canvas.getContext('2d');
            if (!context)
              throw new Error('그림의 투명 영역을 측정할 수 없습니다.');
            context.drawImage(image, 0, 0, width, height);
            const { data } = context.getImageData(0, 0, width, height);
            let top = height;
            let bottom = 0;
            for (let y = 0; y < height; y++) {
              for (let x = 0; x < width; x++) {
                if (data[(y * width + x) * 4 + 3] < 16) continue;
                top = Math.min(top, y);
                bottom = y + 1;
                break;
              }
            }
            if (!bottom)
              throw new Error('그림의 보이는 영역을 찾지 못했습니다.');
            return {
              top: rect.top + (top * rect.height) / height,
              bottom: rect.top + (bottom * rect.height) / height,
              size: [rect.width, rect.height],
            };
          }

          const palaceArt = paintedBounds(palace, palaceImage);
          const bridgeArt = bridge ? paintedBounds(bridge, bridge) : undefined;
          const plazaArt = paintedBounds(plaza, plaza);
          const label = name.getBoundingClientRect();
          const hit = button.getBoundingClientRect();
          // 지도 zoom이 적용된 화면 좌표의 간격을 CSS px로 환산합니다.
          const mapScale = Number(
            getComputedStyle(node).getPropertyValue('--map-scale'),
          );
          return {
            above: (label.top - palaceArt.bottom) / mapScale,
            below:
              ((bridgeArt?.top ??
                node
                  .querySelector('.branch-bridge-space')
                  ?.getBoundingClientRect().top ??
                plazaArt.top) -
                label.bottom) /
              mapScale,
            plazaGap: bridgeArt ? plazaArt.top - bridgeArt.bottom : undefined,
            lines: name.getClientRects().length,
            sizes: [palaceArt.size, bridgeArt?.size, [hit.width, hit.height]],
          };
        });

      for (const mode of ['world', 'simple']) {
        if (mode === 'simple') await switchToSimple(page, touch);
        await area.locator('.kingdom-label strong').evaluate((node) => {
          node.textContent = 'longrepositoryname'.repeat(7);
        });

        const currentHeritage = await heritageArtGaps(area);
        const current = await measure();
        const previousSpacing = await page.addStyleTag({
          content: `
            .kingdom-area:has(.heritage-slot) { padding-top: 52px; }
            .kingdom-label { inset-block-start: -4px; }
            .branch-roads:has(.branch-bridge, .branch-bridge-space) { margin-block-start: -6px; }
          `,
        });
        const previousHeritage = await heritageArtGaps(area);
        const previous = await measure();
        await previousSpacing.evaluate((node) => {
          node.parentNode?.removeChild(node);
        });

        expect(currentHeritage.above).toBeGreaterThan(0);
        expect(currentHeritage.below).toBeGreaterThan(0);
        expect(previousHeritage.above - currentHeritage.above).toBeGreaterThan(
          1,
        );
        // SVG alpha bounds are rounded to bitmap pixels on each measurement.
        expect(currentHeritage.below).toBeCloseTo(previousHeritage.below, 0);
        expect(current.lines).toBeGreaterThan(1);
        expect(current.lines).toBe(previous.lines);
        expect(current.above).toBeGreaterThan(0);
        expect(current.below).toBeGreaterThan(0);
        expect(previous.above - current.above).toBeCloseTo(4, 1);
        expect(previous.below - current.below).toBeCloseTo(2, 1);
        if (current.plazaGap !== undefined)
          expect(current.plazaGap).toBeCloseTo(previous.plazaGap!, 1);
        expect(current.sizes).toEqual(previous.sizes);
      }
    });

    if (!touch) {
      test('같은 장면에서 성벽 크기와 왕국 사이 가로 간격이 줄어든다', async ({
        page,
      }, testInfo) => {
        const walls = page.locator('.kingdoms .kingdom-wall');
        const heritageWall = page.locator(
          '.kingdom-area:has(.heritage-slot) > .kingdom-wall',
        );
        const regions = page.locator('.kingdoms > .kingdom-region');
        await expect(walls).toHaveCount(2);
        await expect(heritageWall).toHaveCount(1);
        await page.evaluate(async () => {
          await document.fonts.ready;
        });

        const measure = async () => {
          await afterKingdomLayout(page);
          const [wall] = await boxes(heritageWall);
          const [leftWall, rightWall] = await boxes(walls);
          const [left, right] = await boxes(regions);
          expect(right.y).toBeCloseTo(left.y, 1);
          return {
            width: wall.width,
            height: wall.height,
            wallGap: rightWall.x - (leftWall.x + leftWall.width),
            regionGap: right.x - (left.x + left.width),
          };
        };

        for (const mode of ['world', 'simple']) {
          if (mode === 'simple') await switchToSimple(page, touch);
          const after = await measure();
          const baseline = await page.addStyleTag({
            content: `
              .kingdoms { column-gap: clamp(12px, 2vw, 24px); }
              .kingdom-region:has(.heritage-slot),
              .kingdom-area:has(.heritage-slot) { min-width: min(100%, 285px); }
              .kingdom-area:has(.heritage-slot) {
                --kingdom-arch-depth: 104;
                padding-top: 52px;
                padding-inline: 40px;
              }
              .kingdom-label { inset-block-start: -4px; }
              .branch-roads { row-gap: 6px; margin-block-end: 14px; }
              .branch-roads:empty { margin: 0; }
              .branch-roads:has(.branch-bridge, .branch-bridge-space) { margin-block: -6px 11px; }
            `,
          });
          // Measure the wall change with the same branch spacing as before the
          // road compression. The following tests measure the new road gaps.
          const originalRoadSpacing = await page.addStyleTag({
            content: `
              .branch-roads {
                --branch-default-plaza-gap: 6px;
                --branch-default-facility-gap: 11px;
                --branch-default-tier-gap: 5px;
                --branch-single-tier-plaza-gap: 2px;
              }
              .kingdom-area {
                --branch-single-tier-facility-gap: 7px;
              }
            `,
          });
          const before = await measure();
          await baseline.evaluate((node) => {
            node.parentNode?.removeChild(node);
          });
          const afterWithOriginalRoadSpacing = await measure();
          await originalRoadSpacing.evaluate((node) => {
            node.parentNode?.removeChild(node);
          });

          await testInfo.attach(`kingdom-spacing-${mode}`, {
            body: JSON.stringify(
              {
                viewportWidth: width,
                before,
                after,
                afterWithOriginalRoadSpacing,
              },
              null,
              2,
            ),
            contentType: 'application/json',
          });
          expect(before.regionGap).toBeCloseTo(24, 1);
          expect(after.regionGap).toBeCloseTo(18, 1);
          expect(after.wallGap).toBeLessThan(before.wallGap);
          expect(after.width).toBeLessThan(before.width);
          const singleTier = page.locator(
            '.kingdom-area:has(.heritage-slot) .branch-road-row:only-child',
          );
          const compact = page.locator(
            '.kingdom-area:has(.heritage-slot):has(.kingdom-workshops > li:only-child) ' +
              '.branch-roads:has(.branch-plaza) .branch-road-row:only-child > [data-road-role="road"]:only-child',
          );
          const expectedReduction = (await compact.count())
            ? 43
            : (await singleTier.count())
              ? 38
              : 30;
          expect(
            before.height - afterWithOriginalRoadSpacing.height,
          ).toBeCloseTo(expectedReduction, 0);
          // The compressed road bands lower the wall as well; a straight
          // single road already had no band to remove.
          const roadReduction =
            afterWithOriginalRoadSpacing.height - after.height;
          if (await compact.count()) expect(roadReduction).toBeCloseTo(0, 1);
          else expect(roadReduction).toBeGreaterThan(0);
        }
      });
    }

    test('두 모드에서 도로가 짧아져도 분기와 PR 시설에 연결된다', async ({
      page,
    }) => {
      const kingdom = page.getByRole('region', { name: 'alpha', exact: true });
      const measure = () =>
        kingdom.evaluate(async (node) => {
          // ResizeObserver가 새 배치에 맞춰 도로 경로를 갱신할 때까지 기다립니다.
          await new Promise<void>((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
          });
          const plaza = node.querySelector('[data-road-role="plaza"]');
          const branches = [
            ...node.querySelectorAll(
              '.branch-junction, [data-road-role="road"]',
            ),
          ].map((element) => element.getBoundingClientRect());
          const facilities = [...node.querySelectorAll('.facility-marker')].map(
            (element) => element.getBoundingClientRect(),
          );
          if (!plaza || !branches.length || !facilities.length)
            throw new Error('광장, 브랜치 또는 연결 시설을 찾지 못했습니다.');
          const plazaBox = plaza.getBoundingClientRect();
          const targets = [plazaBox, ...branches, ...facilities];
          const paths = [
            ...node.querySelectorAll<SVGPathElement>('.branch-road-lines path'),
          ];
          const connections = paths.map((path) => {
            const matrix = path.getScreenCTM();
            if (!matrix)
              throw new Error('연결선의 화면 좌표를 찾지 못했습니다.');
            return [0, path.getTotalLength()].map((distance) => {
              const point = path
                .getPointAtLength(distance)
                .matrixTransform(matrix);
              return targets.findIndex(
                (box) =>
                  point.x >= box.left - 1 &&
                  point.x <= box.right + 1 &&
                  point.y >= box.top - 1 &&
                  point.y <= box.bottom + 1,
              );
            });
          });
          return {
            branchGap:
              Math.min(...branches.map((box) => box.top)) - plazaBox.bottom,
            facilityGap:
              Math.min(...facilities.map((box) => box.top)) - plazaBox.bottom,
            length: paths.reduce((sum, path) => sum + path.getTotalLength(), 0),
            connections,
            firstFacility: 1 + branches.length,
            sizes: targets.map(({ width, height }) => [width, height]),
          };
        });

      for (const mode of ['world', 'simple']) {
        if (mode === 'simple') await switchToSimple(page, touch);
        await expect(kingdom.locator('.facility-marker')).toHaveCount(3);
        await expect(kingdom.locator('[data-road-role="road"]')).toHaveCount(3);
        await expect(
          kingdom.locator('.branch-road-lines path').first(),
        ).toBeAttached();
        const current = await measure();
        const previousSpacing = await page.addStyleTag({
          content: `
            .branch-roads { row-gap: 9px; }
            .branch-roads:has(.branch-bridge, .branch-bridge-space) { margin-block-end: 14px; }
            .branch-road-tiers { row-gap: 8px; }
            .kingdom-area { --branch-single-tier-facility-gap: 7px; }
          `,
        });
        const previous = await measure();
        await previousSpacing.evaluate((node) => {
          node.parentNode?.removeChild(node);
        });

        expect(current.branchGap).toBeGreaterThan(0);
        expect(current.branchGap).toBeLessThan(previous.branchGap);
        expect(current.facilityGap).toBeLessThan(previous.facilityGap);
        expect(current.length).toBeGreaterThan(0);
        expect(current.length).toBeLessThan(previous.length);
        expect(current.connections).toEqual(previous.connections);
        expect(current.connections.flat()).toContain(0);
        const connectedFacilities = new Set(
          current.connections
            .flat()
            .filter((target) => target >= current.firstFacility),
        );
        expect(connectedFacilities.size).toBe(3);
        expect(current.sizes).toEqual(previous.sizes);
        expect(
          overlappingPairs(
            await boxes(
              kingdom.locator(
                '[data-road-role="road"], .facility-marker .facility-sprite',
              ),
            ),
          ),
        ).toEqual([]);
      }
    });

    test('다단계 도로는 연결을 유지하며 짧아지고 PR이 없는 왕국은 그대로 배치된다', async ({
      page,
    }, testInfo) => {
      let empty = false;
      const pulls = [
        { number: 128, base: 'develop', head: 'topic', merged: false },
        { number: 129, base: 'develop', head: 'alternate', merged: false },
        { number: 130, base: 'topic', head: 'child', merged: false },
      ];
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
        const forges: PullQuest[] = empty
          ? []
          : pulls.map(({ number }) => ({
              number,
              title: `다단계 도로 PR ${number}`,
              url: `https://github.com/${alpha}/pull/${number}`,
              draft: false,
              stage: 'idle',
              issues: [],
              runs: [],
            }));
        await route.fulfill({
          json: {
            ...alphaReport,
            quests: [],
            forges,
            branchInventory: {
              defaultBranch: 'develop',
              names: [
                'main',
                'develop',
                ...(empty ? [] : pulls.map(({ head }) => head)),
              ],
              partial: false,
            },
            branchPulls: empty ? [] : pulls,
          },
        });
      });

      const kingdom = page.getByRole('region', { name: 'alpha', exact: true });
      const roads = kingdom.locator('.branch-roads');
      const workshops = kingdom.locator('.kingdom-workshops');
      const markers = kingdom.locator(
        '[data-road-role="road"], .facility-marker',
      );
      const measure = () =>
        kingdom.evaluate(async (node) => {
          await new Promise<void>((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
          });
          const rect = (selector: string) =>
            node.querySelector(selector)!.getBoundingClientRect();
          const plaza = rect('.branch-plaza');
          const [first, second] = [
            ...node.querySelectorAll('.branch-road-row'),
          ].map((row) => row.getBoundingClientRect());
          const facilities = rect('.kingdom-workshops');
          const parent = rect('[data-road-node="topic"] .branch-junction');
          const child = rect('[data-road-node="child"] .branch-junction');
          const path = node.querySelector<SVGPathElement>(
            '.branch-road-lines [data-road-key="child"]',
          )!;
          const matrix = path.getScreenCTM()!;
          const start = path.getPointAtLength(0).matrixTransform(matrix);
          const end = path
            .getPointAtLength(path.getTotalLength())
            .matrixTransform(matrix);
          return {
            gaps: [
              first.top - plaza.bottom,
              second.top - first.bottom,
              facilities.top - second.bottom,
            ],
            endpointErrors: [
              start.x - (parent.left + parent.width / 2),
              start.y - parent.bottom,
              end.x - (child.left + child.width / 2),
              end.y - child.top,
            ],
            sizes: [
              ...node.querySelectorAll('[data-road-role], .facility-marker'),
            ].map((element) => {
              const { width, height } = element.getBoundingClientRect();
              return [width, height];
            }),
          };
        });

      for (const mode of ['world', 'simple']) {
        empty = false;
        await page.reload();
        await settled(page);
        if (mode === 'simple') await switchToSimple(page, touch);
        await expect(roads.locator('.branch-road-row')).toHaveCount(2);
        await expect(workshops.locator('.facility-marker')).toHaveCount(3);
        await expect(
          kingdom.locator('.branch-road-lines [data-road-key="child"]'),
        ).toBeAttached();
        const current = await measure();
        const baseline = await page.addStyleTag({
          content: `
            .branch-roads {
              --branch-default-plaza-gap: 6px;
              --branch-default-facility-gap: 11px;
              --branch-default-tier-gap: 5px;
            }
          `,
        });
        const previous = await measure();
        await baseline.evaluate((node) => node.parentNode?.removeChild(node));
        await testInfo.attach(`branch-tiers-${width}-${mode}`, {
          body: JSON.stringify(
            { viewportWidth: width, current, previous },
            null,
            2,
          ),
          contentType: 'application/json',
        });
        for (const [index, gap] of current.gaps.entries()) {
          expect(gap).toBeGreaterThan(0);
          expect(gap).toBeLessThan(previous.gaps[index]);
        }
        expect(current.sizes).toEqual(previous.sizes);
        for (const error of current.endpointErrors)
          expect(Math.abs(error)).toBeLessThan(1);
        expect(overlappingPairs(await boxes(markers))).toEqual([]);

        empty = true;
        await page.reload();
        await settled(page);
        await expect(page.locator('[data-display-mode]')).toHaveAttribute(
          'data-display-mode',
          mode,
        );
        await expect(workshops).toHaveCount(0);
        await expect(roads.locator('.branch-road-row')).toHaveCount(0);
        await expect(roads).toHaveCSS('margin-bottom', '0px');
      }
    });

    test('한 계층에서 갈라지는 도로는 굽은 구간을 남기며 짧아지고 양 끝이 이어진다', async ({
      page,
    }, testInfo) => {
      const viewportWidth = width === 390 ? 360 : width;
      if (viewportWidth !== width) {
        await page.setViewportSize({ width: viewportWidth, height: 800 });
      }
      let facilityCount = 1;
      const pulls = [
        { number: 128, base: 'develop', head: 'topic', merged: false },
        { number: 129, base: 'develop', head: 'alternate', merged: false },
      ];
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
        const openPulls = pulls.slice(0, facilityCount);
        const forges: PullQuest[] = openPulls.map(({ number }) => ({
          number,
          title: `한 계층 분기 PR ${number}`,
          url: `https://github.com/${alpha}/pull/${number}`,
          draft: false,
          stage: 'idle',
          issues: [],
          runs: [],
        }));
        await route.fulfill({
          json: {
            ...alphaReport,
            quests: [],
            forges,
            branchInventory: {
              defaultBranch: 'develop',
              names: [
                'main',
                'develop',
                ...pulls.map(({ head }) => head),
                ...(facilityCount === 1 ? ['standby'] : []),
              ],
              partial: false,
            },
            branchPulls: openPulls,
          },
        });
      });

      const kingdom = page.getByRole('region', { name: 'alpha', exact: true });
      const measure = () =>
        kingdom.evaluate(async (node) => {
          await new Promise<void>((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
          });
          const rect = (selector: string) =>
            node.querySelector(selector)!.getBoundingClientRect();
          const plaza = rect('.branch-plaza');
          const row = rect('.branch-road-row');
          const facilities = rect('.kingdom-workshops');
          const targets = [
            rect('[data-road-role="plaza"]'),
            ...[
              ...node.querySelectorAll(
                '.branch-junction, [data-road-role="road"], .facility-marker',
              ),
            ].map((element) => element.getBoundingClientRect()),
          ];
          const paths = [
            ...node.querySelectorAll<SVGPathElement>('.branch-road-lines path'),
          ];
          // Distance from each path end to the nearest plaza, branch or facility box.
          const endpointErrors = paths.flatMap((path) => {
            const matrix = path.getScreenCTM()!;
            return [0, path.getTotalLength()].map((distance) => {
              const point = path
                .getPointAtLength(distance)
                .matrixTransform(matrix);
              return Math.min(
                ...targets.map((box) =>
                  Math.max(
                    box.left - point.x,
                    point.x - box.right,
                    box.top - point.y,
                    point.y - box.bottom,
                    0,
                  ),
                ),
              );
            });
          });
          const center = (box: DOMRect) => (box.left + box.right) / 2;
          const buttons = Array.from(
            node.querySelectorAll('[data-road-role="road"]'),
            (button) => ({ button, box: button.getBoundingClientRect() }),
          );
          const roadBottom = Math.max(...buttons.map(({ box }) => box.bottom));
          const markers = [...node.querySelectorAll('.facility-marker')];
          const contacts = markers.map((marker) => {
            const box = marker.getBoundingClientRect();
            const art = marker
              .querySelector('.facility-sprite')!
              .getBoundingClientRect();
            return {
              gap: art.top - roadBottom,
              padding: art.top - box.top,
              overlap: roadBottom - box.top,
              overlapHits: buttons.flatMap(({ button, box: road }) => {
                const left = Math.max(road.left, box.left);
                const right = Math.min(road.right, box.right);
                if (right - left < 4 || road.bottom <= box.top) return [];
                return [
                  button.contains(
                    document.elementFromPoint(
                      (left + right) / 2,
                      (road.bottom + box.top) / 2,
                    ),
                  ),
                ];
              }),
              artHit: marker.contains(
                document.elementFromPoint(center(art), art.top + 1),
              ),
            };
          });
          const curves = markers.map((marker) => {
            const number = marker
              .closest('[data-road-pr]')!
              .getAttribute('data-road-pr');
            const head = number === '128' ? 'topic' : 'alternate';
            const dot = rect(`[data-road-node="${head}"] .branch-junction`);
            const art = marker
              .querySelector('.facility-sprite')!
              .getBoundingClientRect();
            const path = paths.find(
              (candidate) => candidate.dataset.roadKey === `pr-${number}`,
            )!;
            const matrix = path.getScreenCTM()!;
            const length = path.getTotalLength();
            const point = (progress: number) =>
              path.getPointAtLength(progress * length).matrixTransform(matrix);
            const start = point(0);
            const end = point(1);
            const samples = Array.from({ length: 32 }, (_, i) => point(i / 32));
            const maskId = path.parentElement
              ?.getAttribute('mask')
              ?.match(/^url\(#(.+)\)$/)?.[1];
            const mask = maskId ? document.getElementById(maskId) : null;
            const masked = Array.from(
              mask?.querySelectorAll<SVGImageElement>('image') ?? [],
            ).some((image) => {
              const corner = new DOMPoint(
                image.x.baseVal.value,
                image.y.baseVal.value,
              ).matrixTransform(matrix);
              return (
                Math.abs(corner.x - art.left) < 1 &&
                Math.abs(corner.y - art.top) < 1
              );
            });
            return {
              errors: [
                start.x - center(dot),
                start.y - dot.bottom,
                end.x - center(marker.getBoundingClientRect()),
                end.y - (art.top + art.height / 2),
              ].map(Math.abs),
              offset: Math.abs(end.x - start.x),
              bendsBeforeArt: samples.some(
                ({ x, y }) => y < art.top && Math.abs(x - start.x) > 0.1,
              ),
              masked,
            };
          });
          return {
            gaps: [row.top - plaza.bottom, facilities.top - row.bottom],
            endpointErrors,
            sizes: targets.map(({ width, height }) => [width, height]),
            contacts,
            curves,
          };
        });

      async function check(mode: string, count: number) {
        facilityCount = count;
        await page.reload();
        await settled(page);
        await expect(page.locator('[data-display-mode]')).toHaveAttribute(
          'data-display-mode',
          mode,
        );
        await expect(kingdom.locator('.branch-road-row')).toHaveCount(1);
        await expect(kingdom.locator('[data-road-role="road"]')).toHaveCount(
          count === 1 ? 3 : 2,
        );
        const facilities = kingdom.locator('.facility-marker');
        await expect(facilities).toHaveCount(count);
        await expect(
          kingdom.locator('.branch-road-lines path[data-road-key^="pr-"]'),
        ).toHaveCount(count);
        await facilities.first().scrollIntoViewIfNeeded();
        const current = await measure();
        const baseline = await page.addStyleTag({
          content: `
            .branch-roads {
              --branch-single-tier-plaza-gap: 2px;
            }
            .kingdom-area {
              --branch-single-tier-facility-gap: 7px;
            }
          `,
        });
        const previous = await measure();
        await baseline.evaluate((node) => node.parentNode?.removeChild(node));
        await testInfo.attach(
          `single-tier-fork-${viewportWidth}-${mode}-${count}`,
          {
            body: JSON.stringify({ viewportWidth, current, previous }, null, 2),
            contentType: 'application/json',
          },
        );
        expect(current.gaps[0]).toBeGreaterThan(0);
        for (const [index, gap] of current.gaps.entries())
          expect(gap).toBeLessThan(previous.gaps[index]);
        expect(current.sizes).toEqual(previous.sizes);
        for (const error of current.endpointErrors)
          expect(error).toBeLessThan(1);
        const hits = current.contacts.flatMap(({ overlapHits }) => overlapHits);
        expect(hits.length).toBeGreaterThan(0);
        expect(hits).not.toContain(false);
        for (const { gap, padding, overlap, artHit } of current.contacts) {
          expect(Math.abs(gap)).toBeLessThanOrEqual(0.6);
          expect(overlap).toBeGreaterThan(0);
          expect(overlap).toBeLessThanOrEqual(padding + 0.1);
          expect(artHit).toBe(true);
        }
        if (count === 1) expect(current.curves[0].offset).toBeGreaterThan(1);
        for (const {
          errors,
          offset,
          bendsBeforeArt,
          masked,
        } of current.curves) {
          for (const error of errors) expect(error).toBeLessThan(1);
          if (offset > 1) expect(bendsBeforeArt).toBe(true);
          expect(masked).toBe(true);
        }
      }

      for (const mode of ['world', 'simple']) {
        if (mode === 'simple') await switchToSimple(page, touch);
        await check(mode, 1);
        await check(mode, 2);
      }
    });

    test('단일 도로와 이슈 파티가 두 모드에서 콘텐츠에 맞게 배치된다', async ({
      page,
    }, testInfo) => {
      const party = layoutParty;
      let crowded = 2;
      let facilityPartySize = 2;
      let fork = false;
      const reversedForkKey = 'e2e-reversed-plaza-fork';
      await page.addInitScript((key) => {
        if (sessionStorage.getItem(key) !== 'true') return;
        // Production ranks both the junctions and cards together. Reverse only
        // the visual card slots to exercise a crossing without changing edges.
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(
          '.kingdom-workshops > [data-road-pr="129"] { order: -1; }',
        );
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      }, reversedForkKey);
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
        const quests = [20, 9, 10, 2, 15].map((number): Quest => ({
          ...alphaReport.quests[0],
          number,
          title: `너비 테스트 이슈 ${number}`,
          url: `https://github.com/${alpha}/issues/${number}`,
          state: 'open',
          stage: 'idle',
          parent: [9, 10, 2].includes(number) ? 20 : undefined,
          subIssueCount: number === 20 ? 3 : undefined,
          workPull: undefined,
          pulls: [],
          issueLeader: undefined,
          issueCIStatus: undefined,
          issueRecoveryBadge: undefined,
          activity: undefined,
          adventurers: [],
          partyRoles:
            number === crowded ? party : number === 10 ? [party[1]] : [],
        }));
        const forge: PullQuest = {
          number: 99,
          title: '단일 도로 테스트 PR',
          url: `https://github.com/${alpha}/pull/99`,
          draft: false,
          stage: 'idle',
          issues: [2],
          runs: [],
          partyRoles: fork ? [] : party.slice(0, facilityPartySize),
        };
        await route.fulfill({
          json: {
            ...alphaReport,
            quests,
            forges: fork
              ? [128, 129].map((number) => ({
                  ...forge,
                  number,
                  title: `분기 테스트 PR ${number}`,
                  url: `https://github.com/${alpha}/pull/${number}`,
                  issues: [],
                }))
              : [forge],
            branchInventory: {
              defaultBranch: 'develop',
              names: [
                'main',
                'develop',
                'topic',
                ...(fork ? ['alternate'] : []),
              ],
              partial: false,
            },
            branchPulls: fork
              ? [
                  {
                    number: 128,
                    base: 'develop',
                    head: 'topic',
                    merged: false,
                  },
                  {
                    number: 129,
                    base: 'develop',
                    head: 'alternate',
                    merged: false,
                  },
                ]
              : [{ number: 99, base: 'develop', head: 'topic', merged: false }],
          },
        });
      });
      await page.reload();
      await settled(page);

      const kingdom = page.getByRole('region', { name: 'alpha', exact: true });
      const issue = (number: number) =>
        kingdom.locator(`[data-road-issue="${number}"]`);
      const children = kingdom.getByRole('list', {
        name: '이슈 #20의 하위 이슈',
      });
      const plaza = kingdom.locator('[data-road-role="plaza"]');
      const branch = kingdom.locator('[data-road-role="road"]');
      const facility = kingdom.locator('.facility-marker');
      const measureRoad = async () => {
        const [square, junction, pr] = await Promise.all(
          [plaza, branch, facility].map(
            async (marker) => (await boxes(marker))[0],
          ),
        );
        const [art] = await boxes(facility.locator('.facility-sprite'));
        return {
          gap: art.y - square.y - square.height,
          clearances: [
            junction.y - square.y - square.height,
            // The facility art stays clear of the junction button.
            art.y - junction.y - junction.height,
          ],
          // From the dot of the junction down to the facility art.
          dotGap:
            art.y -
            (await boxes(branch.locator('.branch-junction')))[0].y -
            (await boxes(branch.locator('.branch-junction')))[0].height,
          // Only the marker's own top padding goes under the junction button.
          overlap: junction.y + junction.height - pr.y,
          padding: art.y - pr.y,
          targets: await page.evaluate(
            ([junction, art]) => {
              const at = (x: number, y: number) => {
                const target = document
                  .elementFromPoint(x, y)
                  ?.closest('[data-road-role], .facility-marker');
                return target?.matches('.facility-marker')
                  ? 'facility'
                  : target?.getAttribute('data-road-role');
              };
              const middle = junction.x + junction.width / 2;
              return [
                at(middle, junction.y + 1),
                at(middle, junction.y + junction.height - 0.5),
                at(art.x + art.width / 2, art.y + 1),
                at(art.x + 1, art.y + art.height / 2),
              ];
            },
            [junction, art],
          ),
          sizes: [square, junction, pr, art].map(({ width, height }) => [
            width,
            height,
          ]),
        };
      };
      const linkedPaths = () =>
        kingdom.evaluate((node) => {
          const target = node
            .querySelector('[data-road-issue="2"]')
            ?.getBoundingClientRect();
          if (!target) return [];
          return Array.from(
            node.querySelectorAll<SVGPathElement>('.branch-road-lines path'),
          ).flatMap((path) => {
            const matrix = path.getScreenCTM();
            if (!matrix) return [];
            const end = path.getPointAtLength(path.getTotalLength());
            const { x, y } = end.matrixTransform(matrix);
            return x >= target.left - 1 &&
              x <= target.right + 1 &&
              y >= target.top - 1 &&
              y <= target.bottom + 1
              ? [path.getAttribute('d')]
              : [];
          });
        });

      for (const mode of ['world', 'simple']) {
        if (mode === 'simple') await switchToSimple(page, touch);
        fork = true;
        await page.reload();
        await settled(page);
        await expect(page.locator('[data-display-mode]')).toHaveAttribute(
          'data-display-mode',
          mode,
        );
        const road = (key: string) =>
          kingdom.locator(`[data-road-key="${key}"]`);
        await expect(road('pr-128')).toBeAttached();
        await expect(road('pr-129')).toBeAttached();
        const measureFork = () =>
          kingdom.evaluate((node) => {
            function bounds({ left, top, bottom, width, height }: DOMRect) {
              return { left, top, bottom, width, height };
            }
            function read(number: number, head: string) {
              const path = node.querySelector<SVGPathElement>(
                `[data-road-key="pr-${number}"]`,
              )!;
              const branch = node
                .querySelector(`[data-road-node="${head}"] .branch-junction`)!
                .getBoundingClientRect();
              const card = node.querySelector(`[data-road-pr="${number}"]`)!;
              const box = card.getBoundingClientRect();
              const art = card
                .querySelector('.facility-sprite')!
                .getBoundingClientRect();
              const matrix = path.getScreenCTM()!;
              const length = path.getTotalLength();
              function point(at: number) {
                const { x, y } = path
                  .getPointAtLength(at)
                  .matrixTransform(matrix);
                return { x, y };
              }
              function xAt(y: number) {
                let low = 0;
                let high = length;
                for (let i = 0; i < 16; i++) {
                  const mid = (low + high) / 2;
                  if (point(mid).y < y) low = mid;
                  else high = mid;
                }
                return point((low + high) / 2).x;
              }
              return {
                start: point(0),
                end: point(length),
                branch: bounds(branch),
                card: bounds(box),
                art: bounds(art),
                xAt,
              };
            }
            const { xAt: leftX, ...left } = read(128, 'topic');
            const { xAt: rightX, ...right } = read(129, 'alternate');
            const top = Math.max(left.start.y, right.start.y);
            const bottom = Math.min(left.end.y, right.end.y);
            const samples = Array.from({ length: 33 }, (_, i) => {
              const y = top + ((bottom - top) * i) / 32;
              return { y, left: leftX(y), right: rightX(y) };
            });
            return { left, right, top, bottom, samples, width: innerWidth };
          });
        const geometry = await measureFork();
        await testInfo.attach(`${mode} 광장 PR 분기 좌표`, {
          body: JSON.stringify(geometry, null, 2),
          contentType: 'application/json',
        });
        const { left, right, top, bottom, samples } = geometry;
        expect(left.card.left).toBeLessThan(right.card.left);
        expect(left.card.top).toBeLessThan(right.card.bottom);
        expect(right.card.top).toBeLessThan(left.card.bottom);
        expect(bottom).toBeGreaterThan(top);
        for (const { left: x1, right: x2 } of samples) {
          expect(x1).toBeLessThan(x2);
        }
        for (const { branch, card, art, start, end } of [left, right]) {
          expect(
            Math.abs(start.x - branch.left - branch.width / 2),
          ).toBeLessThan(1);
          expect(Math.abs(start.y - branch.bottom)).toBeLessThan(1);
          expect(Math.abs(end.x - card.left - card.width / 2)).toBeLessThan(1);
          expect(Math.abs(end.y - art.top - art.height / 2)).toBeLessThan(1);
        }
        const leftBranch = kingdom.getByRole('button', {
          name: '브랜치 topic',
        });
        if (touch) await leftBranch.focus();
        else await leftBranch.hover();
        await expect(road('topic')).toHaveAttribute('data-active', 'true');
        await expect(road('pr-128')).toHaveAttribute('data-active', 'true');
        await expect(road('pr-129')).toHaveAttribute('data-active', 'false');

        if (!touch) await page.mouse.move(0, 0);
        await page.evaluate(
          (key) => sessionStorage.setItem(key, 'true'),
          reversedForkKey,
        );
        await page.reload();
        await settled(page);
        await expect(page.locator('[data-display-mode]')).toHaveAttribute(
          'data-display-mode',
          mode,
        );
        const crossingPaths = kingdom.locator(
          '.branch-road-lines :is([data-road-key="pr-128"], [data-road-key="pr-129"])',
        );
        const crossingState = () =>
          crossingPaths.evaluateAll((paths) =>
            paths.map((path) => {
              const mask = path.getAttribute('mask');
              const id = mask?.match(/^url\(#(.+)\)$/)?.[1];
              const gap = id
                ? document
                    .getElementById(id)
                    ?.querySelector('circle[fill="black"]')
                : undefined;
              return {
                key: path.getAttribute('data-road-key'),
                d: path.getAttribute('d'),
                active: path.getAttribute('data-active'),
                masked: mask !== null,
                hasGap: Number(gap?.getAttribute('r')) > 0,
              };
            }),
          );
        await expect.poll(crossingState).toEqual([
          expect.objectContaining({
            active: 'false',
            masked: true,
            hasGap: true,
          }),
          expect.objectContaining({
            active: 'false',
            masked: false,
            hasGap: false,
          }),
        ]);
        const [under, over] = await crossingState();
        const reversed = await measureFork();
        expect(reversed.right.card.left).toBeLessThan(reversed.left.card.left);
        expect(reversed.left.card.top).toBeLessThan(reversed.right.card.bottom);
        expect(reversed.right.card.top).toBeLessThan(reversed.left.card.bottom);
        expect(reversed.bottom).toBeGreaterThan(reversed.top);
        const first = reversed.samples[0];
        const last = reversed.samples[reversed.samples.length - 1];
        expect(first.left).toBeLessThan(first.right);
        expect(last.left).toBeGreaterThan(last.right);
        await testInfo.attach(`${mode} 광장 PR 교차 좌표`, {
          body: JSON.stringify(reversed, null, 2),
          contentType: 'application/json',
        });

        const underBranch = kingdom.getByRole('button', {
          name: under.key === 'pr-128' ? '브랜치 topic' : '브랜치 alternate',
        });
        if (touch) await underBranch.focus();
        else await underBranch.hover();
        await expect.poll(crossingState).toEqual([
          { ...over, active: 'false', masked: true, hasGap: true },
          { ...under, active: 'true', masked: false, hasGap: false },
        ]);

        await page.evaluate(
          (key) => sessionStorage.removeItem(key),
          reversedForkKey,
        );
        fork = false;
        facilityPartySize = 2;
        await page.reload();
        await settled(page);
        await expect(branch).toHaveCount(1);
        await expect(facility).toHaveCount(1);
        const current = await measureRoad();
        const baseline = await page.addStyleTag({
          content: `
            .branch-roads:has(.branch-road-row:only-child) {
              row-gap: 2px;
              margin-block-end: 3px;
            }
          `,
        });
        const previous = await measureRoad();
        await baseline.evaluate((node) => node.parentNode?.removeChild(node));
        await testInfo.attach(`single-branch-${width}-${mode}`, {
          body: JSON.stringify(
            { viewportWidth: width, current, previous },
            null,
            2,
          ),
          contentType: 'application/json',
        });
        expect(current.gap).toBeLessThan(previous.gap);
        expect(current.sizes).toEqual(previous.sizes);
        for (const gap of current.clearances)
          expect(gap).toBeGreaterThanOrEqual(-0.1);
        // The facility is drawn up to the junction button; where the two
        // boxes meet, each point still belongs to one target.
        // The art meets the lower edge of the junction button: 9px below the
        // dot with a pointer, and below the 44px target on a touch screen.
        expect(Math.abs(current.clearances[1])).toBeLessThanOrEqual(0.6);
        if (width === 1280) expect(current.dotGap).toBeCloseTo(9, 0);
        else {
          expect(current.dotGap).toBeGreaterThan(18);
          expect(current.dotGap).toBeLessThan(21);
        }
        expect(current.overlap).toBeGreaterThan(0);
        expect(current.overlap).toBeLessThanOrEqual(current.padding + 0.1);
        expect(current.targets).toEqual([
          'road',
          'road',
          'facility',
          'facility',
        ]);

        const empty = crowded === 2 ? 9 : 2;
        const [zero, one, many, normal, boss, group] = await Promise.all(
          [
            issue(empty),
            issue(10),
            issue(crowded),
            issue(15),
            issue(20),
            children,
          ].map(async (marker) => (await boxes(marker))[0]),
        );
        expect(zero.width).toBeCloseTo(44, 0);
        expect(zero.height).toBeGreaterThanOrEqual(43.9);
        expect(normal.width).toBeCloseTo(zero.width, 1);
        expect(one.width).toBeGreaterThanOrEqual(zero.width);
        expect(many.height).toBeGreaterThan(one.height);
        expect(boss.x + boss.width / 2).toBeCloseTo(
          group.x + group.width / 2,
          0,
        );
        await expectMarkerParty(issue(empty), []);
        await expectMarkerParty(issue(10), ['developer']);
        await expectMarkerParty(issue(crowded), layoutRoles);
        await expectMarkerParty(facility, layoutRoles.slice(0, 2));
        const [facilityBefore] = await boxes(facility);

        const wrap = await children.evaluate((list) => {
          const buttons = Array.from(list.querySelectorAll('button'));
          const max = Math.max(...buttons.map((button) => button.offsetWidth));
          list.style.maxInlineSize = `${max + 1}px`;
          const rows = new Set(
            buttons.map((button) => button.getBoundingClientRect().top),
          );
          list.style.removeProperty('max-inline-size');
          return rows.size;
        });
        expect(wrap).toBeGreaterThan(1);
        await expect
          .poll(async () => (await linkedPaths()).length)
          .toBeGreaterThan(0);
        const pathsBefore = await linkedPaths();

        crowded = empty;
        facilityPartySize = party.length;
        const refresh = page.locator('.refresh-button');
        if (!(await refresh.isVisible()))
          await page.locator('.header-bookmark').click();
        await refresh.click();
        if (touch)
          await page.getByRole('button', { name: '상단 도구 접기' }).tap();
        await expectMarkerParty(issue(crowded), layoutRoles);
        await expectMarkerParty(facility, layoutRoles);
        const [facilityAfter] = await boxes(facility);
        expect(facilityAfter.width).toBeCloseTo(facilityBefore.width, 0);
        expect(facilityAfter.height).toBeGreaterThan(facilityBefore.height);
        await expect.poll(linkedPaths).not.toEqual(pathsBefore);
        await expect
          .poll(() =>
            road('pr-99-issue-2').evaluate((element) => {
              if (!(element instanceof SVGPathElement)) return false;
              const region = element.closest('.kingdom-region')!;
              const origin = region
                .querySelector('[data-road-pr="99"]')!
                .getBoundingClientRect();
              const destination = region
                .querySelector('[data-road-issue="2"]')!
                .getBoundingClientRect();
              const party = region
                .querySelector('.facility-marker .adventurer-party')!
                .getBoundingClientRect();
              const matrix = element.getScreenCTM()!;
              const start = element.getPointAtLength(0).matrixTransform(matrix);
              const end = element
                .getPointAtLength(element.getTotalLength())
                .matrixTransform(matrix);
              const inverse = matrix.inverse();
              const topLeft = new DOMPoint(
                party.left,
                party.top,
              ).matrixTransform(inverse);
              const bottomRight = new DOMPoint(
                party.right,
                party.bottom,
              ).matrixTransform(inverse);
              const cutouts =
                element.ownerSVGElement!.querySelectorAll<SVGRectElement>(
                  'mask rect[fill="black"]',
                );
              return (
                Math.abs(start.y - origin.bottom) < 0.5 &&
                Math.abs(end.y - destination.top) < 0.5 &&
                Array.from(cutouts).some((cutout) => {
                  const { x, y, width, height } = cutout.getBBox();
                  return (
                    x <= topLeft.x &&
                    y <= topLeft.y &&
                    x + width >= bottomRight.x &&
                    y + height >= bottomRight.y
                  );
                })
              );
            }),
          )
          .toBe(true);
        await afterKingdomLayout(page);
        expect(
          overlappingPairs(
            await boxes(kingdom.locator('.facility-marker, .monster-marker')),
          ),
        ).toEqual([]);
        await expect
          .poll(async () => (await linkedPaths()).length)
          .toBeGreaterThan(0);
        const [newOne] = await boxes(issue(10));
        expect(newOne.width).toBeCloseTo(one.width, 1);

        await issue(2).focus();
        await expect(issue(2)).toHaveAttribute('data-highlight', 'selected');
        await issue(2).press('Enter');
        await expect(page.getByRole('dialog')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await testInfo.attach(`compact-markers-${mode}`, {
          body: JSON.stringify({
            viewportWidth: width,
            previous,
            current,
            issueWidths: [zero.width, one.width, many.width],
            wrappedRows: wrap,
          }),
          contentType: 'application/json',
        });
      }
    });

    test('요소가 화면 밖으로 나가거나 서로 겹치지 않는다', async ({ page }) => {
      // 가로 스크롤이 생기지 않습니다.
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);

      const controls = await boxes(
        page.locator(
          '.header-bookmark:visible, .world-controls button:visible',
        ),
      );
      const palaces = await boxes(page.locator('.kingdom'));
      const facilities = await boxes(page.locator('.facility-marker'));
      const monsters = await boxes(page.locator('.monster-marker'));
      const heritage = await boxes(page.locator('.heritage-slot'));
      expect(facilities).toHaveLength(4);
      expect(monsters).toHaveLength(5);

      for (const box of [
        ...controls,
        ...palaces,
        ...facilities,
        ...monsters,
        ...heritage,
      ]) {
        expect(box.width).toBeGreaterThan(0);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
      }

      expect(overlappingPairs(controls)).toEqual([]);
      expect(overlappingPairs(facilities)).toEqual([]);
      expect(overlappingPairs(monsters)).toEqual([]);
      expect(overlappingPairs([...palaces, ...heritage])).toEqual([]);
      expect(overlappingPairs([...palaces, ...facilities])).toEqual([]);
    });

    test('시설, 유산, 도로 노드가 둥근 성벽 안에 있다', async ({ page }) => {
      await expect
        .poll(() => outsideWall(page, '.facility-marker'))
        .toEqual([]);
      await expect.poll(() => outsideWall(page, '.heritage-slot')).toEqual([]);
      for (const area of await page
        .locator('.kingdom-area:has(.heritage-slot)')
        .all())
        expect((await heritageArtGaps(area)).above).toBeGreaterThan(0);
      await expect
        .poll(() => outsideWall(page, '.branch-road-node'))
        .toEqual([]);
      // 판정이 실제로 아치를 따르는지: 사각 경계 안이지만 아치 밖인 왼쪽 위
      // 모서리 근처는 밖으로 나옵니다.
      const corner = await page
        .locator('.kingdom-area')
        .first()
        .evaluate((area) => {
          const wall = area.querySelector<SVGSVGElement>('.kingdom-wall');
          const shape = wall?.querySelector<SVGPathElement>('defs path');
          const matrix = wall?.getScreenCTM()?.inverse();
          const box = area.getBoundingClientRect();
          const point = new DOMPoint(box.left + 12, box.top + 12);
          return shape?.isPointInFill(point.matrixTransform(matrix));
        });
      expect(corner).toBe(false);
    });

    test('유산 그림 위아래 여백을 줄이고 빈 유산 행은 남기지 않는다', async ({
      page,
    }) => {
      const area = page.locator('.kingdom-area:has(.heritage-slot)');
      const gaps = await heritageArtGaps(area);
      expect(gaps.above).toBeGreaterThan(0);
      expect(gaps.below).toBeGreaterThan(0);

      const emptyPalace = page.locator(
        '.kingdom-area:not(:has(.heritage-slot)) > .kingdom',
      );
      const emptyPalaceOffset = await emptyPalace.evaluate((node) => {
        if (!(node instanceof HTMLElement))
          throw new Error('왕궁이 HTML 요소가 아닙니다.');
        return node.offsetTop;
      });
      expect(emptyPalaceOffset).toBe(20);

      if (!touch) {
        const previousSpacing = await page.addStyleTag({
          content: `
            .kingdom-area:has(.heritage-slot) { padding-top: 60px; }
            .heritage-arc:not(:empty) { margin-bottom: 2px; }
            .heritage-arc:not(:empty) + .kingdom { padding-block: 3px; }
          `,
        });
        const previous = await heritageArtGaps(area);
        await previousSpacing.evaluate((node) => {
          node.parentNode?.removeChild(node);
        });
        expect(previous.above - gaps.above).toBeGreaterThanOrEqual(30);
        expect(previous.above - gaps.above).toBeLessThanOrEqual(34);
        expect(previous.below - gaps.below).toBeGreaterThanOrEqual(4);
        expect(previous.below - gaps.below).toBeLessThanOrEqual(8);
      }
    });

    test('유산은 개별 크기로 배치되고 모드를 바꿔도 같은 자리를 유지한다', async ({
      page,
    }) => {
      let counts: Record<string, number> = {
        mergedPulls: 1,
        resolvedIssues: 0,
        comments: 1,
      };
      await page.route('**/api/github?**', async (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (!params.has('heritage') || params.get('repo') !== alpha) {
          await route.fallback();
          return;
        }
        await route.fulfill({
          json: Object.fromEntries(
            Object.entries(counts).map(([metric, count]) => [
              metric,
              { count, source: 'github' },
            ]),
          ),
        });
      });

      const area = page.locator('.kingdom-area:has(.heritage-slot)');
      const slots = area.locator('.heritage-slot');
      function measure() {
        return area.evaluate((node) => {
          function rect(element: Element | null) {
            if (!element) throw new Error('측정할 지도 요소가 없습니다.');
            const { x, y, width, height } = element.getBoundingClientRect();
            return {
              x: x + window.scrollX,
              y: y + window.scrollY,
              width,
              height,
            };
          }

          return {
            map: rect(node.closest('.map-viewport')),
            palace: rect(node.querySelector('.kingdom')),
            arc: rect(node.querySelector('.heritage-arc')),
            slots: Array.from(
              node.querySelectorAll<HTMLElement>('.heritage-slot'),
              (slot) => ({ metric: slot.dataset.metric, ...rect(slot) }),
            ),
          };
        });
      }

      async function checkSlots(label: string, count: number) {
        await expect(slots).toHaveCount(count);
        await expect
          .poll(() => outsideWall(page, '.heritage-slot'))
          .toEqual([]);
        expect((await heritageArtGaps(area)).above).toBeGreaterThan(0);
        const layout = await measure();
        await test.info().attach(label, {
          body: JSON.stringify(layout),
          contentType: 'application/json',
        });
        expect(overlappingPairs([...layout.slots, layout.palace])).toEqual([]);
        if (touch) {
          for (const slot of layout.slots) {
            expect(slot.width).toBeGreaterThanOrEqual(touchTarget - 0.1);
            expect(slot.height).toBeGreaterThanOrEqual(touchTarget - 0.1);
          }
        }
        return layout;
      }

      await page.reload();
      const omitted = await checkSlots('일부 지표 생략', 2);
      expect(omitted.slots.map(({ metric }) => metric)).toEqual([
        'mergedPulls',
        'comments',
      ]);

      counts = { ...counts, resolvedIssues: 1, reviews: 1 };
      await page.reload();
      const small = await checkSlots('모두 작은 유산', 4);
      expect(small.slots.map(({ metric }) => metric)).toEqual([
        'mergedPulls',
        'resolvedIssues',
        'comments',
        'reviews',
      ]);
      expect(small.arc.width).toBeGreaterThan(omitted.arc.width);

      counts = { ...counts, comments: 100_000 };
      await page.reload();
      await expect(area.locator('.heritage-slot[data-tier="5"]')).toHaveCount(
        1,
      );
      const mixed = await checkSlots('혼합 등급 · 월드 모드', 4);
      expect(mixed.arc.width).toBeGreaterThanOrEqual(small.arc.width);
      expect(mixed.arc.height).toBeGreaterThan(small.arc.height);
      expect(mixed.slots.map(({ metric }) => metric)).toEqual(
        small.slots.map(({ metric }) => metric),
      );
      for (const [index, before] of small.slots.entries()) {
        const after = mixed.slots[index];
        if (before.metric === 'comments') {
          expect(after.width).toBeGreaterThan(before.width);
          expect(after.height).toBeGreaterThan(before.height);
        } else {
          expect(after.width).toBeCloseTo(before.width, 1);
          expect(after.height).toBeCloseTo(before.height, 1);
        }
      }

      await switchToSimple(page, touch);
      await expect(page.locator('[data-display-mode]')).toHaveAttribute(
        'data-display-mode',
        'simple',
      );
      const simple = await checkSlots('혼합 등급 · 간단 모드', 4);
      expect(simple).toEqual(mixed);
      const building = area.getByRole('button', {
        name: '기록 보관소',
        exact: true,
      });
      if (touch) await building.tap();
      else await building.click();
      await expect(page.getByRole('dialog')).toBeVisible();
    });

    test('최대 등급 유산 네 채가 성벽과 왕궁 그림을 침범하지 않는다', async ({
      page,
    }) => {
      await page.route('**/api/github?**', async (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (!params.has('heritage') || params.get('repo') !== alpha) {
          await route.fallback();
          return;
        }
        const record = { count: 100_000 };
        await route.fulfill({
          json: {
            mergedPulls: record,
            resolvedIssues: record,
            reviews: record,
            comments: record,
          },
        });
      });
      await page.reload();

      const area = page.locator('.kingdom-area:has(.heritage-slot)');
      const slots = area.locator('.heritage-slot');
      await expect(slots).toHaveCount(4);
      await expect(area.locator('.heritage-slot[data-tier="5"]')).toHaveCount(
        4,
      );
      for (const mode of ['world', 'simple']) {
        if (mode === 'simple') await switchToSimple(page, touch);
        const gaps = await heritageArtGaps(area);
        expect(gaps.above).toBeGreaterThan(0);
        // 유산 그림 아래 1px 그림자도 왕궁에 닿지 않습니다.
        expect(gaps.below).toBeGreaterThan(1);

        const slotBoxes = await boxes(slots);
        const palaceBoxes = await boxes(area.locator('.kingdom'));
        await test.info().attach(`최대 등급 네 채 · ${mode}`, {
          body: JSON.stringify({ gaps, slotBoxes, palaceBoxes }),
          contentType: 'application/json',
        });
        await expect
          .poll(() => outsideWall(page, '.heritage-slot'))
          .toEqual([]);
        expect(overlappingPairs([...slotBoxes, ...palaceBoxes])).toEqual([]);
        const overflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        );
        expect(overflow).toBeLessThanOrEqual(0);
        if (touch) {
          for (const box of slotBoxes) {
            expect(box.width).toBeGreaterThanOrEqual(touchTarget - 0.1);
            expect(box.height).toBeGreaterThanOrEqual(touchTarget - 0.1);
          }
        }
      }
    });

    test('상세 창이 화면 안에 들어온다', async ({ page }) => {
      const facility = page.getByRole('button', { name: /PR #11/ });
      if (touch) await facility.tap();
      else await facility.click();
      const dialog = page.getByRole('dialog', { name: 'PR #11' });
      const [box] = await boxes(dialog);

      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      await expect(
        dialog.getByRole('button', { name: '닫기' }),
      ).toBeInViewport();
    });

    if (touch) {
      test('두 모드에서 버튼과 지도 표식의 눌림 효과가 터치 후 남지 않는다', async ({
        page,
        browserName,
      }) => {
        const cdp =
          browserName === 'chromium'
            ? await page.context().newCDPSession(page)
            : undefined;
        const bookmark = page.locator('.header-bookmark');
        const face = bookmark.locator('.header-bookmark-face');
        const issue = page.getByRole('button', { name: /^이슈 #1 / });
        const facility = page.getByRole('button', { name: /PR #11/ });

        async function startPress(
          session: NonNullable<typeof cdp>,
          button: Locator,
        ) {
          // 버튼이 이동 중이면 실제 탭과 마찬가지로 멈출 때까지 기다립니다.
          await button.tap({ trial: true });
          const { x, y, hitsButton } = await button.evaluate((node) => {
            const surface = node.querySelector('.header-bookmark-face') ?? node;
            const box = surface.getBoundingClientRect();
            const x = Math.round(box.left + box.width / 2);
            const y = Math.round(box.top + box.height / 2);
            return {
              x,
              y,
              hitsButton: node.contains(document.elementFromPoint(x, y)),
            };
          });
          expect(
            hitsButton,
            `터치 좌표 (${x}, ${y})가 버튼을 가리켜야 합니다.`,
          ).toBe(true);
          await session.send('Input.dispatchTouchEvent', {
            type: 'touchStart',
            touchPoints: [{ x, y }],
          });
        }

        for (const mode of ['world', 'simple']) {
          if (mode === 'simple') {
            await bookmark.tap();
            await page.locator('.mode-switch').tap();
            await bookmark.tap();
          }
          await expect(page.locator('[data-display-mode]')).toHaveAttribute(
            'data-display-mode',
            mode,
          );

          for (const { button, surface, dialogName } of [
            { button: bookmark, surface: face, dialogName: null },
            { button: issue, surface: issue, dialogName: '이슈 #1' },
            { button: facility, surface: facility, dialogName: 'PR #11' },
          ]) {
            await button.scrollIntoViewIfNeeded();
            await expect(button).toHaveCSS(
              '-webkit-tap-highlight-color',
              'rgba(0, 0, 0, 0)',
            );
            const resting = await surface.evaluate(
              (node) => getComputedStyle(node).backgroundImage,
            );

            // Playwright의 tap은 손을 떼기 전의 상태를 관찰할 수 없습니다.
            if (cdp) {
              await startPress(cdp, button);
              await expect(surface).not.toHaveCSS('background-image', resting);
              await cdp.send('Input.dispatchTouchEvent', {
                type: 'touchCancel',
                touchPoints: [],
              });
              await expect(surface).toHaveCSS('background-image', resting);
              await expect(page.getByRole('dialog')).toBeHidden();
              await expect(bookmark).toHaveAttribute('aria-expanded', 'false');
            }

            await button.tap();
            if (dialogName) {
              const dialog = page.getByRole('dialog', { name: dialogName });
              await expect(dialog).toBeVisible();
              await dialog.getByRole('button', { name: '닫기' }).tap();
              await expect(dialog).toBeHidden();
            } else {
              await expect(bookmark).toHaveAttribute('aria-expanded', 'true');
              await expect(surface).toHaveCSS('background-image', resting);
              await bookmark.tap();
              await expect(bookmark).toHaveAttribute('aria-expanded', 'false');
            }
            await expect(surface).toHaveCSS('background-image', resting);
          }

          if (cdp) {
            // 이슈 #1과 PR #11은 연결돼 있어 어느 쪽을 포커스해도 관계가 드러납니다.
            for (const [selected, related] of [
              [issue, facility],
              [facility, issue],
            ]) {
              await selected.focus();
              for (const { marker, highlight } of [
                { marker: selected, highlight: 'selected' },
                { marker: related, highlight: 'related' },
              ]) {
                await expect(marker).toHaveAttribute(
                  'data-highlight',
                  highlight,
                );
                const resting = await marker.evaluate((node) => {
                  const {
                    backgroundImage,
                    backgroundColor,
                    outline,
                    outlineOffset,
                  } = getComputedStyle(node);
                  return {
                    backgroundImage,
                    backgroundColor,
                    outline,
                    outlineOffset,
                  };
                });
                const expectHighlight = async () => {
                  await expect(marker).toHaveAttribute(
                    'data-highlight',
                    highlight,
                  );
                  await expect(marker).toHaveCSS(
                    'background-color',
                    resting.backgroundColor,
                  );
                  await expect(marker).toHaveCSS('outline', resting.outline);
                  await expect(marker).toHaveCSS(
                    'outline-offset',
                    resting.outlineOffset,
                  );
                };

                await startPress(cdp, marker);
                await expect(marker).not.toHaveCSS(
                  'background-image',
                  resting.backgroundImage,
                );
                await expectHighlight();
                await cdp.send('Input.dispatchTouchEvent', {
                  type: 'touchCancel',
                  touchPoints: [],
                });
                await expect(marker).toHaveCSS(
                  'background-image',
                  resting.backgroundImage,
                );
                await expectHighlight();
                await expect(page.getByRole('dialog')).toBeHidden();
              }
            }
          }
        }
      });

      test('두 모드에서 이슈 링크와 활동 펼침 및 닫기를 터치할 수 있다', async ({
        page,
      }) => {
        await page
          .context()
          .route('https://github.com/**/issues/1', (route) =>
            route.fulfill({ body: 'GitHub issue' }),
          );
        for (const mode of ['world', 'simple']) {
          if (mode === 'simple') {
            await page.getByRole('button', { name: '상단 도구 열기' }).tap();
            await page.locator('.mode-switch').tap();
            await page.getByRole('button', { name: '상단 도구 접기' }).tap();
          }
          await expect(page.locator('[data-display-mode]')).toHaveAttribute(
            'data-display-mode',
            mode,
          );
          await page.getByRole('button', { name: /^이슈 #1 / }).tap();
          const dialog = page.getByRole('dialog', { name: '이슈 #1' });
          const title = dialog.getByRole('link', {
            name: '이슈 #1',
            exact: true,
          });
          await expect(title).toBeInViewport();
          await expect(title).toHaveAttribute('href', /issues\/1$/);
          await expect(title).toHaveAttribute('target', '_blank');
          await expect(title).not.toHaveCSS(
            '-webkit-tap-highlight-color',
            'rgba(0, 0, 0, 0)',
          );
          const [github] = await Promise.all([
            page.waitForEvent('popup'),
            title.tap(),
          ]);
          await github.waitForURL(/\/issues\/1$/);
          await github.close();

          const commits = dialog.getByRole('button', { name: '고유 커밋 3개' });
          const commit = dialog.getByRole('link', { name: 'a1b2c3d' });
          const close = dialog.getByRole('button', { name: '닫기' });
          await commits.tap();
          await expect(commits).toHaveAttribute('aria-expanded', 'true');
          await expect(commit).toBeVisible();
          await expect(close).toBeInViewport();
          await commits.tap();
          await expect(commits).toHaveAttribute('aria-expanded', 'false');
          await expect(commit).toBeHidden();
          await close.tap();
          await expect(dialog).toBeHidden();
        }
      });

      test('두 모드에서 제목과 지도를 고정하고 책갈피 아래로 도구를 펼친다', async ({
        page,
      }, testInfo) => {
        const title = page.getByRole('heading', { name: 'Agentopia' });
        const open = page.getByRole('button', { name: '상단 도구 열기' });
        const close = page.getByRole('button', { name: '상단 도구 접기' });
        const controls = page.locator('.world-controls');
        const map = page.locator('.map-viewport');
        const wall = page.locator('.kingdom-wall').first();
        const usageValue = page.locator('.github-usage-value');
        const bookmarkFace = page.locator('.header-bookmark-face');

        for (const mode of ['world', 'simple']) {
          await expect(page.locator('[data-display-mode]')).toHaveAttribute(
            'data-display-mode',
            mode,
          );
          await expect(open).toHaveAttribute('aria-expanded', 'false');
          await expect(controls).toBeHidden();
          await expect(usageValue).toBeHidden();
          await expect(title).toBeInViewport({ ratio: 1 });
          const [heading] = await boxes(title);
          const [crest] = await boxes(page.locator('.crest'));
          const [collapsedHit] = await boxes(open);
          const [collapsedFace] = await boxes(bookmarkFace);
          const [collapsedIcon] = await boxes(
            open.locator('svg.lucide-chevron-down'),
          );
          const [viewport] = await boxes(map);
          const [firstWall] = await boxes(wall);
          expect(firstWall.y).toBeGreaterThanOrEqual(
            collapsedHit.y + collapsedHit.height,
          );
          const centerY = collapsedHit.y + collapsedHit.height / 2;
          expect(heading.y + heading.height / 2).toBeCloseTo(
            crest.y + crest.height / 2,
            0,
          );
          expect(centerY).toBeCloseTo(crest.y + crest.height / 2, 1);
          expect(heading.x + heading.width).toBeLessThan(collapsedHit.x);
          expect(collapsedHit.x + collapsedHit.width).toBe(width);
          expect(collapsedHit.width).toBe(touchTarget);
          expect(collapsedHit.height).toBe(touchTarget);
          expect(collapsedFace.x + collapsedFace.width).toBe(width);
          expect(collapsedFace.y).toBe(collapsedHit.y);
          expect(collapsedFace.height).toBe(collapsedHit.height);
          expect(collapsedIcon.x + collapsedIcon.width / 2).toBeCloseTo(
            collapsedFace.x + collapsedFace.width / 2,
            1,
          );
          expect(collapsedIcon.y + collapsedIcon.height / 2).toBeCloseTo(
            centerY,
            1,
          );

          const collapsedPaint = await page.screenshot({ scale: 'css' });

          // 표시 영역 왼쪽의 투명한 부분을 눌러 도구를 엽니다.
          await page.touchscreen.tap(
            Math.round((collapsedHit.x + collapsedFace.x) / 2),
            Math.round(centerY),
          );
          await expect(close).toHaveAttribute('aria-expanded', 'true');
          await expect(close.locator('svg.lucide-chevron-up')).toBeVisible();
          // 접근 순서와 화면 순서는 책갈피, 새로 고침, 표시 모드, 저장소
          // 관리, 토큰, 현재 배율입니다.
          const tools = page.locator(
            '.header-bookmark, .world-controls > button, .world-controls select',
          );
          await expect(tools).toHaveCount(6);
          for (const [index, name] of [
            '상단 도구 접기',
            '새로 고침',
            '간단 모드',
            '저장소 관리',
            'GitHub 연결',
            '지도 배율 선택',
          ].entries()) {
            await expect(tools.nth(index)).toHaveAccessibleName(name);
          }
          const column = await boxes(tools);
          const [expandedFace] = await boxes(bookmarkFace);
          const refresh = column[1];
          expect(collapsedFace.width).toBe(refresh.width * 0.75);
          expect(column[0]).toEqual(collapsedHit);
          expect(expandedFace).toEqual(collapsedFace);
          await expect(page.locator('.world-controls')).toHaveCSS(
            'row-gap',
            '4px',
          );
          for (const [index, tool] of column.slice(1).entries()) {
            const previous = column[index];
            // 같은 폭과 간격으로 한 열에 놓이고 화면 밖으로 나가지 않습니다.
            expect(tool.width).toBe(touchTarget);
            expect(tool.height).toBe(touchTarget);
            expect(tool.x).toBe(refresh.x);
            expect(tool.y).toBeCloseTo(previous.y + previous.height + 4, 1);
            expect(tool.x + tool.width).toBeLessThanOrEqual(width);
            expect(tool.y + tool.height).toBeLessThanOrEqual(800);
          }
          expect(overlappingPairs(column)).toEqual([]);

          const expandedPaint = await page.screenshot({ scale: 'css' });
          for (const [state, body] of [
            ['collapsed', collapsedPaint],
            ['expanded', expandedPaint],
          ] as const) {
            await testInfo.attach(`${width}px-${mode}-${state}-toolbar`, {
              body,
              contentType: 'image/png',
            });
          }

          // 도구 왼쪽의 지도는 도구 영역에 가려지지 않습니다.
          expect(
            await page.evaluate(
              ({ x, y }) =>
                Boolean(
                  document.elementFromPoint(x, y)?.closest('.header-tools'),
                ),
              { x: 4, y: column[3].y + column[3].height / 2 },
            ),
          ).toBe(false);

          const singles = page.locator(
            '.header-bookmark, .world-controls > button',
          );
          await expect(singles).toHaveCount(5);
          for (const [index, button] of (await boxes(singles)).entries()) {
            const single = singles.nth(index);
            const face = index === 0 ? bookmarkFace : single;
            await expect(single).toHaveCSS('padding', '0px');
            await expect(face).toHaveCSS('border-width', '1px');
            await expect(single.locator('svg')).toHaveCount(1);
            const [icon] = await boxes(single.locator('svg'));
            expect(icon.width).toBe(collapsedIcon.width);
            expect(icon.height).toBe(collapsedIcon.height);
            const faceBox = index === 0 ? expandedFace : button;
            expect(icon.x + icon.width / 2).toBeCloseTo(
              faceBox.x + faceBox.width / 2,
              1,
            );
            expect(icon.y + icon.height / 2).toBeCloseTo(
              button.y + button.height / 2,
              1,
            );
          }
          const modeSwitch = page.locator('.mode-switch');
          await expect(modeSwitch).toHaveAttribute('data-mode', mode);
          await expect(modeSwitch).toHaveAttribute(
            'title',
            mode === 'world' ? '간단 모드로 전환' : '월드 모드로 전환',
          );
          await expect(
            modeSwitch.locator(
              mode === 'world' ? 'svg.lucide-map' : 'svg.lucide-workflow',
            ),
          ).toBeVisible();
          for (const name of ['border-top-color', 'background-color', 'color'])
            await expect(modeSwitch).toHaveCSS(
              name,
              await page
                .locator('.add-repository-button')
                .evaluate(
                  (node, name) => getComputedStyle(node).getPropertyValue(name),
                  name,
                ),
            );
          const zoomSelect = page.getByRole('combobox', {
            name: '지도 배율 선택',
          });
          await expect(zoomSelect).toHaveValue('100');
          await expect(page.locator('.map-zoom-select')).toHaveText(
            /^(\d+%)+$/,
          );
          await expect(usageValue).toBeVisible();
          await expect(usageValue).toContainText('25.0%');
          // 조회량은 새로 고침 버튼의 왼쪽에 있고 어떤 도구와도 겹치지 않습니다.
          const [usage] = await boxes(usageValue);
          expect(usage.x + usage.width).toBeLessThanOrEqual(refresh.x);
          expect(usage.x).toBeGreaterThanOrEqual(0);
          expect(usage.y).toBeGreaterThanOrEqual(refresh.y);
          expect(usage.y + usage.height).toBeLessThanOrEqual(
            refresh.y + refresh.height,
          );
          expect(overlappingPairs([usage, ...column])).toEqual([]);
          const [expandedWall] = await boxes(wall);
          const toolsBottom = Math.max(
            ...column.map((box) => box.y + box.height),
          );
          expect(expandedWall).toEqual(firstWall);
          expect(await boxes(title)).toEqual([heading]);
          expect(await boxes(map)).toEqual([viewport]);
          expect(
            await page.evaluate(
              () =>
                document.documentElement.scrollWidth -
                document.documentElement.clientWidth,
            ),
          ).toBe(0);

          // 펼친 상태에서도 책갈피의 표시 영역 왼쪽을 눌러 닫습니다.
          await page.touchscreen.tap(
            Math.round((column[0].x + expandedFace.x) / 2),
            Math.round(centerY),
          );
          await expect(controls).toBeHidden();
          expect(await boxes(open)).toEqual([collapsedHit]);
          expect(await boxes(bookmarkFace)).toEqual([collapsedFace]);

          await page.touchscreen.tap(
            Math.round(collapsedFace.x + collapsedFace.width / 2),
            Math.round(centerY),
          );
          await expect(controls).toBeVisible();
          await page.touchscreen.tap(1, Math.round(toolsBottom + 30));
          await expect(controls).toBeHidden();
          await expect(usageValue).toBeHidden();
          expect(await boxes(open)).toEqual([collapsedHit]);
          expect(await boxes(bookmarkFace)).toEqual([collapsedFace]);
          expect(await boxes(title)).toEqual([heading]);
          expect(await boxes(map)).toEqual([viewport]);
          expect(await boxes(wall)).toEqual([firstWall]);
          if (mode === 'world') {
            await open.tap();
            await page.locator('.mode-switch').tap();
            await close.tap();
            await expect(controls).toBeHidden();
          }
        }
      });

      test('책갈피는 키보드로 열고 닫으며 설정 창은 한 번의 탭으로 열린다', async ({
        page,
      }) => {
        const open = page.getByRole('button', { name: '상단 도구 열기' });
        const close = page.getByRole('button', { name: '상단 도구 접기' });
        const refresh = page.getByRole('button', { name: '새로 고침' });
        const controls = page.locator('.world-controls');

        await page.keyboard.press('Tab');
        await expect(open).toBeFocused();
        const bookmarkFace = open.locator('.header-bookmark-face');
        await expect(bookmarkFace).toHaveCSS('outline-style', 'solid');
        await expect(bookmarkFace).toHaveCSS('outline-width', '2px');
        await page.keyboard.press('Tab');
        expect(
          await controls.evaluate((node) =>
            node.contains(document.activeElement),
          ),
        ).toBe(false);
        await open.focus();
        await page.keyboard.press('Enter');
        await expect(close).toBeFocused();
        for (const name of [
          '새로 고침',
          '간단 모드',
          '저장소 관리',
          'GitHub 연결',
        ]) {
          await page.keyboard.press('Tab');
          const button = page.getByRole('button', { name, exact: true });
          await expect(button).toBeFocused();
          await expect(button).toHaveCSS('outline-style', 'solid');
          await expect(button).toHaveCSS('outline-width', '2px');
          if (name === '새로 고침') {
            // 조회량은 화면에서처럼 새로 고침 바로 다음에 옵니다.
            await page.keyboard.press('Tab');
            await expect(page.locator('.github-usage-value')).toBeFocused();
          }
        }
        await page.keyboard.press('Tab');
        await expect(
          page.getByRole('combobox', { name: '지도 배율 선택' }),
        ).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(open).toBeFocused();
        await expect(refresh).toBeHidden();

        for (const name of ['저장소 관리', 'GitHub 연결']) {
          await open.tap();
          await controls.getByRole('button', { name, exact: true }).tap();
          const dialog = page.getByRole('dialog');
          await expect(dialog).toBeVisible();
          await expect(controls).toBeHidden();
          await dialog.getByRole('button', { name: '닫기' }).tap();
          await expect(dialog).toBeHidden();
          await expect(open).toBeFocused();
        }
      });

      test('터치로 누르는 요소가 충분히 크다', async ({ page }) => {
        const bookmark = page.locator('.header-bookmark');
        await bookmark.tap();
        const targets = [
          ...(await boxes(
            page.locator(
              '.header-bookmark, .world-controls > button, .world-controls select',
            ),
          )),
          ...(await boxes(page.locator('.facility-marker'))),
          ...(await boxes(page.locator('.heritage-slot'))),
          ...(await boxes(
            page.locator('.branch-road-node[data-road-role="road"]'),
          )),
        ];
        expect(targets).toHaveLength(6 + 4 + 3 + 4);
        for (const box of targets) {
          expect(Math.round(box.width)).toBeGreaterThanOrEqual(touchTarget);
          expect(Math.round(box.height)).toBeGreaterThanOrEqual(touchTarget);
        }

        await bookmark.tap();
        await page.getByRole('button', { name: /PR #11/ }).tap();
        const counters = await boxes(
          page.getByRole('dialog').locator('.activity-counter'),
        );
        expect(counters).toHaveLength(3);
        for (const box of counters) {
          expect(Math.round(box.width)).toBeGreaterThanOrEqual(touchTarget);
          expect(Math.round(box.height)).toBeGreaterThanOrEqual(touchTarget);
        }
      });
    } else {
      test('마우스 화면에서는 터치용 확대가 적용되지 않는다', async ({
        page,
      }) => {
        const [modeSwitch] = await boxes(page.locator('.mode-switch'));
        expect(modeSwitch.height).toBeLessThan(touchTarget);
        await expect(page.locator('.mode-switch svg')).toHaveCount(1);
        await expect(page.locator('.header-bookmark')).toBeHidden();
        await expect(
          page.getByRole('heading', { name: 'Agentopia' }),
        ).toBeInViewport({ ratio: 1 });
        const buttons = page.locator('.world-controls > button:visible');
        await expect(buttons).toHaveCount(4);
        const row = await boxes(buttons);
        for (const [index, name] of [
          '간단 모드',
          '저장소 관리',
          'GitHub 연결',
          '새로 고침',
        ].entries()) {
          const button = buttons.nth(index);
          await expect(button).toHaveAccessibleName(name);
          // 가로 한 줄에 같은 크기로 놓입니다.
          expect(row[index].width).toBe(row[0].width);
          expect(row[index].height).toBe(row[0].height);
          expect(row[index].y).toBe(row[0].y);
          if (index > 0) {
            const previous = row[index - 1];
            expect(row[index].x).toBeGreaterThanOrEqual(
              previous.x + previous.width,
            );
          }
          await page.keyboard.press('Tab');
          await expect(button).toBeFocused();
        }
        await expectUsageBelowRefresh(page);
        await expect(
          page.getByRole('button', { name: /주소 복사/ }),
        ).toHaveCount(0);
        const mode = page.getByRole('button', { name: '간단 모드' });
        await expect(mode).toHaveAttribute('title', '간단 모드로 전환');
        await expect(mode).toHaveAccessibleDescription(
          '현재: 월드 모드 · 간단 모드로 전환',
        );
        await expect(mode.locator('svg.lucide-map')).toBeVisible();
        await mode.click();
        await expect(page.locator('[data-display-mode]')).toHaveAttribute(
          'data-display-mode',
          'simple',
        );
        await expect(mode).toHaveAttribute('aria-pressed', 'true');
        await expect(mode).toHaveAttribute('title', '월드 모드로 전환');
        await expect(mode).toHaveAccessibleDescription(
          '현재: 간단 모드 · 월드 모드로 전환',
        );
        await expect(mode.locator('svg.lucide-workflow')).toBeVisible();
        await expect(mode.locator('svg')).toHaveCount(1);
      });
    }
  });
}

for (const [width, height] of [
  [640, 280],
  [568, 260],
] as const) {
  test.describe(`${width}×${height}px · 낮은 가로 화면`, () => {
    test.use({ viewport: { width, height }, hasTouch: true });

    for (const mode of ['world', 'simple'] as const) {
      test(`${mode}: 도구 영역만 스크롤해 모든 도구에 닿는다`, async ({
        page,
      }) => {
        await openWorld(page, [alpha], mode);
        await afterKingdomLayout(page);
        const controls = page.locator('.world-controls');
        const tools = page.locator(
          '.world-controls > button, .world-controls select',
        );
        const wall = page.locator('.kingdom-wall').first();
        const wallBefore = await boxes(wall);
        const [bookmark] = await boxes(page.locator('.header-bookmark'));
        expect(bookmark.x + bookmark.width).toBe(width);

        await page.getByRole('button', { name: '상단 도구 열기' }).tap();
        await expect(tools).toHaveCount(5);
        const [area] = await boxes(controls);
        // 도구 영역은 화면 안에 머물고 내용만 그 안에서 넘칩니다.
        expect(area.y).toBeGreaterThanOrEqual(bookmark.y + bookmark.height);
        expect(area.y + area.height).toBeLessThanOrEqual(height);
        const scroll = await controls.evaluate((node) => ({
          overflow: node.scrollHeight - node.clientHeight,
          style: getComputedStyle(node).overflowY,
        }));
        expect(scroll.style).toBe('auto');
        expect(scroll.overflow).toBeGreaterThan(0);
        expect(overlappingPairs(await boxes(tools))).toEqual([]);

        for (const tool of await tools.all()) {
          await tool.scrollIntoViewIfNeeded();
          await expect(tool).toBeInViewport({ ratio: 1 });
          const [box] = await boxes(tool);
          expect(box.width).toBe(touchTarget);
          expect(box.height).toBe(touchTarget);
          expect(box.y).toBeGreaterThanOrEqual(area.y - 1);
          expect(box.y + box.height).toBeLessThanOrEqual(
            area.y + area.height + 1,
          );
        }
        // 도구를 스크롤해도 문서와 지도는 움직이지 않습니다.
        expect(await page.evaluate(() => window.scrollY)).toBe(0);
        expect(await boxes(wall)).toEqual(wallBefore);
        expect(
          await page.evaluate(
            () =>
              document.documentElement.scrollWidth -
              document.documentElement.clientWidth,
          ),
        ).toBe(0);

        // 마지막 도구인 배율 선택도 그대로 동작합니다.
        const zoom = page.getByRole('combobox', { name: '지도 배율 선택' });
        await zoom.selectOption('80');
        await expect(page).toHaveURL(/zoom=80/);
        await expect(zoom).toHaveValue('80');
        await page.keyboard.press('Escape');
        await expect(controls).toBeHidden();
      });
    }
  });
}

for (const width of [320, 360, 640, 1280]) {
  test.describe(`${width}px · 즉시 반영`, () => {
    test.use({ viewport: { width, height: 800 }, hasTouch: width <= 640 });

    for (const reducedMotion of ['no-preference', 'reduce'] as const) {
      for (const mode of ['world', 'simple'] as const) {
        const label = `${mode} · ${reducedMotion}`;
        test(`도구와 스크롤이 즉시 반영된다 (${label})`, async ({ page }) => {
          await page.emulateMedia({ reducedMotion });
          await openWorld(page, [alpha], mode);
          await expect(page.locator('[data-display-mode]')).toHaveAttribute(
            'data-display-mode',
            mode,
          );
          await afterKingdomLayout(page);

          const bookmark = page.locator('.header-bookmark');
          const controls = page.locator('.world-controls');
          const refresh = controls.getByRole('button', { name: '새로 고침' });
          const map = page.locator('.map-viewport');
          const mapBefore = await boxes(map);
          const toolState = () =>
            controls.evaluate((node) => {
              const { visibility, transitionDuration } = getComputedStyle(node);
              return { visibility, transitionDuration };
            });
          const visible = { visibility: 'visible', transitionDuration: '0s' };
          const hidden = { ...visible, visibility: 'hidden' };

          if (width <= 640) {
            expect(await toolState()).toEqual(hidden);
            await bookmark.focus();
            await page.keyboard.press('Enter');
            expect(await toolState()).toEqual(visible);
            await expect(bookmark).toHaveAttribute('aria-expanded', 'true');
            await page.keyboard.press('Tab');
            await expect(refresh).toBeFocused();
            await page.keyboard.press('Escape');
            expect(await toolState()).toEqual(hidden);
            await expect(bookmark).toHaveAttribute('aria-expanded', 'false');
            await expect(bookmark).toBeFocused();
          } else {
            await expect(bookmark).toBeHidden();
            expect(await toolState()).toEqual(visible);
            await refresh.focus();
            await expect(refresh).toBeFocused();
          }
          expect(await boxes(map)).toEqual(mapBefore);

          // 지도가 짧은 경우에도 문서 스크롤을 같은 거리에서 검사합니다.
          await page.addStyleTag({
            content: '.world { margin-bottom: 100vh; }',
          });
          const positions = await page.evaluate(() => {
            window.scrollTo(0, 120);
            const down = window.scrollY;
            window.scrollTo(0, 0);
            return [down, window.scrollY];
          });
          expect(positions).toEqual([120, 0]);

          if (width === 1280) {
            await page.mouse.move(2, 400);
            await page.mouse.wheel(0, 120);
            await expect
              .poll(() => page.evaluate(() => window.scrollY))
              .toBeGreaterThan(0);
          }
        });
      }
    }
  });
}

test.describe('월드 모드의 초원 배경', () => {
  test('초기 스크립트가 지연되면 중립색만 그린다', async ({ page }) => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    await mockGitHub(page);
    await page.route('https://fonts.googleapis.com/**', (route) =>
      route.fulfill({ contentType: 'text/css', body: '' }),
    );
    await page.route('**/assets/*.js', async (route) => {
      await pending;
      await route.continue();
    });

    try {
      await page.goto('/?repo=', { waitUntil: 'commit' });
      const root = page.locator('html');
      await expect(root).toHaveCSS('background-color', 'rgb(17, 20, 24)');
      await expect(root).toHaveCSS('background-image', 'none');
      await expect(root).not.toHaveAttribute('data-meadow-season', /./);
      await expect(page.locator('#root')).toBeEmpty();
    } finally {
      release();
    }
    await expect(page.locator('[data-display-mode]')).toBeAttached();
  });

  test('폰트 응답이 지연되어도 계절을 먼저 적용한다', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-03-01T00:00:00+09:00'));
    let release!: () => void;
    let markRequested!: () => void;
    let fontResponseCompleted = false;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fontRequested = new Promise<void>((resolve) => {
      markRequested = resolve;
    });
    await mockGitHub(page);
    await page.route('https://fonts.googleapis.com/**', async (route) => {
      markRequested();
      await pending;
      await route.fulfill({ contentType: 'text/css', body: '' });
      fontResponseCompleted = true;
    });

    try {
      await page.goto('/?repo=', { waitUntil: 'commit' });
      await fontRequested;
      const root = page.locator('html');
      await expect(root).toHaveAttribute('data-meadow-season', 'spring');
      await expect(root).toHaveCSS('background-color', 'rgb(56, 88, 59)');
      expect(fontResponseCompleted).toBe(false);
    } finally {
      release();
    }
  });

  const palettes = [
    ['spring', '2026-03-01', 'rgb(56, 88, 59)', 'rgb(73, 102, 76)'],
    ['summer', '2026-06-01', 'rgb(33, 62, 44)', 'rgb(64, 101, 70)'],
    ['autumn', '2026-09-01', 'rgb(81, 72, 50)', 'rgb(93, 83, 61)'],
    ['winter', '2026-12-01', 'rgb(54, 70, 76)', 'rgb(70, 86, 94)'],
  ] as const;

  for (const width of [1280, 390]) {
    test.describe(`${width}px · 초기 팔레트`, () => {
      test.use({ viewport: { width, height: 800 }, hasTouch: width < 640 });

      test.beforeEach(async ({ page }) => {
        await page.addInitScript(() => {
          // Keep mutation order even when React commits in the same batch.
          let seasonApplied = false;
          const observer = new MutationObserver((records) => {
            const root = document.documentElement;
            for (const record of records) {
              if (
                record.target === root &&
                record.attributeName === 'data-meadow-season'
              ) {
                seasonApplied = true;
                const style = getComputedStyle(root);
                root.dataset.startupGround = style.backgroundColor;
                root.dataset.startupHasPattern = String(
                  style.backgroundImage !== 'none',
                );
              }
              if (
                record.target === document.getElementById('root') &&
                record.addedNodes.length
              ) {
                root.dataset.seasonBeforeMount = String(seasonApplied);
                observer.disconnect();
                break;
              }
            }
          });
          observer.observe(document, {
            subtree: true,
            childList: true,
            attributeFilter: ['data-meadow-season'],
          });
        });
      });

      for (const [season, day, ground, center] of palettes) {
        for (const mode of ['world', 'simple'] as const) {
          test(`${season} · ${mode}`, async ({ page }) => {
            await page.clock.setFixedTime(new Date(`${day}T00:00:00+09:00`));
            await seedSettings(page, [alpha], mode);
            let release!: () => void;
            const pending = new Promise<void>((resolve) => {
              release = resolve;
            });
            await mockGitHub(page, { hold: () => pending });

            const root = page.locator('html');
            const display = page.locator('[data-display-mode]');
            const patterned = mode === 'world';
            const color = patterned ? ground : 'rgb(24, 35, 44)';
            const checkPalette = async () => {
              await expect(display).toHaveAttribute('data-display-mode', mode);
              await expect(root).toHaveAttribute('data-meadow-season', season);
              await expect(root).toHaveAttribute(
                'data-season-before-mount',
                'true',
              );
              await expect(root).toHaveAttribute('data-startup-ground', color);
              await expect(root).toHaveAttribute(
                'data-startup-has-pattern',
                String(patterned),
              );
              await expect(root).toHaveCSS('background-color', color);
              const image = await root.evaluate(
                (node) => getComputedStyle(node).backgroundImage,
              );
              if (patterned) {
                expect(image.match(/url\(/g)).toHaveLength(2);
                expect(image).toContain('radial-gradient');
                expect(image).toContain(center);
              } else {
                expect(image).toBe('none');
              }
            };

            try {
              await page.goto('/', { waitUntil: 'domcontentloaded' });
              await checkPalette();
            } finally {
              release();
            }
            await settled(page);
            await page.reload({ waitUntil: 'domcontentloaded' });
            await checkPalette();
          });
        }
      }
    });
  }

  for (const [width, scale] of [
    [1280, 1],
    [390, 0.8],
    [320, 0.65],
  ] as const) {
    test(`${width}px에서 격자 없이 지도 축척을 따르는 초원을 그린다`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.clock.setFixedTime(new Date('2026-07-01T00:00:00+09:00'));
      await openWorld(page, [alpha], 'world');
      const world = page.locator('.world');
      const background = await page.locator('html').evaluate((node) => {
        const style = getComputedStyle(node);
        return {
          color: style.backgroundColor,
          image: style.backgroundImage,
          size: style.backgroundSize,
        };
      });
      expect(background.color).toBe('rgb(33, 62, 44)');
      expect(background.image).not.toContain('linear-gradient');
      expect(background.image.match(/url\(/g)).toHaveLength(2);
      expect(background.image).toContain('radial-gradient');
      expect(background.image).toContain('rgb(64, 101, 70)');
      await expect(page.locator('html')).toHaveCSS(
        'background-blend-mode',
        /^normal(?:,\s*normal)*$/,
      );
      const sizes = [...background.size.matchAll(/([\d.]+)px ([\d.]+)px/g)].map(
        (match) => [Number(match[1]), Number(match[2])],
      );
      expect(sizes).toHaveLength(2);
      for (const [index, [tileWidth, tileHeight]] of [
        [1260, 1080],
        [1560, 1320],
      ].entries()) {
        expect(sizes[index][0]).toBeCloseTo(tileWidth * scale, 1);
        expect(sizes[index][1]).toBeCloseTo(tileHeight * scale, 1);
      }
      // 무늬는 배경 이미지뿐이므로 지도 요소를 가리거나 입력을 가로채지 않습니다.
      await expect(world.locator('[class*="meadow"]')).toHaveCount(0);
      const facility = page.getByRole('button', { name: /PR #11/ });
      await facility.click();
      await expect(page.getByRole('dialog', { name: 'PR #11' })).toBeVisible();
    });
  }

  test('로컬 날짜 경계를 넘긴 뒤 돌아오면 초원 팔레트를 갱신한다', async ({
    page,
  }, testInfo) => {
    // 브라우저의 Asia/Seoul 시간대에서는 자정에도 UTC 날짜가 아직 전날입니다.
    const setLocalDay = (day: string) =>
      page.clock.setFixedTime(new Date(`${day}T00:00:00+09:00`));
    await setLocalDay('2026-02-28');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mockGitHub(page);
    const params = new URLSearchParams([
      ['repo', alpha],
      ['repo', empty],
      ['repo', `~${added}`],
      ['mode', 'world'],
    ]);
    await page.goto(`/?${params}`);
    await settled(page);
    await afterKingdomLayout(page);

    const root = page.locator('html');
    const winter = 'rgb(54, 70, 76)';
    const spring = 'rgb(56, 88, 59)';
    const summer = 'rgb(33, 62, 44)';
    const autumn = 'rgb(81, 72, 50)';
    const preview = async (season: string) => {
      await testInfo.attach(`${season} 초원과 왕국`, {
        body: await page.screenshot({ fullPage: true, animations: 'disabled' }),
        contentType: 'image/png',
      });
    };
    const setVisibility = (state: 'hidden' | 'visible') =>
      page.evaluate((value) => {
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          value,
        });
        document.dispatchEvent(new Event('visibilitychange'));
      }, state);

    await expect(root).toHaveCSS('background-color', winter);
    await expect(root).toHaveCSS(
      'background-blend-mode',
      'luminosity, luminosity, normal',
    );
    await preview('겨울');
    await setVisibility('hidden');
    await setLocalDay('2026-03-01');
    await expect(root).toHaveCSS('background-color', winter);
    await setVisibility('visible');
    await expect(root).toHaveCSS('background-color', spring);
    await preview('봄');

    for (const [day, color, season] of [
      ['2026-05-31', spring, null],
      ['2026-06-01', summer, '여름'],
      ['2026-08-31', summer, null],
      ['2026-09-01', autumn, '가을'],
      ['2026-11-30', autumn, null],
      ['2026-12-01', winter, null],
      ['2026-12-31', winter, null],
      ['2027-01-01', winter, null],
    ] as const) {
      await setLocalDay(day);
      await page.evaluate(() => {
        window.dispatchEvent(
          new PageTransitionEvent('pageshow', { persisted: true }),
        );
      });
      await expect(root, day).toHaveCSS('background-color', color);
      if (season) await preview(season);
    }

    await setLocalDay('2027-03-01');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(root).toHaveCSS('background-color', spring);

    const mode = page.locator('.mode-switch');
    await mode.click();
    await expect(root).toHaveCSS('background-color', 'rgb(24, 35, 44)');
    await expect(root).toHaveCSS('background-image', 'none');
    await expect(root).toHaveCSS('background-blend-mode', 'normal');
    await mode.click();
    await expect(root).toHaveCSS('background-color', spring);
  });

  test('간단 모드로 시작해도 월드 배경으로 전환할 수 있다', async ({
    page,
  }) => {
    await page.clock.setFixedTime(new Date('2026-12-01T00:00:00+09:00'));
    await openWorld(page, [alpha], 'simple');
    const root = page.locator('html');
    await expect(root).toHaveCSS('background-color', 'rgb(24, 35, 44)');
    await expect(root).toHaveCSS('background-image', 'none');
    await page.locator('.mode-switch').click();
    await expect(root).toHaveCSS('background-color', 'rgb(54, 70, 76)');
    await expect(root).toHaveCSS('background-image', /radial-gradient/);
  });
});

for (const [width, deviceScale] of [
  [1280, 1],
  [411, 0.8],
  [320, 0.65],
] as const) {
  for (const mode of ['world', 'simple'] as const) {
    const touch = width < 640;
    test.describe(`지도 배율 · ${width}px · ${mode}`, () => {
      test.use({
        viewport: { width, height: 640 },
        hasTouch: touch,
        reducedMotion: 'reduce',
      });

      test('배율에 맞춰 왕국을 순서대로 배치하고 원래 좌표로 돌아간다', async ({
        page,
      }) => {
        const github = await mockGitHub(page);
        const params = new URLSearchParams({ repo: alpha, mode });
        for (let i = 0; i < 36; i++)
          params.append('repo', `~sample/kingdom-${i}`);
        await page.goto(`/?${params}`);
        await settled(page);
        const kingdom = page.getByRole('region', {
          name: 'alpha',
          exact: true,
        });
        await expect(kingdom.locator('.heritage-slot').first()).toBeVisible();
        await expect(
          kingdom.locator('.branch-road-lines path').first(),
        ).toBeAttached();
        const calls = github.calls.length;
        const map = page.locator('.map-viewport');
        const zoom = page.getByRole('group', { name: '지도 배율 조절' });
        const reset = zoom.getByRole('button', { name: /되돌리기/ });
        const minus = zoom.getByRole('button', { name: '지도 축소' });
        const plus = zoom.getByRole('button', { name: '지도 확대' });
        const controls = page.locator(
          '.map-zoom, .world-footer, .world-heading',
        );
        const chrome = await boxes(controls);
        const regions = map.locator('.kingdoms > .kingdom-region');
        const rows = async () =>
          new Set((await boxes(regions)).map(({ y }) => Math.round(y))).size;
        const order = () =>
          regions.evaluateAll((nodes) =>
            nodes.map((node) => node.getAttribute('aria-label')),
          );
        await afterKingdomLayout(page);
        const originalOrder = await order();
        const flow = map.locator('.kingdoms');
        const originalLayout = await relativeKingdomBoxes(flow);
        expectMasonryOrder(originalLayout);
        const baseRows = await rows();
        if (touch) {
          await expect(minus).toBeHidden();
          await expect(plus).toBeHidden();
        }
        const select = page.getByRole('combobox', { name: '지도 배율 선택' });
        const targets = kingdom.locator(
          touch
            ? '.facility-marker, .heritage-slot, [data-road-role="road"]'
            : '.facility-marker, .heritage-slot',
        );
        // 기본 배율에서는 최소 터치 영역을 그대로 지킵니다.
        const baseTargets = await boxes(targets);
        expect(baseTargets.length).toBeGreaterThan(0);
        for (const box of baseTargets) {
          expect(Math.round(box.width)).toBeGreaterThanOrEqual(touchTarget);
          expect(Math.round(box.height)).toBeGreaterThanOrEqual(touchTarget);
        }
        async function setExtreme(value: 60 | 150) {
          if (touch) {
            await page.getByRole('button', { name: '상단 도구 열기' }).tap();
            await select.selectOption(String(value));
          } else {
            const adjust = value === 60 ? minus : plus;
            const count = value === 60 ? 4 : 5;
            for (let i = 0; i < count; i++) await adjust.press('Enter');
            await expect(adjust).toBeDisabled();
          }
          await expect(reset).toHaveText(`${value}%`);
          await expect(page).toHaveURL(new RegExp(`zoom=${value}(?:&|$)`));
          const scale = (deviceScale * value) / 100;
          expect(
            await map.evaluate((node) =>
              Number(getComputedStyle(node).getPropertyValue('--map-scale')),
            ),
          ).toBeCloseTo(scale, 4);
          expect(
            await page.evaluate(() => {
              const root = document.documentElement;
              return root.scrollWidth - root.clientWidth;
            }),
          ).toBe(0);
          await expect
            .poll(() =>
              kingdom.evaluate((node) => {
                const wall = node.querySelector<SVGSVGElement>('.kingdom-wall');
                const area = wall?.closest<HTMLElement>('.kingdom-area');
                const road =
                  node.querySelector<SVGSVGElement>('.branch-road-lines');
                if (!wall || !area || !road) return false;
                const rect = node.getBoundingClientRect();
                return (
                  wall.viewBox.baseVal.width === area.offsetWidth &&
                  wall.viewBox.baseVal.height === area.offsetHeight &&
                  Math.abs(road.viewBox.baseVal.width - rect.width) < 1 &&
                  Math.abs(road.viewBox.baseVal.height - rect.height) < 1
                );
              }),
            )
            .toBe(true);
          const root = page.locator('html');
          if (mode === 'world') {
            expect(
              await root.evaluate((node) =>
                parseFloat(getComputedStyle(node).backgroundSize),
              ),
            ).toBeCloseTo(1260 * scale, 1);
          } else {
            await expect(root).toHaveCSS('background-image', 'none');
          }
          // 터치 영역도 사용자 배율을 그대로 따릅니다(60%에서 44px → 약 26.4px).
          const scaledTargets = await boxes(targets);
          expect(scaledTargets).toHaveLength(baseTargets.length);
          for (const [index, box] of scaledTargets.entries()) {
            const base = baseTargets[index];
            expect(
              Math.abs(box.width - (base.width * value) / 100),
            ).toBeLessThanOrEqual(1.5);
            expect(
              Math.abs(box.height - (base.height * value) / 100),
            ).toBeLessThanOrEqual(1.5);
          }
          const bounds = await relativeKingdomBoxes(flow);
          expectMasonryOrder(bounds);
          expect(overlappingPairs(bounds)).toEqual([]);
        }
        await setExtreme(150);
        const largerRows = await rows();
        await reset.click();
        await expect(reset).toHaveText('100%');
        await setExtreme(60);
        expect(await rows()).toBeLessThan(largerRows);
        await reset.click();
        await expect(reset).toHaveText('100%');
        expect(new URL(page.url()).searchParams.has('zoom')).toBe(false);
        await afterKingdomLayout(page);
        expect(await rows()).toBe(baseRows);
        expect(await relativeKingdomBoxes(flow)).toEqual(originalLayout);
        expect(await boxes(controls)).toEqual(chrome);
        expect(await order()).toEqual(originalOrder);
        expect(github.calls).toHaveLength(calls);
      });

      if (!touch) return;
      test('핀치는 종료 때만 확정하고 취소 뒤 한 손가락을 다시 쓴다', async ({
        page,
        browserName,
      }) => {
        test.skip(browserName !== 'chromium', 'CDP 터치 입력을 사용합니다.');
        const github = await mockGitHub(page);
        const params = new URLSearchParams({ repo: alpha, mode });
        for (let i = 0; i < 36; i++) params.append('repo', `~sample/room-${i}`);
        await page.goto(`/?${params}`);
        await settled(page);
        const map = page.locator('.map-viewport');
        const palace = map.locator('.kingdom').first();
        const flow = map.locator('.kingdoms');
        await expect(map.locator('.heritage-slot').first()).toBeVisible();
        const calls = github.calls.length;
        const reset = page.locator('.map-zoom').getByRole('button');
        const session = await page.context().newCDPSession(page);
        const dispatch = (
          type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
          touchPoints: { x: number; y: number; id: number }[] = [],
        ) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
        // Make two unequal sleeping kingdoms fit up to roughly 120% zoom.
        await flow.evaluate((node) => {
          if (!(node instanceof HTMLElement) || !node.parentElement) return;
          const mapStyle = getComputedStyle(node.parentElement);
          const scale = parseFloat(mapStyle.zoom);
          const padding =
            parseFloat(mapStyle.paddingLeft) +
            parseFloat(mapStyle.paddingRight);
          const width = node.getBoundingClientRect().width / scale;
          const pairWidth =
            (width + padding) / 1.2 -
            padding -
            parseFloat(getComputedStyle(node).columnGap);
          Array.from(node.children).forEach((region, index) => {
            if (region instanceof HTMLElement)
              region.style.width = index
                ? `${pairWidth * (index % 2 ? 0.56 : 0.44)}px`
                : '100%';
          });
        });
        await afterKingdomLayout(page);
        await flow.evaluate((node) => {
          if (!(node instanceof HTMLElement)) return;
          const probe = node.children[1];
          const rect = probe.getBoundingClientRect.bind(probe);
          let reads = 0;
          let writes = 0;
          probe.getBoundingClientRect = () => {
            node.dataset.pinchReads = String(++reads);
            return rect();
          };
          node.addEventListener('kingdom-layout-change', () => {
            node.dataset.pinchWrites = String(++writes);
          });
        });
        const packing = () =>
          flow.evaluate((node) => ({
            rows: Array.from(node.children).map((child) =>
              child instanceof HTMLElement
                ? child.style.getPropertyValue('--kingdom-top')
                : '',
            ),
            reads: Number(node.getAttribute('data-pinch-reads') ?? 0),
            writes: Number(node.getAttribute('data-pinch-writes') ?? 0),
          }));
        const box = (await palace.boundingBox())!;
        const center = Math.round(box.x + box.width / 2);
        const baseline = Math.round(box.y + box.height / 2);
        const pair = (radius: number) => [
          { x: center - radius, y: baseline, id: 0 },
          { x: center + radius, y: baseline, id: 1 },
        ];
        const address = page.url();
        const first = flow.locator(':scope > .kingdom-region').first();
        const originalBox = (await first.boundingBox())!;
        const fraction = (baseline - originalBox.y) / originalBox.height;
        const anchorError = async () => {
          const region = (await first.boundingBox())!;
          return Math.abs(region.y + fraction * region.height - baseline);
        };
        const original = await packing();
        await dispatch('touchStart', pair(35));
        const started = await packing();
        await dispatch('touchMove', pair(39));
        await dispatch('touchMove', pair(40));
        await afterKingdomLayout(page);
        expect(await packing()).toEqual(started);

        await dispatch('touchMove', pair(44));
        await expect
          .poll(async () => (await packing()).writes)
          .toBe(started.writes + 1);
        const expanded = await packing();
        expect(expanded.rows[1]).not.toBe(expanded.rows[2]);
        expect(expanded.reads - started.reads).toBe(1);
        expect(await anchorError()).toBeLessThanOrEqual(2);
        await expect(map).toHaveAttribute('data-map-zoom', '100');
        expect(page.url()).toBe(address);

        for (const radius of [42, 43, 42]) {
          await dispatch('touchMove', pair(radius));
          await afterKingdomLayout(page);
        }
        expect(await packing()).toEqual(expanded);
        await dispatch('touchMove', pair(41));
        await expect
          .poll(async () => (await packing()).writes)
          .toBe(expanded.writes + 1);
        const contracted = await packing();
        expect(contracted.rows[1]).toBe(contracted.rows[2]);
        expect(await anchorError()).toBeLessThanOrEqual(2);
        await dispatch('touchCancel');
        await expect(map).not.toHaveAttribute('data-pinching', '');
        expect((await packing()).rows).toEqual(original.rows);
        async function preview() {
          await dispatch('touchStart', pair(35));
          await dispatch('touchMove', pair(48));
          await expect(map).toHaveAttribute('data-pinching', '');
          await expect(flow).not.toHaveCSS('transform', 'none');
          await expect(reset).toHaveText('100%');
          expect(page.url()).toBe(address);
        }
        await preview();
        await dispatch('touchCancel');
        await expect(map).not.toHaveAttribute('data-pinching', '');
        await expect(flow).toHaveCSS('transform', 'none');
        expect(page.url()).toBe(address);

        await preview();
        await dispatch('touchStart', [
          ...pair(48),
          { x: center, y: baseline + 40, id: 2 },
        ]);
        await expect(map).not.toHaveAttribute('data-pinching', '');
        await dispatch('touchEnd');
        expect(page.url()).toBe(address);

        await preview();
        await page.evaluate(() => window.dispatchEvent(new Event('resize')));
        await expect(flow).toHaveCSS('transform', 'none');
        await dispatch('touchEnd');
        expect(page.url()).toBe(address);

        await preview();
        await page.evaluate(() =>
          window.dispatchEvent(new PopStateEvent('popstate')),
        );
        await expect(flow).toHaveCSS('transform', 'none');
        await dispatch('touchEnd');
        expect(page.url()).toBe(address);
        expect((await packing()).rows).toEqual(original.rows);

        await preview();
        await flow
          .locator(':scope > .kingdom-region')
          .last()
          .evaluate((region) => {
            if (region instanceof HTMLElement) region.style.minHeight = '400px';
          });
        await dispatch('touchEnd');
        await expect(reset).toHaveText('137%');
        await expect(page).toHaveURL(/zoom=137/);
        await expect(flow).toHaveCSS('transform', 'none');
        const finalRows = await relativeKingdomBoxes(flow);
        expectMasonryOrder(finalRows);
        expect(overlappingPairs(finalRows)).toEqual([]);
        expect(finalRows.at(-1)!.height).toBeGreaterThan(300);
        expect((await flow.boundingBox())!.height).toBeCloseTo(
          finalRows.at(-1)!.y + finalRows.at(-1)!.height,
          0,
        );
        expect(await anchorError()).toBeLessThanOrEqual(2);
        await expect(page.getByRole('dialog')).toHaveCount(0);
        expect(github.calls).toHaveLength(calls);

        await page.evaluate(() =>
          window.scrollTo({ top: 0, behavior: 'instant' }),
        );
        await dispatch('touchStart', [{ x: center, y: 475, id: 0 }]);
        await dispatch('touchMove', [{ x: center, y: 425, id: 0 }]);
        await dispatch('touchMove', [{ x: center, y: 300, id: 0 }]);
        await dispatch('touchEnd');
        await expect
          .poll(() => page.evaluate(() => window.scrollY))
          .toBeGreaterThan(0);
        await palace.tap();
        await expect(page.getByRole('dialog')).toBeVisible();
      });
    });
  }
}

for (const width of [1280, 390]) {
  for (const mode of ['world', 'simple'] as const) {
    test(`${mode} ${width}px: 이슈와 PR의 홀수 파티는 첫 줄에 한 명을 배치한다`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      const leaderless = layoutParty.slice(1);
      const parties = [
        ...[0, 1, 2, 3, 4].map((count) => layoutParty.slice(0, count)),
        // 실제 보고서에는 없는 다섯 번째 역할을 합성 응답에만 넣습니다.
        [layoutParty[0], { role: 'planner', providers: [] }, ...leaderless],
        leaderless,
      ];
      // 명시적으로 확인된 역할은 갱신에서 누락돼도 유지됩니다.
      // 인원 감소는 이전 형식에서 명시적 역할 목록으로 전환해 확인합니다.
      const legacyIndex = 4;
      const legacyAdventurers: Quest['adventurers'] = [
        { agent: 'codex', roles: ['develop', 'review'] },
      ];
      const partyFields = (members: (typeof parties)[number], index: number) =>
        index === legacyIndex
          ? { partyRoles: undefined, adventurers: legacyAdventurers }
          : { partyRoles: [...members].reverse() };
      const quests = parties.map((members, index) => ({
        number: 20 + index,
        title: `파티 배치 이슈 ${index}`,
        url: `https://github.com/${alpha}/issues/${20 + index}`,
        state: 'open',
        stage: 'idle',
        ...partyFields(members, index),
        issueLeader: index === legacyIndex ? 'resting' : undefined,
        issueCIStatus: index === legacyIndex ? 'finished' : undefined,
        pulls: [],
        runs: [],
      }));
      const forges = parties.map((members, index) => ({
        number: 30 + index,
        title: `파티 배치 PR ${index}`,
        url: `https://github.com/${alpha}/pull/${30 + index}`,
        stage: 'idle',
        draft: false,
        ...partyFields(members, index),
        automationParticipated: index === legacyIndex,
        ciParticipated: index === legacyIndex,
        issues: [20 + index],
        runs: [],
      }));
      await mockGitHub(page);
      await page.route('**/api/github?**', async (route) => {
        const params = new URL(route.request().url()).searchParams;
        if (
          params.get('repo') !== alpha ||
          ['owner', 'heritage', 'summary', 'activity', 'repository'].some(
            (key) => params.has(key),
          )
        ) {
          return route.fallback();
        }
        await route.fulfill({ json: { ...alphaReport, quests, forges } });
      });
      const regions = page.locator('.kingdom-region');
      const kingdom = page.getByRole('region', { name: 'alpha', exact: true });
      const issue = (index: number) =>
        kingdom.locator(`[data-road-issue="${20 + index}"]`);
      const facility = (index: number) =>
        kingdom.locator(`[data-road-pr="${30 + index}"] .facility-marker`);
      const expectNoOverlap = async () => {
        await expect(regions).toHaveCount(2);
        await afterKingdomLayout(page);
        expect(overlappingPairs(await boxes(regions))).toEqual([]);
        expect(
          overlappingPairs(
            await boxes(kingdom.locator('.facility-marker, .monster-marker')),
          ),
        ).toEqual([]);
      };
      for (const zoom of [100, 90, 110]) {
        const params = new URLSearchParams({
          repo: alpha,
          mode,
          zoom: String(zoom),
        });
        params.append('repo', noPlaza);
        await page.goto(`/?${params}`);
        await settled(page);
        await expect(page.locator('[data-display-mode]')).toHaveAttribute(
          'data-display-mode',
          mode,
        );
        await expect(page.locator('.map-viewport')).toHaveAttribute(
          'data-map-zoom',
          String(zoom),
        );
        for (const marker of [issue, facility]) {
          for (const [index, members] of parties.entries()) {
            await expectMarkerParty(
              marker(index),
              members.map(({ role }) => role),
            );
          }
          const [two] = await boxes(marker(2));
          const [four] = await boxes(marker(4));
          expect(four.width).toBeCloseTo(two.width, 0);
          for (let index = 3; index < parties.length; index++) {
            const [many] = await boxes(marker(index));
            expect(many.width).toBeLessThanOrEqual(two.width + 0.5);
            expect(many.height).toBeGreaterThan(two.height);
          }
        }
        await expectNoOverlap();
      }

      for (const markers of [quests, forges]) {
        markers[2].partyRoles = [...parties[3]].reverse();
        markers[legacyIndex].partyRoles = [...leaderless].reverse();
      }
      const refresh = page.locator('.refresh-button');
      if (!(await refresh.isVisible()))
        await page.locator('.header-bookmark').click();
      await refresh.click();
      await settled(page);
      for (const marker of [issue, facility]) {
        await expectMarkerParty(marker(2), layoutRoles.slice(0, 3));
        await expectMarkerParty(marker(legacyIndex), layoutRoles.slice(1));
      }
      await expectNoOverlap();
    });
  }
}

// 왕국 하나만 두어 줄바꿈·메이슨리 재배치 없이 개별 요소의 크기 변화만 봅니다.
const zoomedParts = {
  palace: '.kingdom',
  heritage: '.heritage-slot',
  heritageArt: '.heritage-building',
  facility: '.facility-marker',
  monster: '.monster-marker',
  expedition: '.expedition',
  road: '.branch-road-node[data-road-role="road"]',
  plaza: '.branch-road-node[data-road-role="plaza"]',
  wall: '.kingdom-wall',
} as const;

for (const width of [1280, 390, 320]) {
  for (const mode of ['world', 'simple'] as const) {
    const touch = width < 640;
    test.describe(`지도 배율 비례 · ${width}px · ${mode}`, () => {
      test.use({
        viewport: { width, height: 800 },
        hasTouch: touch,
        reducedMotion: 'reduce',
      });

      test('왕국 내부의 크기·간격·터치 영역이 사용자 배율에 비례한다', async ({
        page,
      }, testInfo) => {
        const github = await mockGitHub(page);
        const map = page.locator('.map-viewport');
        const area = map.locator('.kingdom-region').first();
        const chrome = page.locator(
          '.world-heading, .world-footer, .header-bookmark, .world-controls > button:visible, .map-zoom',
        );
        // 왕국 구역의 왼쪽 위를 원점으로 한 화면 좌표입니다.
        const measure = async () => {
          const [origin] = await boxes(area);
          const parts: Record<string, Box[]> = {};
          for (const [name, selector] of Object.entries(zoomedParts)) {
            parts[name] = (await boxes(area.locator(selector))).map((box) => ({
              ...box,
              x: box.x - origin.x,
              y: box.y - origin.y,
            }));
          }
          return { area: origin, parts };
        };
        const open = async (zoom: number) => {
          const params = new URLSearchParams({ repo: alpha, mode });
          if (zoom !== 100) params.set('zoom', String(zoom));
          await page.goto(`/?${params}`);
          await settled(page);
          await expect(map).toHaveAttribute('data-map-zoom', String(zoom));
          await expect(area.locator('.heritage-slot').first()).toBeVisible();
          await expect(
            area.locator('.branch-road-lines path').first(),
          ).toBeAttached();
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
          await afterKingdomLayout(page);
        };

        const hitAreas = (parts: Record<string, Box[]>) => [
          ...parts.heritage,
          ...parts.facility,
          ...parts.road,
        ];
        await open(100);
        const base = await measure();
        const baseChrome = await boxes(chrome);
        const calls = github.calls.length;
        for (const [name, items] of Object.entries(base.parts))
          expect(items.length, name).toBeGreaterThan(0);
        if (touch) {
          // 기본 배율에서는 기기별 기본 축척과 무관하게 44px 터치 영역을 지킵니다.
          for (const name of ['heritage', 'facility', 'road', 'expedition'])
            for (const box of base.parts[name]) {
              expect(Math.round(box.width), name).toBeGreaterThanOrEqual(
                touchTarget,
              );
              expect(Math.round(box.height), name).toBeGreaterThanOrEqual(
                touchTarget,
              );
            }
        }

        const report: Record<string, unknown> = {};
        for (const zoom of [60, 80, 150]) {
          await open(zoom);
          const ratio = zoom / 100;
          const scaled = await measure();
          // 브라우저 zoom은 상자를 기기 픽셀에 맞추므로 크기에는 1px 남짓의
          // 오차를 둡니다. 번호 글자의 줄 높이도 글꼴 픽셀 맞춤으로 줄마다 1px쯤
          // 달라지므로, 여러 줄이 쌓이는 위치와 전체 크기에는 1%를 더 허용합니다.
          const near = (
            actual: number,
            expected: number,
            label: string,
            stacked = false,
          ) =>
            expect(
              Math.abs(actual - expected),
              `${zoom}% ${label}: ${actual} ≠ ${expected}`,
            ).toBeLessThanOrEqual(1.5 + (stacked ? expected * 0.01 : 0));
          near(scaled.area.width, base.area.width * ratio, 'area width', true);
          near(
            scaled.area.height,
            base.area.height * ratio,
            'area height',
            true,
          );
          for (const [name, items] of Object.entries(base.parts)) {
            const now = scaled.parts[name];
            expect(now, name).toHaveLength(items.length);
            // 성벽은 왕국 전체를 감싸므로 쌓인 줄 높이의 오차를 함께 받습니다.
            const stacked = name === 'wall';
            for (const [index, box] of items.entries()) {
              const label = `${name}[${index}]`;
              near(
                now[index].width,
                box.width * ratio,
                `${label} width`,
                stacked,
              );
              near(
                now[index].height,
                box.height * ratio,
                `${label} height`,
                stacked,
              );
              near(now[index].x, box.x * ratio, `${label} x`, true);
              near(now[index].y, box.y * ratio, `${label} y`, true);
            }
          }
          // 배율을 바꿔도 터치 영역이 새로 겹치지 않습니다.
          expect(overlappingPairs(hitAreas(scaled.parts))).toEqual(
            overlappingPairs(hitAreas(base.parts)),
          );
          // 지도 밖의 도구·범례·배율 조절은 크기와 위치가 그대로입니다.
          expect(await boxes(chrome)).toEqual(baseChrome);
          report[zoom] = {
            heritage: scaled.parts.heritage[0],
            facility: scaled.parts.facility[0],
          };
        }
        if (touch) {
          // 줌 아웃하면 터치 영역도 함께 줄고(60%에서 44px → 약 26.4px),
          // 작아진 대상도 그대로 눌립니다.
          const [baseRoad] = base.parts.road;
          expect(Math.round(baseRoad.height)).toBe(touchTarget);
          await open(60);
          const [road] = await boxes(area.locator(zoomedParts.road));
          expect(road.height).toBeCloseTo(touchTarget * 0.6, 0);
          await area.getByRole('button', { name: /PR #11/ }).tap();
        } else {
          await open(60);
          await area.getByRole('button', { name: /PR #11/ }).click();
        }
        await expect(page.getByRole('dialog')).toBeVisible();
        await page.keyboard.press('Escape');
        await page.keyboard.press('Tab');
        await testInfo.attach('proportional-zoom', {
          body: JSON.stringify({ width, mode, base: base.parts, report }),
          contentType: 'application/json',
        });
        // 배율과 무관하게 방문마다 같은 수의 조회만 일어납니다(100% 한 번,
        // 60·80·150%, 다시 60%).
        expect(github.calls).toHaveLength(calls * 5);
      });
    });
  }
}
