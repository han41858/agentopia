import { nodeTestFailures } from './node-test-report.mjs';
import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatFailures,
  plainText,
  repairTargets,
  summarizeFailures,
  uiFailures,
} from './ui-report.mjs';

// Must match @playwright/test in package-lock.json (checked by the tests).
export const checkImage =
  'mcr.microsoft.com/playwright:v1.65.1-noble@sha256:1507cbfc550a63a6b7396791ca4f00df17beb56342d2447b3f106c306f525579';
const scope = fileURLToPath(new URL('../ui_test_scope.py', import.meta.url));
const dependencies = fileURLToPath(
  new URL('../../../node_modules', import.meta.url),
);
const timeouts = { pull: 300_000, probe: 60_000, types: 180_000, ui: 480_000 };
// Names that must never reach the checked code, even with an empty value.
export const secretNames = [
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'AI_AUTOMATION_TOKEN',
  'GH_TOKEN',
  'GITHUB_TOKEN',
  'ACTIONS_RUNTIME_TOKEN',
  'ACTIONS_ID_TOKEN_REQUEST_TOKEN',
  'ACTIONS_ID_TOKEN_REQUEST_URL',
];

/** The isolated environment could not run; this is not a candidate failure. */
export class CheckUnavailable extends Error {}

// The candidate is copied into tmpfs, so host files stay read-only.
const setup =
  'cp -R /src/. /work/ && cp -R /deps /work/node_modules && exec "$@"';

export function isolationArgs({
  name,
  source,
  deps,
  image = checkImage,
  env = {},
  command,
}) {
  for (const path of [source, deps])
    if (!path.startsWith('/') || /[,\n]/.test(path))
      throw new CheckUnavailable('격리 검사 경로가 올바르지 않습니다.');
  return [
    'run',
    '--rm',
    `--name=${name}`,
    '--init',
    '--network=none',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '--read-only',
    '--user=1001:1001',
    '--pids-limit=1024',
    '--shm-size=512m',
    '--tmpfs=/tmp:exec,size=1g',
    '--tmpfs=/work:exec,size=2g,mode=1777',
    `--mount=type=bind,src=${source},dst=/src,readonly`,
    `--mount=type=bind,src=${deps},dst=/deps,readonly`,
    '--workdir=/work',
    // Only these values enter the container; docker does not forward the host environment.
    ...Object.entries({ HOME: '/tmp', CI: '1', ...env }).map(
      ([key, value]) => `--env=${key}=${value}`,
    ),
    image,
    'sh',
    '-c',
    setup,
    'check',
    ...command,
  ];
}

// The docker CLI itself gets no tokens or keys either.
export function dockerEnv(environment = process.env) {
  return { PATH: environment.PATH ?? '/usr/bin:/bin' };
}

function defaultExec(file, args, options) {
  return new Promise((resolve) => {
    execFile(file, args, options, (error, stdout, stderr) =>
      resolve({
        status: error
          ? typeof error.code === 'number'
            ? error.code
            : null
          : 0,
        killed: Boolean(error?.killed || error?.signal),
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? ''),
      }),
    );
  });
}

