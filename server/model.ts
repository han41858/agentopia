import { hasRunningPartyCI, indexPulls, pullIssue } from './pull-index.ts';
export { linkedPullIssues, pullIssue } from './pull-index.ts';
import type {
  BranchInventory,
  BranchPull,
  PlazaBacklog,
} from './branch-roads.ts';
import type { BranchWorkflows } from './palace-health.ts';
import { summarizeActivity } from './activity.ts';
import type { ActivityProfile, PullActivity } from './activity.ts';
import {
  blocksPartyActivity,
  latestWorkflowAttempts,
  Party,
  recordPullParticipants,
  runningAttempt,
} from './party.ts';
import type { PartyMember } from './party.ts';
import {
  automationCommit,
  checkpointShowsLocalCheck,
  checkpointModelHistory,
  checkpointPartyRole,
  commonStages,
  recordCheckpointParty,
  selectIssueAutomation,
  stateMatchesRun,
} from './state-record.ts';
import type { AutomationState } from './state-record.ts';
export {
  classifyState,
  readState,
  selectIssueAutomation,
  stateMatchesRun,
} from './state-record.ts';
export type { StateReading } from './state-record.ts';
import {
  approvalRequired,
  automationRunParticipated,
  latestWorkflowRuns,
  pullDiscussion,
  recoveryStages,
  referencesPull,
  runSource,
  runStage,
} from './forge.ts';
export { makeForges, makePullQuests, pullActor, runStage } from './forge.ts';

export type Region = {
  slug: string;
  name: string;
};

export type Repository = { slug: string; private: boolean; sleeping?: boolean };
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
    | 'stopped'
    | 'failed'
    | 'preview'
    | 'unverified';
  stageLabel?: string;
  previewUrl?: string;
  reason?: string;
  // The current HEAD of the PR has a confirmed CI failure and no recovery is
  // under way. kind and stageLabel keep the more specific wording.
  ciFailed?: true;
  // A confirmed issue-level failure is independent of the linked PR's CI.
  issueFailure?: true;
  // The displayed cause is a requested stop, not just an execution hold.
  stopRequested?: true;
  // The stop has a known technical cause: a recorded automation limit, or a
  // run that timed out. Nothing but the picture depends on it.
  limited?: true;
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
  partyRoles?: PartyMember[];
  // Internal projections; stripped before publishing the report.
  partyHistory?: { number: number; members: PartyMember[] }[];
  partyWork?: {
    number: number;
    head: string;
    members: PartyMember[];
    blockCI: boolean;
  };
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
  // The state of the issue itself.
  issueRecoveryBadge?: RecoveryBadge;
  // The state that belongs to one PR of the issue, not to the issue.
  pullRecovery?: { number: number; badge: RecoveryBadge };
  workReviewer?: Agent;
  issueComments?: number;
  subIssueCount?: number;
  subIssues?: SubIssueList;
  parent?: number;
  reason?: string;
  reasonIsFallback?: true;
  evidence?: Source;
  automationStatus?: Source & { status: string };
  developer?: Agent;
  reviewer?: Agent;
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
  partyRoles?: PartyMember[];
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
  // Present only when the branch list was read and the kingdom piles up cargo.
  plazaBacklog?: PlazaBacklog;
  branchPulls?: BranchPull[];
  branchWorkflows?: BranchWorkflows[];
  tags?: { name: string; committedAt?: string }[];
  tagsPartial?: boolean;
  releases: Release[];
  // An observed change overrode the tab's request to reuse history.
  historyRefreshed?: true;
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
  sub_issues_summary?: { total: number; completed?: number };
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

export function runIssue(run: Run) {
  if (run.path.split('@')[0] !== '.github/workflows/ai-development.yml') return;
  // Completion and sync runs do not assign a developer or reviewer.
  const match =
    /^(?:AI development (?:for Issue|· (?:Develop and review|dependency|restart|review|refresh) · Issue)|AI 자동 개발 · 이슈) #(\d+)$/.exec(
      run.display_title,
    );
  return match ? Number(match[1]) : undefined;
}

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

