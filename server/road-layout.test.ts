import assert from 'node:assert/strict';
import { test } from 'node:test';
import { measureRoadLayout } from '../src/road-layout.ts';
import { branchCenters, buildBranchRoads } from './branch-roads.ts';

function marker(
  x: number,
  y: number,
  dataset: Record<string, string> = {},
  width = 10,
  height = 10,
) {
  return {
    dataset,
    getBoundingClientRect: () => ({ x, y, width, height }),
    querySelector: () => null,
  };
}

for (const defaultBranch of ['main', 'develop']) {
  test(`keeps PR and guide roads connected with ${defaultBranch} as default`, () => {
    const inventory = {
      defaultBranch,
      names: ['main', 'feature', 'unrelated'],
      partial: false,
    };
    const centers = branchCenters(inventory);
    const roads = buildBranchRoads(inventory, [
      { number: 7, head: 'feature', base: defaultBranch, merged: false },
    ]);
    const palaceRoad = roads.find(({ role }) => role === 'palace');
    const visible = roads.filter(({ role }) => role !== 'palace');
    const palaceMarker = marker(45, 10);
    const plazaArt = centers.plaza ? marker(45, 35) : null;
    const area = {
      getBoundingClientRect: () => ({ x: 0, y: 0, width: 100, height: 200 }),
      querySelector: (selector: string) => {
        if (selector === '[data-road-palace]') return palaceMarker;
        if (selector === '[data-road-role="plaza"] img') return plazaArt;
        return null;
      },
      querySelectorAll: (selector: string) => {
        if (selector === '[data-road-node]')
          return [
            marker(15, 65, { roadNode: 'feature' }),
            marker(75, 65, { roadNode: 'unrelated' }),
          ];
        if (selector === '[data-road-pr]')
          return [marker(15, 95, { roadPr: '7' })];
        return [];
      },
    } as unknown as HTMLElement;
    const { paths } = measureRoadLayout(area, {
      ...centers,
      palaceRoad,
      visible,
      roads,
    });
    const origin = centers.plaza ? 'M50 40 ' : 'M50 20 ';
    const branchPath = paths.find(({ key }) => key === 'feature');
    const guidePath = paths.find(({ key }) => key === 'unrelated');
    assert.ok(branchPath);
    assert.ok(branchPath.d.startsWith(origin));
    assert.equal(branchPath.guide, undefined);
    assert.ok(guidePath);
    assert.ok(guidePath.d.startsWith(origin));
    assert.equal(guidePath.guide, true);
    assert.equal(
      roads.find(({ name }) => name === 'unrelated')?.parent,
      undefined,
    );
    const facilityPath = paths.find(({ pull }) => pull === 7);
    assert.equal(facilityPath?.from, 'feature');
    assert.equal(facilityPath?.d, 'M20 75 C20 85 20 85 20 95');

    const compactArea = {
      ...area,
      querySelectorAll: (selector: string) =>
        selector === '[data-road-pr]'
          ? [marker(15, 79, { roadPr: '7' })]
          : area.querySelectorAll(selector),
    } as unknown as HTMLElement;
    const compact = measureRoadLayout(compactArea, {
      ...centers,
      palaceRoad,
      visible,
      roads,
    });
    assert.equal(
      compact.paths.find(({ key }) => key === 'feature')?.d,
      branchPath.d,
    );
    assert.equal(
      compact.paths.find(({ pull }) => pull === 7)?.d,
      'M20 75 C20 77 20 77 20 79',
    );
  });
}

for (const [label, reversed, third] of [
  ['ordered', false, false],
  ['reversed', true, false],
  ['three-way', false, true],
] as const) {
  test(`routes a ${label} plaza fan between the original markers`, () => {
    const inventory = {
      defaultBranch: 'develop',
      names: ['main', 'develop', 'z-topic', 'a-topic', 'third'],
      partial: false,
    };
    const roads = buildBranchRoads(
      inventory,
      ['z-topic', 'a-topic', ...(third ? ['third'] : [])].map((head, i) => ({
        number: 128 + i,
        base: 'develop',
        head,
        merged: false,
      })),
    );
    const [left, right] = reversed ? [90, 70] : [70, 90];
    const area = {
      getBoundingClientRect: () => ({ x: 0, y: 0, width: 140, height: 200 }),
      querySelector: (selector: string) =>
        selector === '[data-road-role="plaza"] img' ? marker(25, 35) : null,
      querySelectorAll: (selector: string) => {
        if (selector === '[data-road-node]') {
          return [
            marker(15, 65, { roadNode: 'z-topic' }),
            marker(35, 65, { roadNode: 'a-topic' }),
            ...(third ? [marker(45, 65, { roadNode: 'third' })] : []),
          ];
        }
        if (selector === '[data-road-pr]') {
          return [
            marker(left - 5, 95, { roadPr: '128' }, 10, 50),
            marker(right - 5, 130, { roadPr: '129' }, 10, 50),
            ...(third ? [marker(105, 113, { roadPr: '130' }, 10, 50)] : []),
          ];
        }
        return [];
      },
    } as unknown as HTMLElement;
    const { paths, crossings } = measureRoadLayout(area, {
      ...branchCenters(inventory),
      visible: roads,
      roads,
    });
    const byKey = new Map(paths.map((path) => [path.key, path]));
    assert.equal(byKey.get('z-topic')?.guide, undefined);
    assert.equal(byKey.get('z-topic')?.d, 'M30 40 C30 52.5 20 52.5 20 65');
    assert.equal(byKey.get('a-topic')?.d, 'M30 40 C30 52.5 40 52.5 40 65');
    assert.equal(byKey.get('pr-128')?.from, 'z-topic');
    assert.equal(byKey.get('pr-129')?.from, 'a-topic');
    assert.equal(byKey.get('pr-128')?.d, `M20 75 C20 85 ${left} 85 ${left} 95`);
    assert.equal(
      byKey.get('pr-129')?.d,
      `M40 75 C40 85 ${right} 85 ${right} 95 V130`,
    );
    if (third) {
      assert.equal(byKey.get('pr-130')?.from, 'third');
      assert.equal(byKey.get('pr-130')?.d, 'M50 75 C50 85 110 85 110 95 V113');
    }
    if (reversed) {
      assert.equal(crossings.length, 1);
      assert.deepEqual(
        new Set(crossings[0].keys),
        new Set(['pr-128', 'pr-129']),
      );
      assert.equal(crossings[0].x, 55);
      assert.ok(Math.abs(crossings[0].y - 85) < 0.001);
    } else {
      assert.deepEqual(crossings, []);
    }
  });
}
