import { format } from 'prettier';
import formatterOptions from '../../../prettier.config.mjs';
import { execFileSync } from 'node:child_process';
import { posix } from 'node:path';

const maxFormatPasses = 4;
const maxBuffer = 8 * 1024 * 1024;
const maxFileBytes = 1024 * 1024;
const protectedNames = /^(?:\.git|node_modules)$/i;
const environmentFile = /^\.env(?:\.|$)/i;

function outputPage(text, start, span, fromEnd = false) {
  const lines = text.split('\n');
  const offset = Math.max(0, fromEnd ? lines.length - span : start - 1);
  const result = lines
    .slice(offset, offset + span)
    .map((line, index) => `${offset + index + 1}: ${line.slice(0, 1500)}`);
  // The next page offset describes the lines actually served, including long minified lines.
  while (result.join('\n').length > 5500) {
    if (fromEnd) result.shift();
    else result.pop();
  }
  if (fromEnd) return result.join('\n');
  if (offset + result.length < lines.length)
    result.push(`다음 줄: ${offset + result.length + 1}`);
  return result.join('\n');
}

const maxSearchResults = 16;

function findLines(source, text, limit) {
  const hits = [];
  for (const [index, line] of source.split('\n').entries()) {
    if (line.includes(text))
      hits.push(`${index + 1}: ${line.trim().slice(0, 220)}`);
    if (hits.length === limit) break;
  }
  return hits;
}

function searchResult(hits) {
  if (!hits.length) return '일치하는 줄이 없습니다.';
  if (hits.length > maxSearchResults) {
    hits.length = maxSearchResults;
    hits.push('일치하는 줄이 더 있습니다. 검색어를 더 구체적으로 입력하세요.');
  }
  return hits.join('\n');
}

function isEditable(path) {
  return (
    path.length <= 250 &&
    /^(?:README\.md$|(?:src|server|api|docs)\/|e2e\/[\w.-]+\.spec\.ts$)/.test(
      path,
    ) &&
    /\.(?:md|tsx?|css)$/.test(path) &&
    path
      .split('/')
      .every(
        (part) =>
          /^[\p{L}\p{N}_.-]+$/u.test(part) &&
          part !== '.' &&
          part !== '..' &&
          !protectedNames.test(part) &&
          !environmentFile.test(part),
      )
  );
}

class WorkspaceError extends Error {
  constructor(message) {
    super(message);
    this.diagnostic = message;
  }
}

export class CorrectableEditError extends Error {}

export class EditConflict extends CorrectableEditError {
  constructor(path, index, reason) {
    super(`${path} (${index + 1}번째 편집): ${reason}`);
    this.diagnostic = `${index + 1}번째 편집: ${reason}`;
    this.path = path;
    this.index = index;
    this.reason = reason;
  }
}

function applyEdit(current, path, index, before, after) {
  if (before === null) {
    if (current !== null || after === null)
      throw new EditConflict(
        path,
        index,
        '새 파일 편집이 기존 파일 또는 다른 편집과 충돌했습니다.',
      );
    return after;
  }
  if (after === null) {
    if (current !== before)
      throw new EditConflict(
        path,
        index,
        '삭제할 파일 내용이 최신 HEAD와 정확히 일치하지 않습니다.',
      );
    return null;
  }
  const first = current?.indexOf(before) ?? -1;
  if (!before || first < 0)
    throw new EditConflict(
      path,
      index,
      '편집할 원문을 찾을 수 없습니다. 파일의 실제 내용을 다시 확인하세요.',
    );
  if (current.indexOf(before, first + 1) !== -1)
    throw new EditConflict(
      path,
      index,
      '같은 원문이 여러 곳에 있습니다. 앞뒤 문맥을 포함해 한 곳을 지정하세요.',
    );
  return current.slice(0, first) + after + current.slice(first + before.length);
}

