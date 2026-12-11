import { indexPulls, pullIssue } from './pull-index.ts';
export { linkedPullIssues, pullIssue } from './pull-index.ts';
import type { BranchInventory, BranchPull } from './branch-roads.ts';
import type { BranchWorkflows } from './palace-health.ts';
import { summarizeActivity } from './activity.ts';
import type { ActivityProfile, PullActivity } from './activity.ts';

export type Region = {
  slug: string;
  name: string;
};

export type Repository = { slug: string; private: boolean };
export type RepositoryPage = { repositories: Repository[]; next?: string };

export function repositoryOwner(value: string) {
  const owner = value.trim();
  return /^[a-z\d][a-z\d-]{0,38}$/i.test(owner)
    ? owner.toLowerCase()
    : undefined;
}

export function repositorySlug(value: string) {
  const match = /^([a-z\d][a-z\d-]{0,38})\/([a-z\d_.-]{1,100})$/i.exec(value);
  if (!match || match[2] === '.' || match[2] === '..') return undefined;
  return `${match[1]}/${match[2]}`.toLowerCase();
}

export function repositoryInput(value: string) {
  const input = value.trim();
  const url = /^https?:\/\/github\.com\/([^?#]+)\/?$/i.exec(input);
  return repositorySlug(
    url ? url[1].replace(/\/$/, '').replace(/\.git$/i, '') : input,
  );
}

export function repositoryRegion(slug: string): Region {
  const [, name] = slug.split('/');
  return { slug, name };
}
export type Stage =
  | 'idle'
  | 'queued'
  | 'developing'
  | 'revising'
  | 'reviewing'
  | 'ci'
  | 'deploying'
  | 'merging'
  | 'complete'
  | 'returned'
  | 'failed'
  | 'attention';
export const stages: Record<Stage, string> = {
  idle: '대기',
  queued: '출정 준비',
  developing: '모험가 전투',
  revising: '재전투',
  reviewing: '모험가 검토',
  ci: '시련의 관문',
  merging: '공략 결과 병합 중',
  deploying: '포탈 개방',
  complete: '전투 승리',
  returned: '귀환',
  failed: '실행 실패',
  attention: '개입 필요',
};

export type Agent = 'codex' | 'claude';
export type AdventurerRole = 'develop' | 'review';
export type Adventurer = {
  agent: Agent;
  roles: AdventurerRole[];
  active?: AdventurerRole;
  fallen?: boolean;
};
export type Source = { title: string; url: string; status?: string };
export type WorkflowRunRecord = Source & { startedAt?: string };
export type ActivityKind = 'commits' | 'comments' | 'reviews';
export type ActivityCounts = Partial<Record<ActivityKind, number>>;
export type ActivityEntry = Source & {
  author?: string;
  body?: string;
  at?: string;
};
export type ActivityPage = { entries: ActivityEntry[]; next?: number };

export type RecoveryBadge = {
  kind:
    | 'pending'
    | 'waiting'
    | 'repairing'
    | 'checking'
    | 'stopped'
    | 'failed'
    | 'preview'
    | 'unverified';
  stageLabel?: string;
  previewUrl?: string;
  reason?: string;
  attempt?: number;
  limit?: number;
};

export type SubIssue = {
  number: number;
  title: string;
  url: string;
  state: Issue['state'];
  stateReason?: Issue['state_reason'];
};

export type SubIssueList = {
  items: SubIssue[];
  // Omitted only when the full direct-child list is known.
  nextPage?: number;
};

export type Quest = {
  number: number;
  title: string;
  url: string;
  stage: Stage;
  state: Issue['state'];
  stateReason?: Issue['state_reason'];
  released?: boolean;
  victory?: boolean;
  adventurers?: Adventurer[];
  issueLeader?: 'active' | 'resting';
  issueAutomationRun?: Source & { label: string };
  workActive?: boolean;
  lastConfirmedAt?: string;
  automationPulls?: number[];
  issueCIStatus?: 'waiting' | 'running' | 'passed' | 'finished';
  activities?: ActivityCounts;
  activity?: ActivityProfile;
  reopened?: boolean;
  workPull?: number;
  currentWorkPull?: number;
  recoveryBadge?: RecoveryBadge;
  issueRecoveryBadge?: RecoveryBadge;
  workReviewer?: Agent;
  issueComments?: number;
  subIssueCount?: number;
  subIssues?: SubIssueList;
  parent?: number;
  reason?: string;
  reasonIsFallback?: true;
  detail?: string;
  evidence?: Source;
  automationStatus?: Source & { status: string };
  developer?: Agent;
  reviewer?: Agent;
  review?: string;
  pulls: (Source & {
    number: number;
    mergeSha?: string;
    activities?: ActivityCounts;
  })[];
  commit?: Source;
  runs: WorkflowRunRecord[];
};
export type PullQuest = Source & {
  number: number;
  draft: boolean;
  merged?: boolean;
  cancelled?: boolean;
  finishedAt?: string;
  issues?: number[];
  adventurers?: Adventurer[];
  quality?: Stage;
  recoveryBadge?: RecoveryBadge;
  ciQueued?: boolean;
  ciParticipated?: boolean;
  automationParticipated?: boolean;
  automationActive?: boolean;
  head?: string;
  workActive?: boolean;
  lastConfirmedAt?: string;
  reason?: string;
  activity?: ActivityProfile;
  activities?: ActivityCounts;
  stage: Stage;
  author?: Agent;
  reviewer?: Agent;
  review?: string;
  runs: WorkflowRunRecord[];
};

export type PullLinks = {
  previewReadyHead?: string;
  commitCoauthors?: Agent[];
  reviewParticipants?: Agent[];
  activity?: PullActivity;
  issues: number[];
  activities?: ActivityCounts;
  reviewer?: Agent;
  review?: string;
};

export type Report = {
  quests: Quest[];
  pullQuests?: PullQuest[];
  forges?: PullQuest[];
  branchInventory?: BranchInventory & { private?: boolean };
  branchPulls?: BranchPull[];
  branchWorkflows?: BranchWorkflows[];
  tags?: { name: string; committedAt?: string }[];
  tagsPartial?: boolean;
  releases: Release[];
  updatedAt: string;
  unverified?: { issues: number[]; pulls: number[] };
  warnings: string[];
};

export type Issue = {
  number: number;
  title: string;
  html_url: string;
  state: string;
  state_reason?: string | null;
  pull_request?: unknown;
  user?: { login: string } | null;
  labels: { name: string }[];
  comments?: number;
  updated_at?: string;
  sub_issues_summary?: { total: number };
};
export type Pull = {
  number: number;
  title: string;
  html_url: string;
  state: string;
  draft: boolean;
  body: string | null;
  user?: { login: string; type?: string };
  head: { ref: string; sha: string; repo?: { full_name: string } | null };
  base?: { ref: string; repo?: { full_name: string } | null };
  merge_commit_sha?: string;
  merged_at?: string | null;
  closed_at?: string | null;
  updated_at: string;
};
export type Run = {
  id: number;
  run_attempt: number;
  name: string;
  display_title: string;
  path: string;
  event: string;
  html_url: string;
  status: string;
  conclusion: string | null;
  created_at: string;
  run_started_at?: string | null;
  updated_at: string;
  head_branch: string;
  head_sha: string;
  pull_requests: { number: number }[];
};
export type Comment = {
  body: string;
  user?: { login: string };
  issue_url: string;
  html_url: string;
  created_at?: string;
  updated_at: string;
};
export type Release = Source & { stage: 'complete'; sha?: string; at?: string };
type AutomationState = {
  // Set when the record was read from the shared format.
  common?: true;
  issue: number;
  runId: number;
  attempt?: number;
  status: string;
  developer?: Agent;
  reviewer?: Agent;
  pullNumber?: number;
  phase?: string;
  recovery?: {
    pending?: string;
    ciReviewHead?: string;
    ciRepair?: {
      sourceHead: string;
      ciAttempt?: string;
      runId: number;
      attempt: number;
      limit: number;
    };
  };
  reviewInProgress?: string;
  reason?: string;
  detail?: string;
  base?: string;
  head?: string;
  reviews?: { head: string; result?: { status: string } }[];
};

const automationStages: Record<string, Stage> = {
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
};

function completionWorkflow(run: Run) {
  return run.path.split('@')[0] === '.github/workflows/ai-completion.yml';
}

function completionIssue(run: Run) {
  const match =
    /^(?:AI completion for Issue|AI 개발 머지 및 종료 · 이슈) #([1-9]\d*)$/.exec(
      run.display_title,
    );
  return match ? Number(match[1]) : undefined;
}

export function runIssue(run: Run) {
  if (run.path.split('@')[0] !== '.github/workflows/ai-development.yml') return;
  // Completion and sync runs do not assign a developer or reviewer.
  const match =
    /^(?:AI development (?:for Issue|· (?:Develop and review|dependency|restart|review|refresh) · Issue)|AI 자동 개발 · 이슈) #(\d+)$/.exec(
      run.display_title,
    );
  return match ? Number(match[1]) : undefined;
}

