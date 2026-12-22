import assert from 'node:assert/strict';
import { test } from 'node:test';
import { packKingdoms } from './kingdom-layout.ts';

const points = (boxes: ReturnType<typeof packKingdoms>) =>
  boxes.map(({ x, y }) => [x, y]);

test('높은 왕국 옆에서 낮은 왕국 밑을 쓰되 앞선 상단으로 돌아가지 않는다', () => {
  const sizes = [
    { width: 520, height: 600 },
    { width: 400, height: 130 },
    { width: 410, height: 330 },
    { width: 210, height: 180 },
  ];
  const boxes = packKingdoms(sizes, 1192, 18, 24);
  assert.deepEqual(points(boxes), [
    [0, 0],
    [538, 0],
    [538, 154],
    [966, 154],
  ]);
  assert.equal(Math.max(...boxes.map(({ y, height }) => y + height)), 600);

  const resized = sizes.map((size, index) =>
    index === 1 ? { ...size, height: 200 } : size,
  );
  const updated = packKingdoms(resized, 1192, 18, 24, boxes.slice(0, 1));
  assert.equal(updated[0], boxes[0]);
  assert.deepEqual(updated, packKingdoms(resized, 1192, 18, 24));
  assert.equal(updated[2].y, 224);
});

test('같은 상단에서 앞선 왕국보다 왼쪽에만 맞는 틈은 건너뛴다', () => {
  const sizes = [
    { width: 80, height: 40 },
    { width: 110, height: 200 },
    { width: 120, height: 60 },
    { width: 125, height: 80 },
    { width: 60, height: 40 },
  ];
  assert.deepEqual(points(packKingdoms(sizes, 340, 10, 10)), [
    [0, 0],
    [90, 0],
    [210, 0],
    [210, 70],
    [0, 160],
  ]);
});
