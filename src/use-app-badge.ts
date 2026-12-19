import { useEffect, useRef } from 'react';
import { attentionCount } from './app-badge.ts';
import type { Snapshot } from './snapshot.ts';

function windowActive() {
  return document.visibilityState === 'visible' && document.hasFocus();
}

// An unsupported environment or a refused permission is not an error.
function writeBadge(count: number) {
  try {
    const written = count
      ? navigator.setAppBadge?.(count)
      : navigator.clearAppBadge?.();
    written?.catch(() => {});
  } catch {
    // Nothing to show: the badge is optional.
  }
}

// Shows on the app icon how many works of the displayed kingdoms need a
// person. Only the active window writes, so a window with another world does
// not overwrite the badge from the background.
export function useAppBadge(snapshots: (Snapshot | undefined)[]) {
  // Wait for the initial world, then keep already observed kingdoms counted
  // while newly added or awakened kingdoms are still fetching.
  const initialized = useRef(false);
  const ready = snapshots.every(Boolean);
  const count =
    ready || initialized.current
      ? attentionCount(snapshots.map((snapshot) => snapshot?.report))
      : undefined;
  const latest = useRef(count);

  useEffect(() => {
    if (!('setAppBadge' in navigator)) return;

    // A window that becomes active applies the count it kept while inactive.
    function apply() {
      if (windowActive() && latest.current !== undefined)
        writeBadge(latest.current);
    }

    window.addEventListener('focus', apply);
    document.addEventListener('visibilitychange', apply);
    return () => {
      window.removeEventListener('focus', apply);
      document.removeEventListener('visibilitychange', apply);
    };
  }, []);

  useEffect(() => {
    if (ready) initialized.current = true;
    latest.current = count;
    if (count !== undefined && 'setAppBadge' in navigator && windowActive())
      writeBadge(count);
  }, [count, ready]);
}
