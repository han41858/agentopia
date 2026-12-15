import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { format } from 'prettier';
import formatterOptions from '../../../prettier.config.mjs';
import {
  failureSource,
  formatChanges,
  issueSourceContext,
  resolveEdits,
  snapshot as gitSnapshot,
} from './workspace.mjs';

const source = 'export const value = 1;\n';
const snapshot = {
  files: new Map([
    ['src/value.ts', '100644'],
    ['src/symlink.ts', '120000'],
  ]),
  read: () => source,
};

test('unmatched edit anchors do not disclose unrelated opening lines', () => {
  assert.throws(
    () =>
      resolveEdits(
        [
          {
            path: 'src/value.ts',
            before: 'a removed original line',
            after: 'replacement',
          },
        ],
        snapshot,
      ),
    (error) => {
      assert.equal(error.candidateExcerpt, undefined);
      return true;
    },
  );
});

test('applies exact edits and supports new text files', () => {
  const changes = resolveEdits(
    [
      { path: 'src/value.ts', before: 'value = 1', after: 'value = 2' },
      { path: 'docs/new.md', before: null, after: '# New\n' },
    ],
    snapshot,
  );
  assert.deepEqual(changes, [
    { path: 'src/value.ts', text: 'export const value = 2;\n' },
    { path: 'docs/new.md', text: '# New\n' },
  ]);
});

test('rejects edits to workflows, credentials, symlinks and escaped paths', () => {
  for (const path of [
    '.github/workflows/ci.yml',
    'src/.env.json',
    'src/symlink.ts',
    'src/../package.json',
  ]) {
    assert.throws(() =>
      resolveEdits([{ path, before: null, after: 'example' }], snapshot),
    );
  }
});

test('rejects stale edits and file/directory collisions', () => {
  assert.throws(() =>
    resolveEdits(
      [{ path: 'src/value.ts', before: 'obsolete', after: 'new' }],
      snapshot,
    ),
  );
  assert.throws(() =>
    resolveEdits(
      [
        { path: 'docs/new.md', before: null, after: 'a' },
        { path: 'docs/new.md/child.md', before: null, after: 'b' },
      ],
      snapshot,
    ),
  );
});

test('reports independent edit conflicts and skips dependent edits without applying any changes', () => {
  const left = 'src/left.ts';
  const right = 'src/right.ts';
  const unaffected = 'src/unaffected.ts';
  const originals = new Map([
    [left, 'private-left'],
    [right, 'private-right private-right'],
    [unaffected, 'value'],
  ]);
  const work = {
    files: new Map([...originals.keys()].map((path) => [path, '100644'])),
    read: (path) => originals.get(path),
  };
  const edits = [
    { path: left, before: 'missing', after: 'new' },
    { path: left, before: 'private-left', after: 'later' },
    { path: right, before: 'private-right', after: 'new' },
    { path: unaffected, before: 'value', after: 'changed' },
  ];
  assert.throws(
    () => resolveEdits(edits, work),
    (error) => {
      assert.match(
        error.message,
        /src\/left\.ts \(1번째 편집\).*원문을 찾을 수 없습니다/,
      );
      assert.match(
        error.message,
        /src\/right\.ts \(3번째 편집\).*원문이 여러 곳/,
      );
      assert.match(error.message, /2번째 편집을 확인하지 못했습니다/);
      assert.doesNotMatch(error.message, /4번째|private-/);
      assert.match(
        error.diagnostic,
        /1번째 편집.*3번째 편집.*2번째 편집을 확인하지 못했습니다/,
      );
      assert.doesNotMatch(error.diagnostic, /private-/);
      return true;
    },
  );
  assert.equal(originals.get(unaffected), 'value');
  assert.throws(
    () =>
      resolveEdits(
        [
          ...edits,
          { path: '.github/workflows/ci.yml', before: 'old', after: 'new' },
        ],
        work,
      ),
    /허용 범위 밖의 파일/,
  );
});

