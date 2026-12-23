import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  hasWorldConfiguration,
  readWorldConfiguration,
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

test('월드 URL에서 인증 매개변수는 읽지 않고 주소에서 제거한다', () => {
  const url = new URL(
    'https://example.test/map?token=example&token=another&ACCESS_TOKEN=example&pat=example&github_token=example&other=1&repo=~org/a&mode=simple&zoom=80#map',
  );
  const configuration = readWorldConfiguration(url.searchParams);
  assert.deepEqual(configuration, {
    slugs: ['org/a'],
    sleeping: ['org/a'],
    mode: 'simple',
    zoom: 80,
  });
  assert.equal(
    worldUrl(url, configuration).href,
    'https://example.test/map?other=1&mode=simple&zoom=80&repo=%7Eorg%2Fa#map',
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
  const shared = worldUrl(new URL('https://example.test/'), state);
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

test('배율을 주소에 기록하되 이전 주소와 호환된다', () => {
  const url = new URL(
    'https://example.test/map?repo=~org/a&mode=simple&zoom=80',
  );
  const configuration = readWorldConfiguration(url.searchParams);
  const next = worldUrl(url, configuration);
  assert.equal(
    next.href,
    'https://example.test/map?mode=simple&zoom=80&repo=%7Eorg%2Fa',
  );
  assert.deepEqual(readWorldConfiguration(next.searchParams), configuration);
  assert.equal(
    worldUrl(url, { ...configuration, zoom: 100 }).searchParams.has('zoom'),
    false,
  );
  assert.equal(hasWorldConfiguration(new URLSearchParams('zoom=80')), false);
});