export function pullActor(login?: string, type?: string): Agent | undefined {
  const account = login?.toLowerCase();
  if (type !== 'Bot' && !account?.endsWith('[bot]')) return;
  switch (account) {
    case 'codex':
    case 'codex[bot]':
    case 'chatgpt-codex-connector':
    case 'chatgpt-codex-connector[bot]':
      return 'codex';
    case 'claude':
    case 'claude[bot]':
    case 'claude-code':
    case 'claude-code[bot]':
      return 'claude';
  }
}

// Statuses of the shared record format that this map can place on a stage.
// Project statuses in automationStages stay valid in both formats.
const commonStages: Record<string, Stage> = {
  ...automationStages,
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
const commit = /^[a-f0-9]{40}$/;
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
  base: (value) => typeof value === 'string' && commit.test(value),
  head: (value) => typeof value === 'string' && commit.test(value),
  phase: (value) => typeof value === 'string' && code.test(value),
  developer: (value) => value === 'codex' || value === 'claude',
  reviewer: (value) => value === 'codex' || value === 'claude',
  model: (value) => typeof value === 'string',
  reasonCode: (value) => typeof value === 'string' && code.test(value),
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
  const state = fields as AutomationState & { reasonCode?: string };
  if (reasonCodeStatuses.includes(state.status) && !state.reasonCode) return;
  // An engine that records a revision as a phase of development is shown
  // like one that records it as a status of its own.
  const revision =
    state.status === 'developing' &&
    (state.phase === 'revision' || state.phase === 'ci_repair');
  // Waiting for a person to check the preview keeps its own display.
  const preview =
    state.status === 'needs_human' && state.reasonCode === 'awaiting_preview';
  const status = revision
    ? 'revising'
    : preview
      ? 'awaiting_preview'
      : state.status;
  return {
    common: true,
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
    reason: state.reason,
  };
}

function readLegacyState(
  record: Record<string, unknown>,
): AutomationState | undefined {
  const {
    run: alias,
    pr,
    pull,
    ...state
  } = record as AutomationState & {
    run?: unknown;
    pr?: unknown;
    pull?: unknown;
  };
  const run =
    typeof alias === 'string' && String(Number(alias)) === alias
      ? Number(alias)
      : alias;
  const runId = state.runId === undefined ? run : state.runId;
  const pullNumber = state.pullNumber ?? pr ?? pull;
  if (
    positiveInteger(runId) &&
    (alias === undefined || run === runId) &&
    (state.attempt === undefined || positiveInteger(state.attempt)) &&
    typeof state.status === 'string' &&
    Object.hasOwn(automationStages, state.status)
  )
    return {
      ...state,
      runId,
      pullNumber: positiveInteger(pullNumber) ? pullNumber : undefined,
    };
}

export type StateReading =
  | { kind: 'common' | 'legacy'; state: AutomationState }
  // The record declares the shared format but cannot be read as one. It is
  // not read as a legacy record either; only its workflow run is shown.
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
  const state = readLegacyState(record as Record<string, unknown>);
  if (state && state.issue === issue) return { kind: 'legacy', state };
}

export function readState(comment: Comment, region: Region) {
  const reading = classifyState(comment, region);
  return reading && reading.kind !== 'unsupported' ? reading.state : undefined;
}

type StateRecord = { state: AutomationState; comment: Comment };

type RoleProgress = {
  status: 'developing' | 'revising' | 'reviewing';
  agent: Agent;
  role: AdventurerRole;
};

function roleProgress({ comment }: StateRecord): RoleProgress[] {
  // Only read the progress list in the comment that supplied the checkpoint.
  const lists = (comment.body ?? '').matchAll(
    /<details>\s*<summary>진행 기록<\/summary>([\s\S]*?)<\/details>|^\*\*진행 기록\*\*[ \t]*\r?\n((?:(?:[ \t]*\r?\n)*[ \t]*- [^\r\n]*(?:\r?\n|$))+)/gm,
  );
  const records: RoleProgress[] = [];
  for (const [, html, markdown] of lists) {
    for (const line of (html ?? markdown).split(/\r?\n/)) {
      const development =
        /^- \d{2}:\d{2} (developing|revising) · (Codex|Claude) 개발 \d+\/\d+회차입니다\.$/.exec(
          line.trim(),
        );
      if (development) {
        records.push({
          status: development[1] === 'developing' ? 'developing' : 'revising',
          agent: development[2] === 'Codex' ? 'codex' : 'claude',
          role: 'develop',
        });
        continue;
      }
      const review =
        /^- \d{2}:\d{2} reviewing · PR #\d+의 현재 HEAD를 (Codex|Claude)가 검토합니다\.$/.exec(
          line.trim(),
        );
      if (review)
        records.push({
          status: 'reviewing',
          agent: review[1] === 'Codex' ? 'codex' : 'claude',
          role: 'review',
        });
    }
  }
  return records;
}

