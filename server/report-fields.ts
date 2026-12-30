import { branchListCachePath, repositoryCachePath } from './refresh-cache.ts';

// The refresh ticket carries GitHub responses through the browser tab, so it
// keeps only the fields the report reads. Whole responses exceed the ticket
// size limits.
type Row = Record<string, unknown>;

function row(value: unknown): Row | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Row)
    : undefined;
}

function pick(value: unknown, keys: string[]) {
  const source = row(value);
  if (!source) return value;
  const result: Row = {};
  for (const key of keys) if (key in source) result[key] = source[key];
  return result;
}

function nested(
  target: unknown,
  key: string,
  compact: (value: unknown) => unknown,
) {
  const source = row(target);
  if (source && source[key] != null) source[key] = compact(source[key]);
}

function list(value: unknown, compact: (value: unknown) => unknown) {
  return Array.isArray(value) ? value.map(compact) : value;
}

function issue(value: unknown) {
  const result = pick(value, [
    'number',
    'title',
    'html_url',
    'state',
    'state_reason',
    'pull_request',
    'user',
    'labels',
    'comments',
    'updated_at',
    'sub_issues_summary',
  ]);
  // Only its presence marks an issue row as a pull request.
  nested(result, 'pull_request', () => ({}));
  nested(result, 'user', (user) => pick(user, ['login']));
  nested(result, 'labels', (labels) =>
    list(labels, (label) => pick(label, ['name'])),
  );
  nested(result, 'sub_issues_summary', (summary) =>
    pick(summary, ['total', 'completed']),
  );
  return result;
}

function branch(value: unknown) {
  const result = pick(value, ['ref', 'sha', 'repo']);
  nested(result, 'repo', (repo) => pick(repo, ['full_name']));
  return result;
}

function pull(value: unknown) {
  const result = pick(value, [
    'number',
    'title',
    'html_url',
    'state',
    'draft',
    'body',
    'user',
    'head',
    'base',
    'merge_commit_sha',
    'merged_at',
    'closed_at',
    'updated_at',
  ]);
  nested(result, 'user', (user) => pick(user, ['login', 'type']));
  nested(result, 'head', branch);
  nested(result, 'base', branch);
  return result;
}

function run(value: unknown) {
  const result = pick(value, [
    'id',
    'run_attempt',
    'name',
    'display_title',
    'path',
    'event',
    'html_url',
    'status',
    'conclusion',
    'created_at',
    'run_started_at',
    'updated_at',
    'head_branch',
    'head_sha',
    'pull_requests',
  ]);
  nested(result, 'pull_requests', (pulls) =>
    list(pulls, (entry) => pick(entry, ['number'])),
  );
  return result;
}

function comment(value: unknown) {
  const result = pick(value, [
    'body',
    'user',
    'issue_url',
    'html_url',
    'created_at',
    'updated_at',
  ]);
  nested(result, 'user', (user) => pick(user, ['login']));
  const source = row(result);
  // Status records and preview notices are read only from the Actions bot.
  if (
    source &&
    row(source.user)?.login !== 'github-actions[bot]' &&
    typeof source.body === 'string'
  )
    source.body = '';
  return result;
}

export function compactReportBody(path: string, body: unknown) {
  if (path === repositoryCachePath)
    return pick(body, ['default_branch', 'private']);
  const branchHead = (value: unknown) => {
    const result = pick(value, ['name', 'commit']);
    nested(result, 'commit', (commit) => pick(commit, ['sha']));
    return result;
  };
  if (path === branchListCachePath) return list(body, branchHead);
  if (path.startsWith('/branches/')) return branchHead(body);
  if (path.startsWith('/compare/')) return pick(body, ['ahead_by']);
  if (path.includes('/comments?')) return list(body, comment);
  if (path.startsWith('/commits/')) {
    const result = pick(body, ['check_runs']);
    nested(result, 'check_runs', (checks) =>
      list(checks, (check) => {
        const fields = pick(check, ['head_sha', 'conclusion', 'app']);
        nested(fields, 'app', (app) => pick(app, ['slug']));
        return fields;
      }),
    );
    return result;
  }
  if (path.startsWith('/pulls?')) return list(body, pull);
  if (path.startsWith('/actions/runs?')) {
    const result = pick(body, ['workflow_runs']);
    nested(result, 'workflow_runs', (runs) => list(runs, run));
    return result;
  }
  if (path.startsWith('/issues'))
    return Array.isArray(body) ? body.map(issue) : issue(body);
  return body;
}