// Reasons for a stop that passing CI on a newer commit resolves: the repair
// limit before review, and the default recorded when CI did not pass.
const ciStopReasons = ['pre_review_ci_repair_limit', 'human_review_required'];

// Phases of the state record that work on a PR that already exists. A stop
// recorded in another phase, or without a phase, stays on the issue.
const pullPhases = ['ci', 'ci_repair', 'review', 'revision'];

// Reason codes of a stop whose cause is a limit of the automation itself.
// The names are the ones the engines record; a code that is not listed here
// keeps the ordinary stop, so a new code is never guessed from its wording.
export const limitReasons: Record<string, string> = {
  input_limit: '모델 요청 크기 상한 도달',
  output_limit: '모델 출력 상한 도달',
  budget_exhausted: '자동 처리 한도 소진',
  repeated_review: '같은 리뷰 지적 반복',
  preview_limit: '프리뷰 준비 한도 도달',
  time_limit: '실행 시간 한도 도달',
  provider_timeout: '모델 응답 시간 초과',
  ci_repair_limit: 'CI 수정 한도 도달',
  pre_review_ci_repair_limit: 'CI 수정 한도 도달',
};

function confirmedIntervention(
  state: AutomationState | undefined,
  failureReason?: string,
): RecoveryBadge | undefined {
  const reason = typeof state?.reason === 'string' ? state.reason : undefined;
  if (
    state?.reasonCode === 'stop_requested' &&
    ['needs_human', 'failed', 'stopped'].includes(state.status)
  )
    return { kind: 'stopped', reason, stopRequested: true };
  const limit = Object.hasOwn(limitReasons, state?.reasonCode ?? '')
    ? { stageLabel: limitReasons[state!.reasonCode!], limited: true as const }
    : undefined;
  if (state?.status === 'needs_human')
    return { kind: 'stopped', reason, ...limit };
  if (state?.status === 'failed')
    return { kind: 'failed', reason: reason ?? failureReason, ...limit };
}

function interrupted(run?: Run): boolean {
  return (
    run?.status === 'completed' &&
    (run.conclusion === 'cancelled' || run.conclusion === 'timed_out')
  );
}