function attemptRoleProgress(
  { state, comment }: StateRecord,
  slug: string,
  pullNumber?: number,
) {
  const sections = (comment.body ?? '').split(
    /(?=^[ \t]*(?:#{1,6}[ \t]+|<summary>|\*\*(?=[^\r\n]*\*\*)))/gm,
  );
  const executionHeading =
    /^[ \t]*(?:#{1,6}[ \t]+|<summary>|\*\*)[^\r\n]*(?:실행|Actions|\bRun\b|\d+\s*차)/i;
  const attemptLink =
    /(?:^|[ \t(<])https:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/actions\/runs\/(\d+)\/attempts\/(\d+)(?=[)\s>]|$)/m;
  const blocks = sections.flatMap((section, index) => {
    if (!executionHeading.test(section)) return [];
    // The first link identifies the execution. Later links can cite failed CI.
    const link = attemptLink.exec(section);
    if (!link) return [];
    const [, repository, runId, attempt] = link;
    return [{ section, index, repository, runId, attempt }];
  });
  if (!blocks.length) return;
  const matching = blocks.filter(
    ({ repository, runId, attempt }) =>
      repository.toLowerCase() === slug.toLowerCase() &&
      Number(runId) === state.runId &&
      Number(attempt) === (state.attempt ?? 1),
  );
  if (!matching.length) return { current: [], earlierDevelopers: [] };

  const records: RoleProgress[] = [];
  // The summary describes the checkpoint, not one of the older execution logs.
  // Only accept it when the comment also contains this checkpoint's attempt.
  const status = state.status;
  if (status === 'developing' || status === 'revising') {
    // A status heading can say “1차 실행” without starting an execution log.
    const progressHeading = sections.findIndex((section) =>
      /^[ \t]*\*\*진행 기록\*\*[ \t]*(?:\r?\n|$)/.test(section),
    );
    const summaryEnd =
      progressHeading < 0
        ? blocks[0].index
        : Math.min(progressHeading, blocks[0].index);
    const summary = [
      ...sections.slice(0, summaryEnd),
      ...matching.map(({ section }) => section),
    ]
      .join('')
      .split(/\r?\n/);
    for (const line of summary) {
      const candidate =
        /^(?:>\s*)?(?:[-*]\s+)?(?:(?:\*\*[^*]+\*\*|현재 상태|사유|요약|개발 중|수정 중)\s*[:·]?\s*)?(Codex|Claude) 개발 후보 \d+회차입니다\.$/.exec(
          line.trim(),
        );
      if (candidate)
        records.push({
          status,
          agent: candidate[1] === 'Codex' ? 'codex' : 'claude',
          role: 'develop',
        });
    }
  }

  const earlierDevelopers = new Set<Agent>();
  for (const { section, repository, runId, attempt } of blocks) {
    if (repository.toLowerCase() !== slug.toLowerCase()) continue;
    const earlier =
      Number(runId) < state.runId ||
      (Number(runId) === state.runId && Number(attempt) < (state.attempt ?? 1));
    const current =
      Number(runId) === state.runId && Number(attempt) === (state.attempt ?? 1);
    if (!current && !earlier) continue;
    if (
      earlier &&
      (!pullNumber ||
        !section
          .toLowerCase()
          .includes(
            `[pr #${pullNumber}](https://github.com/${slug.toLowerCase()}/pull/${pullNumber})`,
          ))
    )
      continue;
    for (const line of section.split(/\r?\n/)) {
      const entry =
        /^- (?:\d{2}:\d{2}(?::\d{2})?\s+(?:·\s+)?)?(?:\*\*)?(개발 중|(?:추가 )?수정 중|리뷰 중)(?:\*\*)? · (.+)$/.exec(
          line.trim(),
        );
      if (!entry) continue;
      const [, label, message] = entry;
      if (label === '리뷰 중') {
        if (earlier) continue;
        const review =
          /^PR #(\d+)의 현재 HEAD를 (Codex|Claude)가 검토합니다\.(?: · \[PR #\1\]\(https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/\1\))?$/.exec(
            message,
          );
        if (
          review &&
          (!review[3] || review[3].toLowerCase() === slug.toLowerCase())
        )
          records.push({
            status: 'reviewing',
            agent: review[2] === 'Codex' ? 'codex' : 'claude',
            role: 'review',
          });
      } else {
        const development =
          /^(Codex|Claude) 개발 (?:후보 )?\d+(?:\/\d+)?회차입니다\.$/.exec(
            message,
          ) ??
          /^격리 검사 [\w:.-]+ 실패를 (Codex|Claude)가 보완합니다 \(\d+\/\d+회\)\.$/.exec(
            message,
          );
        if (!development) continue;
        const agent = development[1] === 'Codex' ? 'codex' : 'claude';
        if (earlier) earlierDevelopers.add(agent);
        else
          records.push({
            status: label === '개발 중' ? 'developing' : 'revising',
            agent,
            role: 'develop',
          });
      }
    }
  }
  return { current: records, earlierDevelopers: [...earlierDevelopers] };
}

function progressBelongsToAttempt(record: StateRecord, run: Run) {
  if (!stateMatchesRun(record.state, run)) return false;
  const started = Date.parse(run.run_started_at ?? '');
  const created = Date.parse(record.comment.created_at ?? '');
  // Editing a checkpoint can replace its marker without replacing its log.
  // HH:mm entries cannot date individual lines in a reused comment.
  return Number.isFinite(started) && created >= started;
}

type IssueAutomation = {
  runs: Run[];
  records: StateRecord[];
  run?: Run;
  record?: StateRecord;
};

export function stateMatchesRun(state: AutomationState, run: Run) {
  return state.runId === run.id && (state.attempt ?? 1) === run.run_attempt;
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
  for (const run of runs) {
    const number = runIssue(run);
    if (number !== undefined) forIssue(number).runs.push(run);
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
    const latestAttempts = new Map<number, Run>();
    for (const run of entry.runs) {
      const previous = latestAttempts.get(run.id);
      if (!previous || run.run_attempt > previous.run_attempt)
        latestAttempts.set(run.id, run);
    }
    const candidates = [...latestAttempts.values()].sort((a, b) => b.id - a.id);
    entry.records.sort(
      (a, b) =>
        b.state.runId - a.state.runId ||
        (b.state.attempt ?? 1) - (a.state.attempt ?? 1) ||
        Date.parse(b.comment.updated_at) - Date.parse(a.comment.updated_at),
    );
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
      const attempt = state.attempt ?? 1;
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
            (record.state.status === 'failed' &&
              !record.state.recovery?.pending)) &&
          candidate.conclusion === 'success'
        ),
    );
    if (
      record &&
      (!run ||
        stateMatchesRun(record.state, run) ||
        record.state.runId > run.id ||
        (record.state.runId === run.id &&
          (record.state.attempt ?? 1) > run.run_attempt))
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

export function runStage(run: Pick<Run, 'status' | 'conclusion'>): Stage {
  if (run.status === 'action_required' || run.conclusion === 'action_required')
    return 'attention';
  if (run.status !== 'completed')
    return run.status === 'in_progress' ? 'developing' : 'queued';
  if (
    ['failure', 'timed_out', 'startup_failure', 'stale'].includes(
      run.conclusion ?? '',
    )
  )
    return 'failed';
  if (run.conclusion === 'cancelled') return 'attention';
  return run.conclusion === 'success' ? 'complete' : 'idle';
}

function runSource(run: Run): WorkflowRunRecord {
  return {
    title: run.name,
    url: run.html_url,
    status:
      run.status === 'completed' ? (run.conclusion ?? run.status) : run.status,
    startedAt: run.run_started_at ?? undefined,
  };
}

function latestWorkflowRuns(runs: WorkflowRunRecord[]): WorkflowRunRecord[] {
  return runs
    .map((run) => {
      const start = Date.parse(run.startedAt ?? '');
      return { run, start: Number.isNaN(start) ? -Infinity : start };
    })
    .sort((a, b) => (a.start === b.start ? 0 : b.start - a.start))
    .slice(0, 8)
    .map(({ run }) => run);
}

function automationRunParticipated(run: Run) {
  return (
    run.conclusion !== 'skipped' &&
    (run.status === 'in_progress' || run.status === 'completed')
  );
}

function referencesPull(run: Run, pull: Pull) {
  return run.pull_requests.some(({ number }) => number === pull.number);
}

const recoveryStages: Record<RecoveryBadge['kind'], Stage> = {
  pending: 'queued',
  failed: 'failed',
  waiting: 'queued',
  repairing: 'revising',
  checking: 'ci',
  stopped: 'attention',
  preview: 'idle',
  unverified: 'idle',
};

function confirmedIntervention(
  state: AutomationState | undefined,
  developmentFailed: boolean,
  failureReason?: string,
): RecoveryBadge | undefined {
  const reason = typeof state?.reason === 'string' ? state.reason : undefined;
  if (state?.status === 'needs_human') return { kind: 'stopped', reason };
  if (
    !state?.recovery?.pending &&
    (state?.status === 'failed' || developmentFailed)
  )
    return {
      kind: 'failed',
      reason:
        state?.status === 'failed' ? (reason ?? failureReason) : failureReason,
    };
}

function interrupted(run?: Run): boolean {
  return (
    run?.status === 'completed' &&
    (run.conclusion === 'cancelled' || run.conclusion === 'timed_out')
  );
}

function approvalRequired(run?: Run): RecoveryBadge | undefined {
  if (
    run?.status === 'action_required' ||
    run?.conclusion === 'action_required'
  )
    return {
      kind: 'stopped',
      reason: 'GitHub Actions에서 조치를 요청했습니다.',
    };
}

function pullRecoveryBadge(
  state: AutomationState | undefined,
  pull: Pull,
  ci: Run | undefined,
  run: Run | undefined,
): RecoveryBadge | undefined {
  if (
    !state ||
    state.pullNumber !== pull.number ||
    state.head !== pull.head.sha ||
    pull.state !== 'open' ||
    pull.merged_at
  )
    return;
  const recovery = state.recovery;
  const repair = recovery?.ciRepair;
  const revisedHead = recovery?.ciReviewHead === pull.head.sha;
  if (!ci || ci.conclusion === 'success') return;
  const counts =
    repair &&
    Number.isSafeInteger(repair.attempt) &&
    repair.attempt > 0 &&
    Number.isSafeInteger(repair.limit) &&
    repair.limit >= repair.attempt
      ? { attempt: repair.attempt, limit: repair.limit }
      : {};
  if (
    revisedHead &&
    ci.status !== 'completed' &&
    ['queued', 'in_progress', 'pending', 'waiting', 'requested'].includes(
      ci.status,
    )
  )
    return { kind: 'checking', ...counts };
  // The shared format names the repair as a status, or as a phase of a
  // revision, and carries no counts. A phase left on another status is not
  // a repair.
  if (state.common)
    return run &&
      stateMatchesRun(state, run) &&
      run.status === 'in_progress' &&
      ci.conclusion === 'failure' &&
      (state.status === 'repairing_ci' ||
        (state.status === 'revising' && state.phase === 'ci_repair'))
      ? { kind: 'repairing' }
      : undefined;
  if (
    !run ||
    !stateMatchesRun(state, run) ||
    run.status === 'completed' ||
    ci.conclusion !== 'failure' ||
    state.status !== 'revising' ||
    !repair ||
    repair.sourceHead !== state.head ||
    repair.runId !== state.runId ||
    repair.ciAttempt !== `${ci.id}/${ci.run_attempt}` ||
    !['format', 'development', 'commit'].includes(recovery?.pending ?? '')
  )
    return;
  const active =
    run.status === 'in_progress' &&
    (recovery?.pending === 'commit' ||
      state.phase === 'PR 포맷 수정' ||
      state.phase === 'Codex 개발' ||
      state.phase === 'Claude 개발');
  return { kind: active ? 'repairing' : 'waiting', ...counts };
}

export function makeForges(
  region: Region,
  pulls: Pull[],
  runs: Run[],
  links: ReadonlyMap<number, PullLinks>,
  quests: Quest[] = [],
  index = indexPulls(region, pulls, runs, links),
): PullQuest[] {
  const work = new Map<number, Quest[]>();
  const automationPulls = new Set<number>();
  const currentWork = new Map<number, Quest[]>();
  for (const quest of quests) {
    for (const number of quest.automationPulls ?? [])
      automationPulls.add(number);
    if (quest.currentWorkPull !== undefined) {
      const current = currentWork.get(quest.currentWorkPull) ?? [];
      current.push(quest);
      currentWork.set(quest.currentWorkPull, current);
    }
    if (quest.workPull === undefined) continue;
    const current = work.get(quest.workPull) ?? [];
    current.push(quest);
    work.set(quest.workPull, current);
  }
  return pulls
    .filter(
      (pull) =>
        pull.state === 'open' ||
        pull.state === 'closed' ||
        Boolean(pull.merged_at),
    )
    .map((pull) => {
      const { relatedRuns, ciHistory, ci, issues } = index.get(pull.number)!;
      const outcome = ci ? runStage(ci) : 'idle';
      const review = links.get(pull.number);
      const cancelled = pull.state === 'closed' && !pull.merged_at;
      const relatedWork =
        pull.merged_at || cancelled ? [] : (work.get(pull.number) ?? []);
      const currentQuests = currentWork.get(pull.number) ?? [];
      const automationActive = currentQuests.some(
        (quest) => quest.issueAutomationRun,
      );
      const recoveryBadge =
        cancelled || pull.merged_at
          ? undefined
          : (currentQuests.find((quest) => quest.issueRecoveryBadge)
              ?.issueRecoveryBadge ??
            relatedWork.find((quest) => quest.recoveryBadge)?.recoveryBadge ??
            approvalRequired(ci));
      const workers = new Map<Agent, Adventurer>();
      for (const quest of relatedWork) {
        for (const member of quest.adventurers ?? []) {
          if (!member.active && !member.fallen) {
            const roles = member.roles.filter((role) =>
              role === 'review'
                ? member.agent === quest.workReviewer
                : member.agent === quest.developer,
            );
            if (roles.length) {
              const prior = workers.get(member.agent);
              workers.set(member.agent, {
                ...prior,
                agent: member.agent,
                roles: [...new Set([...(prior?.roles ?? []), ...roles])],
              });
            }
            continue;
          }
          const previous = workers.get(member.agent);
          workers.set(member.agent, {
            ...member,
            roles: [...new Set([...(previous?.roles ?? []), ...member.roles])],
            active: member.active ?? previous?.active,
            fallen:
              !member.active &&
              !previous?.active &&
              Boolean(member.fallen || previous?.fallen),
          });
        }
      }
      if (pull.state === 'open') {
        for (const agent of review?.commitCoauthors ?? []) {
          const member: Adventurer = workers.get(agent) ?? { agent, roles: [] };
          if (!member.roles.includes('develop')) member.roles.push('develop');
          workers.set(agent, member);
        }
      }
      for (const agent of review?.reviewParticipants ??
        (review?.reviewer ? [review.reviewer] : [])) {
        const member: Adventurer = workers.get(agent) ?? { agent, roles: [] };
        if (!member.roles.includes('review')) member.roles.push('review');
        workers.set(agent, member);
      }
      const adventurers = [...workers.values()];
      const quality =
        outcome === 'developing' || outcome === 'queued'
          ? 'ci'
          : outcome === 'attention' || outcome === 'failed'
            ? outcome
            : undefined;
      const stage = pull.merged_at
        ? 'complete'
        : cancelled
          ? 'idle'
          : adventurers.some((member) => member.fallen)
            ? 'failed'
            : adventurers.some((member) => member.active === 'review')
              ? 'reviewing'
              : adventurers.some((member) => member.active === 'develop')
                ? relatedWork.some((quest) => quest.stage === 'revising')
                  ? 'revising'
                  : 'developing'
                : (quality ??
                  (relatedWork.some((quest) => quest.stage === 'merging')
                    ? 'merging'
                    : 'idle'));
      return {
        number: pull.number,
        head: pull.head.sha,
        title: pull.title,
        url: pull.html_url,
        draft: pull.draft,
        merged: Boolean(pull.merged_at),
        cancelled,
        finishedAt:
          pull.merged_at ||
          (cancelled ? (pull.closed_at ?? pull.updated_at) : undefined),
        issues,
        adventurers,
        reason:
          stage === 'failed' || stage === 'attention'
            ? (relatedWork.find((quest) => quest.stage === stage)?.reason ??
              (ci && `CI · ${ci.conclusion ?? ci.status}`))
            : undefined,
        recoveryBadge,
        automationActive: automationActive || undefined,
        workActive: relatedWork.some((quest) => quest.workActive) || undefined,
        ciQueued:
          (quality === 'ci' || recoveryBadge?.kind === 'checking') &&
          ci?.status !== 'in_progress',
        ciParticipated: ciHistory.length > 0,
        automationParticipated:
          automationPulls.has(pull.number) ||
          runs.some(
            (run) =>
              automationRunParticipated(run) &&
              referencesPull(run, pull) &&
              runIssue(run) !== undefined,
          ),
        quality: pull.merged_at || cancelled ? undefined : quality,
        activity: summarizeActivity(undefined, [
          pullDiscussion(pull, review?.activity),
        ]),
        activities: review?.activities,
        stage: recoveryBadge ? recoveryStages[recoveryBadge.kind] : stage,
        author: pullActor(pull.user?.login, pull.user?.type),
        reviewer: review?.reviewer,
        review: review?.review,
        runs: latestWorkflowRuns([
          ...new Map(
            [
              ...relatedWork.flatMap((quest) => quest.runs),
              ...relatedRuns.map(runSource),
            ].map((run) => [run.url, run]),
          ).values(),
        ]),
      };
    });
}

export function makePullQuests(
  region: Region,
  pulls: Pull[],
  runs: Run[],
  issueNumbers: ReadonlySet<number>,
  links: ReadonlyMap<number, PullLinks>,
) {
  return makeForges(region, pulls, runs, links).filter(
    (pull) =>
      !pull.cancelled &&
      !pull.issues?.some((number) => issueNumbers.has(number)),
  );
}

function pullDiscussion(
  pull: Pull,
  known?: PullActivity,
  commenters: string[] = [],
): PullActivity {
  return {
    shas: [],
    ...known,
    complete: known?.complete ?? false,
    people: [
      pull.user?.login ?? '',
      ...(known?.people ?? []),
      ...commenters,
    ].filter(Boolean),
  };
}

export function withPublishedRelease(quest: Quest, releases: Release[]): Quest {
  const release = releases.find(
    (item) =>
      item.sha && quest.pulls.some((pull) => pull.mergeSha === item.sha),
  );
  if (!release) return quest;
  return quest.stage === 'complete'
    ? { ...quest, released: true, evidence: release, reason: release.status }
    : { ...quest, released: true };
}

export function previewApprovalUrl(
  comment: Comment,
  pull: Pull,
  region: Region,
) {
  if (
    comment.user?.login !== 'github-actions[bot]' ||
    !comment.html_url.startsWith(`${pull.html_url}#issuecomment-`)
  )
    return;
  const head = pull.head.sha;
  const marker = `<!-- ${region.slug.split('/')[1]}-ai-notice:vercel-preview-${head} -->`;
  if (
    !comment.body.includes(marker) ||
    !comment.body.includes('preview_approved_head')
  )
    return;
  const match =
    /^커밋 ([a-f0-9]{40})의 \[Vercel 프리뷰\]\((https:\/\/[a-z0-9-]+\.vercel\.app)\)/.exec(
      comment.body,
    );
  if (match?.[1] === head) return match[2];
}

export function makeQuests(
  region: Region,
  issues: Issue[],
  pulls: Pull[],
  runs: Run[],
  comments: Comment[],
  parents: Map<number, number>,
  releases: Release[],
  pullLinks: ReadonlyMap<number, PullLinks> = new Map(),
  index = indexPulls(region, pulls, runs, pullLinks),
  actionsAvailable = true,
): Quest[] {
  const now = Date.now();
  const oldestRun = runs.reduce(
    (oldest, run) => Math.min(oldest, Date.parse(run.created_at) || Infinity),
    Infinity,
  );
  const sequentialParents = new Set(
    issues
      .filter(({ labels }) =>
        labels.some(({ name }) => name === 'ai:sequential'),
      )
      .map(({ number }) => number),
  );
  const byIssue = selectIssueAutomation(region, runs, comments);
  const completions = runs.filter(completionWorkflow);

  const pullsByIssue = new Map<number, Pull[]>();
  for (const pull of pulls) {
    for (const number of index.get(pull.number)!.issues) {
      const entries = pullsByIssue.get(number) ?? [];
      entries.push(pull);
      pullsByIssue.set(number, entries);
    }
  }
  const childrenByIssue = new Map<number, number>();
  for (const parent of parents.values())
    childrenByIssue.set(parent, (childrenByIssue.get(parent) ?? 0) + 1);

  const discussion = new Map<number, Map<string, string>>();
  const commentsByNumber = new Map<number, Comment[]>();
  for (const entry of comments) {
    const number = Number(entry.issue_url.split('/').pop());
    const entries = commentsByNumber.get(number) ?? [];
    entries.push(entry);
    commentsByNumber.set(number, entries);
    const conversation = discussion.get(number) ?? new Map<string, string>();
    conversation.set(entry.html_url, entry.user?.login ?? '');
    discussion.set(number, conversation);
  }

  return issues.map((issue) => {
    const issuePulls = pullsByIssue.get(issue.number) ?? [];
    const selection = byIssue.get(issue.number);
    const automation = selection?.runs ?? [];
    const record = selection?.record;
    const run = selection?.run;
    const state = record?.state;
    const runPulls = issuePulls.filter(
      (item) =>
        item.state === 'open' &&
        run?.pull_requests.some(({ number }) => number === item.number),
    );
    const checkpointPull = issuePulls.find(
      (item) => item.number === state?.pullNumber,
    );
    const headPulls = issuePulls.filter(
      (item) =>
        item.state === 'open' &&
        item.head.sha === state?.head &&
        (state.pullNumber === undefined || item.number === state.pullNumber),
    );
    const recordedPull = issuePulls.find(
      (item) =>
        item.state === 'open' &&
        item.number === state?.pullNumber &&
        item.head.sha === state?.head,
    );
    // A queued retry may not have written its own checkpoint yet. Only carry
    // the previous PR association while its number and HEAD still match.
    const pendingRetry =
      run && runStage(run) === 'queued' && !record
        ? selection?.records.find(
            ({ state }) =>
              state.runId < run.id ||
              (state.runId === run.id &&
                (state.attempt ?? 1) < run.run_attempt),
          )?.state
        : undefined;
    const interruptedRetry =
      pendingRetry?.status === 'failed' ||
      pendingRetry?.status === 'needs_human'
        ? pendingRetry
        : undefined;
    const retryPull = interruptedRetry
      ? issuePulls.find(
          (item) =>
            item.state === 'open' &&
            item.number === interruptedRetry.pullNumber &&
            item.head.sha === interruptedRetry.head,
        )
      : undefined;
    const workPull =
      recordedPull ??
      (runPulls.length === 1
        ? runPulls[0]
        : headPulls.length === 1
          ? headPulls[0]
          : retryPull);
    const pull = workPull ?? checkpointPull ?? issuePulls[0];
    const indexed = pull && index.get(pull.number);
    const ciHistory = indexed?.ciHistory ?? [];
    const ci = indexed?.ci;
    // Earlier CI attempts remain visible in Actions history after recovery changes the head.
    const earlierCI = ciHistory.filter((candidate) => candidate.id !== ci?.id);
    const automationRuns = automation.filter(automationRunParticipated);
    const checkpoints = (selection?.records ?? []).filter(
      ({ state }) =>
        !automation.some(
          (candidate) =>
            stateMatchesRun(state, candidate) &&
            candidate.conclusion === 'skipped',
        ),
    );
    const automationPulls = issuePulls
      .filter(
        (item) =>
          automationRuns.some((candidate) => referencesPull(candidate, item)) ||
          checkpoints.some(({ state }) => state.pullNumber === item.number),
      )
      .map(({ number }) => number);
    const actionsParticipated =
      automationRuns.length > 0 ||
      checkpoints.length > 0 ||
      ciHistory.length > 0 ||
      issuePulls.some(
        (item) => item !== pull && index.get(item.number)!.ciHistory.length > 0,
      );
    const branch =
      pull && pullIssue(pull, region) === issue.number ? pull.head.ref : '';
    const matchingRun = Boolean(run && state && stateMatchesRun(state, run));
    const automationRunning =
      issue.state === 'open' &&
      run?.status === 'in_progress' &&
      run.conclusion !== 'skipped';
    const running = automationRunning && matchingRun;
    const attemptProgress =
      record && attemptRoleProgress(record, region.slug, workPull?.number);
    const progress =
      attemptProgress?.current ?? (record ? roleProgress(record) : []);
    const currentProgress =
      record &&
      run &&
      (attemptProgress
        ? stateMatchesRun(record.state, run)
        : progressBelongsToAttempt(record, run))
        ? progress.findLast((entry) => entry.status === state?.status)
        : undefined;
    const assignedDeveloper =
      state?.developer === 'codex' || state?.developer === 'claude'
        ? state.developer
        : !state?.developer && currentProgress?.role === 'develop'
          ? currentProgress.agent
          : undefined;
    const assignedReviewer =
      state?.reviewer === 'codex' || state?.reviewer === 'claude'
        ? state.reviewer
        : !state?.reviewer && currentProgress?.role === 'review'
          ? currentProgress.agent
          : undefined;
    const earlierDevelopers =
      workPull && matchingRun ? (attemptProgress?.earlierDevelopers ?? []) : [];
    const observedDevelopers = new Set([
      ...earlierDevelopers,
      ...progress
        .filter(({ role }) => role === 'develop')
        .map(({ agent }) => agent),
    ]);
    const previousDeveloper =
      observedDevelopers.size === 1 ? [...observedDevelopers][0] : undefined;
    const developer =
      assignedDeveloper ??
      (branch.endsWith('-codex')
        ? 'codex'
        : branch.endsWith('-claude')
          ? 'claude'
          : previousDeveloper);
    const reviewer =
      assignedReviewer ?? (pull && pullLinks.get(pull.number)?.reviewer);
    let stage: Stage = state ? commonStages[state.status] : 'idle';
    const automationStatus: Quest['automationStatus'] =
      state && record
        ? {
            title: 'GitHub Actions 상태 기록',
            url: record.comment.html_url,
            status: state.status,
          }
        : undefined;
    let evidence: Source | undefined = automationStatus;
    const fallbackReason =
      state?.status === 'needs_human' &&
      !/[\p{L}\p{N}]/u.test(state.reason ?? '')
        ? '자동화가 사람 확인을 요청했습니다. 실행 기록에 구체적인 중단 사유가 없습니다.'
        : undefined;
    let reason = fallbackReason ?? state?.reason;
    let detail = state?.detail;
    const outcome = run && runStage(run);
    const review = state?.reviews?.findLast(
      (item) => item.head === (pull?.head.sha ?? state.head),
    )?.result?.status;
    const latestCompletion = completions
      .filter((candidate) => {
        if (
          (run && candidate.id < run.id) ||
          (state && candidate.id < state.runId) ||
          (checkpointPull?.state === 'open' && !recordedPull)
        )
          return false;
        const target = completionIssue(candidate);
        if (target !== undefined && target !== issue.number) return false;
        if (candidate.pull_requests.length)
          return (
            recordedPull &&
            candidate.head_sha === recordedPull.head.sha &&
            candidate.pull_requests.some(
              ({ number }) => number === recordedPull.number,
            )
          );
        return target === issue.number;
      })
      .reduce<Run | undefined>(
        (latest, candidate) =>
          !latest ||
          candidate.id > latest.id ||
          (candidate.id === latest.id &&
            candidate.run_attempt > latest.run_attempt)
            ? candidate
            : latest,
        undefined,
      );
    const approvedForCompletion =
      matchingRun &&
      state?.status === 'ready' &&
      recordedPull &&
      review === 'pass';
    if (
      run &&
      !(outcome === 'failed' && approvedForCompletion) &&
      (outcome === 'failed' || outcome === 'attention') &&
      state?.status !== 'needs_human' &&
      state?.status !== 'reopened' &&
      stage !== 'complete'
    ) {
      stage = outcome;
      evidence = runSource(run);
      reason =
        state?.status === 'failed'
          ? state.reason
          : `AI development · ${evidence.status}`;
      detail = state?.status === 'failed' ? state.detail : undefined;
    } else if (
      run &&
      !state &&
      (outcome === 'queued' || outcome === 'developing')
    ) {
      stage = outcome;
      evidence = runSource(run);
    }
    if (
      ci &&
      (stage === 'ci' ||
        (stage === 'idle' && pull?.state === 'open') ||
        (stage === 'reviewing' && review === 'pass'))
    ) {
      const ciStage = runStage(ci);
      if (ciStage !== 'complete') {
        stage =
          ciStage === 'failed' || ciStage === 'attention' ? ciStage : 'ci';
        evidence = runSource(ci);
        reason = `CI · ${evidence.status}`;
      }
    }
    const victory =
      state?.status !== 'reopened' &&
      (issuePulls.some((item) => item.merged_at) || state?.status === 'merged');
    const reviewedPullMerged =
      state?.status === 'ready' &&
      issuePulls.some((item) => item.merged_at && item.head.sha === state.head);
    if ((stage === 'idle' && victory) || reviewedPullMerged) {
      stage = 'complete';
    }
    const staleCheckpointHead =
      checkpointPull && checkpointPull.head.sha !== state?.head;
    if (
      run?.status === 'completed' &&
      (!state || (matchingRun && !staleCheckpointHead)) &&
      ((stage === 'idle' && outcome === 'complete') ||
        stage === 'queued' ||
        stage === 'developing' ||
        stage === 'revising' ||
        stage === 'reviewing')
    ) {
      stage = 'returned';
      evidence = runSource(run);
    }
    const newerCI =
      issue.state === 'open' &&
      !automationRunning &&
      record &&
      pull?.number === state?.pullNumber &&
      pull?.state === 'open' &&
      !pull.merged_at &&
      ci &&
      (state?.status === 'needs_human' || state?.status === 'failed') &&
      Date.parse(ci.created_at) > Date.parse(record.comment.updated_at)
        ? ci
        : undefined;
    // Passing CI on a replacement commit clears a previous CI blocker,
    // but the new commit still needs its own review.
    const reviewAfterCIStop =
      staleCheckpointHead &&
      state?.phase === '리뷰 전 CI' &&
      newerCI?.status === 'completed' &&
      newerCI.conclusion === 'success';
    const currentCIReplacesStop =
      newerCI &&
      (reviewAfterCIStop ||
        runStage(newerCI) === 'queued' ||
        runStage(newerCI) === 'developing');
    if (currentCIReplacesStop) {
      stage = 'ci';
      evidence = runSource(newerCI);
      reason = undefined;
      detail = undefined;
    }

    const manuallyStopped =
      issue.state === 'open' &&
      issue.labels.some(({ name }) => name === 'ai:stop');
    if (manuallyStopped) {
      stage = 'attention';
      evidence = {
        title: 'Issue 라벨',
        url: issue.html_url,
        status: 'ai:stop',
      };
      reason = 'Issue에 ai:stop 라벨이 지정되어 있습니다.';
      detail = undefined;
    }

    const completion =
      issue.state === 'open' &&
      !manuallyStopped &&
      !victory &&
      state?.status !== 'reopened'
        ? (latestCompletion ??
          (approvedForCompletion || (matchingRun && state?.status === 'merging')
            ? run
            : undefined))
        : undefined;
    const completing = completion?.status === 'in_progress';
    const completionFailed =
      completion?.status === 'completed' &&
      completion.conclusion === 'failure' &&
      (completion === latestCompletion || ci?.conclusion === 'success');
    const issueStop =
      issue.state !== 'open'
        ? undefined
        : manuallyStopped
          ? { kind: 'stopped' as const, reason }
          : completing
            ? undefined
            : completionFailed
              ? {
                  kind: 'stopped' as const,
                  stageLabel: '완료 단계 실패',
                  reason: 'AI 개발 머지 및 종료 실행이 실패했습니다.',
                }
              : currentCIReplacesStop
                ? undefined
                : (confirmedIntervention(
                    state,
                    outcome === 'failed' &&
                      !interrupted(run) &&
                      stage === 'failed' &&
                      !approvedForCompletion,
                    reason,
                  ) ??
                  (stage === 'attention'
                    ? (approvalRequired(run) ?? approvalRequired(ci))
                    : undefined));
    if (completing || completionFailed) {
      stage = completing ? 'merging' : 'attention';
      evidence = runSource(completion!);
      reason = issueStop?.reason;
      detail = undefined;
    }
    const queuedBadge: RecoveryBadge | undefined =
      stage === 'queued' && issue.state === 'open'
        ? {
            kind:
              run &&
              (run.run_attempt > 1 ||
                automation.some(
                  (prior) =>
                    prior.id < run.id && prior.conclusion === 'failure',
                ) ||
                interruptedRetry)
                ? 'waiting'
                : 'pending',
          }
        : undefined;
    const previewUrl =
      issue.state === 'open' &&
      state?.status === 'awaiting_preview' &&
      matchingRun &&
      run?.status === 'completed' &&
      run.conclusion === 'success' &&
      recordedPull &&
      recordedPull.draft &&
      (!ci || (ci.status === 'completed' && ci.conclusion === 'success')) &&
      pullLinks.get(recordedPull.number)?.previewReadyHead ===
        recordedPull.head.sha
        ? commentsByNumber
            .get(recordedPull.number)
            ?.map((entry) => previewApprovalUrl(entry, recordedPull, region))
            .findLast(Boolean)
        : undefined;
    const previewBadge: RecoveryBadge | undefined = previewUrl
      ? { kind: 'preview', previewUrl }
      : undefined;
    // Keep transition badges issue-only. The forge still shows the activity
    // and recovery state of its own PR and CI.
    const developRequested = issue.labels.some(
      ({ name }) => name === 'ai:develop',
    );
    const transitionBadge = ((): RecoveryBadge | undefined => {
      if (issue.state !== 'open' || issueStop || completing) return;
      if (reviewAfterCIStop)
        return { kind: 'waiting', stageLabel: '리뷰 대기' };
      if (victory && !automationRunning)
        return { kind: 'waiting', stageLabel: '이슈 종료 대기' };
      if (state?.status === 'reopened') return;

      // A cancelled parallel trigger cannot override the selected attempt.
      const developmentInterrupted = interrupted(run);
      const currentCI =
        pull?.state === 'open' && !pull.merged_at ? ci : undefined;
      const ciPassed =
        currentCI?.status === 'completed' && currentCI.conclusion === 'success';
      const ciFailed =
        currentCI?.status === 'completed' && currentCI.conclusion === 'failure';
      const ciStarted = Date.parse(currentCI?.run_started_at ?? '');
      const developmentStarted = Date.parse(run?.run_started_at ?? '');
      const developmentAfterCI =
        run &&
        currentCI &&
        (run.status !== 'completed' ||
          (Number.isFinite(ciStarted) && Number.isFinite(developmentStarted)
            ? developmentStarted > ciStarted
            : run.id > currentCI.id));
      if (
        developmentInterrupted ||
        (interrupted(currentCI) && !developmentAfterCI)
      )
        return { kind: 'stopped', stageLabel: '취소됨' };

      if (recordedPull && ciPassed) {
        if (
          state?.status === 'waiting_ci' &&
          running &&
          state.reviewInProgress !== recordedPull.head.sha &&
          !state.reviews?.some(({ head }) => head === recordedPull.head.sha)
        )
          return { kind: 'waiting', stageLabel: '리뷰 대기' };
        if (
          state?.status === 'ready' ||
          (state?.status === 'merging' && !running)
        )
          return { kind: 'waiting', stageLabel: '머지 대기' };
      }
      if (state?.status === 'awaiting_preview' && recordedPull && !previewBadge)
        return { kind: 'waiting', stageLabel: '프리뷰 준비 중' };
      if (
        recordedPull &&
        ciFailed &&
        ((state?.recovery?.pending && (!run || run.status === 'completed')) ||
          state?.status === 'waiting_ci' ||
          state?.status === 'ready')
      )
        return { kind: 'waiting', stageLabel: '재시도 대기' };
      if (
        stage === 'returned' &&
        !state &&
        developRequested &&
        sequentialParents.has(parents.get(issue.number) ?? -1)
      )
        return { kind: 'waiting', stageLabel: '순서 대기' };
      if (stage === 'returned' && state)
        return { kind: 'stopped', stageLabel: '작업 종료 후 기록 없음' };
      const updated = Date.parse(issue.updated_at ?? '');
      if (
        developRequested &&
        actionsAvailable &&
        !automation.length &&
        !state &&
        updated <= now &&
        now - updated <= 10 * 60_000 &&
        (runs.length < 100 || updated > oldestRun)
      )
        return { kind: 'pending', stageLabel: '실행 요청됨' };
    })();
    const recoveryBadge = completing
      ? undefined
      : recordedPull && issue.state === 'open'
        ? (issueStop ??
          previewBadge ??
          pullRecoveryBadge(state, recordedPull, ci, run) ??
          queuedBadge)
        : workPull
          ? queuedBadge
          : undefined;
    if (recoveryBadge && evidence?.status !== 'ai:stop')
      stage = recoveryStages[recoveryBadge.kind];
    const adventurers = new Map<Agent, Adventurer>();
    const issueCIStatus =
      stage !== 'ci' &&
      (!ci || pull?.state !== 'open' || ci.conclusion === 'skipped')
        ? undefined
        : ci?.status === 'in_progress'
          ? 'running'
          : ci?.status !== 'completed'
            ? 'waiting'
            : ci.conclusion === 'success'
              ? 'passed'
              : 'finished';
    const addAdventurer = (
      agent: Agent,
      role: AdventurerRole,
      active: boolean,
      fallen = false,
    ) => {
      const member = adventurers.get(agent) ?? { agent, roles: [] };
      if (!member.roles.includes(role)) member.roles.push(role);
      if (active) member.active = role;
      if (fallen) member.fallen = true;
      adventurers.set(agent, member);
    };
    for (const entry of progress) {
      const assigned =
        entry.role === 'develop' ? assignedDeveloper : assignedReviewer;
      if (entry !== currentProgress || !assigned || entry.agent === assigned)
        addAdventurer(entry.agent, entry.role, false);
    }
    for (const agent of earlierDevelopers)
      addAdventurer(agent, 'develop', false);
    const developmentRecorded = Boolean(
      branch ||
      (state &&
        [
          'developing',
          'revising',
          'reviewing',
          'ready',
          'merging',
          'merged',
        ].includes(state.status)),
    );
    if (developer && developmentRecorded && (!running || assignedDeveloper))
      addAdventurer(
        developer,
        'develop',
        running &&
          developer === assignedDeveloper &&
          recoveryBadge?.kind !== 'waiting' &&
          (recoveryBadge?.kind !== 'repairing' ||
            state?.recovery?.pending === 'development') &&
          state?.status === stage &&
          (stage === 'developing' || stage === 'revising'),
        matchingRun &&
          outcome === 'failed' &&
          (state?.status === 'developing' || state?.status === 'revising'),
      );
    const submittedReviewer = pull && pullLinks.get(pull.number)?.reviewer;
    for (const { state: previous } of selection?.records ?? []) {
      if (
        (previous.reviewer === 'codex' || previous.reviewer === 'claude') &&
        (previous.reviewInProgress || previous.reviews?.length)
      )
        addAdventurer(previous.reviewer, 'review', false);
    }
    for (const item of issuePulls) {
      const link = pullLinks.get(item.number);
      for (const agent of link?.reviewParticipants ??
        (link?.reviewer ? [link.reviewer] : []))
        addAdventurer(agent, 'review', false);
    }
    const reviewRecorded = Boolean(
      state?.reviewInProgress ||
      state?.reviews?.length ||
      currentProgress?.role === 'review',
    );
    if (assignedReviewer && reviewRecorded) {
      const reviewingHead =
        Boolean(state?.reviewInProgress) &&
        state?.reviewInProgress === (pull?.head.sha ?? state?.head);
      const active =
        running &&
        stage === 'reviewing' &&
        state?.status === 'reviewing' &&
        (reviewingHead ||
          (!state.reviewInProgress && currentProgress?.role === 'review'));
      const fallen = matchingRun && outcome === 'failed' && reviewingHead;
      if (assignedReviewer !== submittedReviewer || active || fallen)
        addAdventurer(assignedReviewer, 'review', active, fallen);
    }

    const commit =
      !issuePulls.length &&
      state?.base &&
      state.head &&
      state.head !== state.base &&
      /^[a-f0-9]{40}$/i.test(state.head)
        ? {
            title: `커밋 ${state.head.slice(0, 7)}`,
            url: `https://github.com/${region.slug}/commit/${state.head}`,
          }
        : undefined;

    const issueDiscussion = discussion.get(issue.number);
    const activity = summarizeActivity(
      {
        comments: issue.comments,
        people: [
          issue.user?.login ?? '',
          ...(issueDiscussion?.values() ?? []),
        ].filter(Boolean),
        complete:
          issue.comments !== undefined &&
          issue.comments === (issueDiscussion?.size ?? 0),
      },
      issuePulls.map((pull) =>
        pullDiscussion(pull, pullLinks.get(pull.number)?.activity, [
          ...(discussion.get(pull.number)?.values() ?? []),
        ]),
      ),
    );
    const activities = {
      commits: activity.commits,
      comments: activity.issueComments,
      reviews: activity.reviews,
    };

    const workActive =
      completing ||
      (automationRunning &&
        ['developing', 'reviewing', 'revising', 'merging'].includes(stage)) ||
      undefined;
    const visibleAdventurers =
      automationRunning &&
      (!record ||
        ((stage === 'developing' || stage === 'revising') &&
          !assignedDeveloper) ||
        (stage === 'reviewing' && !assignedReviewer))
        ? [...adventurers.values()].filter(({ agent }) =>
            earlierDevelopers.includes(agent),
          )
        : [...adventurers.values()];
    const issueAutomationRun =
      completing && completion
        ? { ...runSource(completion), label: '완료 단계 실행 중' }
        : workActive &&
            run &&
            !issueStop &&
            issueCIStatus !== 'running' &&
            !visibleAdventurers.some(({ active, fallen }) => active && !fallen)
          ? { ...runSource(run), label: '자동화 실행 중' }
          : undefined;
    const issueLeader =
      issue.state !== 'open' || (!actionsParticipated && !latestCompletion)
        ? undefined
        : (pull?.state === 'open' && issueCIStatus === 'running') ||
            issueAutomationRun
          ? 'active'
          : 'resting';

    const quest: Quest = {
      number: issue.number,
      title: issue.title,
      url: issue.html_url,
      stage,
      state: issue.state,
      stateReason: issue.state_reason,
      reopened:
        issue.state === 'open' && issue.state_reason === 'reopened'
          ? true
          : undefined,
      victory,
      workReviewer:
        workPull &&
        state?.reviewer &&
        (state.reviewInProgress === workPull.head.sha ||
          state.reviews?.some((review) => review.head === workPull.head.sha))
          ? state.reviewer
          : undefined,
      workPull:
        (matchingRun || recoveryBadge) && issue.state === 'open'
          ? workPull?.number
          : undefined,
      currentWorkPull:
        issue.state === 'open'
          ? (recordedPull ?? retryPull)?.number
          : undefined,
      recoveryBadge,
      issueRecoveryBadge: completing
        ? undefined
        : issueStop
          ? { ...issueStop, reason: issueStop.reason || reason }
          : (previewBadge ?? transitionBadge ?? recoveryBadge ?? queuedBadge),
      workActive,
      issueLeader,
      issueAutomationRun,
      automationPulls: automationPulls.length ? automationPulls : undefined,
      issueCIStatus,
      adventurers: visibleAdventurers,
      activities,
      activity,
      issueComments: issue.comments,
      subIssueCount:
        Math.max(
          issue.sub_issues_summary?.total ?? 0,
          childrenByIssue.get(issue.number) ?? 0,
        ) || undefined,
      parent: parents.get(issue.number),
      reason,
      reasonIsFallback:
        fallbackReason && reason === fallbackReason ? true : undefined,
      detail,
      evidence,
      automationStatus:
        currentCIReplacesStop && !manuallyStopped
          ? undefined
          : automationStatus,
      developer,
      reviewer,
      review,
      commit,
      pulls: issuePulls.map((item) => ({
        number: item.number,
        mergeSha: item.merged_at
          ? (item.merge_commit_sha ?? undefined)
          : undefined,
        title: item.title,
        url: item.html_url,
        activities: pullLinks.get(item.number)?.activities,
        status: item.merged_at
          ? 'merged'
          : item.draft && item.state === 'open'
            ? 'draft'
            : item.state,
      })),
      runs: latestWorkflowRuns(
        [
          ...automation,
          ...(latestCompletion ? [latestCompletion] : []),
          ...(ci ? [ci] : []),
          ...earlierCI,
        ].map(runSource),
      ),
    };
    return withPublishedRelease(quest, releases);
  });
}
