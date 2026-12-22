import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  GRASS,
  PATCHES,
  grass,
  patches,
} from '../assets/terrain/meadow-tiles.ts';

const committed = (name: string) =>
  readFileSync(new URL(`../assets/terrain/${name}`, import.meta.url), 'utf8');

const starts = (svg: string, pattern: RegExp) =>
  [...svg.matchAll(pattern)].map((match) => [
    Number(match[1]),
    Number(match[2]),
  ]);

test('the committed meadow tiles are the fixed-seed generator output', () => {
  assert.equal(grass(), grass());
  assert.equal(patches(), patches());
  assert.equal(committed('meadow-grass.svg'), grass());
  assert.equal(committed('meadow-patches.svg'), patches());
});

test('meadow tiles keep the earlier density and join across their edges', () => {
  for (const [svg, tile, pattern] of [
    [grass(), GRASS, /<path d="M(-?[\d.]+) (-?[\d.]+)l/g],
    [patches(), PATCHES, /translate\((-?[\d.]+) (-?[\d.]+)\)/g],
  ] as const) {
    assert.match(
      svg,
      new RegExp(`width="${tile.width}" height="${tile.height}"`),
    );
    const points = starts(svg, pattern);
    // Shapes crossing an edge repeat on the opposite side; fold them back.
    const fold = (value: number, size: number) =>
      (((Math.round(value * 10) / 10) % size) + size) % size;
    const unique = new Set(
      points.map(([x, y]) => `${fold(x, tile.width)} ${fold(y, tile.height)}`),
    );
    assert.equal(unique.size, tile.count);
    assert.ok(points.length > tile.count, 'some shapes wrap across an edge');
    // No two shapes share a row or a column spacing: the layout is not a grid.
    const columns = new Set(points.map(([x]) => Math.round(x)));
    assert.ok(columns.size > tile.count * 0.8);
  }
});