// A cancelled run stays an ordinary stop; a timed-out one has a known cause.
export function interruptedBadge(run?: Run): RecoveryBadge {
  return run?.conclusion === 'timed_out'
    ? { kind: 'stopped', stageLabel: '시간 초과', limited: true }
    : { kind: 'stopped', stageLabel: '취소됨' };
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
  // The record names the repair as a status, or as a phase of a revision.
  // A phase left on another status is not a repair.
  return ci &&
    run &&
    stateMatchesRun(state, run) &&
    run.status === 'in_progress' &&
    ci.conclusion === 'failure' &&
    (state.status === 'repairing_ci' ||
      (state.status === 'revising' && state.phase === 'ci_repair'))
    ? { kind: 'repairing' }
    : undefined;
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

// The v3 publisher includes the URL and its full HEAD in the trusted issue
// checkpoint; the v2 publisher uses a separate PR comment and check.
function checkpointPreviewUrl(
  comment: Comment,
  issue: Issue,
  pull: Pull,
  run: Run,
) {
  if (!comment.html_url.startsWith(`${issue.html_url}#issuecomment-`)) return;
  const links = comment.body.split(/\r?\n\r?\n/, 3)[1];
  const prefix = [
    `[이슈 #${issue.number}](${issue.html_url})`,
    `[PR #${pull.number}](${pull.html_url})`,
    `[실행 ${run.id} · 시도 ${run.run_attempt}](${run.html_url}/attempts/${run.run_attempt})`,
    '[프리뷰 확인]',
  ].join(' · ');
  if (!links?.startsWith(prefix)) return;
  const match = links
    .slice(prefix.length)
    .match(
      /^\((https:\/\/[a-z0-9-]+\.vercel\.app)\) · ([a-f0-9]{40}|[a-f0-9]{64})$/,
    );
  if (match?.[2] === pull.head.sha) return match[1];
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
  const latestAttempts = latestWorkflowAttempts(runs);
  const currentAttemptRunning = (run?: Run) =>
    run !== undefined &&
    latestAttempts.get(run.id)?.run_attempt === run.run_attempt &&
    runningAttempt(run);

  const pullsByNumber = new Map(pulls.map((pull) => [pull.number, pull]));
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
              (state.runId === run.id && state.attempt < run.run_attempt),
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
    // The people on a task come from the state record alone. The wording of
    // the progress log in the comment is not read.
    const assignedDeveloper =
      state?.developer === 'codex' || state?.developer === 'claude'
        ? state.developer
        : undefined;
    const assignedReviewer =
      state?.reviewer === 'codex' || state?.reviewer === 'claude'
        ? state.reviewer
        : undefined;
    const developer =
      assignedDeveloper ??
      (branch.endsWith('-codex')
        ? 'codex'
        : branch.endsWith('-claude')
          ? 'claude'
          : undefined);
    const reviewer =
      assignedReviewer ?? (pull && pullLinks.get(pull.number)?.reviewer);
    // GitHub reopening an issue outdates a record that ended in completion.
    // New work after the reopening writes a status of its own and is read as usual.
    const outdated =
      issue.state === 'open' &&
      issue.state_reason === 'reopened' &&
      (state?.status === 'merged' || state?.status === 'completed');
    const reopened = state?.status === 'reopened' || outdated;
    let stage: Stage = reopened
      ? 'idle'
      : state
        ? commonStages[state.status]
        : 'idle';
    // An outdated record is no longer the current status or reason.
    const automationStatus: Quest['automationStatus'] =
      state && record && !outdated
        ? {
            title: 'GitHub Actions 상태 기록',
            url: record.comment.html_url,
            status: state.status,
          }
        : undefined;
    let evidence: Source | undefined = automationStatus;
    const publicationChanged =
      state?.phase === 'publication' && state.reasonCode === 'pr_changed';
    const stateReason =
      publicationChanged && !/[\p{L}\p{N}]/u.test(state.reason ?? '')
        ? '게시 대상 PR이 변경되었습니다.'
        : state?.reason;
    const fallbackReason =
      state?.status === 'needs_human' &&
      !/[\p{L}\p{N}]/u.test(stateReason ?? '')
        ? '자동화가 사람 확인을 요청했습니다. 실행 기록에 구체적인 중단 사유가 없습니다.'
        : undefined;
    let reason = outdated ? undefined : (fallbackReason ?? stateReason);
    const outcome = run && runStage(run);
    const findCompletion = (targetPull?: Pull) =>
      completions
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
              targetPull &&
              candidate.head_sha === targetPull.head.sha &&
              referencesPull(candidate, targetPull)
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
    const latestCompletion = findCompletion(recordedPull);
    if (
      run &&
      (outcome === 'failed' || outcome === 'attention') &&
      state?.status !== 'needs_human' &&
      !reopened &&
      stage !== 'complete'
    ) {
      stage = outcome;
      evidence = runSource(run);
      reason =
        state?.status === 'failed' || state?.reasonCode === 'stop_requested'
          ? stateReason
          : `AI development · ${evidence.status}`;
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
      (stage === 'ci' || (stage === 'idle' && pull?.state === 'open'))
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
      !reopened &&
      (issuePulls.some((item) => item.merged_at) || state?.status === 'merged');
    const reviewedPullMerged =
      state?.status === 'ready' &&
      issuePulls.some((item) => item.merged_at && item.head.sha === state.head);
    if ((stage === 'idle' && victory) || reviewedPullMerged) {
      stage = 'complete';
    }
    const staleCheckpointHead =
      checkpointPull && checkpointPull.head.sha !== state?.head;
    const dependencyWaiting =
      issue.state === 'open' &&
      state?.status === 'waiting_dependency' &&
      matchingRun &&
      !staleCheckpointHead &&
      run?.status === 'completed' &&
      run.conclusion === 'success';
    if (
      !dependencyWaiting &&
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
    const manuallyStopped =
      issue.state === 'open' &&
      issue.labels.some(({ name }) => name === 'ai:stop');
    const pullScopedStop =
      pullPhases.includes(state?.phase ?? '') ||
      ciStopReasons.includes(state?.reasonCode ?? '');
    const newerCI =
      issue.state === 'open' &&
      !automationRunning &&
      record &&
      pull?.number === state?.pullNumber &&
      pull?.state === 'open' &&
      !pull.merged_at &&
      ci &&
      (state?.status === 'needs_human' || state?.status === 'failed') &&
      state.reasonCode !== 'stop_requested' &&
      !publicationChanged &&
      // A PR retry does not resolve the issue's own cause of a manual hold.
      (!manuallyStopped || pullScopedStop) &&
      Date.parse(ci.created_at) > Date.parse(record.comment.updated_at)
        ? ci
        : undefined;
    // Passing CI on a replacement commit clears a stop that the failed CI
    // caused before review, but the new commit still needs its own review.
    // A stop that a person asked for, or any other reason, stays.
    const reviewAfterCIStop =
      staleCheckpointHead &&
      state?.phase === 'ci' &&
      ciStopReasons.includes(state.reasonCode ?? '') &&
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
    }

    const completion =
      issue.state === 'open' && !victory && !reopened
        ? (latestCompletion ??
          (matchingRun && state?.status === 'merging' ? run : undefined))
        : undefined;
    const completing = !manuallyStopped && completion?.status === 'in_progress';
    const completionFailed =
      completion?.status === 'completed' &&
      completion.conclusion === 'failure' &&
      (completion === latestCompletion || ci?.conclusion === 'success');
    // A newer attempt supersedes the old record. A changed HEAD only
    // invalidates a PR-scoped stop, not an issue-level cause.
    const openIssuePulls = issuePulls.filter(
      (item) => item.state === 'open' && !item.merged_at,
    );
    const currentPullForStop =
      state?.pullNumber !== undefined
        ? checkpointPull
        : runPulls.length === 1
          ? runPulls[0]
          : openIssuePulls.length === 1
            ? openIssuePulls[0]
            : undefined;
    const staleManualCheckpoint =
      manuallyStopped &&
      state &&
      ((latestAttempts.get(state.runId)?.run_attempt ?? 0) > state.attempt ||
        (pullScopedStop &&
          state.reasonCode !== 'stop_requested' &&
          (!currentPullForStop ||
            currentPullForStop.state !== 'open' ||
            Boolean(currentPullForStop.merged_at) ||
            currentPullForStop.head.sha !== state.head)));
    const currentDevelopment =
      !manuallyStopped ||
      (!staleManualCheckpoint &&
        (!run?.pull_requests.length ||
          runPulls.some((item) => item.head.sha === run.head_sha)));
    const recordedStop = confirmedIntervention(
      staleManualCheckpoint ? undefined : state,
      reason,
    );
    const developmentFailed =
      currentDevelopment &&
      outcome === 'failed' &&
      !interrupted(run) &&
      stage === 'failed';
    const runApproval = currentDevelopment ? approvalRequired(run) : undefined;
    const ciApproval = approvalRequired(ci);
    const confirmedStop: RecoveryBadge | undefined =
      issue.state !== 'open' || completing
        ? undefined
        : completionFailed
          ? {
              kind: 'stopped',
              stageLabel: '완료 단계 실패',
              reason: 'AI 개발 머지 및 종료 실행이 실패했습니다.',
            }
          : currentCIReplacesStop
            ? undefined
            : (recordedStop ??
              (developmentFailed
                ? { kind: 'failed', reason }
                : stage === 'attention'
                  ? (runApproval ?? ciApproval)
                  : undefined));
    // A stop belongs to the PR only when the record names that PR and HEAD
    // and a PR phase or a CI reason, or when the PR's own CI asks for action.
    const stopOnPull =
      Boolean(confirmedStop) &&
      !completionFailed &&
      (recordedStop
        ? Boolean(recordedPull) && pullScopedStop
        : !developmentFailed &&
          !runApproval &&
          pull?.state === 'open' &&
          !pull.merged_at &&
          Boolean(ciApproval));
    let issueStop = confirmedStop;
    if (completing || completionFailed) {
      stage = completing ? 'merging' : 'attention';
      evidence = runSource(completion!);
      reason = confirmedStop?.reason;
    }
    const missingFinalCheckpoint: RecoveryBadge | undefined =
      stage === 'returned' && state
        ? { kind: 'stopped', stageLabel: '작업 종료 후 기록 없음' }
        : undefined;
    if (manuallyStopped) {
      // The label still gates activity, regardless of the displayed cause.
      stage = 'attention';
      if (confirmedStop) {
        reason = confirmedStop.reason || reason;
      } else if (
        currentDevelopment &&
        !currentCIReplacesStop &&
        !victory &&
        !reopened &&
        run?.status === 'completed' &&
        run.conclusion === 'timed_out'
      ) {
        issueStop = interruptedBadge(run);
        evidence = runSource(run);
        reason = undefined;
      } else if (
        missingFinalCheckpoint &&
        currentDevelopment &&
        !interrupted(run) &&
        !victory &&
        !reopened
      ) {
        issueStop = missingFinalCheckpoint;
        reason = undefined;
      } else {
        evidence = {
          title: 'Issue 라벨',
          url: issue.html_url,
          status: 'ai:stop',
        };
        reason = 'Issue에 ai:stop 라벨이 지정되어 있습니다.';
        issueStop = { kind: 'stopped', reason, stopRequested: true };
      }
    }
    const queuedBadge: RecoveryBadge | undefined =
      stage === 'queued' && issue.state === 'open' && !dependencyWaiting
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
    const v3Preview = state?.reasonCode === 'waiting_preview';
    const previewUrl =
      issue.state === 'open' &&
      state?.status === 'awaiting_preview' &&
      matchingRun &&
      run?.status === 'completed' &&
      run.conclusion === 'success' &&
      recordedPull &&
      (!ci || (ci.status === 'completed' && ci.conclusion === 'success'))
        ? v3Preview
          ? actionsAvailable && record
            ? checkpointPreviewUrl(record.comment, issue, recordedPull, run)
            : undefined
          : recordedPull.draft &&
              pullLinks.get(recordedPull.number)?.previewReadyHead ===
                recordedPull.head.sha
            ? commentsByNumber
                .get(recordedPull.number)
                ?.map((entry) =>
                  previewApprovalUrl(entry, recordedPull, region),
                )
                .findLast(Boolean)
            : undefined
        : undefined;
    const previewBadge: RecoveryBadge | undefined = previewUrl
      ? { kind: 'preview', previewUrl }
      : undefined;
    // A transition belongs to the issue or to its PR, never to both. A stop
    // of the issue hides the transitions of the issue but not those of the PR.
    const developRequested = issue.labels.some(
      ({ name }) => name === 'ai:develop',
    );
    const transition = (():
      { badge: RecoveryBadge; onPull?: true } | undefined => {
      const onPull = (badge: RecoveryBadge) => ({
        badge,
        onPull: true as const,
      });
      const onIssue = (badge: RecoveryBadge) => ({ badge });
      if (issue.state !== 'open' || stopOnPull || completing || previewBadge)
        return;
      if (reviewAfterCIStop)
        return onPull({ kind: 'waiting', stageLabel: '리뷰 대기' });
      if (victory && !automationRunning)
        return onIssue({ kind: 'waiting', stageLabel: '이슈 종료 대기' });
      if (reopened) return;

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
      if (developmentInterrupted) return onIssue(interruptedBadge(run));
      if (interrupted(currentCI) && !developmentAfterCI)
        return onPull(interruptedBadge(currentCI));

      if (recordedPull && ciPassed) {
        if (state?.status === 'waiting_ci' && running)
          return onPull({ kind: 'waiting', stageLabel: '리뷰 대기' });
        if (
          state?.status === 'ready' ||
          (state?.status === 'merging' && !running)
        )
          return onPull({ kind: 'waiting', stageLabel: '머지 대기' });
      }
      if (
        recordedPull &&
        ((state?.status === 'awaiting_preview' && !v3Preview) ||
          (actionsAvailable &&
            matchingRun &&
            run?.status === 'completed' &&
            run.conclusion === 'success' &&
            state?.status === 'waiting_merge' &&
            state.phase === 'preview' &&
            state.reasonCode === 'building_preview'))
      )
        return onPull({ kind: 'waiting', stageLabel: '프리뷰 준비 중' });
      if (
        recordedPull &&
        ciFailed &&
        (state?.status === 'waiting_ci' || state?.status === 'ready')
      )
        return onPull({ kind: 'waiting', stageLabel: '재시도 대기' });
      if (
        stage === 'returned' &&
        !state &&
        developRequested &&
        sequentialParents.has(parents.get(issue.number) ?? -1)
      )
        return onIssue({ kind: 'waiting', stageLabel: '순서 대기' });
      if (stage === 'queued' && dependencyWaiting)
        return onIssue({ kind: 'waiting', stageLabel: '선행 작업 대기' });
      if (missingFinalCheckpoint) return onIssue(missingFinalCheckpoint);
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
        return onIssue({ kind: 'pending', stageLabel: '실행 요청됨' });
    })();
    const repairingBadge =
      recordedPull && issue.state === 'open'
        ? pullRecoveryBadge(state, recordedPull, ci, run)
        : undefined;
    const recoveryBadge = completing
      ? undefined
      : recordedPull && issue.state === 'open'
        ? (issueStop ?? previewBadge ?? repairingBadge ?? queuedBadge)
        : workPull
          ? queuedBadge
          : undefined;
    const issueFailure =
      issueStop?.kind === 'failed' &&
      !stopOnPull &&
      (!recordedStop || !pullScopedStop || !recordedPull);
    const stopBadge = issueStop && {
      ...issueStop,
      reason: issueStop.reason || reason,
      ...(issueFailure ? { issueFailure: true as const } : {}),
    };
    const pullBadge =
      completing || pull?.state !== 'open' || pull.merged_at
        ? undefined
        : stopOnPull
          ? stopBadge
          : (previewBadge ??
            (transition?.onPull ? transition.badge : undefined) ??
            repairingBadge);
    if (recoveryBadge && !manuallyStopped)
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
          recoveryBadge?.kind !== 'repairing' &&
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
        previous.reviewInProgress
      )
        addAdventurer(previous.reviewer, 'review', false);
    }
    for (const item of issuePulls) {
      const link = pullLinks.get(item.number);
      for (const agent of link?.reviewParticipants ??
        (link?.reviewer ? [link.reviewer] : []))
        addAdventurer(agent, 'review', false);
    }
    const reviewRecorded = Boolean(state?.reviewInProgress);
    if (assignedReviewer && reviewRecorded) {
      const reviewingHead =
        Boolean(state?.reviewInProgress) &&
        state?.reviewInProgress === (pull?.head.sha ?? state?.head);
      const active =
        running &&
        stage === 'reviewing' &&
        state?.status === 'reviewing' &&
        reviewingHead;
      const fallen = matchingRun && outcome === 'failed' && reviewingHead;
      if (assignedReviewer !== submittedReviewer || active || fallen)
        addAdventurer(assignedReviewer, 'review', active, fallen);
    }

    const commit =
      !issuePulls.length &&
      state?.base &&
      state.head &&
      state.head !== state.base &&
      automationCommit.test(state.head)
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
        ? []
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

    const issueRecoveryBadge = completing
      ? undefined
      : stopBadge
        ? stopOnPull
          ? undefined
          : stopBadge
        : ((transition?.onPull ? undefined : transition?.badge) ?? queuedBadge);

    // Roles are additive report data and do not drive existing badges.
    const party = new Party();
    const pullParty = new Party();
    const partyPulls = new Map(issuePulls.map((item) => [item.number, item]));
    // v3 uses Refs and an unsuffixed branch. A trusted checkpoint can
    // associate its local PR for roles without changing issue linkage.
    const engineBranch = `ai/issue-${issue.number}`;
    for (const { state: previous } of checkpoints) {
      if (previous.pullNumber === undefined) continue;
      const item = pullsByNumber.get(previous.pullNumber);
      if (
        item?.head.ref === engineBranch &&
        item.head.repo?.full_name.toLowerCase() === region.slug
      )
        partyPulls.set(item.number, item);
    }
    const partyCandidates = [...partyPulls.values()];
    const historyByPull = new Map(
      partyCandidates.map(({ number }) => [number, new Party()]),
    );
    const partyCheckpointPull =
      state?.pullNumber === undefined
        ? undefined
        : partyPulls.get(state.pullNumber);
    const exactCheckpointPull =
      partyCheckpointPull?.head.sha === state?.head
        ? partyCheckpointPull
        : undefined;
    const checkpointRun = state && latestAttempts.get(state.runId);
    // Follow-ups can lack an issue number; only an exact checkpoint can
    // identify the phase of such a run, not a checkpoint from a prior attempt.
    const partyRun =
      run ??
      (checkpointRun?.event === 'workflow_run' ? checkpointRun : undefined);
    const phaseState =
      state && partyRun && stateMatchesRun(state, partyRun) ? state : undefined;
    const namedPulls = partyRun?.pull_requests.length
      ? partyCandidates.filter(
          (item) =>
            referencesPull(partyRun, item) &&
            partyRun.head_sha === item.head.sha,
        )
      : [];
    const namedWork = namedPulls.length === 1 ? namedPulls[0] : undefined;
    const priorWork =
      pendingRetry &&
      partyCandidates.find(
        (item) =>
          item.number === pendingRetry.pullNumber &&
          item.head.sha === pendingRetry.head,
      );
    const reviewHeadPulls = state?.reviewInProgress
      ? partyCandidates.filter(
          (item) =>
            item.state === 'open' &&
            item.head.sha === state.reviewInProgress &&
            (state.pullNumber === undefined ||
              item.number === state.pullNumber),
        )
      : [];
    const partyPull = partyRun?.pull_requests.length
      ? namedWork
      : (exactCheckpointPull ??
        priorWork ??
        (reviewHeadPulls.length === 1 ? reviewHeadPulls[0] : undefined));
    const partyCompletion = partyPull?.merged_at
      ? findCompletion(partyPull)
      : latestCompletion;

    if (
      automationRuns.length ||
      (partyCompletion && automationRunParticipated(partyCompletion))
    )
      party.record('leader', 'github');
    for (const item of partyCandidates) {
      if (index.get(item.number)!.ciHistory.some(automationRunParticipated))
        party.record('validator', 'github');
      recordPullParticipants(party, item, pullLinks.get(item.number));
    }
    for (const { state: previous, comment } of checkpoints) {
      recordCheckpointParty(party, previous);
      if (previous.pullNumber !== undefined) {
        const history = historyByPull.get(previous.pullNumber);
        if (history) recordCheckpointParty(history, previous);
      } else if (checkpointPartyRole(previous) === 'reviewer') {
        const matches = partyCandidates.filter(
          ({ head }) => head.sha === previous.reviewInProgress,
        );
        const history =
          matches.length === 1 && historyByPull.get(matches[0].number);
        if (history) recordCheckpointParty(history, previous);
      }
      const history =
        previous.pullNumber === undefined
          ? undefined
          : historyByPull.get(previous.pullNumber);
      if (checkpointShowsLocalCheck(comment.body)) {
        party.record('validator', 'github');
        history?.record('validator', 'github');
      }
      for (const { role, provider, model } of checkpointModelHistory(
        comment,
        region,
      )) {
        party.record(role, provider, model);
        history?.record(role, provider, model);
      }
      // Older records can establish developer participation from their
      // merged engine PR even when they do not list any model calls.
      const candidate =
        previous.pullNumber === undefined
          ? undefined
          : partyPulls.get(previous.pullNumber);
      if (
        previous.developer &&
        ['completed', 'merged'].includes(previous.status) &&
        candidate?.merged_at &&
        candidate.head.ref === engineBranch &&
        candidate.head.repo?.full_name.toLowerCase() === region.slug
      ) {
        party.record('developer', previous.developer);
        history?.record('developer', previous.developer);
      }
    }

    const stalePartyState =
      state?.pullNumber !== undefined
        ? !exactCheckpointPull ||
          Boolean(partyPull && partyPull !== exactCheckpointPull)
        : Boolean(
            pull?.state === 'open' &&
            state?.head &&
            state.head !== pull.head.sha,
          );
    const status = state?.status ?? '';
    const waiting =
      (partyRun && runStage(partyRun) === 'queued') ||
      (!stalePartyState &&
        [
          'queued',
          'waiting_dependency',
          'waiting_merge',
          'awaiting_preview',
        ].includes(status));
    const held = ['stopped', 'needs_human', 'failed'].includes(status);
    const closing = !stalePartyState && currentAttemptRunning(partyCompletion);
    // v3 can carry its merge-wait checkpoint into the merge job. The run
    // alone cannot locate the job, so expose only the existing issue fallback.
    const mergeFallback =
      phaseState?.status === 'waiting_merge' &&
      phaseState.phase === 'merge' &&
      !phaseState.reasonCode &&
      currentAttemptRunning(partyRun) &&
      Boolean(issueAutomationRun);
    const available =
      actionsAvailable &&
      issue.state === 'open' &&
      !reopened &&
      !manuallyStopped &&
      (!waiting || mergeFallback);
    const allowed =
      available &&
      !blocksPartyActivity(pullBadge) &&
      (!blocksPartyActivity(issueRecoveryBadge) ||
        (closing && victory && issueRecoveryBadge?.kind === 'waiting'));
    const role = phaseState && checkpointPartyRole(phaseState);
    if (allowed && !held && !stalePartyState) {
      if (closing) {
        party.record('leader', 'github').active = true;
        if (partyPull?.state === 'open')
          pullParty.record('leader', 'github').active = true;
      } else if (mergeFallback) {
        party.record('leader', 'github').active = true;
      } else if (
        currentAttemptRunning(partyRun) &&
        (!partyRun?.pull_requests.length || namedWork) &&
        (!partyPull || partyPull.state === 'open') &&
        (role !== 'reviewer' ||
          (partyPull && partyPull.head.sha === phaseState?.reviewInProgress)) &&
        !['ready', 'waiting_ci', 'ci_failed', 'merged', 'completed'].includes(
          status,
        )
      ) {
        if (!role || role === 'leader') party.record('leader', 'github');
        party.activate(role ?? 'leader');
        // Unknown phase uses the issue's leader fallback, not a PR role.
        if (role && partyPull) {
          if (phaseState) recordCheckpointParty(pullParty, phaseState);
          pullParty.activate(role);
        }
      }
    }
    if (
      allowed &&
      (!held || currentCIReplacesStop) &&
      [pull, partyPull].some(
        (candidate) =>
          candidate?.state === 'open' &&
          !candidate.merged_at &&
          (candidate === pull || !stalePartyState) &&
          hasRunningPartyCI(
            index.get(candidate.number)!.ciHistory,
            candidate.head.sha,
            latestAttempts,
          ),
      )
    )
      party.record('validator', 'github').active = true;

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
        state.reviewInProgress === workPull.head.sha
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
      issueRecoveryBadge,
      partyRoles: party.members,
      partyHistory: [...historyByPull].flatMap(([number, history]) => {
        const members = history.members;
        return members.length ? [{ number, members }] : [];
      }),
      partyWork: partyPull && {
        number: partyPull.number,
        head: partyPull.head.sha,
        members: pullParty.members,
        blockCI: !allowed || Boolean(held && !currentCIReplacesStop),
      },
      pullRecovery:
        pull && pullBadge
          ? { number: pull.number, badge: pullBadge }
          : undefined,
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
      evidence,
      automationStatus:
        currentCIReplacesStop || staleManualCheckpoint
          ? undefined
          : automationStatus,
      developer,
      reviewer,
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