export function resolveEdits(edits, { files, read }) {
  const updated = new Map();
  const conflicts = new Map();
  const skipped = [];
  for (const [index, { path, before, after }] of edits.entries()) {
    if (!isEditable(path))
      throw new WorkspaceError(
        '허용 범위 밖의 파일을 편집하려 했습니다. 수동 검토가 필요합니다.',
      );
    const mode = files.get(path);
    if (path.startsWith('e2e/') && (!mode || before === null || after === null))
      throw new WorkspaceError(
        '기존 UI 테스트 파일의 내용만 수정할 수 있습니다.',
      );
    if (path.startsWith('api/') && (!mode || before === null || after === null))
      throw new WorkspaceError('기존 API 파일의 내용만 수정할 수 있습니다.');

    const ancestors = path.split('/').slice(0, -1);
    if (
      (mode && mode !== '100644') ||
      ancestors.some((_, i) =>
        files.has(ancestors.slice(0, i + 1).join('/')),
      ) ||
      [...files.keys()].some((file) => file.startsWith(`${path}/`))
    ) {
      throw new WorkspaceError(
        '일반 파일 이외의 경로 또는 기존 폴더를 변경하려 했습니다. 수동 검토가 필요합니다.',
      );
    }
    if (conflicts.has(path)) {
      skipped.push(index + 1);
      continue;
    }
    const current = updated.has(path)
      ? updated.get(path)
      : mode
        ? read(path)
        : null;
    let content;
    try {
      content = applyEdit(current, path, index, before, after);
    } catch (error) {
      if (!(error instanceof EditConflict)) throw error;
      const hint = before
        ?.split('\n')
        .find((line) => line.trim().length > 8)
        ?.trim();
      const lines = current?.split('\n') ?? [];
      const found = hint ? lines.findIndex((line) => line.includes(hint)) : -1;
      if (found >= 0) {
        const start = Math.max(0, found - 2);
        Object.defineProperty(error, 'candidateExcerpt', {
          value: lines
            .slice(start, start + 5)
            .map((line, i) => [start + i + 1, line.slice(0, 160)]),
        });
      }
      conflicts.set(path, error);
      continue;
    }
    if (
      content !== null &&
      (content.includes('\0') || Buffer.byteLength(content) > maxFileBytes)
    )
      throw new WorkspaceError(
        '편집 결과가 일반 텍스트 파일의 크기 제한을 벗어났습니다.',
      );
    updated.set(path, content);
  }
  if (conflicts.size) {
    const errors = [...conflicts.values()];
    if (errors.length === 1 && !skipped.length) throw errors[0];
    const unavailable = skipped.length
      ? `앞선 편집이 실패한 파일에서 ${skipped.join(', ')}번째 편집을 확인하지 못했습니다.`
      : '';
    const diagnostic = [
      ...errors.map(({ diagnostic }) => diagnostic),
      unavailable,
    ]
      .filter(Boolean)
      .join(' ');
    const message = [...errors.map(({ message }) => message), unavailable]
      .filter(Boolean)
      .join('\n');
    const error = Object.assign(new CorrectableEditError(message), {
      diagnostic,
    });
    Object.defineProperty(error, 'candidateExcerpt', {
      value: [...conflicts]
        .filter(([, failure]) => failure.candidateExcerpt)
        .slice(0, 3)
        .map(([path, failure]) => ({ path, lines: failure.candidateExcerpt })),
    });
    throw error;
  }
  const changes = [...updated].filter(
    ([path, value]) => value !== (files.has(path) ? read(path) : null),
  );
  const finalFiles = new Set(files.keys());
  for (const [path, value] of changes) {
    if (value === null) finalFiles.delete(path);
    else finalFiles.add(path);
  }
  for (const path of finalFiles) {
    const pieces = path.split('/');
    if (
      pieces
        .slice(0, -1)
        .some((_, i) => finalFiles.has(pieces.slice(0, i + 1).join('/')))
    )
      throw new WorkspaceError(
        '여러 편집이 같은 파일과 폴더 경로를 사용합니다. 수동으로 검토하세요.',
      );
  }
  return changes.map(([path, text]) => ({ path, text }));
}

