const idleMaximum = 5 * 60_000;
const hiddenMinimum = 3 * 60_000;

export function nextRefreshInterval(
  base: number,
  current: number,
  busy: boolean,
  changed: boolean,
) {
  return busy || changed
    ? base
    : Math.min(idleMaximum, Math.round(current * 1.5));
}

export function refreshDue(
  waitFrom: number,
  interval: number,
  hidden: boolean,
) {
  return waitFrom + (hidden ? Math.max(hiddenMinimum, interval * 3) : interval);
}

export function resumeRefreshWait(
  waitFrom: number,
  interval: number,
  hidden: boolean,
  startedAt: number,
  finishedAt: number,
) {
  // Keep the remaining wait for kingdoms outside this round. Time spent
  // fetching does not count as waiting, and overdue work is not replayed.
  return refreshDue(waitFrom, interval, hidden) <= startedAt
    ? finishedAt
    : waitFrom + (finishedAt - startedAt);
}
