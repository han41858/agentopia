import { branchCenters } from './branch-roads.ts';
import type { Report, Run, WorkflowRunRecord } from './model.ts';

export type BranchWorkflowFailure = WorkflowRunRecord & { workflow: string };
// The workflows of one branch. `failures` lists the workflows whose latest
// decisive result is a failure. `pending` lists the workflows whose result
// cannot be read from this response because a re-run hides it.
export type BranchWorkflows = {
  branch: string;
  failures: BranchWorkflowFailure[];
  pending: string[];
};

const decisive = new Set(['success', 'failure']);

// Every workflow that runs on the branch counts, whatever starts it: push CI,
// deployments, issue automation, schedules. Runs that check a PR belong to
// the PR and are left out.
const pullEvents = new Set(['pull_request', 'pull_request_target']);

export function branchWorkflows(runs: readonly Run[]): BranchWorkflows[] {
  const branches = new Map<string, BranchWorkflows>();
  const settled = new Set<string>();
  const latestFirst = [...runs].sort((a, b) => b.id - a.id);
  for (const run of latestFirst) {
    if (!run.head_branch || pullEvents.has(run.event)) continue;
    const workflow = run.path.split('@')[0];
    const key = JSON.stringify([run.head_branch, workflow]);
    if (settled.has(key)) continue;
    const result =
      run.status === 'completed' && decisive.has(run.conclusion ?? '')
        ? run.conclusion
        : undefined;
    // A first attempt without a result leaves the earlier run standing. The
    // list holds only the latest attempt of a run, so a later attempt
    // without a result hides the one it replaced, whether it is still
    // running or ended cancelled or timed out.
    if (!result && run.run_attempt <= 1) continue;
    settled.add(key);
    if (result === 'success') continue;
    const entry = branches.get(run.head_branch) ?? {
      branch: run.head_branch,
      failures: [],
      pending: [],
    };
    branches.set(run.head_branch, entry);
    if (result)
      entry.failures.push({
        title: run.name,
        url: run.html_url,
        status: 'failure',
        startedAt: run.run_started_at ?? undefined,
        workflow,
      });
    else entry.pending.push(workflow);
  }
  return [...branches.values()];
}

// A re-run without a result keeps the failure seen before it.
export function retainBranchWorkflows(
  current: readonly BranchWorkflows[] = [],
  previous: readonly BranchWorkflows[] = [],
): BranchWorkflows[] {
  const prior = new Map(previous.map((entry) => [entry.branch, entry]));
  return current.flatMap((entry) => {
    const waiting = new Set(entry.pending);
    const kept =
      prior
        .get(entry.branch)
        ?.failures.filter(({ workflow }) => waiting.has(workflow)) ?? [];
    const failures = [...entry.failures, ...kept];
    return failures.length || entry.pending.length
      ? [{ ...entry, failures }]
      : [];
  });
}

export function palaceWorkflowFailures(
  report?: Pick<Report, 'branchWorkflows' | 'branchInventory'>,
): BranchWorkflowFailure[] {
  if (!report?.branchInventory) return [];
  const { palace } = branchCenters(report.branchInventory);
  return (
    report.branchWorkflows?.find(({ branch }) => branch === palace)?.failures ??
    []
  );
}