export async function formatChanges(changes, work) {
  const result = [];
  for (const { path, text } of changes) {
    let formatted = null;
    if (text !== null) {
      try {
        formatted = text;
        for (let pass = 1; pass <= maxFormatPasses; pass++) {
          const next = await format(formatted, {
            ...formatterOptions,
            filepath: path,
          });
          if (next === formatted) break;
          if (pass === maxFormatPasses)
            throw new WorkspaceError(
              `${path} — Prettier 결과가 ${maxFormatPasses}회 안에 안정되지 않았습니다.`,
            );
          formatted = next;
        }
      } catch (error) {
        if (error.name !== 'SyntaxError') throw error;
        const { line, column } = error.loc?.start ?? {};
        const location = [path, line, column]
          .filter((value) => value != null)
          .join(':');
        const message = `${location} — Prettier가 파일의 문법을 해석하지 못했습니다.`;
        const candidateExcerpt =
          path.endsWith('.css') && line >= 1
            ? text
                .split('\n')
                .slice(Math.max(0, line - 2), line + 1)
                .map((value, index) => {
                  const number = Math.max(1, line - 1) + index;
                  const offset =
                    number === line ? Math.max(0, (column ?? 1) - 80) : 0;
                  return [number, value.slice(offset, offset + 160)];
                })
            : undefined;
        const failure = Object.assign(new CorrectableEditError(message), {
          diagnostic: message,
        });
        Object.defineProperty(failure, 'candidateExcerpt', {
          value: candidateExcerpt,
        });
        throw failure;
      }
    }
    if (formatted !== (work.files.has(path) ? work.read(path) : null))
      result.push({ path, text: formatted });
  }
  return result;
}

function isInspectable(path) {
  return (
    isEditable(path) ||
    path === 'AGENTS.md' ||
    path === 'e2e/github.ts' ||
    path === 'e2e/fixtures.ts' ||
    path === '.github/scripts/ai-development/publication.mjs' ||
    path === '.github/scripts/ai-development/run.mjs' ||
    path === '.github/scripts/ai-completion.py' ||
    path === '.github/scripts/issue_journal.py'
  );
}

const namedExcerptLimit = 2500;

