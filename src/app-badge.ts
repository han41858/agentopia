import type { RecoveryBadge, Report } from '../server/model.ts';
import { isCurrentFacility } from './facility-kind.ts';
import { reportForges } from './snapshot.ts';
import {
  issueMarkerBadge,
  pullMarkerBadge,
  recoveryGlyph,
} from './stage-display.ts';

// Whether a marker badge asks a person to look or act. The decision follows
// the picture that the map already draws for the badge, so the app icon and
// the map cannot disagree:
// - preview (magnifier): a preview waits for approval.
// - ci-failed (X): the current HEAD's CI failed and nothing is recovering it.
// - intervention (question mark): a failed or stopped automation that only a
//   person can move on, including a cancelled run.
// - limit (warning triangle): a stop on an automation limit or a timeout.
// - pause: a stop that was asked for (ai:stop or a stop_requested record).
// Not counted: wait, merge, close and retry (the automation or an ordinary
// merge continues by itself), a running repair (no picture), and unverified
// (the state could not be confirmed).
export function needsAttention(badge?: RecoveryBadge) {
  if (!badge) return false;
  const glyph = recoveryGlyph(badge);
  return (
    glyph === 'preview' ||
    glyph === 'ci-failed' ||
    glyph === 'intervention' ||
    glyph === 'limit' ||
    glyph === 'pause'
  );
}

// Counts the badges on the map markers of the given kingdoms. A state is
// attributed to the issue or to one PR, and the state of a PR is read only
// from its facility (Quest.pullRecovery is the source of that same badge),
// so one cause is counted once.
export function attentionCount(reports: (Report | undefined)[]) {
  let count = 0;
  for (const report of reports) {
    if (!report) continue;
    for (const quest of report.quests)
      if (needsAttention(issueMarkerBadge(quest))) count++;
    for (const pull of reportForges(report))
      if (isCurrentFacility(pull) && needsAttention(pullMarkerBadge(pull)))
        count++;
  }
  return count;
}
