import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  CheckUnavailable,
  checkImage,
  createChecker,
  dockerEnv,
  isolationArgs,
  materialize,
  secretNames,
  tscFailures,
} from './prepublish-check.mjs';

const head = execFileSync('git', ['rev-parse', 'HEAD'], {
  encoding: 'utf8',
}).trim();
const secrets = {
  OPENAI_API_KEY: 'sk-fixture-openai-key',
  ANTHROPIC_API_KEY: 'sk-ant-fixture-key',
  AI_AUTOMATION_TOKEN: 'github_pat_fixture_token',
  GH_TOKEN: 'ghs_fixture_actions_token',
};
const environment = { PATH: '/usr/bin:/bin', ...secrets };

test('the check image matches the locked Playwright version', () => {
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  const version = lock.packages['node_modules/@playwright/test'].version;
  assert.match(checkImage, new RegExp(`:v${version.replaceAll('.', '\\.')}-`));
  assert.match(checkImage, /@sha256:[0-9a-f]{64}$/);
});

test('the container has no network, capabilities, secrets or writable host mounts', () => {
  const args = isolationArgs({
    name: 'check',
    source: '/tmp/candidate',
    deps: '/repo/node_modules',
    command: ['true'],
  });
  for (const flag of [
    '--rm',
    '--network=none',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '--read-only',
    '--user=1001:1001',
  ])
    assert.ok(args.includes(flag), flag);
  const mounts = args.filter((arg) => arg.startsWith('--mount='));
  assert.equal(mounts.length, 2);
  assert.ok(mounts.every((mount) => mount.endsWith(',readonly')));
  assert.ok(
    !args.some((arg) => /^(-v|--volume|--privileged|--network=host)/.test(arg)),
  );
  assert.deepEqual(
    args.filter((arg) => arg.startsWith('--env=')),
    ['--env=HOME=/tmp', '--env=CI=1'],
  );
  assert.ok(
    !args.some((arg) => secretNames.some((name) => arg.includes(name))),
  );
  assert.throws(
    () => isolationArgs({ name: 'x', source: '/a,b', deps: '/d', command: [] }),
    CheckUnavailable,
  );
});

test('the docker CLI receives only PATH from the job environment', () => {
  assert.deepEqual(dockerEnv(environment), { PATH: '/usr/bin:/bin' });
});

function probeOutput(overrides = {}) {
  return JSON.stringify({
    env: { HOME: '/tmp', CI: '1', PATH: '/usr/bin' },
    network: false,
    dns: false,
    source: false,
    deps: false,
    ...overrides,
  });
}

function fakeDocker(handlers) {
  const calls = [];
  const exec = async (file, args, options) => {
    calls.push({ file, args, options });
    assert.equal(file, 'docker');
    assert.deepEqual(Object.keys(options.env), ['PATH']);
    if (args[0] !== 'run') return { status: 0, stdout: '', stderr: '' };
    const command = args.slice(args.indexOf('check') + 1);
    if (command[0] === 'node') return handlers.probe();
    if (command[0].endsWith('tsc')) return handlers.types();
    if (command[0] === 'npm')
      return handlers.nodeTests?.() ?? { status: 0, stdout: '', stderr: '' };
    return handlers.ui();
  };
  return { exec, calls };
}

test('type errors are returned as path:line diagnostics without running the UI suite', async () => {
  const { exec, calls } = fakeDocker({
    probe: () => ({ status: 0, stdout: probeOutput(), stderr: '' }),
    types: () => ({
      status: 2,
      stdout:
        "e2e/layout.spec.ts(7,12): error TS2339: Property 'remove' does not exist on type 'Node'.\n",
      stderr: '',
    }),
    ui: () => assert.fail('UI tests must not run after a type error'),
  });
  let clock = 0;
  const checker = createChecker({
    exec,
    environment,
    now: () => (clock += 1_500),
  });
  const result = await checker.check({
    base: head,
    head,
    changes: [{ path: 'e2e/layout.spec.ts', text: 'broken' }],
  });
  assert.equal(result.ok, false);
  assert.equal(result.summary, '타입 검사');
  assert.equal(
    result.diagnostic,
    "e2e/layout.spec.ts:7 타입 검사 — TS2339: Property 'remove' does not exist on type 'Node'.",
  );
  assert.ok(result.durationMs > 0);
  const runs = calls.filter(({ args }) => args[0] === 'run');
  assert.equal(runs.length, 2);
  for (const { args } of runs) {
    assert.ok(args.includes('--network=none'));
    assert.ok(!JSON.stringify(args).includes('fixture'));
  }
});

