import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  GRASS,
  PATCHES,
  grass,
  patches,
  wraps,
} from '../assets/terrain/meadow-tiles.ts';

const committed = (name: string) =>
  readFileSync(new URL(`../assets/terrain/${name}`, import.meta.url), 'utf8');

test('the committed meadow tiles are the fixed-seed generator output', () => {
  assert.equal(grass(), grass());
  assert.equal(patches(), patches());
  assert.equal(committed('meadow-grass.svg'), grass());
  assert.equal(committed('meadow-patches.svg'), patches());
});

type Shape = { x: number; y: number; look: string; box: number[] };

// Shapes are read back from the SVG text, independently of the generator's
// own edge handling. `box` is relative to the shape's position.
function tufts(svg: string): Shape[] {
  return [...svg.matchAll(/<path d="([^"]+)" stroke="(#\w+)"/g)].map(
    ([, d, color]) => {
      const blades = [...d.matchAll(/M(\S+) (\S+)l(\S+) (\S+)/g)].map((blade) =>
        blade.slice(1).map(Number),
      );
      const [x, y] = blades[0];
      const xs = blades.flatMap(([bx, , dx]) => [bx - x, bx + dx - x]);
      const ys = blades.flatMap(([, , , dy]) => [0, dy]);
      const look = blades
        .map(([bx, , dx, dy]) => `${(bx - x).toFixed(1)} ${dx} ${dy}`)
        .join('|');
      return {
        x,
        y,
        look: `${look} ${color}`,
        box: [
          Math.min(...xs),
          Math.min(...ys),
          Math.max(...xs),
          Math.max(...ys),
        ],
      };
    },
  );
}

function blobs(svg: string): Shape[] {
  return [
    ...svg.matchAll(/translate\((\S+) (\S+)\)" d="([^"]+)" fill="(#\w+)"/g),
  ].map(([, x, y, d, color]) => {
    const numbers = [...d.matchAll(/-?\d+/g)].map(Number);
    const xs = numbers.filter((_, index) => index % 2 === 0);
    const ys = numbers.filter((_, index) => index % 2 === 1);
    return {
      x: Number(x),
      y: Number(y),
      look: `${d} ${color}`,
      box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    };
  });
}

test('meadow tiles keep the earlier density and join across their edges', () => {
  for (const [shapes, svg, tile, margin] of [
    [tufts(grass()), grass(), GRASS, 0.3],
    [blobs(patches()), patches(), PATCHES, 1.5],
  ] as const) {
    assert.match(
      svg,
      new RegExp(`width="${tile.width}" height="${tile.height}"`),
    );
    const fold = (value: number, size: number) =>
      (((Math.round(value * 10) / 10) % size) + size) % size;
    const unique = new Set(
      shapes.map(
        ({ x, y }) => `${fold(x, tile.width)} ${fold(y, tile.height)}`,
      ),
    );
    assert.equal(unique.size, tile.count);
    // The layout is not a grid: shapes rarely share a column.
    const columns = new Set(shapes.map(({ x }) => Math.round(x)));
    assert.ok(columns.size > tile.count * 0.8);

    // Every shape reaching past an edge is drawn again, with the same look, one
    // tile away on the opposite side - and diagonally when it crosses a corner.
    const drawn = new Set(
      shapes.map(({ x, y, look }) => `${x.toFixed(1)} ${y.toFixed(1)} ${look}`),
    );
    const crossings = { horizontal: 0, vertical: 0, corner: 0 };
    for (const { x, y, look, box } of shapes) {
      const shift = (low: number, high: number, size: number) => [
        ...(low < -margin ? [size] : []),
        ...(high > size + margin ? [-size] : []),
      ];
      const dxs = shift(x + box[0], x + box[2], tile.width);
      const dys = shift(y + box[1], y + box[3], tile.height);
      const copies = [
        ...dxs.map((dx) => [dx, 0]),
        ...dys.map((dy) => [0, dy]),
        ...dxs.flatMap((dx) => dys.map((dy) => [dx, dy])),
      ];
      for (const [dx, dy] of copies) {
        assert.ok(
          drawn.has(`${(x + dx).toFixed(1)} ${(y + dy).toFixed(1)} ${look}`),
          `copy of the shape at ${x} ${y} is missing at offset ${dx} ${dy}`,
        );
      }
      if (dxs.length && dys.length) crossings.corner += 1;
      else if (dxs.length) crossings.horizontal += 1;
      else if (dys.length) crossings.vertical += 1;
    }
    // The fixed seed puts few tufts on an edge and no shape on a corner; the
    // corner copies are covered by the test of `wraps` below.
    const total = crossings.horizontal + crossings.vertical + crossings.corner;
    assert.ok(total > 0, 'a shape crosses an edge');
    if (tile === PATCHES) {
      assert.ok(crossings.horizontal > 0, 'a patch crosses a side edge');
      assert.ok(crossings.vertical > 0, 'a patch crosses the top or bottom');
    }
  }
});

test('a shape is repeated on the opposite side of each edge it crosses', () => {
  const offsets = (box: [number, number, number, number]) =>
    wraps(box, 100, 80)
      .map(([dx, dy]) => `${dx} ${dy}`)
      .sort();
  assert.deepEqual(offsets([10, 10, 20, 20]), ['0 0']);
  assert.deepEqual(offsets([-1, 10, 20, 20]), ['0 0', '100 0']);
  assert.deepEqual(offsets([90, 10, 101, 20]), ['-100 0', '0 0']);
  assert.deepEqual(offsets([10, -1, 20, 20]), ['0 0', '0 80']);
  assert.deepEqual(offsets([10, 70, 20, 81]), ['0 -80', '0 0']);
  // A corner needs both side copies and the diagonal one.
  assert.deepEqual(offsets([-1, -1, 20, 20]), [
    '0 0',
    '0 80',
    '100 0',
    '100 80',
  ]);
  assert.deepEqual(offsets([90, 70, 101, 81]), [
    '-100 -80',
    '-100 0',
    '0 -80',
    '0 0',
  ]);
});
