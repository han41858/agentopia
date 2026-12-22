// Generates the two meadow background tiles. The output is committed, so the
// app never draws random terrain at runtime. Regenerate both files with:
//   node --experimental-strip-types assets/terrain/meadow-tiles.ts
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SEED = 'agentopia';

type Random = () => number;
type Point = [number, number];

// Each layer derives its own stream, so changing one layer leaves the other as is.
function random(layer: string): Random {
  let state = 2166136261;
  for (const char of `${SEED}:${layer}`) {
    state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  }
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

const between = (next: Random, low: number, high: number) =>
  low + (high - low) * next();

const fixed = (value: number, digits: number) => {
  const text = value.toFixed(digits);
  const short = text.includes('.') ? text.replace(/\.?0+$/, '') : text;
  return short === '-0' ? '0' : short;
};

// Best-candidate sampling on a torus: every new point is the candidate farthest
// from the points placed so far, measured across the tile edges. More
// candidates spread the points more evenly; neither setting forms a grid.
function scatter(
  next: Random,
  count: number,
  width: number,
  height: number,
  candidates: number,
) {
  const points: Point[] = [];
  while (points.length < count) {
    let best: Point = [0, 0];
    let bestDistance = -1;
    for (let index = 0; index < candidates; index += 1) {
      const candidate: Point = [next() * width, next() * height];
      let nearest = Infinity;
      for (const [x, y] of points) {
        const dx = Math.abs(candidate[0] - x);
        const dy = Math.abs(candidate[1] - y);
        nearest = Math.min(
          nearest,
          Math.hypot(Math.min(dx, width - dx), Math.min(dy, height - dy)),
        );
      }
      if (nearest > bestDistance) {
        best = candidate;
        bestDistance = nearest;
      }
    }
    points.push(best);
  }
  return points;
}

// Offsets that repeat a shape on the opposite side of every edge it crosses.
export function wraps(
  [left, top, right, bottom]: [number, number, number, number],
  width: number,
  height: number,
) {
  const across = (low: number, high: number, size: number) => [
    0,
    ...(low < 0 ? [size] : []),
    ...(high > size ? [-size] : []),
  ];
  return across(left, right, width).flatMap((dx) =>
    across(top, bottom, height).map((dy): Point => [dx, dy]),
  );
}

const svg = (width: number, height: number, body: string[]) =>
  [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    ...body,
    '</svg>',
    '',
  ].join('\n');

export const GRASS = { width: 1260, height: 1080, count: 72 };
export const PATCHES = { width: 1560, height: 1320, count: 72 };

// A tuft is three short blades fanning out from one base line.
export function grass() {
  const { width, height, count } = GRASS;
  const next = random('grass');
  const colors = ['#608a5d', '#476f4e'];
  const blades: [number, number, number][] = [
    [0, -2.4, -5.5],
    [1.3, 0.3, -7.7],
    [2.8, 2.6, -5],
  ];
  const paths = scatter(next, count, width, height, 8).flatMap(([x, y]) => {
    const size = between(next, 0.72, 1);
    const lean = between(next, -0.16, 0.16);
    const color = colors[Math.floor(next() * colors.length)];
    const strokes = blades.map(([offset, dx, dy]) => {
      const length = size * between(next, 0.88, 1.1);
      const angle = lean + between(next, -0.07, 0.07);
      return [
        offset * size,
        length * (dx * Math.cos(angle) - dy * Math.sin(angle)),
        length * (dx * Math.sin(angle) + dy * Math.cos(angle)),
      ];
    });
    const xs = strokes.flatMap(([offset, dx]) => [x + offset, x + offset + dx]);
    const top = y + Math.min(...strokes.map(([, , dy]) => dy));
    // Half the stroke width keeps a round cap from being cut at an edge.
    const box: [number, number, number, number] = [
      Math.min(...xs) - 0.6,
      top - 0.6,
      Math.max(...xs) + 0.6,
      y + 0.6,
    ];
    return wraps(box, width, height).map(([wrapX, wrapY]) => {
      const d = strokes
        .map(
          ([offset, dx, dy]) =>
            `M${fixed(x + wrapX + offset, 1)} ${fixed(y + wrapY, 1)}l${fixed(dx, 1)} ${fixed(dy, 1)}`,
        )
        .join('');
      return `    <path d="${d}" stroke="${color}"/>`;
    });
  });
  return svg(width, height, [
    '  <g fill="none" stroke-width="1.2" stroke-linecap="round">',
    ...paths,
    '  </g>',
  ]);
}

// A patch is a wide, soft blob: a closed curve through the midpoints of nine
// uneven points around an ellipse.
export function patches() {
  const { width, height, count } = PATCHES;
  const next = random('patches');
  const colors = ['#1a3523', '#2d5037', '#3a5e40'];
  const corners = 9;
  const paths = scatter(next, count, width, height, 3).flatMap(([x, y]) => {
    const radiusX = between(next, 44, 76);
    const radiusY = radiusX * between(next, 0.5, 0.78);
    const turn = between(next, 0, Math.PI * 2);
    const color = colors[Math.floor(next() * colors.length)];
    const outline = Array.from({ length: corners }, (_, index): Point => {
      const angle =
        turn + ((index + between(next, -0.22, 0.22)) / corners) * Math.PI * 2;
      const reach = between(next, 0.8, 1.2);
      return [
        Math.cos(angle) * radiusX * reach,
        Math.sin(angle) * radiusY * reach,
      ];
    });
    const middle = (index: number): Point => {
      const [ax, ay] = outline[index % corners];
      const [bx, by] = outline[(index + 1) % corners];
      return [(ax + bx) / 2, (ay + by) / 2];
    };
    const pair = ([px, py]: Point) => `${fixed(px, 0)} ${fixed(py, 0)}`;
    const d =
      `M${pair(middle(corners - 1))}` +
      outline
        .map((point, index) => `Q${pair(point)} ${pair(middle(index))}`)
        .join('') +
      'Z';
    const xs = outline.map(([px]) => x + px);
    const ys = outline.map(([, py]) => y + py);
    const box: [number, number, number, number] = [
      Math.min(...xs),
      Math.min(...ys),
      Math.max(...xs),
      Math.max(...ys),
    ];
    return wraps(box, width, height).map(
      ([wrapX, wrapY]) =>
        `    <path transform="translate(${fixed(x + wrapX, 0)} ${fixed(y + wrapY, 0)})" d="${d}" fill="${color}"/>`,
    );
  });
  return svg(width, height, ['  <g opacity=".13">', ...paths, '  </g>']);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = (name: string) => fileURLToPath(new URL(name, import.meta.url));
  writeFileSync(file('meadow-grass.svg'), grass());
  writeFileSync(file('meadow-patches.svg'), patches());
}