test('blocks JSON configuration and limits API changes to existing file contents', () => {
  const api = 'api/github.ts';
  const work = {
    ...snapshot,
    files: new Map([[api, '100644']]),
  };
  for (const path of [
    'server/package.json',
    'src/tsconfig.build.json',
    'api/new.ts',
  ]) {
    assert.throws(() =>
      resolveEdits([{ path, before: null, after: source }], work),
    );
  }
  assert.throws(() =>
    resolveEdits([{ path: api, before: source, after: null }], work),
  );
  assert.equal(
    resolveEdits([{ path: api, before: '1', after: '2' }], work)[0].text,
    'export const value = 2;\n',
  );
});

test('updates existing UI specs without granting access to fixtures or configuration', () => {
  const path = 'e2e/dialogs.spec.ts';
  const work = { ...snapshot, files: new Map([[path, '100644']]) };
  const edit = { path, before: 'value = 1', after: 'value = 2' };
  assert.equal(resolveEdits([edit], work)[0].path, path);
  for (const denied of [
    { ...edit, path: 'e2e/fixtures.ts' },
    { ...edit, path: 'playwright.config.ts' },
    { ...edit, path: 'e2e/new.spec.ts', before: null },
    { ...edit, before: source, after: null },
  ]) {
    assert.throws(() => resolveEdits([denied], work));
  }
});

