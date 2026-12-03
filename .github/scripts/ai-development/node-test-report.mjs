import { isAbsolute, relative, sep } from 'node:path';
import { plainText } from './ui-report.mjs';

const prefix = 'agentopia-node-test:';
const sourcePath = /^(?:server|src|api|e2e)\/[\w./-]+\.(?:ts|tsx|mjs|js)$/;

export function nodeTestFailures(output) {
  const failures = [];
  for (const line of output.split('\n')) {
    if (!line.startsWith(prefix)) continue;
    try {
      const item = JSON.parse(line.slice(prefix.length));
      if (
        sourcePath.test(item.path) &&
        !item.path.split('/').includes('..') &&
        Number.isSafeInteger(item.line) &&
        item.line > 0 &&
        typeof item.title === 'string' &&
        typeof item.message === 'string'
      )
        failures.push(item);
    } catch {}
    if (failures.length === 10) break;
  }
  return failures;
}

function escapeAnnotation(text) {
  return text
    .replaceAll('%', '%25')
    .replaceAll('\r', '%0D')
    .replaceAll('\n', '%0A');
}

function assertionLine(stack, file) {
  if (typeof stack !== 'string') return undefined;
  for (const frame of stack.split('\n')) {
    const match = /(?:\(|\s)(file:\/\/[^)]+|\/[^)]+):(\d+):\d+\)?$/.exec(frame);
    if (match?.[1].replace(/^file:\/\//, '') === file) return Number(match[2]);
  }
}

export default async function* nodeTestReporter(source) {
  let count = 0;
  for await (const { type, data } of source) {
    if (type !== 'test:fail' || count >= 10 || !data.file) continue;
    const path = (
      isAbsolute(data.file) ? relative(process.cwd(), data.file) : data.file
    )
      .split(sep)
      .join('/');
    if (!sourcePath.test(path) || path.split('/').includes('..')) continue;
    if (data.details?.error?.failureType === 'subtestsFailed') continue;
    const error = data.details?.error;
    const item = {
      path,
      line:
        assertionLine(error?.cause?.stack ?? error?.stack, data.file) ??
        (data.line || 1),
      title: plainText(data.name, 180),
      message: plainText(
        data.details?.error?.cause?.message ??
          data.details?.error?.message ??
          'Node 테스트 실패',
        900,
      ),
    };
    count++;
    yield process.env.GITHUB_ACTIONS === 'true'
      ? `::error file=${path},line=${item.line}::${escapeAnnotation(item.title + ' — ' + item.message)}\n`
      : prefix + JSON.stringify(item) + '\n';
  }
}
