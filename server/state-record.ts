import { runIssue } from './model.ts';
import type { Agent, Comment, Region, Run, Stage } from './model.ts';
import type { Party, PartyRole } from './party.ts';

export type AutomationState = {
  issue: number;
  runId: number;
  attempt: number;
  status: string;
  developer?: Agent;
  reviewer?: Agent;
  model?: string;
  pullNumber?: number;
  phase?: string;
  reviewInProgress?: string;
  reasonCode?: string;
  reason?: string;
  base?: string;
  head?: string;
};

// Statuses of the state record that this map can place on a stage.
// awaiting_preview is set here when a record waits for a preview check.
export const commonStages: Record<string, Stage> = {
  queued: 'queued',
  developing: 'developing',
  revising: 'revising',
  recovering: 'revising',
  reviewing: 'reviewing',
  waiting_ci: 'ci',
  awaiting_preview: 'idle',
  ready: 'ci',
  merging: 'merging',
  merged: 'complete',
  reopened: 'idle',
  needs_human: 'attention',
  failed: 'failed',
  waiting_dependency: 'queued',
  waiting_merge: 'merging',
  ci_failed: 'ci',
  repairing_ci: 'revising',
  recovering_base: 'revising',
  stopped: 'attention',
  completed: 'complete',
};

const commonVersion = 1;
const code = /^[a-z]+(?:_[a-z]+)*$/;
const reasonCode = /^[a-z]+(?:_[a-z0-9]+)*$/;
// Older check failure codes kept hyphens from the check identifier.
const checkReasonCode = /^check_[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/;
// The common engine accepts full Git IDs from SHA-1 and SHA-256 repositories.
export const automationCommit = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const utcTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

const commonRequired: Record<string, (value: unknown) => boolean> = {
  version: (value) => value === commonVersion,
  issue: positiveInteger,
  status: (value) => typeof value === 'string' && code.test(value),
  runId: positiveInteger,
  attempt: positiveInteger,
  updatedAt: (value) =>
    typeof value === 'string' &&
    utcTime.test(value) &&
    Number.isFinite(Date.parse(value)),
};

const commonOptional: Record<string, (value: unknown) => boolean> = {
  pullNumber: positiveInteger,
  base: (value) => typeof value === 'string' && automationCommit.test(value),
  head: (value) => typeof value === 'string' && automationCommit.test(value),
  phase: (value) => typeof value === 'string' && code.test(value),
  developer: (value) => value === 'codex' || value === 'claude',
  reviewer: (value) => value === 'codex' || value === 'claude',
  model: (value) => typeof value === 'string',
  reasonCode: (value) =>
    typeof value === 'string' &&
    (reasonCode.test(value) || checkReasonCode.test(value)),
  reason: (value) => typeof value === 'string',
  resumable: (value) => typeof value === 'boolean',
};

const reasonCodeStatuses = ['needs_human', 'failed', 'stopped', 'ci_failed'];

// A record in the shared format is read from `common` alone. Fields outside
// it never fill in or correct a shared field.
function readCommonState(common: unknown): AutomationState | undefined {
  if (typeof common !== 'object' || common === null || Array.isArray(common))
    return;
  const fields = common as Record<string, unknown>;
  for (const [name, valid] of Object.entries(commonRequired))
    if (!Object.hasOwn(fields, name) || !valid(fields[name])) return;
  for (const [name, valid] of Object.entries(commonOptional))
    if (Object.hasOwn(fields, name) && !valid(fields[name])) return;
  const state = fields as AutomationState;
  if (reasonCodeStatuses.includes(state.status) && !state.reasonCode) return;
  // An engine that records a revision as a phase of development is shown
  // like one that records it as a status of its own.
  const revision =
    state.status === 'developing' &&
    (state.phase === 'revision' || state.phase === 'ci_repair');
  // Waiting for a person to check the preview keeps its own display.
  const preview =
    (state.status === 'needs_human' &&
      state.reasonCode === 'awaiting_preview') ||
    (state.status === 'waiting_merge' &&
      state.phase === 'preview' &&
      state.reasonCode === 'waiting_preview');
  const status = revision
    ? 'revising'
    : preview
      ? 'awaiting_preview'
      : state.status;
  return {
    issue: state.issue,
    runId: state.runId,
    attempt: state.attempt,
    status,
    // The recorded head is the one the review in progress is reading.
    reviewInProgress: status === 'reviewing' ? state.head : undefined,
    pullNumber: state.pullNumber,
    base: state.base,
    head: state.head,
    phase: state.phase,
    developer: state.developer,
    reviewer: state.reviewer,
    model: state.model,
    reasonCode: state.reasonCode,
    reason: state.reason,
  };
}

// A waiting checkpoint can name its next phase without running it.
export function checkpointPartyRole(
  state: AutomationState,
): PartyRole | undefined {
  const { status, phase } = state;
  switch (status) {
    case 'reviewing':
      return (!phase || phase === 'review') && state.reviewInProgress
        ? 'reviewer'
        : undefined;
    case 'merging':
      return !phase || phase === 'merge' ? 'leader' : undefined;
    case 'recovering_base':
      return phase === 'base_refresh' ? 'leader' : undefined;
    case 'repairing_ci':
      return !phase || phase === 'ci_repair' ? 'developer' : undefined;
    case 'developing':
    case 'revising':
    case 'recovering':
      switch (phase) {
        case 'preflight':
        case 'publication':
        case 'base_refresh':
          return 'leader';
        case 'validation':
          return 'validator';
        case 'development':
        case 'revision':
        case 'ci_repair':
          return 'developer';
      }
  }
}

export function recordCheckpointParty(party: Party, state: AutomationState) {
  const role = checkpointPartyRole(state);
  if (!['queued', 'waiting_dependency', 'reopened'].includes(state.status))
    party.record('leader', 'github');
  if (role === 'validator') party.record('validator', 'github');
  if (role === 'developer')
    party.record(
      'developer',
      state.developer,
      state.model?.trim() || undefined,
    );
  if (role === 'reviewer')
    party.record('reviewer', state.reviewer, state.model?.trim() || undefined);
}

const modelSteps: Record<string, 'developer' | 'reviewer'> = {
  '최초 개발': 'developer',
  '로컬 검사 보완': 'developer',
  '리뷰 반영': 'developer',
  'CI 보완': 'developer',
  '독립 리뷰': 'reviewer',
  '추가 독립 리뷰': 'reviewer',
};

function modelProvider(model: string): Agent | undefined {
  if (model.startsWith('gpt-')) return 'codex';
  if (model.startsWith('claude-')) return 'claude';
}

// The engine's status comment lists each step whose model was called, with
// the model that answered and the number of calls. It names no HEAD or
// attempt, so it restores participation but never activity.
export function checkpointModelHistory(comment: Comment, region: Region) {
  if (!readState(comment, region)) return [];
  const summaries = comment.body
    .split(/\r?\n/)
    .filter((line) => line.startsWith('모델 구성 '));
  if (summaries.length !== 1) return [];
  return summaries[0].split(' · ').flatMap((entry) => {
    const step =
      /^(.+?) (?:요청 \S+ → 응답 )?([A-Za-z0-9][\w.:/-]*) \([1-9]\d*회\)$/.exec(
        entry,
      );
    if (!step || !Object.hasOwn(modelSteps, step[1])) return [];
    const model = step[2];
    return [
      { role: modelSteps[step[1]], model, provider: modelProvider(model) },
    ];
  });
}

// Read from a trusted checkpoint comment. This records participation only.
export function checkpointShowsLocalCheck(body: string) {
  return (
    /^최근 보완 · validation · check_[a-z][a-z0-9_-]* · passed\r?$/m.test(
      body,
    ) ||
    /^전체 보완 [^\r\n]* · 로컬 검사 보완 [1-9]\d*회(?:[ (]|\r?$)/m.test(body)
  );
}

export type StateReading =
  | { kind: 'common'; state: AutomationState }
  // The record cannot be read: it has no shared fields, or it declares the
  // shared format but breaks it. Only its workflow run is shown.
  | { kind: 'unsupported'; issue: number };

export function classifyState(
  comment: Comment,
  region: Region,
): StateReading | undefined {
  if (comment.user?.login !== 'github-actions[bot]') return;
  const prefix = `<!-- ${region.slug.split('/')[1]}-ai-state:`;
  const offset = comment.body?.lastIndexOf(prefix) ?? -1;
  if (offset < 0) return;
  const marker = comment.body
    .slice(offset + prefix.length)
    .match(/^([a-zA-Z0-9+/=]+) -->\s*$/);
  if (!marker) return;
  const issue = Number(comment.issue_url.split('/').pop());
  let record: unknown;
  try {
    record = JSON.parse(Buffer.from(marker[1], 'base64').toString('utf8'));
  } catch {
    return;
  }
  if (typeof record !== 'object' || record === null || Array.isArray(record))
    return;
  if (Object.hasOwn(record, 'common')) {
    const state = readCommonState((record as { common: unknown }).common);
    return state &&
      state.issue === issue &&
      Object.hasOwn(commonStages, state.status)
      ? { kind: 'common', state }
      : { kind: 'unsupported', issue };
  }
  // A record for this issue without shared fields still replaces the records
  // written before it. Showing those would present a past state as current.
  if ((record as { issue?: unknown }).issue === issue)
    return { kind: 'unsupported', issue };
}

export function readState(comment: Comment, region: Region) {
  const reading = classifyState(comment, region);
  return reading?.kind === 'common' ? reading.state : undefined;
}

type StateRecord = { state: AutomationState; comment: Comment };

type IssueAutomation = {
  runs: Run[];
  records: StateRecord[];
  run?: Run;
  record?: StateRecord;
};

export function stateMatchesRun(state: AutomationState, run: Run) {
  return state.runId === run.id && state.attempt === run.run_attempt;
}

export function selectIssueAutomation(
  region: Region,
  runs: Run[],
  comments: Comment[],
) {
  const byIssue = new Map<number, IssueAutomation>();
  function forIssue(number: number) {
    let entry = byIssue.get(number);
    if (!entry) {
      entry = { runs: [], records: [] };
      byIssue.set(number, entry);
    }
    return entry;
  }

  const previewFollowUps = new Map<number, Run>();
  // Latest attempt of each run that another workflow started. Such a run
  // carries the default branch and no PR, so only a checkpoint can place it.
  const followUps = new Map<number, Run>();
  for (const run of runs) {
    const number = runIssue(run);
    if (number !== undefined) forIssue(number).runs.push(run);
    if (
      run.event === 'workflow_run' &&
      run.run_attempt > (followUps.get(run.id)?.run_attempt ?? 0)
    )
      followUps.set(run.id, run);
    if (
      run.event === 'workflow_run' &&
      run.path.split('@')[0] ===
        '.github/workflows/ai-development-ci-followup.yml' &&
      run.run_attempt > (previewFollowUps.get(run.id)?.run_attempt ?? 0)
    ) {
      previewFollowUps.set(run.id, run);
    }
  }
  // An unsupported record hides the records written before it on the same
  // issue, so that an older record is not shown as the current state.
  const unsupported = new Map<number, number>();
  for (const comment of comments) {
    const reading = classifyState(comment, region);
    if (reading?.kind !== 'unsupported') continue;
    const updated = Date.parse(comment.updated_at);
    unsupported.set(
      reading.issue,
      Math.max(
        unsupported.get(reading.issue) ?? -Infinity,
        Number.isNaN(updated) ? Infinity : updated,
      ),
    );
  }
  for (const comment of comments) {
    const state = readState(comment, region);
    if (!state) continue;
    const hidden = unsupported.get(state.issue);
    if (hidden !== undefined && !(Date.parse(comment.updated_at) > hidden))
      continue;
    const entry = forIssue(state.issue);
    entry.records.push({ state, comment });
    // This follow-up has no issue number in its run title. The bot checkpoint
    // associates it with the issue; selection below still compares attempts.
    const followUp =
      state.status === 'awaiting_preview' && previewFollowUps.get(state.runId);
    if (followUp) entry.runs.push(followUp);
  }

  for (const entry of byIssue.values()) {
    entry.records.sort(
      (a, b) =>
        b.state.runId - a.state.runId ||
        b.state.attempt - a.state.attempt ||
        Date.parse(b.comment.updated_at) - Date.parse(a.comment.updated_at),
    );
    // A follow-up run that is revising or reviewing has no issue number in
    // its title either. The latest checkpoint places it while it names the
    // same run and attempt and the run is still in progress.
    const latest = entry.records[0]?.state;
    const working =
      latest &&
      ['revising', 'reviewing'].includes(commonStages[latest.status]) &&
      followUps.get(latest.runId);
    if (
      working &&
      stateMatchesRun(latest, working) &&
      working.status === 'in_progress' &&
      working.conclusion !== 'skipped' &&
      !entry.runs.includes(working)
    )
      entry.runs.push(working);
    const latestAttempts = new Map<number, Run>();
    for (const run of entry.runs) {
      const previous = latestAttempts.get(run.id);
      if (!previous || run.run_attempt > previous.run_attempt)
        latestAttempts.set(run.id, run);
    }
    const candidates = [...latestAttempts.values()].sort((a, b) => b.id - a.id);
    // Run IDs reflect trigger order, not when work actually started.
    const active = candidates
      .filter(
        (run) => run.status === 'in_progress' && run.conclusion !== 'skipped',
      )
      .map((run) => {
        const start = Date.parse(run.run_started_at ?? '');
        return { run, start: Number.isNaN(start) ? -Infinity : start };
      })
      .sort((a, b) =>
        a.start === b.start ? b.run.id - a.run.id : b.start - a.start,
      )[0]?.run;
    if (active) {
      entry.run = active;
      entry.record = entry.records.find(({ state }) =>
        stateMatchesRun(state, active),
      );
      continue;
    }

    const records = entry.records.filter(({ state }) => {
      const run = latestAttempts.get(state.runId);
      if (!run) return true;
      const attempt = state.attempt;
      return (
        attempt > run.run_attempt ||
        (attempt === run.run_attempt && run.conclusion !== 'skipped')
      );
    });

    const record = records[0];

    // A parallel trigger can exit without writing a checkpoint. A newer
    // success alone does not clear a recorded failure or request for help.
    const run = candidates.find(
      (candidate) =>
        candidate.conclusion !== 'skipped' &&
        (candidate.conclusion !== 'cancelled' ||
          entry.records.some(({ state }) =>
            stateMatchesRun(state, candidate),
          )) &&
        !(
          record &&
          candidate.id > record.state.runId &&
          (record.state.status === 'needs_human' ||
            record.state.status === 'failed') &&
          candidate.conclusion === 'success'
        ),
    );
    if (
      record &&
      (!run ||
        stateMatchesRun(record.state, run) ||
        record.state.runId > run.id ||
        (record.state.runId === run.id &&
          record.state.attempt > run.run_attempt))
    ) {
      entry.record = record;
      // The checkpoint can be newer than the available Actions snapshot.
      if (run && stateMatchesRun(record.state, run)) entry.run = run;
    } else {
      // Keep reporting cancellation when there is no better evidence of work.
      entry.run =
        run ??
        candidates.find((candidate) => candidate.conclusion === 'cancelled');
    }
  }
  return byIssue;
}
