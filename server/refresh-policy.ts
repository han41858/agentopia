const basic = {
  actions: 20_000,
  stateRecords: 20_000,
  lists: 60_000,
  pullActivity: 120_000,
  subIssues: 120_000,
  branches: 120_000,
  backlog: 120_000,
  history: 120_000,
  repository: 600_000,
};

const economy: typeof basic = {
  actions: 60_000,
  stateRecords: 60_000,
  lists: 120_000,
  pullActivity: 300_000,
  subIssues: 300_000,
  branches: 300_000,
  backlog: 300_000,
  history: 600_000,
  repository: 1_800_000,
};

export function refreshPeriods(saving: boolean): Readonly<typeof basic> {
  return saving ? economy : basic;
}
