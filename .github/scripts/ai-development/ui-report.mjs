// Turns a Playwright JSON report into bounded `path:line message` diagnostics.
// Report text comes from the checked code, so it is treated as untrusted data.

const sourcePath = /^(?:e2e|src|server|api)\/(?:[\w.-]+\/)*[\w.-]+$/;

export function plainText(value, limit) {
  return String(value ?? '')
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
    .slice(0, limit);
}

function errorMessage(error) {
  // Keep the assertion and its expected/received lines; drop code frames and stack frames.
  return plainText(error?.message ?? error?.value ?? '', 20_000)
    .split('\n')
    .filter((line) => !/^\s+at /.test(line) && !/^\s*>?\s*\d*\s+\|/.test(line))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 900);
}

function relative(file, root) {
  const path = String(file ?? '');
  const inside = path.startsWith(`${root}/`) ? path.slice(root.length + 1) : '';
  return sourcePath.test(inside) ? inside : '';
}

function location(error, spec, root, testDir) {
  const direct = relative(error?.location?.file, root);
  if (direct) return [direct, error.location.line];
  // Browser evaluation errors can carry a virtual path; recover the spec frame.
  const escaped = root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const frame = new RegExp(
    `${escaped}/(e2e/(?:[\\w.-]+/)*[\\w.-]+\\.ts):(\\d+):\\d+`,
  );
  const match = frame.exec(plainText(error?.stack, 20_000));
  if (match) return [match[1], Number(match[2])];
  const file = `${testDir}/${spec.file}`;
  return sourcePath.test(file) ? [file, spec.line] : ['', 0];
}

function* specs(suite, titles = []) {
  // The file-level suite is titled with its file name; keep only describe titles.
  const path =
    suite.title && suite.title !== suite.file
      ? [...titles, suite.title]
      : titles;
  for (const spec of suite.specs ?? []) yield { spec, titles: path };
  for (const child of suite.suites ?? []) yield* specs(child, path);
}

export function uiFailures(report, { root = '/work', testDir = 'e2e' } = {}) {
  const failures = [];
  for (const suite of report?.suites ?? []) {
    for (const { spec, titles } of specs(suite)) {
      for (const run of spec.tests ?? []) {
        if (!['unexpected', 'flaky'].includes(run.status)) continue;
        const result = run.results?.findLast(
          ({ status }) => status !== 'passed' && status !== 'skipped',
        );
        if (!result) continue;
        const error = result.errors?.[0] ?? result.error;
        const [path, line] = location(error, spec, root, testDir);
        failures.push({
          path,
          line: Number.isSafeInteger(line) && line > 0 ? line : 1,
          title: plainText([...titles, spec.title].join(' › '), 200),
          message:
            errorMessage(error) ||
            `테스트 결과: ${plainText(result.status, 40)}`,
        });
      }
    }
  }
  for (const error of report?.errors ?? []) {
    const path = relative(error?.location?.file, root);
    failures.push({
      path,
      line: path ? error.location.line : 0,
      title: 'Playwright 실행',
      message: errorMessage(error) || 'Playwright 실행 오류',
    });
  }
  return failures;
}

export function formatFailures(failures, limit = 4000) {
  return failures
    .map(({ path, line, title, message }) =>
      `${path ? `${path}:${line} ` : ''}${title} — ${message}`.slice(0, 1200),
    )
    .join('\n')
    .slice(0, limit);
}