export function createChecker({
  exec = defaultExec,
  now = () => performance.now(),
  deps = dependencies,
  environment = process.env,
  image = checkImage,
} = {}) {
  let prepared;
  const docker = (args, timeout) =>
    exec('docker', args, {
      encoding: 'utf8',
      env: dockerEnv(environment),
      timeout,
      maxBuffer: 64 * 1024 * 1024,
    });

  async function isolated(source, command, timeout, env) {
    const name = `agentopia-check-${randomUUID()}`;
    const result = await docker(
      isolationArgs({
        name,
        source,
        deps: realpathSync(deps),
        image,
        env,
        command,
      }),
      timeout,
    );
    if (result.killed) {
      await docker(['rm', '--force', name], 30_000);
      throw new CheckUnavailable(
        `격리 검사가 ${Math.round(timeout / 60_000)}분 안에 끝나지 않았습니다.`,
      );
    }
    // 125-127 come from docker or the runtime, not from the checked code.
    if (result.status === null || result.status >= 125)
      throw new CheckUnavailable('격리 검사 컨테이너를 실행하지 못했습니다.');
    return result;
  }

  // Confirms in the real container that keys, tokens, network and host writes are unavailable.
  async function probe(source) {
    const script = `
      const fs = require('node:fs');
      const attempt = async (action) => { try { await action(); return true; } catch { return false; } };
      (async () => {
        const result = {
          env: process.env,
          network: await attempt(() => fetch('https://api.github.com', { signal: AbortSignal.timeout(5000) })),
          dns: await attempt(() => require('node:dns').promises.lookup('github.com')),
          source: await attempt(() => fs.writeFileSync('/src/.probe', '')),
          deps: await attempt(() => fs.writeFileSync('/deps/.probe', '')),
        };
        process.stdout.write(JSON.stringify(result));
      })();`;
    const { status, stdout } = await isolated(
      source,
      ['node', '-e', script],
      timeouts.probe,
    );
    let result;
    try {
      result = JSON.parse(stdout);
    } catch {}
    if (status !== 0 || !result)
      throw new CheckUnavailable('격리 환경을 확인하지 못했습니다.');
    const values = Object.values(result.env).map(String);
    const leaked = Object.entries(environment).some(
      ([key, value]) =>
        (secretNames.includes(key) || /TOKEN|KEY|SECRET|PASSWORD/i.test(key)) &&
        String(value ?? '').length >= 8 &&
        values.some((entry) => entry.includes(value)),
    );
    const problems = [
      (leaked || secretNames.some((key) => key in result.env)) && '비밀 값',
      (result.network || result.dns) && '네트워크',
      (result.source || result.deps) && '호스트 쓰기',
    ].filter(Boolean);
    if (problems.length)
      throw new CheckUnavailable(
        `격리 환경에서 ${problems.join('·')}에 접근할 수 있어 검사를 중단했습니다.`,
      );
  }

  async function prepare(source) {
    prepared ??= (async () => {
      const present = await docker(['image', 'inspect', image], 30_000);
      if (present.status !== 0) {
        const pulled = await docker(['pull', '--quiet', image], timeouts.pull);
        if (pulled.status !== 0)
          throw new CheckUnavailable('격리 검사 이미지를 받지 못했습니다.');
      }
      await probe(source);
    })();
    try {
      await prepared;
    } catch (error) {
      prepared = undefined;
      throw error;
    }
  }

  return {
    /**
     * Runs the type check and, for screen changes, the Playwright suite on head + changes.
     * Returns { ok, durationMs, summary, diagnostic? }.
     */
    async check({ base, head, changes }) {
      const started = now();
      const source = materialize(head, changes);
      try {
        await prepare(source);
        const steps = [];
        const types = await isolated(
          source,
          ['node_modules/.bin/tsc', '--noEmit', '--pretty', 'false'],
          timeouts.types,
        );
        steps.push('타입 검사');
        if (types.status !== 0)
          return failure(
            started,
            steps,
            tscFailures(types.stdout + types.stderr),
          );
        const nodeTests = await isolated(
          source,
          ['npm', 'run', 'test:diagnostics'],
          timeouts.types,
        );
        steps.push('Node 테스트');
        if (nodeTests.status !== 0) {
          const failures = nodeTestFailures(nodeTests.stdout);
          return failure(
            started,
            steps,
            failures.length
              ? failures
              : [
                  {
                    path: '',
                    line: 0,
                    title: 'Node 테스트',
                    message:
                      plainText(nodeTests.stderr || nodeTests.stdout, 200_000)
                        .trim()
                        .slice(-900) || 'Node 테스트가 결과 없이 종료됐습니다.',
                  },
                ],
          );
        }
        if (affectsUi(changedPaths(base, head, changes))) {
          const ui = await isolated(
            source,
            [
              'sh',
              '-c',
              'node_modules/.bin/playwright test --reporter=json --trace=off >&2; status=$?; cat /tmp/report.json 2>/dev/null; exit $status',
            ],
            timeouts.ui,
            { PLAYWRIGHT_JSON_OUTPUT_FILE: '/tmp/report.json' },
          );
          let report;
          try {
            report = JSON.parse(ui.stdout);
          } catch {}
          const total = report?.stats
            ? report.stats.expected +
              report.stats.unexpected +
              report.stats.flaky
            : 0;
          steps.push(total ? `UI 테스트 ${total}개` : 'UI 테스트');
          if (ui.status !== 0) {
            const failures = report ? repairTargets(uiFailures(report)) : [];
            return failure(
              started,
              steps,
              failures.length
                ? failures
                : [
                    {
                      path: '',
                      line: 0,
                      title: 'Playwright 실행',
                      message:
                        plainText(ui.stderr, 200_000).trim().slice(-900) ||
                        'Playwright가 결과 없이 종료됐습니다.',
                    },
                  ],
            );
          }
        }
        return {
          ok: true,
          durationMs: Math.round(now() - started),
          summary: steps.join('·'),
        };
      } finally {
        rmSync(source, { recursive: true, force: true });
      }
    },
  };

  function failure(started, steps, failures) {
    return {
      ok: false,
      durationMs: Math.round(now() - started),
      summary: steps.join('·'),
      diagnostic: formatFailures(failures),
      headline: summarizeFailures(failures),
    };
  }
}

