import type { RefreshWait } from './refresh.ts';

// The refresh countdown is a paused CSS animation. Moving it in a few steps
// avoids producing a compositor frame on every display refresh.
export const refreshProgressSteps = 10;

export function remainingRefreshSeconds(until: number) {
  return Math.max(0, Math.ceil((until - Date.now()) / 1000));
}

export function stepRefreshProgress(
  { from, until }: RefreshWait,
  setRemaining: (seconds: number) => void,
) {
  const root = document.documentElement;
  const interval = (until - from) / refreshProgressSteps;
  let timer: number | undefined;
  function update() {
    const elapsed = Math.max(0, Date.now() - from);
    const step = Math.min(refreshProgressSteps, Math.floor(elapsed / interval));
    root.style.setProperty('--refresh-delay', `${-step * interval}ms`);
    setRemaining(remainingRefreshSeconds(until));
    if (step < refreshProgressSteps) {
      timer = window.setTimeout(
        update,
        Math.ceil((step + 1) * interval - elapsed),
      );
    }
  }
  update();
  return () => {
    window.clearTimeout(timer);
    root.style.removeProperty('--refresh-delay');
  };
}