test('serves the spec page the issue names or the changed source appears in', () => {
  const named = gitSnapshot('HEAD', 'HEAD');
  const paths = ['server/palace-health.ts'];
  const fromIssue = named.provideUiSpec(
    paths,
    '테스트: `e2e/states.spec.ts:40`, `e2e/missing.spec.ts`',
  );
  assert.equal(fromIssue.path, 'e2e/states.spec.ts');
  assert.match(fromIssue.page, /^30: /);
  assert.equal(named.missingUiSpec(paths), '');
  // One page is enough; a second request has nothing to add.
  assert.equal(named.provideUiSpec(paths, ''), null);

  // A bare path narrows the search instead of serving its import lines.
  const bare = gitSnapshot('HEAD', 'HEAD');
  const fromPath = bare.provideUiSpec(paths, '테스트: `e2e/kingdom.spec.ts`');
  assert.equal(fromPath.path, 'e2e/kingdom.spec.ts');
  assert.ok(fromPath.line > 100);
  assert.match(fromPath.page, /branchWorkflows/);
  const unmatched = gitSnapshot('HEAD', 'HEAD');
  assert.equal(
    unmatched.provideUiSpec(
      ['docs/development.md'],
      '테스트: `e2e/kingdom.spec.ts`',
    ),
    null,
  );
  assert.match(unmatched.missingUiSpec(paths), /e2e\//);

  // A name the spec imports is matched in a test, not on the import line.
  const imported = gitSnapshot('HEAD', 'HEAD');
  const fromBody = imported.provideUiSpec(['server/model.ts']);
  assert.equal(fromBody.path, 'e2e/dialogs.spec.ts');
  assert.ok(fromBody.line > 100);
  assert.doesNotMatch(fromBody.page, /^\d+: import /m);

  const searched = gitSnapshot('HEAD', 'HEAD');
  const fromSource = searched.provideUiSpec(paths);
  assert.equal(fromSource.path, 'e2e/kingdom.spec.ts');
  assert.match(fromSource.page, /branchWorkflows/);
  assert.equal(searched.missingUiSpec(paths), '');

  const unrelated = gitSnapshot('HEAD', 'HEAD');
  assert.equal(unrelated.provideUiSpec(['docs/development.md']), null);
  assert.match(unrelated.missingUiSpec(paths), /e2e\//);
  // An edited spec still has to be read on request.
  const edited = [...paths, 'e2e/kingdom.spec.ts'];
  assert.equal(unrelated.provideUiSpec(edited), null);
  assert.equal(unrelated.missingUiSpec(edited), 'e2e/kingdom.spec.ts');
});

test('UI checks require an actual spec page independently in development and review', () => {
  const work = gitSnapshot('HEAD', 'HEAD');
  const review = gitSnapshot('HEAD', 'HEAD');
  const paths = ['src/detail-dialogs.tsx'];
  assert.equal(work.missingUiSpec(['docs/development.md']), '');
  work.inspect('list_files', { query: 'dialogs', offset: 0 });
  work.inspect('read_file', { path: 'e2e/dialogs.spec.ts', line: 100000 });
  assert.match(work.missingUiSpec(paths), /e2e\//);
  work.inspect('read_file', { path: 'e2e/dialogs.spec.ts', line: 80 });
  assert.equal(work.missingUiSpec(paths), '');
  assert.match(review.missingUiSpec(paths), /e2e\//);
  const changed = [...paths, 'e2e/dialogs.spec.ts', 'e2e/kingdom.spec.ts'];
  assert.equal(work.missingUiSpec(changed), 'e2e/kingdom.spec.ts');
  work.inspect('read_file', { path: 'e2e/kingdom.spec.ts', line: 1 });
  assert.equal(work.missingUiSpec(changed), '');
  assert.match(review.missingUiSpec(changed), /e2e\//);
});

test('formats proposals before publication and drops format-only no-ops', async () => {
  const path = 'src/value.ts';
  assert.deepEqual(
    await formatChanges([{ path, text: 'export const value=1' }], snapshot),
    [],
  );
  assert.deepEqual(
    await formatChanges(
      [
        { path, text: 'export const value=2' },
        { path: 'e2e/example.spec.ts', text: "test(  '예시',()=>{} )" },
      ],
      snapshot,
    ),
    [
      { path, text: 'export const value = 2;\n' },
      { path: 'e2e/example.spec.ts', text: "test('예시', () => {});\n" },
    ],
  );
  assert.deepEqual(await formatChanges([{ path, text: null }], snapshot), [
    { path, text: null },
  ]);
});

test('stabilizes CSS that Prettier changes again on its second pass', async () => {
  const path = 'src/dialog-layout.css';
  const text = [
    '.issue-dialog .dialog-heading {',
    '  display: grid;',
    "  grid-template-areas: 'number status . activity close';",
    '  grid-template-columns: max-content max-content minmax( 0, 1fr) max-content max-content;',
    '}',
  ].join('\n');
  const options = { ...formatterOptions, filepath: path };
  const first = await format(text, options);
  const stable = await format(first, options);
  assert.notEqual(stable, first);
  assert.equal(await format(stable, options), stable);
  assert.deepEqual(await formatChanges([{ path, text }], snapshot), [
    { path, text: stable },
  ]);
});

test('syntax failures report file and parser position without disclosing source', async () => {
  for (const [path, text] of [
    ['src/value.ts', 'const privateValue = ;'],
    ['src/map.css', '.map{color:red'],
  ]) {
    await assert.rejects(formatChanges([{ path, text }], snapshot), (error) => {
      assert.ok(error.diagnostic.startsWith(path + ':1:'));
      assert.ok(!error.diagnostic.includes(text));
      return true;
    });
  }
});

test('cross-file lookup searches only readable snapshot files and caps literal matches', (t) => {
  const previous = process.cwd();
  const directory = mkdtempSync(join(tmpdir(), 'agentopia-search-'));
  t.after(() => {
    process.chdir(previous);
    rmSync(directory, { recursive: true, force: true });
  });
  process.chdir(directory);
  execFileSync('git', ['init', '--quiet']);
  for (const path of ['src', 'e2e', '.github']) mkdirSync(path);
  writeFileSync('src/a.ts', '// moatBridge.map\n// moatBridgeXmap\n');
  writeFileSync('e2e/map.spec.ts', '// moatBridge.map\n');
  writeFileSync(
    'src/z.css',
    '// common exact across\n'.repeat(16) + '// common\n'.repeat(4),
  );
  writeFileSync('src/zz.css', '// across\n');
  writeFileSync('src/.env.ts', '// moatBridge.map hidden\n');
  writeFileSync('.github/private.md', '// moatBridge.map hidden\n');
  writeFileSync('src/large.md', 'moatBridge.map' + 'x'.repeat(1024 * 1024));
  symlinkSync('a.ts', 'src/link.ts');
  execFileSync('git', ['add', '.']);
  const tree = execFileSync('git', ['write-tree'], { encoding: 'utf8' }).trim();
  const work = gitSnapshot(tree, tree);
  assert.equal(
    work.inspect('search_files', { text: 'moatBridge.map' }),
    'e2e/map.spec.ts:1: // moatBridge.map\nsrc/a.ts:1: // moatBridge.map',
  );
  assert.match(work.missingUiSpec(['src/a.ts']), /e2e\/map\.spec\.ts/);
  for (const [tool, path] of [
    ['search_files', undefined],
    ['find_in_file', 'src/z.css'],
  ]) {
    const common = work.inspect(tool, { path, text: 'common' }).split('\n');
    assert.equal(common.length, 17);
    assert.match(common[15], /(?:^|:)16: \/\/ common/);
    assert.match(common[16], /일치하는 줄이 더 있습니다/);
    const exact = work.inspect(tool, { path, text: 'exact' }).split('\n');
    assert.equal(exact.length, 16);
    assert.match(exact[15], /(?:^|:)16: \/\/ common exact/);
  }
  const across = work.inspect('search_files', { text: 'across' });
  assert.match(across, /일치하는 줄이 더 있습니다/);
  assert.doesNotMatch(across, /src\/zz\.css/);
  assert.equal(
    work.inspect('search_files', { text: 'missing' }),
    '일치하는 줄이 없습니다.',
  );
});

test('a served spec page always shows the matched line', (t) => {
  const previous = process.cwd();
  const directory = mkdtempSync(join(tmpdir(), 'agentopia-serve-'));
  t.after(() => {
    process.chdir(previous);
    rmSync(directory, { recursive: true, force: true });
  });
  process.chdir(directory);
  execFileSync('git', ['init', '--quiet']);
  for (const path of ['src', 'e2e']) mkdirSync(path);
  writeFileSync('src/a.ts', 'export const moatBridge = 1;\n');
  // Long fixture rows above the match fill the page before it is reached.
  writeFileSync(
    'e2e/long.spec.ts',
    [
      "test('해자 다리', () => {",
      ...Array.from({ length: 12 }, () => `  // ${'x'.repeat(1600)}`),
      '  expect(moatBridge).toBe(1);',
      '});',
      '',
    ].join('\n'),
  );
  execFileSync('git', ['add', '.']);
  const tree = execFileSync('git', ['write-tree'], { encoding: 'utf8' }).trim();
  const work = gitSnapshot(tree, tree);
  const served = work.provideUiSpec(['src/a.ts']);
  assert.equal(served.line, 14);
  assert.match(served.page, /^14:   expect\(moatBridge\)\.toBe\(1\);$/m);
  assert.equal(work.missingUiSpec(['src/a.ts']), '');
});

test('literal lookup locates UI text without counting as a full UI spec read', (t) => {
  const previous = process.cwd();
  const directory = mkdtempSync(join(tmpdir(), 'agentopia-lookup-'));
  t.after(() => {
    process.chdir(previous);
    rmSync(directory, { recursive: true, force: true });
  });
  process.chdir(directory);
  mkdirSync('e2e');
  const path = 'e2e/example.spec.ts';
  writeFileSync(
    path,
    '// Example UI assertion\nexpect(title).toHaveText("예시 제목");\n',
  );
  execFileSync('git', ['init', '--quiet']);
  writeFileSync(
    'e2e/github.ts',
    '// shared readiness helper\n' +
      ('x'.repeat(100) + '\n').repeat(150) +
      '// final line',
  );
  writeFileSync('e2e/fixtures.ts', 'export const title = "Expected title";');
  execFileSync('git', ['add', path, 'e2e/github.ts', 'e2e/fixtures.ts']);
  const tree = execFileSync('git', ['write-tree'], { encoding: 'utf8' }).trim();
  const work = gitSnapshot(tree, tree);
  assert.equal(
    work.inspect('find_in_file', { path, text: '예시 제목' }),
    '2: expect(title).toHaveText("예시 제목");',
  );
  assert.match(
    work.inspect('read_file', { path: 'e2e/github.ts', line: 1 }),
    /shared readiness helper/,
  );
  const tail = work.inspect('read_file', { path: 'e2e/github.ts', line: -1 });
  assert.ok(tail.length <= 5500);
  assert.match(tail, /152: \/\/ final line$/);
  assert.doesNotMatch(tail, /shared readiness helper|다음 줄/);
  assert.throws(
    () =>
      resolveEdits(
        [{ path: 'e2e/github.ts', before: 'shared', after: 'changed' }],
        work,
      ),
    /허용 범위/,
  );
  assert.match(
    work.inspect('read_file', { path: 'e2e/fixtures.ts', line: 1 }),
    /Expected title/,
  );
  assert.match(work.missingUiSpec([path]), /e2e\//);
  assert.match(
    work.inspect('find_in_file', {
      path: '.github/workflows/ci.yml',
      text: 'jobs',
    }),
    /허용된 소스 및 문서 범위를 벗어난 경로/,
  );
});

test('development and review can inspect recovery producers without editing them', () => {
  const work = gitSnapshot('HEAD', 'HEAD');
  for (const [path, text] of [
    ['.github/scripts/ai-development/publication.mjs', 'reviewPublisher'],
    ['.github/scripts/ai-development/run.mjs', 'recovery.ciReviewHead'],
    ['.github/scripts/ai-completion.py', 'def current_ci('],
    ['.github/scripts/issue_journal.py', 'def checkpoint('],
  ]) {
    const hits = work.inspect('find_in_file', { path, text });
    assert.ok(hits.includes(text));
    const line = Number.parseInt(hits, 10);
    assert.ok(work.inspect('read_file', { path, line }).includes(text));
    assert.throws(
      () => resolveEdits([{ path, before: text, after: 'changed' }], work),
      /허용 범위/,
    );
  }
  assert.match(
    work.inspect('read_file', {
      path: '.github/scripts/ai-development/config.mjs',
      line: 1,
    }),
    /허용된 소스 및 문서 범위를 벗어난 경로/,
  );
});

test('issue implementation locations preload bounded, readable HEAD excerpts', () => {
  const visited = [];
  const work = {
    files: new Map([
      ['src/value.ts', '100644'],
      ['src/link.ts', '120000'],
      ['e2e/kingdom.spec.ts', '100644'],
      ['src/../private.ts', '100644'],
    ]),
    read(path) {
      visited.push(path);
      return Array.from(
        { length: 40 },
        (_, index) => 'line ' + (index + 1),
      ).join('\n');
    },
  };
  const body = [
    '## 구현·테스트 위치',
    '- `src/value.ts`와 `src/value.ts:25`',
    '- `e2e/kingdom.spec.ts`: 모드 전환 규칙 (20행 부근), `src/link.ts`, `src/../private.ts`',
    '## 다른 설명',
    '- `src/ignored.ts`',
  ].join('\n');
  const excerpts = issueSourceContext(body, work);
  assert.deepEqual(visited, ['src/value.ts', 'e2e/kingdom.spec.ts']);
  assert.match(excerpts[0].excerpt, /25: line 25/);
  assert.match(excerpts[1].excerpt, /20: line 20/);
  assert.deepEqual(issueSourceContext('## 개요\n`src/value.ts`', work), []);
});

test('issue context centers on the given line or a name the issue quotes', () => {
  const source = [
    "import { branchWorkflows } from './palace-health.ts';",
    ...Array.from({ length: 58 }, (_, index) => `// filler ${index + 2}`),
    'export function crack() {',
    '  return branchWorkflows();',
    '}',
    ...Array.from(
      { length: 60 },
      (_, index) => `// ${'x'.repeat(90)} ${index}`,
    ),
  ].join('\n');
  const work = {
    files: new Map([['server/model.ts', '100644']]),
    read: () => source,
  };
  const context = (text) =>
    issueSourceContext(`## 구현·테스트 위치\n${text}`, work)[0].excerpt;
  // A quoted name is found below the import that also mentions it.
  const named = context('- `server/model.ts`의 `branchWorkflows()`');
  assert.match(named, /^51: /);
  assert.match(named, /^61:   return branchWorkflows\(\);$/m);
  // A given line gets the same wider page, within its limit.
  const lined = context('- `server/model.ts:61`');
  assert.match(lined, /^51: /);
  assert.match(lined, /^61: /m);
  assert.ok(lined.length <= 2500 && lined.length > 1000);
  // A line past the end of the file falls back instead of dropping the file.
  assert.match(context('- `server/model.ts:900`'), /^1: import/);
  assert.match(
    context('- `server/model.ts:900`의 `branchWorkflows`'),
    /^61:   return branchWorkflows\(\);$/m,
  );
  // Without either, the opening lines keep the shorter limit.
  const bare = context('- `server/model.ts`, `missingName`');
  assert.match(bare, /^1: import/);
  assert.ok(bare.length <= 1000);
});

test('issue context includes tracked fixtures directly imported by selected UI specs', () => {
  const contents = new Map([
    [
      'e2e/states.spec.ts',
      "import { fixture } from './fixtures';\nimport { token } from '../.env';\n",
    ],
    ['e2e/fixtures.ts', 'export const fixture = {};'],
    ['.env', 'SECRET=fixture'],
  ]);
  const excerpts = issueSourceContext(
    '## 구현·테스트 위치\n`e2e/states.spec.ts`',
    {
      files: new Map([...contents.keys()].map((path) => [path, '100644'])),
      read: (path) => contents.get(path),
    },
  );
  assert.deepEqual(
    excerpts.map(({ path }) => path),
    ['e2e/states.spec.ts', 'e2e/fixtures.ts'],
  );
  assert.match(excerpts[1].excerpt, /export const fixture/);
});

test('shows the checked source around the first failing location', () => {
  const spec = [
    "import { test } from './test.ts';",
    ...Array.from({ length: 60 }, (_, index) => `// filler ${index}`),
    "test('왕궁에 균열을 겹친다', async ({ page }) => {",
    '  await page.goto("/");',
    '  await expect(crack).toBeVisible();',
    '});',
    "test('다음 테스트', async () => {});",
  ].join('\n');
  const work = {
    files: new Map([
      ['e2e/kingdom.spec.ts', '100644'],
      ['server/model.ts', '100644'],
    ]),
    read: (path) =>
      path === 'server/model.ts' ? 'const head = 1;\nexport {};\n' : 'HEAD',
  };
  const diagnostic =
    'e2e/kingdom.spec.ts:64 왕궁 › 균열 — Error: expect(locator).toBeVisible()\nserver/model.ts:1 다른 실패';
  // The candidate text is what the check ran, so it wins over the HEAD.
  const shown = failureSource(
    diagnostic,
    [{ path: 'e2e/kingdom.spec.ts', text: spec }],
    work,
  );
  assert.ok(shown.startsWith('e2e/kingdom.spec.ts:64\n62: test('));
  assert.match(shown, /64:   await expect\(crack\)\.toBeVisible\(\);/);
  assert.match(shown, /66: test\('다음 테스트'/);
  assert.doesNotMatch(shown, /filler|다음 줄/);

  assert.equal(
    failureSource('server/model.ts:1 실패', [], work),
    'server/model.ts:1\n1: const head = 1;\n2: export {};\n3: ',
  );
  // A long test keeps the failing line and drops the farthest rows instead.
  const long = [
    "test('긴 테스트', async () => {",
    ...Array.from(
      { length: 38 },
      (_, index) => `  // ${index} ${'x'.repeat(150)}`,
    ),
    '  await expect(crack).toBeVisible();',
    '});',
  ].join('\n');
  const kept = failureSource(
    'e2e/kingdom.spec.ts:40 긴 테스트',
    [{ path: 'e2e/kingdom.spec.ts', text: long }],
    work,
  );
  assert.match(
    kept,
    /\n40:   await expect\(crack\)\.toBeVisible\(\);\n41: \}\);/,
  );
  assert.match(kept, /\n39:   \/\/ 37 /);
  assert.doesNotMatch(kept, /\n1: test\(/);
  assert.ok(kept.length <= 3000 + 'e2e/kingdom.spec.ts:40\n'.length);

  for (const unusable of [
    'Playwright 실행 — 오류',
    'e2e/kingdom.spec.ts:900 줄이 없는 위치',
    'e2e/missing.spec.ts:3 없는 파일',
    'playwright.config.ts:3 허용 범위 밖',
    'src/../.env:1 상위 경로',
  ])
    assert.equal(failureSource(unusable, [], work), '');
});