export function tscFailures(output) {
  const failures = [];
  const pattern =
    /^((?:[\w.-]+\/)*[\w.-]+\.(?:tsx?|mts|cts))\((\d+),\d+\): error (TS\d+): (.*)$/;
  for (const line of plainText(output, 200_000).split('\n')) {
    const match = pattern.exec(line);
    if (match)
      failures.push({
        path: match[1],
        line: Number(match[2]),
        title: '타입 검사',
        message: `${match[3]}: ${match[4]}`.slice(0, 900),
      });
    else if (failures.length && /^\s+\S/.test(line))
      failures.at(-1).message =
        `${failures.at(-1).message}\n${line.trim()}`.slice(0, 900);
  }
  if (failures.length) return failures;
  return [
    {
      path: '',
      line: 0,
      title: '타입 검사',
      message:
        plainText(output, 200_000).trim().slice(-900) ||
        'tsc --noEmit이 오류 코드로 종료됐습니다.',
    },
  ];
}

function changedPaths(base, head, changes) {
  const committed = execFileSync(
    'git',
    ['diff', '--name-only', '--no-renames', '-z', base, head],
    { encoding: 'utf8', timeout: 30_000 },
  )
    .split('\0')
    .filter(Boolean);
  return [...new Set([...committed, ...changes.map(({ path }) => path)])];
}

function affectsUi(paths) {
  return (
    execFileSync('python3', [scope, '--affects-ui'], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH },
      input: paths.join('\0'),
      timeout: 10_000,
    }).trim() === 'true'
  );
}

// Writes the HEAD tree plus the candidate changes to a private directory.
export function materialize(head, changes, { cwd } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'agentopia-candidate-'));
  try {
    const archive = execFileSync('git', ['archive', '--format=tar', head], {
      cwd,
      maxBuffer: 512 * 1024 * 1024,
      timeout: 60_000,
    });
    execFileSync('tar', ['-x', '-C', root], {
      input: archive,
      timeout: 60_000,
    });
    const real = realpathSync(root);
    for (const { path, text } of changes) {
      const target = join(real, path);
      mkdirSync(dirname(target), { recursive: true });
      // A symlinked directory in the tree must not redirect writes outside the copy.
      if (!`${realpathSync(dirname(target))}${sep}`.startsWith(`${real}${sep}`))
        throw new CheckUnavailable('후보 경로가 검사 폴더를 벗어납니다.');
      try {
        if (lstatSync(target).isSymbolicLink())
          throw new CheckUnavailable('후보 경로가 심벌릭 링크입니다.');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      if (text === null) rmSync(target, { force: true });
      else writeFileSync(target, text);
    }
    // The unprivileged container user only needs to read the copy.
    chmodSync(real, 0o755);
    return real;
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

export const prepublish = { createChecker };