test('screen changes run Playwright and report failing tests', async () => {
  const report = {
    stats: { expected: 2, unexpected: 1, flaky: 0 },
    suites: [
      {
        title: 'layout.spec.ts',
        file: 'layout.spec.ts',
        specs: [
          {
            title: '배치',
            file: 'layout.spec.ts',
            line: 3,
            tests: [
              {
                status: 'unexpected',
                results: [
                  {
                    status: 'failed',
                    errors: [
                      {
                        message: 'Expected: 407.75\nReceived: 69.59',
                        location: { file: '/work/e2e/layout.spec.ts', line: 9 },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
  const { exec } = fakeDocker({
    probe: () => ({ status: 0, stdout: probeOutput(), stderr: '' }),
    types: () => ({ status: 0, stdout: '', stderr: '' }),
    ui: () => ({ status: 1, stdout: JSON.stringify(report), stderr: 'log' }),
  });
  const checker = createChecker({ exec, environment });
  const failed = await checker.check({
    base: head,
    head,
    changes: [{ path: 'src/main.tsx', text: 'x' }],
  });
  assert.equal(failed.summary, '타입 검사·Node 테스트·UI 테스트 3개');
  assert.equal(
    failed.diagnostic,
    'e2e/layout.spec.ts:9 배치 — Expected: 407.75\nReceived: 69.59',
  );

  const docs = createChecker({
    exec: fakeDocker({
      probe: () => ({ status: 0, stdout: probeOutput(), stderr: '' }),
      types: () => ({ status: 0, stdout: '', stderr: '' }),
      ui: () => assert.fail('documentation changes skip the UI suite'),
    }).exec,
    environment,
  });
  const passed = await docs.check({
    base: head,
    head,
    changes: [{ path: 'docs/guide.md', text: '# Guide\n' }],
  });
  assert.equal(passed.ok, true);
  assert.equal(passed.summary, '타입 검사·Node 테스트');
});

for (const [name, leak] of [
  ['a forwarded key', { env: { HOME: '/tmp', LEAK: secrets.OPENAI_API_KEY } }],
  ['a token name', { env: { GH_TOKEN: '' } }],
  ['network access', { network: true }],
  ['host writes', { source: true }],
]) {
  test(`the runtime probe stops on ${name}`, async () => {
    const { exec } = fakeDocker({
      probe: () => ({ status: 0, stdout: probeOutput(leak), stderr: '' }),
      types: () => assert.fail('no check after a failed probe'),
      ui: () => assert.fail('no check after a failed probe'),
    });
    await assert.rejects(
      createChecker({ exec, environment }).check({
        base: head,
        head,
        changes: [],
      }),
      (error) =>
        error instanceof CheckUnavailable &&
        /격리 환경에서/.test(error.message),
    );
  });
}

test('a timed out container is removed and reported as unavailable', async () => {
  const { exec, calls } = fakeDocker({
    probe: () => ({ status: 0, stdout: probeOutput(), stderr: '' }),
    types: () => ({ status: null, killed: true, stdout: '', stderr: '' }),
    ui: () => assert.fail('unreachable'),
  });
  await assert.rejects(
    createChecker({ exec, environment }).check({
      base: head,
      head,
      changes: [],
    }),
    CheckUnavailable,
  );
  const removal = calls.find(({ args }) => args[0] === 'rm');
  assert.equal(removal.args[1], '--force');
  assert.match(removal.args[2], /^agentopia-check-/);
});

test('isolated Node failure retains a source location and skips Playwright', async () => {
  const checker = createChecker({
    exec: fakeDocker({
      probe: () => ({ status: 0, stdout: probeOutput() }),
      types: () => ({ status: 0, stdout: '' }),
      nodeTests: () => ({
        status: 1,
        stdout:
          'agentopia-node-test:{"path":"server/model.test.ts","line":12,"title":"current HEAD","message":"expected active"}',
      }),
      ui: () => assert.fail('Node failure must be corrected first'),
    }).exec,
    environment,
  });
  const result = await checker.check({
    base: head,
    head,
    changes: [{ path: 'src/main.tsx', text: 'x' }],
  });
  assert.equal(result.ok, false);
  assert.equal(
    result.diagnostic,
    'server/model.test.ts:12 current HEAD — expected active',
  );
});

test('tsc output without locations still produces a diagnostic', () => {
  assert.equal(
    tscFailures('error TS5083: Cannot read file tsconfig.json.')[0].message,
    'error TS5083: Cannot read file tsconfig.json.',
  );
  const [first] = tscFailures(
    "src/a.ts(3,1): error TS2322: Type 'string' is not assignable.\n  Details continue here.\n",
  );
  assert.equal(first.path, 'src/a.ts');
  assert.match(first.message, /Details continue here/);
});

test('candidate files cannot be written through a symlinked directory', () => {
  const root = mkdtempSync(join(tmpdir(), 'agentopia-link-'));
  try {
    const repo = join(root, 'repo');
    const outside = join(root, 'outside');
    mkdirSync(repo);
    mkdirSync(outside);
    const git = (...args) =>
      execFileSync('git', args, {
        cwd: repo,
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: 'T',
          GIT_AUTHOR_EMAIL: 't@example.org',
          GIT_COMMITTER_NAME: 'T',
          GIT_COMMITTER_EMAIL: 't@example.org',
        },
      }).trim();
    git('init', '-q');
    symlinkSync(outside, join(repo, 'src'));
    writeFileSync(join(repo, 'README.md'), 'base\n');
    git('add', '.');
    git('commit', '-qm', 'base');
    const commit = git('rev-parse', 'HEAD');
    assert.throws(
      () =>
        materialize(commit, [{ path: 'src/main.tsx', text: 'x' }], {
          cwd: repo,
        }),
      CheckUnavailable,
    );
    assert.ok(!existsSync(join(outside, 'main.tsx')));
    const copy = materialize(
      commit,
      [
        { path: 'README.md', text: null },
        { path: 'docs/new.md', text: 'new\n' },
      ],
      { cwd: repo },
    );
    assert.ok(!existsSync(join(copy, 'README.md')));
    assert.equal(readFileSync(join(copy, 'docs/new.md'), 'utf8'), 'new\n');
    rmSync(copy, { recursive: true, force: true });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// Runs where Docker and the pinned image are already available (pulling it is not part of unit tests).
function dockerReady() {
  try {
    execFileSync('docker', ['image', 'inspect', checkImage], {
      stdio: 'ignore',
    });
    return existsSync('node_modules/.bin/tsc');
  } catch {
    return false;
  }
}

test(
  'the real container hides keys and tokens, blocks network and reports type errors',
  { skip: !dockerReady() && 'Docker 또는 검사 이미지가 없습니다.' },
  async () => {
    const checker = createChecker({
      environment: { ...process.env, ...secrets },
    });
    // The probe runs first and throws if a secret, the network or a host write is reachable.
    const result = await checker.check({
      base: head,
      head,
      changes: [
        {
          path: 'e2e/probe.spec.ts',
          text: 'const node: Node = document.body;\nnode.remove();\n',
        },
      ],
    });
    assert.equal(result.ok, false);
    assert.match(
      result.diagnostic,
      /^e2e\/probe\.spec\.ts:2 타입 검사 — TS2339/,
    );
  },
);

test('the isolated check sends only tests that failed after the retry', async () => {
  const failed = (message, line) => ({
    status: 'failed',
    errors: [{ message, location: { file: '/work/e2e/layout.spec.ts', line } }],
  });
  const report = {
    stats: { expected: 1, unexpected: 1, flaky: 1 },
    suites: [
      {
        title: 'layout.spec.ts',
        file: 'layout.spec.ts',
        specs: [
          {
            title: '글꼴 대기',
            file: 'layout.spec.ts',
            line: 3,
            tests: [
              {
                status: 'flaky',
                results: [failed('Received: 118', 5), { status: 'passed' }],
              },
            ],
          },
          {
            title: '왕국 배치',
            file: 'layout.spec.ts',
            line: 20,
            tests: [
              {
                status: 'unexpected',
                results: [
                  failed('Received: 69.59', 25),
                  failed('Received: 69.59', 25),
                ],
              },
            ],
          },
        ],
      },
    ],
  };
  const { exec } = fakeDocker({
    probe: () => ({ status: 0, stdout: probeOutput(), stderr: '' }),
    types: () => ({ status: 0, stdout: '', stderr: '' }),
    ui: () => ({ status: 1, stdout: JSON.stringify(report), stderr: '' }),
  });
  const result = await createChecker({ exec, environment }).check({
    base: head,
    head,
    changes: [{ path: 'src/main.tsx', text: 'x' }],
  });
  assert.equal(
    result.diagnostic,
    'e2e/layout.spec.ts:25 왕국 배치 — Received: 69.59',
  );
  assert.equal(result.headline, result.diagnostic.replace('\n', ' '));
});