export function issueSourceContext(body, { files, read }) {
  if (typeof body !== 'string') return [];
  const headings = [...body.matchAll(/^#{1,6}\s+([^\r\n]+)$/gm)];
  const selected = new Map();
  for (const [index, heading] of headings.entries()) {
    if (!/위치|구현 파일|관련 파일|implementation|test files/i.test(heading[1]))
      continue;
    const block = body.slice(
      heading.index + heading[0].length,
      headings[index + 1]?.index,
    );
    for (const match of block.matchAll(
      /`([^ `\r\n]+?)(?::(\d+))?`(?:[ \t]*\((\d+)행[^)]*\))?/g,
    )) {
      const [, path, inline, following] = match;
      if (
        !/^(?:src|server|api|docs|e2e)\/[\w./-]+$/.test(path) ||
        path
          .split('/')
          .some((part) => part === '.' || part === '..' || !part) ||
        !isInspectable(path) ||
        files.get(path) !== '100644'
      )
        continue;
      const endOfLine = block.indexOf('\n', match.index);
      const remainder = block.slice(
        match.index + match[0].length,
        endOfLine < 0 ? undefined : endOfLine,
      );
      const line = Number(
        inline ?? following ?? /\((\d+)행/.exec(remainder)?.[1] ?? 1,
      );
      if (
        Number.isSafeInteger(line) &&
        line > 0 &&
        (!selected.has(path) || (selected.get(path) === 1 && line > 1))
      )
        selected.set(path, line);
    }
  }
  // Names the issue puts in backticks locate the code in a file it gives
  // without a line.
  const names = [
    ...new Set(
      [...body.matchAll(/`([A-Za-z_$][\w$]{3,})(?:\(\))?`/g)].map(
        ([, name]) => name,
      ),
    ),
  ].slice(0, 40);
  const excerpts = [];
  const fixturePaths = new Set();
  for (const [path, given] of [...selected].slice(0, 6)) {
    try {
      const content = read(path);
      const rows = content.split('\n');
      // A line past the end is stale: look the code up as if none was given.
      let line = given <= rows.length ? given : 1;
      if (line === 1) {
        for (const name of names) {
          const found = rows.findIndex(
            (row) =>
              row.includes(name) &&
              !/^\s*(?:import|export)\b.*\bfrom\b|^\s*[\w$]+,?$|^\}\s*from\b/.test(
                row,
              ),
          );
          if (found > 0) {
            line = found + 1;
            break;
          }
        }
      }
      if (path.startsWith('e2e/') && path.endsWith('.spec.ts')) {
        for (const [, specifier] of content.matchAll(
          /\bfrom\s+['"](\.{1,2}\/[^'"\r\n]+)['"]/g,
        )) {
          const dependency = posix.join(posix.dirname(path), specifier);
          const fixture = [dependency, `${dependency}.ts`].find(
            (candidate) =>
              candidate.startsWith('e2e/') &&
              isInspectable(candidate) &&
              files.get(candidate) === '100644',
          );
          if (fixture && !selected.has(fixture)) fixturePaths.add(fixture);
        }
      }
      // A line the issue gives marks the code to change, so it gets more
      // room than a bare path, whose opening lines are mostly imports.
      let excerpt = outputPage(content, Math.max(1, line - 6), 20).slice(
        0,
        1000,
      );
      if (line > 1) {
        const shows = (page) => new RegExp(`^${line}: `, 'm').test(page);
        const page = (start) =>
          outputPage(content, start, 40).slice(0, namedExcerptLimit);
        const around = page(Math.max(1, line - 10));
        const wide = shows(around) ? around : page(line);
        if (shows(wide)) excerpt = wide;
      }
      if (excerpt) excerpts.push({ path, excerpt });
    } catch (error) {
      if (!(error instanceof WorkspaceError)) throw error;
    }
  }
  for (const path of [...fixturePaths].slice(
    0,
    Math.min(2, 6 - excerpts.length),
  )) {
    try {
      const content = read(path);
      const firstExport = content
        .split('\n')
        .findIndex((line) => /^export\s/.test(line));
      const excerpt = outputPage(
        content,
        Math.max(1, firstExport + 1),
        20,
      ).slice(0, 1000);
      if (excerpt) excerpts.push({ path, excerpt });
    } catch (error) {
      if (!(error instanceof WorkspaceError)) throw error;
    }
  }
  return excerpts;
}

/**
 * The checked text around the first failing location of a pre-publication
 * diagnostic, so that a repair does not spend read calls on finding it.
 * Reads the candidate when it changes the file, the HEAD otherwise.
 */
export function failureSource(diagnostic, changes, { files, read }) {
  const location =
    /^((?:src|server|api|e2e)\/[\w./-]+\.(?:ts|tsx)):([1-9]\d*) /m.exec(
      String(diagnostic ?? ''),
    );
  if (!location) return '';
  const [, path] = location;
  const line = Number(location[2]);
  if (path.split('/').includes('..') || !isInspectable(path)) return '';
  let text = changes?.find((change) => change.path === path)?.text;
  if (typeof text !== 'string') {
    if (files.get(path) !== '100644') return '';
    try {
      text = read(path);
    } catch (error) {
      if (!(error instanceof WorkspaceError)) throw error;
      return '';
    }
  }
  const lines = text.split('\n');
  if (line > lines.length) return '';
  // Start at the enclosing test when it is near, otherwise close to the line.
  let start = Math.max(1, line - 40);
  for (let index = line; index >= start; index--)
    if (/^\s*test(?:\.\w+)?\(/.test(lines[index - 1])) {
      start = index;
      break;
    }
  // Keep the failing line, then spend what is left on the nearest rows.
  const end = Math.min(lines.length, line + 10);
  const row = (index) => `${index}: ${lines[index - 1].slice(0, 1500)}`;
  const rows = [row(line)];
  let size = rows[0].length;
  let above = line - 1;
  let below = line + 1;
  const take = (index, add) => {
    const next = row(index);
    if (size + next.length + 1 > 3000) return false;
    size += next.length + 1;
    add(next);
    return true;
  };
  while (above >= start || below <= end) {
    if (above >= start) {
      if (take(above, (next) => rows.unshift(next))) above--;
      else above = start - 1;
    }
    if (below <= end) {
      if (take(below, (next) => rows.push(next))) below++;
      else below = end + 1;
    }
  }
  const page = rows.join('\n');
  return page ? `${path}:${line}\n${page}` : '';
}

export function snapshot(base, head) {
  const git = (...args) =>
    execFileSync('git', args, { encoding: 'utf8', maxBuffer, timeout: 30_000 });
  const files = new Map(
    git('ls-tree', '-rz', head)
      .split('\0')
      .filter(Boolean)
      .map((entry) => {
        const tab = entry.indexOf('\t');
        return [entry.slice(tab + 1), entry.slice(0, 6)];
      }),
  );
  const read = (path) => {
    if (files.get(path) !== '100644')
      throw new WorkspaceError('일반 파일을 찾을 수 없습니다.');
    const text = git('show', `${head}:${path}`);
    if (text.includes('\0') || Buffer.byteLength(text) > maxFileBytes)
      throw new WorkspaceError('텍스트를 읽을 수 없습니다.');
    return text;
  };
  const diff = () =>
    git('diff', '--no-ext-diff', '--no-textconv', base, head, '--');
  const readUiSpecs = new Set();
  const uiSpecPath = /^e2e\/[\w.-]+\.spec\.ts$/;
  return {
    files,
    read,
    existingBranchEdits() {
      return git('diff', '--name-only', '--no-renames', '-z', base, head)
        .split('\0')
        .filter((path) => isEditable(path) && files.get(path) === '100644')
        .map((path) => ({ path, text: read(path) }));
    },
    missingUiSpec(paths) {
      const changed =
        paths ??
        git('diff', '--name-only', '--no-renames', '-z', base, head).split(
          '\0',
        );
      const changedSpecs = changed.filter((path) => uiSpecPath.test(path));
      const unread = changedSpecs.filter((path) => !readUiSpecs.has(path));
      if (unread.length) return unread.join(', ');
      if (
        readUiSpecs.size === 0 &&
        changed.some((path) => /^(src|server|api|assets|e2e)\//.test(path))
      ) {
        const candidates = [...files.keys()].filter((path) =>
          uiSpecPath.test(path),
        );
        return `변경 동작에 해당하는 테스트 (후보: ${candidates.join(', ')})`;
      }
      return '';
    },
    // A fallback for a result that still has no spec read after the reminder:
    // serves the spec page that most likely covers the change. It only covers
    // the case where no spec was edited; edited specs must be read on request.
    provideUiSpec(paths, issueBody = '') {
      const changed =
        paths ??
        git('diff', '--name-only', '--no-renames', '-z', base, head).split(
          '\0',
        );
      if (readUiSpecs.size || changed.some((path) => uiSpecPath.test(path)))
        return null;
      const specs = [...files.keys()]
        .filter((path) => uiSpecPath.test(path) && files.get(path) === '100644')
        .sort();
      const serve = (path, line) => {
        // Long rows above can push the line out of the page; start at it then.
        const source = read(path);
        const shows = (page) =>
          new RegExp(`^${line}: [^\\n]*\\S`, 'm').test(page);
        let page = outputPage(source, Math.max(1, line - 10), 120);
        if (!shows(page)) page = outputPage(source, line, 120);
        if (!shows(page)) return null;
        readUiSpecs.add(path);
        return { path, line, page };
      };
      // A line the issue gives points at the test itself. A bare path only
      // narrows the search: its first page may hold nothing but imports.
      const named = [];
      for (const [, path, line] of String(issueBody).matchAll(
        /`(e2e\/[\w.-]+\.spec\.ts)(?::(\d+))?`/g,
      )) {
        if (!specs.includes(path)) continue;
        const served = line && serve(path, Number(line));
        if (served) return served;
        if (!named.includes(path)) named.push(path);
      }
      // Look for what the changed sources export or show.
      const terms = new Set();
      for (const path of changed) {
        if (!/^(?:src|server|api)\/.+\.tsx?$/.test(path)) continue;
        if (files.get(path) !== '100644') continue;
        const source = read(path);
        for (const [, name] of source.matchAll(
          /^export\s+(?:async\s+)?(?:function|const|class)\s+([A-Za-z_$][\w$]{3,})/gm,
        ))
          terms.add(name);
        for (const [, , text] of source.matchAll(
          /(['"`])([^'"`\n]*[가-힣]{2,}[^'"`\n]*)\1/g,
        ))
          if (text.length <= 40 && !text.includes('${')) terms.add(text);
        if (terms.size > 200) break;
      }
      const ordered = [
        ...named,
        ...specs.filter((path) => !named.includes(path)),
      ];
      for (const path of ordered) {
        const source = read(path);
        // Imports and setup above the first test do not show what is tested.
        const body =
          source
            .split('\n')
            .findIndex((row) => /^\s*test(?:\.\w+)*\(/.test(row)) + 1;
        if (!body) continue;
        for (const term of terms) {
          const line = findLines(source, term, 50)
            .map((hit) => Number.parseInt(hit, 10))
            .find((hit) => hit >= body);
          const served = line && serve(path, line);
          if (served) return served;
        }
      }
      return null;
    },
    inspect(name, input) {
      if (name === 'read_diff') return outputPage(diff(), input.line, 120);
      if (name === 'read_file' || name === 'find_in_file') {
        if (!isInspectable(input.path))
          return '허용된 소스 및 문서 범위를 벗어난 경로입니다.';
        const source = read(input.path);
        if (name === 'find_in_file') {
          if (!input.text.trim())
            return '검색할 문자열을 한 글자 이상 입력하세요.';
          return searchResult(
            findLines(source, input.text, maxSearchResults + 1),
          );
        }
        const page = outputPage(source, input.line, 120, input.line === -1);
        if (uiSpecPath.test(input.path) && /^\d+: [^\n]*\S/m.test(page))
          readUiSpecs.add(input.path);
        return page;
      }
      if (name === 'search_files') {
        if (!input.text.trim() || /[\r\n]/.test(input.text))
          return '한 줄의 검색 문자열을 입력하세요.';
        const hits = [];
        for (const [path, mode] of files) {
          if (mode !== '100644' || !isInspectable(path)) continue;
          let source;
          try {
            source = read(path);
          } catch (error) {
            if (error instanceof WorkspaceError) continue;
            throw error;
          }
          const matches = findLines(
            source,
            input.text,
            maxSearchResults + 1 - hits.length,
          );
          hits.push(...matches.map((match) => `${path}:${match}`));
          if (hits.length > maxSearchResults) break;
        }
        return searchResult(hits);
      }
      const paths = [...files.keys()].filter(
        (path) =>
          isInspectable(path) &&
          path.toLowerCase().includes(input.query.toLowerCase()),
      );
      const offset = Math.max(0, input.offset);
      const page = paths.slice(offset, offset + 80);
      if (offset + page.length < paths.length)
        page.push(`다음 offset: ${offset + page.length}`);
      return page.join('\n');
    },
  };
}
