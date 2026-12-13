// Turns a Playwright JSON report into bounded `path:line message` diagnostics.
// Report text comes from the checked code, so it is treated as untrusted data.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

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

// Measurement attachments (`testInfo.attach` JSON bodies) are bounded and never block the diagnostic.
const attachmentLimit = {
  count: 2,
  encoded: 256 * 1024,
  value: 420,
  total: 1000,
};

function smallFields(value, depth = 1) {
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, field]) => {
      if (JSON.stringify(field).length <= 120) return [[key, field]];
      if (!depth || !field || typeof field !== 'object' || Array.isArray(field))
        return [];
      const nested = smallFields(field, depth - 1);
      return Object.keys(nested).length ? [[key, nested]] : [];
    }),
  );
}

function measurements(result) {
  const notes = [];
  for (const attachment of result.attachments ?? []) {
    if (notes.length >= attachmentLimit.count) break;
    if (!/^application\/json\b/i.test(String(attachment?.contentType ?? '')))
      continue;
    const label =
      plainText(attachment.name, 80).replace(/\s+/g, ' ').trim() || '측정값';
    const body = attachment.body;
    if (typeof body !== 'string') continue;
    if (body.length > attachmentLimit.encoded) {
      notes.push(`측정 첨부 「${label}」: 크기 초과로 생략`);
      continue;
    }
    let value;
    let parsed;
    try {
      parsed = JSON.parse(Buffer.from(body, 'base64').toString('utf8'));
      value = JSON.stringify(parsed);
    } catch {
      notes.push(`측정 첨부 「${label}」: JSON 형식이 아니어서 생략`);
      continue;
    }
    value = plainText(value, 200_000);
    // Preserve small fields even when a large geometry array precedes them.
    const compact =
      value.length > attachmentLimit.value &&
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed)
        ? plainText(JSON.stringify(smallFields(parsed)), attachmentLimit.value)
        : '';
    notes.push(
      `측정 첨부 「${label}」: ${
        value.length > attachmentLimit.value
          ? compact && compact !== '{}'
            ? `${compact} …(${value.length}자 중 작은 필드)`
            : `${value.slice(0, attachmentLimit.value)} …(${value.length}자 중 앞부분)`
          : value
      }`,
    );
  }
  return notes.join('\n').slice(0, attachmentLimit.total);
}

/**
 * Failed tests first, then run errors, then flaky tests (failed once, passed on retry).
 * Flaky entries carry `flaky: true`; only `repairTargets` go to the developer.
 */
export function uiFailures(report, { root = '/work', testDir = 'e2e' } = {}) {
  const failures = [];
  const flaky = [];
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
        (run.status === 'flaky' ? flaky : failures).push({
          ...(run.status === 'flaky' ? { flaky: true } : {}),
          path,
          line: Number.isSafeInteger(line) && line > 0 ? line : 1,
          title: plainText([...titles, spec.title].join(' › '), 200).replace(
            /\s+/g,
            ' ',
          ),
          message:
            errorMessage(error) ||
            `테스트 결과: ${plainText(result.status, 40)}`,
          attachments: measurements(result),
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
      attachments: '',
    });
  }
  return [...failures, ...flaky];
}

/** Failures the developer should fix; flaky tests passed on retry and are excluded. */
export function repairTargets(failures) {
  return failures.filter((failure) => !failure.flaky);
}

function shortenAssertion(text, limit) {
  if (text.length <= limit) return text;
  const values = text
    .split('\n')
    .filter((line) => /^\s*(?:Expected|Received)(?:\s+[^:]*)?:/.test(line));
  const tail = values.join('\n').slice(0, Math.floor(limit / 2));
  if (!tail) return text.slice(0, limit);
  return `${text.slice(0, Math.max(0, limit - tail.length - 2)).trimEnd()}…\n${tail}`;
}

/** Format one assertion and its attachments within the CI feedback consumer limit. */
export function failureText({ title, message, attachments = '', flaky }) {
  const text = `${title} — ${flaky ? `재시도에서 통과한 flaky 테스트입니다. 첫 실행 오류: ` : ''}${message}`;
  if (!attachments) return text.slice(0, 1150);
  const assertion = shortenAssertion(text, 750);
  return `${assertion}\n${attachments.slice(0, 1749 - assertion.length)}`;
}

export function formatFailures(failures, limit = 4000) {
  const lines = failures.map(
    (failure) =>
      `${failure.path ? `${failure.path}:${failure.line} ` : ''}${failureText(failure)}`,
  );
  if (lines.join('\n').length <= limit) return lines.join('\n');
  const shown = lines.slice(0, 8);
  const omitted = lines.length - shown.length;
  const footer = omitted ? `\n… 실패 ${omitted}건 생략` : '';
  let remaining = Math.max(0, limit - footer.length - shown.length + 1);
  const allowances = [];
  const shortestFirst = shown
    .map((line, index) => ({ length: line.length, index }))
    .sort((a, b) => a.length - b.length);
  for (const [position, { length, index }] of shortestFirst.entries()) {
    allowances[index] = Math.min(
      length,
      Math.floor(remaining / (shown.length - position)),
    );
    remaining -= allowances[index];
  }
  return (
    shown
      .map((line, index) => {
        const perCase = allowances[index];
        if (!perCase) return '';
        if (line.length <= perCase) return line;
        const attachment = line.indexOf('\n측정 첨부 ');
        if (attachment < 0) return shortenAssertion(line, perCase);
        const prefix = Math.min(attachment, Math.floor(perCase * 0.55));
        return `${shortenAssertion(line.slice(0, attachment), prefix)}…${line.slice(attachment, attachment + perCase - prefix - 1)}`;
      })
      .join('\n') + footer
  ).slice(0, limit);
}

// One sanitized line for the progress comment, matching the completion stage's CI summary.
export function summarizeFailures(failures) {
  if (!failures.length) return '';
  const [first] = formatFailures(failures.slice(0, 1)).split(/\n측정 첨부 /, 1);
  const line = first
    .replace(/https?:\/\/\S*/gi, ' ')
    .replace(/[<>&@`[\]\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
  return failures.length > 1 ? `${line} 외 ${failures.length - 1}건` : line;
}

const escapeData = (value) =>
  value.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
const escapeProperty = (value) =>
  escapeData(value).replaceAll(':', '%3A').replaceAll(',', '%2C');

/**
 * A GitHub workflow command for CI. Flaky tests become warnings, which the
 * completion and pre-review stages do not pass to the developer.
 */
export function annotation(failure) {
  const properties = [
    ...(failure.path ? [`file=${failure.path}`, `line=${failure.line}`] : []),
    `title=${failure.flaky ? `flaky · ${failure.title}` : failure.title}`,
  ];
  return `::${failure.flaky ? 'warning' : 'error'} ${properties
    .map((property) => {
      const [key, ...value] = property.split('=');
      return `${key}=${escapeProperty(value.join('='))}`;
    })
    .join(',')}::${escapeData(failureText(failure))}`;
}

// CI: `node ui-report.mjs test-results/results.json` annotates up to 10 failed and 10 flaky tests.
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  let report;
  try {
    report = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  } catch {
    console.log('::warning::UI 테스트 JSON 결과를 읽지 못했습니다.');
  }
  if (report) {
    const failures = uiFailures(report, { root: process.cwd() });
    const targets = repairTargets(failures);
    for (const failure of [
      ...targets.slice(0, 10),
      ...failures.filter((failure) => failure.flaky).slice(0, 10),
    ])
      console.log(annotation(failure));
  }
}
