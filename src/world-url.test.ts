import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  hasWorldConfiguration,
  readWorldConfiguration,
  sharedWorldUrl,
  worldUrl,
} from './world-url.ts';

test('월드 URL은 첫 저장소 순서를 유지하고 중복과 잘못된 값을 제외한다', () => {
  const params = new URLSearchParams(
    'repo=Org%2FB&repo=bad&repo=org%2Fb&repo=org%2Fa&mode=simple',
  );
  assert.equal(hasWorldConfiguration(params), true);
  assert.deepEqual(readWorldConfiguration(params), {
    slugs: ['org/b', 'org/a'],
    mode: 'simple',
  });
});

test('명시적 빈 구성은 기본 주소 및 잘못된 구성과 다르다', () => {
  const defaults = { slugs: ['han41858/agentopia'], mode: 'world' };
  assert.equal(hasWorldConfiguration(new URLSearchParams('other=1')), false);
  assert.equal(hasWorldConfiguration(new URLSearchParams('mode=simple')), true);
  assert.deepEqual(readWorldConfiguration(new URLSearchParams()), defaults);
  assert.deepEqual(
    readWorldConfiguration(new URLSearchParams('repo=bad&mode=bad')),
    defaults,
  );
  assert.deepEqual(readWorldConfiguration(new URLSearchParams('repo=')), {
    slugs: [],
    mode: 'world',
  });
});

test('월드 URL은 기존 경로·해시·다른 매개변수를 유지한다', () => {
  const url = new URL('https://example.test/map?other=a+b&repo=old%2Frepo#map');
  const next = worldUrl(url, { slugs: ['org/b', 'org/a'], mode: 'simple' });
  assert.equal(
    next.href,
    'https://example.test/map?other=a+b&repo=org%2Fb&repo=org%2Fa&mode=simple#map',
  );
  assert.equal(url.searchParams.get('repo'), 'old/repo');
  assert.deepEqual(
    worldUrl(next, { slugs: [], mode: 'world' }).searchParams.getAll('repo'),
    [''],
  );
});

test('공유 주소는 왕국 순서와 표시 모드만 담는다', () => {
  const url = new URL(
    'https://example.test/map?token=ghp_secret&other=1&repo=old%2Frepo#map',
  );
  const shared = sharedWorldUrl(url, {
    slugs: ['org/b', 'org/a'],
    mode: 'simple',
  });
  assert.equal(
    shared.href,
    'https://example.test/map?repo=org%2Fb&repo=org%2Fa&mode=simple',
  );
  assert.deepEqual(readWorldConfiguration(shared.searchParams), {
    slugs: ['org/b', 'org/a'],
    mode: 'simple',
  });
  assert.equal(
    sharedWorldUrl(url, { slugs: [], mode: 'world' }).href,
    'https://example.test/map?repo=&mode=world',
  );
  assert.equal(url.searchParams.get('repo'), 'old/repo');
});

test('공유 주소는 이중 슬래시 경로에서도 현재 출처를 유지한다', () => {
  const shared = sharedWorldUrl(
    new URL('https://app.example//other.example/map?token=secret#hash'),
    { slugs: ['owner/repo'], mode: 'world' },
  );
  assert.equal(shared.origin, 'https://app.example');
  assert.equal(
    shared.href,
    'https://app.example//other.example/map?repo=owner%2Frepo&mode=world',
  );
});

test('휴면 접두사를 제거한 식별자로 중복을 판정하고 첫 상태를 유지한다', () => {
  const state = readWorldConfiguration(
    new URLSearchParams(
      'repo=%7EOrg/B&repo=org/b&repo=org/a&repo=~org/a&repo=~~org/c&mode=simple',
    ),
  );
  assert.deepEqual(state, {
    slugs: ['org/b', 'org/a'],
    sleeping: ['org/b'],
    mode: 'simple',
  });
  const shared = sharedWorldUrl(new URL('https://example.test/'), state);
  assert.deepEqual(shared.searchParams.getAll('repo'), ['~org/b', 'org/a']);
  assert.deepEqual(readWorldConfiguration(shared.searchParams), state);
});

test('지도 배율은 정수만 읽고 범위를 제한하며 기본값은 생략한다', () => {
  for (const [raw, zoom] of [
    ['', undefined],
    ['100', undefined],
    ['80', 80],
    ['0080', 80],
    ['151', 150],
    ['-10', 60],
    ['80.5', undefined],
    ['8e1', undefined],
    ['NaN', undefined],
  ] as const) {
    const params = new URLSearchParams({ repo: '', zoom: raw });
    const configuration = readWorldConfiguration(params);
    assert.equal(configuration.zoom, zoom, raw);
    assert.deepEqual(configuration.slugs, []);
    const canonical = worldUrl(
      new URL(`https://example.test/?${params}`),
      configuration,
    );
    assert.equal(
      canonical.searchParams.get('zoom'),
      zoom ? String(zoom) : null,
    );
  }
});

test('배율을 공유하되 이전 주소와 호환되며 관련 없는 매개변수는 제외한다', () => {
  const url = new URL(
    'https://example.test/map?repo=~org/a&mode=simple&zoom=80&token=ignored&other=1#map',
  );
  const configuration = readWorldConfiguration(url.searchParams);
  const shared = sharedWorldUrl(url, configuration);
  assert.equal(
    shared.href,
    'https://example.test/map?repo=%7Eorg%2Fa&mode=simple&zoom=80',
  );
  assert.deepEqual(readWorldConfiguration(shared.searchParams), configuration);
  assert.equal(
    worldUrl(url, { ...configuration, zoom: 100 }).searchParams.has('zoom'),
    false,
  );
  assert.equal(hasWorldConfiguration(new URLSearchParams('zoom=80')), false);
});
