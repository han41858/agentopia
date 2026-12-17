import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  announcedVersion,
  buildKind,
  buildVersion,
  servedVersion,
  versionCheckDue,
  versionCheckGap,
} from '../src/app-version.ts';

test('빌드 종류는 개발·Vercel Preview·운영을 구분하고 모르는 값은 거부한다', () => {
  assert.equal(buildKind(undefined), 'development');
  assert.equal(buildKind(''), 'development');
  assert.equal(buildKind('development'), 'development');
  assert.equal(buildKind('preview'), 'preview');
  assert.equal(buildKind('production'), 'production');
  assert.throws(() => buildKind('staging'), /VERCEL_ENV: staging/);
});

test('빌드 식별자는 종류·커밋·빌드 시각을 담아 빌드마다 달라진다', () => {
  const builtAt = new Date('2026-12-17T03:04:05.678Z');
  const commit = '0123456789abcdef0123456789abcdef01234567';
  assert.deepEqual(buildVersion({ kind: 'production', commit, builtAt }), {
    version: 'production-0123456789ab-20261217T030405Z',
    kind: 'production',
  });
  assert.deepEqual(buildVersion({ kind: 'preview', commit, builtAt }), {
    version: 'preview-0123456789ab-20261217T030405Z',
    kind: 'preview',
  });
  assert.deepEqual(buildVersion({ kind: 'development', builtAt }), {
    version: 'development-20261217T030405Z',
    kind: 'development',
  });
  assert.notEqual(
    buildVersion({ kind: 'production', commit, builtAt }).version,
    buildVersion({
      kind: 'production',
      commit,
      builtAt: new Date('2026-12-17T03:04:06Z'),
    }).version,
  );
});

test('버전 메타데이터는 문자열 식별자가 있을 때만 읽는다', () => {
  assert.equal(servedVersion({ version: 'a', kind: 'production' }), 'a');
  for (const metadata of [null, 'a', [], {}, { version: '' }, { version: 1 }])
    assert.equal(servedVersion(metadata), undefined);
});

test('실행 중인 빌드와 다르고 미루지 않은 버전만 안내한다', () => {
  const running = 'production-a';
  const notice = (served: string | undefined, dismissed?: string) =>
    announcedVersion({ running, served, dismissed });
  assert.equal(notice(undefined), undefined);
  assert.equal(notice(running), undefined);
  assert.equal(notice('production-b'), 'production-b');
  assert.equal(notice('production-b', 'production-b'), undefined);
  // 미룬 버전과 다른 새 버전은 다시 안내합니다.
  assert.equal(notice('production-c', 'production-b'), 'production-c');
  // 미룬 버전이 실행 중인 빌드가 된 뒤에도 다음 버전을 안내합니다.
  assert.equal(
    announcedVersion({
      running: 'production-b',
      served: 'production-c',
      dismissed: 'production-b',
    }),
    'production-c',
  );
});

test('재활성화 확인은 직전 확인에서 최소 간격이 지난 뒤에만 한다', () => {
  assert.equal(versionCheckDue(undefined, 0), true);
  assert.equal(versionCheckDue(1_000, 1_000 + versionCheckGap - 1), false);
  assert.equal(versionCheckDue(1_000, 1_000 + versionCheckGap), true);
});
