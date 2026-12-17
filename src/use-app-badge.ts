import { useEffect, useRef } from 'react';
import { attentionCount } from './app-badge.ts';
import type { Snapshot } from './snapshot.ts';

const channelName = 'agentopia.app-badge';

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
// person. The window that was active last owns the badge, so a window with
// another world does not overwrite it from the background.
export function useAppBadge(snapshots: (Snapshot | undefined)[]) {
  // The count is unknown until every displayed kingdom has answered once.
  const count = snapshots.every(Boolean)
    ? attentionCount(snapshots.map((snapshot) => snapshot?.report))
    : undefined;
  const latest = useRef(count);
  // Without a channel no window can hand the badge over, so only the active
  // window writes.
  const owns = useRef<() => boolean>(() => false);

  useEffect(() => {
    if (!('setAppBadge' in navigator)) return;
    const channel =
      typeof BroadcastChannel === 'undefined'
        ? undefined
        : new BroadcastChannel(channelName);

    let owner = false;
    owns.current = () => (channel ? owner : windowActive());

    function claim() {
      if (!windowActive()) return;
      owner = true;
      channel?.postMessage('claim');
      if (latest.current !== undefined) writeBadge(latest.current);
    }

    function release() {
      owner = false;
    }

    channel?.addEventListener('message', release);
    window.addEventListener('focus', claim);
    document.addEventListener('visibilitychange', claim);
    claim();
    return () => {
      channel?.removeEventListener('message', release);
      channel?.close();
      window.removeEventListener('focus', claim);
      document.removeEventListener('visibilitychange', claim);
    };
  }, []);

  useEffect(() => {
    latest.current = count;
    if (count !== undefined && owns.current()) writeBadge(count);
  }, [count]);
}
