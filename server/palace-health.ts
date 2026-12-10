import { branchCenters } from './branch-roads.ts';
import type { Report, Run, WorkflowRunRecord } from './model.ts';

export type BranchCiFailure = WorkflowRunRecord & { workflow: string };
// The push CI of one branch. `failures` lists the workflows whose latest
// decisive result is a failure. `pending` lists the workflows whose result
// cannot be read from this response because a re-run hides it.
export type BranchCi = {
  branch: string;
  failures: BranchCiFailure[];
  pending: string[];
};

const decisive = new Set(['success', 'failure']);

// Runs on the branch itself are told apart from issue, deployment, and
// schedule runs by the trigger event. Those also report the branch name.
export function branchCi(runs: readonly Run[]): BranchCi[] {
  const branches = new Map<string, BranchCi>();
  const settled = new Set<string>();
  const latestFirst = [...runs].sort((a, b) => b.id - a.id);
  for (const run of latestFirst) {
    if (run.event !== 'push' || !run.head_branch) continue;
    const workflow = run.path.split('@')[0];
    const key = JSON.stringify([run.head_branch, workflow]);
    if (settled.has(key)) continue;
    const completed = run.status === 'completed';
    if (completed && !decisive.has(run.conclusion ?? '')) continue;
    // A first attempt in progress leaves the earlier result standing. The
    // list holds only the latest attempt of a run, so a re-run in progress
    // hides the result it replaces.
    if (!completed && run.run_attempt <= 1) continue;
    settled.add(key);
    if (completed && run.conclusion === 'success') continue;
    const entry = branches.get(run.head_branch) ?? {
      branch: run.head_branch,
      failures: [],
      pending: [],
    };
    branches.set(run.head_branch, entry);
    if (completed)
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

// A re-run in progress keeps the failure it replaces until it finishes.
export function retainBranchCi(
  current: readonly BranchCi[] = [],
  previous: readonly BranchCi[] = [],
): BranchCi[] {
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

export function palaceCiFailures(
  report?: Pick<Report, 'branchCi' | 'branchInventory'>,
): BranchCiFailure[] {
  if (!report?.branchInventory) return [];
  const { palace } = branchCenters(report.branchInventory);
  return (
    report.branchCi?.find(({ branch }) => branch === palace)?.failures ?? []
  );
}
