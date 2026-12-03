import {
  Check,
  Clock3,
  Flag,
  GitPullRequest,
  Hourglass,
  RotateCcw,
  ScrollText,
  Swords,
  Trophy,
  Pause,
  CircleHelp,
  CircleDashed,
  Search,
  Play,
} from 'lucide-react';
import type { CSSProperties } from 'react';
import { stages } from '../server/model.ts';
import type {
  PullQuest,
  Quest,
  RecoveryBadge,
  Region,
  Stage,
} from '../server/model.ts';
import {
  AdventurerParty,
  PartyLeaderGlyph,
  agentNames,
  MonsterGlyph,
  partyLabel,
} from './characters.tsx';
import type { ActivityProfile } from '../server/activity.ts';
import { ActivityAura, ReviewOpinionBadge } from './activity-effects.tsx';
import { facilities, FacilityGlyph } from './facility-art.tsx';
import { facilityKind } from './facility-kind.ts';
import { alerts } from './snapshot.ts';

export function kingdomHue(slug: string) {
  let hash = 2166136261;
  for (const character of slug.toLowerCase()) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  }
  return ((hash >>> 0) % 36_000) / 100;
}

// Applies the kingdom palette wherever its art is shown, including dialogs
// rendered outside the kingdom region.
export function kingdomTheme(slug: string) {
  return { '--kingdom-hue': kingdomHue(slug) } as CSSProperties;
}

export const glyph = {
  idle: Clock3,
  queued: Hourglass,
  developing: Swords,
  revising: RotateCcw,
  reviewing: ScrollText,
  ci: PartyLeaderGlyph,
  deploying: null,
  merging: GitPullRequest,
  complete: Trophy,
  returned: null,
  failed: null,
  attention: Flag,
};

export function monsterRest(quest: Quest) {
  if (
    quest.stage === 'returned' ||
    quest.stage === 'complete' ||
    quest.state === 'closed'
  )
    return '귀환';
  return '대기';
}

const markerStageLabels: Record<Stage, string> = {
  idle: '대기',
  queued: '작업 대기 중',
  developing: '개발 중',
  revising: '수정 중',
  reviewing: '리뷰 중',
  ci: 'GitHub Actions · CI 실행 중',
  deploying: '배포 중',
  merging: 'PR 병합 중',
  complete: '작업 완료',
  returned: '작업 종료',
  failed: '실행 실패',
  attention: '개입 필요',
};

function markerMemberLabel(member: NonNullable<Quest['adventurers']>[number]) {
  return member.fallen
    ? `${agentNames[member.agent]} · 실행 실패`
    : partyLabel(member, '대기');
}

const recoveryLabels: Record<RecoveryBadge['kind'], string> = {
  pending: '실행 대기',
  waiting: '재시도 대기',
  failed: '사람 확인 필요',
  repairing: '자동 수정 중',
  checking: '수정 후 CI 재검사 중',
  stopped: '사람 확인 필요',
  preview: '프리뷰 확인 필요',
  unverified: '확인 중',
};

export function recoveryLabel(badge: RecoveryBadge) {
  return badge.stageLabel?.trim() || recoveryLabels[badge.kind];
}

function recoveryTooltip(title: string, badge?: RecoveryBadge) {
  if (!badge) return title;
  return [
    title,
    recoveryLabel(badge),
    badge.attempt && badge.limit
      ? `${badge.attempt}/${badge.limit}회`
      : undefined,
    badge.reason,
  ]
    .filter(Boolean)
    .join(' · ');
}

const recoveryIcons = {
  pause: Pause,
  preview: Search,
  intervention: CircleHelp,
  unverified: CircleDashed,
};

const recoveryGlyphs: Record<
  RecoveryBadge['kind'],
  keyof typeof recoveryIcons | null
> = {
  pending: 'pause',
  waiting: 'pause',
  failed: 'intervention',
  stopped: 'intervention',
  preview: 'preview',
  unverified: 'unverified',
  repairing: null,
  checking: null,
};

function RecoveryGlyph({
  badge,
  className,
}: {
  badge: RecoveryBadge;
  className: string;
}) {
  const glyphKind = recoveryGlyphs[badge.kind];
  const Icon = glyphKind && recoveryIcons[glyphKind];
  return (
    Icon && (
      <Icon
        className={className}
        data-status={badge.kind === 'failed' ? 'stopped' : badge.kind}
        data-glyph={glyphKind}
        size={14}
        aria-hidden="true"
      />
    )
  );
}

function markerBadge(
  recovery?: RecoveryBadge,
  ciQueued = false,
): RecoveryBadge | undefined {
  if (ciQueued && (!recovery || recovery.kind === 'checking'))
    return {
      kind: recovery ? 'waiting' : 'pending',
      stageLabel: recovery?.stageLabel,
    };
  return recovery;
}

export function issueMarkerBadge(quest: Quest) {
  if (quest.state === 'closed') return;
  const badge = quest.issueRecoveryBadge;
  return markerBadge(
    quest.issueCIStatus === 'running' && badge?.kind === 'failed'
      ? undefined
      : badge,
    quest.issueCIStatus === 'waiting',
  );
}

function RunningGlyph({ animated }: { animated: boolean }) {
  return (
    <Play
      className="marker-running"
      data-animated={animated || undefined}
      size={14}
      aria-hidden="true"
    />
  );
}

const issueCILabels: Record<NonNullable<Quest['issueCIStatus']>, string> = {
  waiting: 'GitHub Actions · CI 대기 중',
  running: markerStageLabels.ci,
  passed: 'GitHub Actions · CI 성공',
  finished: 'GitHub Actions · CI 종료',
};

export function MonsterMarker({
  quest,
  boss,
  open,
  pulse,
  inspected,
  related,
  inspect,
}: {
  quest: Quest;
  boss: boolean;
  open: () => void;
  pulse?: number;
  inspected: boolean;
  related: boolean;
  inspect: InspectMarker;
}) {
  const defeated = quest.state === 'closed';
  const members = quest.adventurers ?? [];
  const resting = monsterRest(quest);
  const runningCI = quest.issueCIStatus === 'running' && !defeated;
  const stage = runningCI && quest.stage === 'failed' ? 'ci' : quest.stage;
  const badge = issueMarkerBadge(quest);
  const badgeGlyph = badge && (
    <RecoveryGlyph badge={badge} className="monster-recovery" />
  );
  const runningAutomation =
    quest.issueLeader === 'active' ? quest.issueAutomationRun : undefined;
  const hasActor =
    runningCI ||
    Boolean(runningAutomation) ||
    members.some((member) => member.active && !member.fallen);
  const isRunning =
    !defeated &&
    (runningAutomation ||
      !badge ||
      badge.kind === 'repairing' ||
      badge.kind === 'checking') &&
    (hasActor || quest.workActive);
  const tooltip = recoveryTooltip(
    `이슈 #${quest.number} · ${quest.title}`,
    badge,
  );
  const label = [
    tooltip,
    defeated ? '이슈 닫힘' : quest.reopened ? '이슈 다시 열림' : '이슈 열림',
    stage === 'ci'
      ? issueCILabels[quest.issueCIStatus ?? 'waiting']
      : stage !== 'idle' && (stage !== 'attention' || badge)
        ? markerStageLabels[stage]
        : undefined,
    quest.victory ? '연결된 PR 병합됨' : undefined,
    quest.issueLeader && stage !== 'ci'
      ? quest.issueLeader === 'resting'
        ? 'GitHub · 대기'
        : runningAutomation
          ? `GitHub · ${runningAutomation.label}`
          : markerStageLabels.ci
      : undefined,
    ...members.map(markerMemberLabel),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <button
      data-road-issue={quest.number}
      data-recovery={badge?.kind}
      className={`expedition monster-marker${boss ? ' boss-marker' : ''}${defeated ? ' closed-issue' : ''}`}
      aria-label={`${label}${activityEffectsLabel(quest.activity)}`}
      title={tooltip}
      onClick={open}
      data-highlight={inspected ? 'selected' : related ? 'related' : undefined}
      onPointerEnter={(event) => {
        if (event.pointerType !== 'touch') inspect(true, 'pointer');
      }}
      onPointerLeave={(event) => {
        if (event.pointerType !== 'touch') inspect(false, 'pointer');
      }}
      onFocus={() => inspect(true, 'focus')}
      onBlur={() => inspect(false, 'focus')}
    >
      {pulse !== undefined && (
        <span key={pulse} className="party-pulse" aria-hidden="true" />
      )}
      {isRunning && <RunningGlyph animated={hasActor} />}
      <span className="monster-marker-art">
        <MonsterGlyph
          boss={boss}
          defeated={defeated}
          reopened={quest.reopened}
          commits={quest.activity?.commits}
        />
        {!members.length && !quest.issueLeader && badgeGlyph}
      </span>
      <small className="expedition-number">{`#${quest.number}`}</small>
      <AdventurerParty
        members={members}
        resting={resting}
        leader={quest.issueLeader}
        badge={badgeGlyph}
        showTitles={false}
      />
    </button>
  );
}

export function MonsterStatusIcons({ quest }: { quest: Quest }) {
  const StageIcon = glyph[quest.stage];
  return (
    <span className="monster-statuses" aria-hidden="true">
      {quest.state === 'closed' && <Check size={12} />}
      {quest.victory && <Trophy size={12} />}
      {quest.stage !== 'idle' && quest.stage !== 'complete' && StageIcon && (
        <StageIcon size={12} />
      )}
    </span>
  );
}

export function activityEffectsLabel(activity?: ActivityProfile) {
  return activity?.opinion?.state === 'APPROVED'
    ? ' · 리뷰 승인'
    : activity?.opinion?.state === 'CHANGES_REQUESTED'
      ? ' · 수정 요청'
      : '';
}

export function pullStatus(pull: PullQuest) {
  if (pull.cancelled) return '시설 작업 취소';
  switch (pull.stage) {
    case 'developing':
      return '제작 중';
    case 'revising':
      return '재제련 중';
    case 'reviewing':
      return '장비 검수 중';
    case 'ci':
      return '품질 시험';
    case 'merging':
      return '제작 결과 반영 중';
    case 'complete':
      return '시설 완성';
    case 'idle':
      break;
    default:
      return stages[pull.stage];
  }
  return pull.draft ? '초안' : 'PR 열림';
}

export function pullActivity(pull: PullQuest) {
  if (pull.reviewer) return `${agentNames[pull.reviewer]} 리뷰 기록`;
  if (pull.author) return `${agentNames[pull.author]} 작성`;
  return undefined;
}

export function partyLeaderState(pull: PullQuest) {
  if (pull.cancelled || pull.merged) return;
  if (pull.automationActive || (pull.quality === 'ci' && !pull.ciQueued))
    return 'active';
  if (pull.ciParticipated || pull.automationParticipated) return 'resting';
}

export function pullMarkerBadge(pull: PullQuest) {
  const runningCI =
    partyLeaderState(pull) === 'active' && pull.quality === 'ci';
  return markerBadge(
    runningCI && pull.recoveryBadge?.kind === 'failed'
      ? undefined
      : pull.recoveryBadge,
    pull.stage === 'ci' && pull.ciQueued,
  );
}

export type InspectionSource = 'pointer' | 'focus';

type InspectMarker = (active: boolean, source: InspectionSource) => void;

export function FacilityMarker({
  pull,
  open,
  pulse,
  inspected,
  related,
  inspect,
}: {
  pull: PullQuest;
  open: () => void;
  pulse?: number;
  inspected: boolean;
  related: boolean;
  inspect: InspectMarker;
}) {
  const kind = facilityKind(pull.title);
  const { Tool } = facilities[kind];
  const working = pull.stage === 'developing' || pull.stage === 'revising';
  const reviewing = pull.stage === 'reviewing';
  const members = pull.adventurers ?? [];
  const activeMembers = members.filter(
    (member) => member.active && !member.fallen,
  );
  const leader = partyLeaderState(pull);
  const runningCI = leader === 'active' && pull.quality === 'ci';
  const stage = runningCI && pull.stage === 'failed' ? 'ci' : pull.stage;
  const badge = pullMarkerBadge(pull);
  const badgeGlyph = badge && (
    <RecoveryGlyph badge={badge} className="facility-recovery" />
  );
  const hasActor = leader === 'active' || activeMembers.length > 0;
  const isRunning =
    (!badge || badge.kind === 'repairing' || badge.kind === 'checking') &&
    (hasActor || pull.workActive);
  const tooltip = recoveryTooltip(`PR #${pull.number} · ${pull.title}`, badge);
  const label = [
    tooltip,
    pullActivity(pull),
    pull.cancelled ? 'PR 닫힘' : pull.draft ? '초안' : 'PR 열림',
    !pull.cancelled && stage !== 'idle' && (stage !== 'attention' || badge)
      ? stage === 'complete'
        ? 'PR 병합됨'
        : stage === 'ci' && pull.ciQueued
          ? issueCILabels.waiting
          : markerStageLabels[stage]
      : undefined,
    pull.automationActive
      ? 'GitHub Actions · 자동화 실행 중'
      : runningCI && stage !== 'ci'
        ? markerStageLabels.ci
        : undefined,
    isRunning && stage === 'idle' ? '작업 실행 중' : undefined,
    leader === 'resting'
      ? pull.ciParticipated
        ? 'GitHub Actions · CI 실행 기록'
        : 'GitHub Actions · 자동화 실행 기록'
      : undefined,
    ...members.map(markerMemberLabel),
    ...(pull.issues ?? []).map((number) => `이슈 #${number}`),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <button
      className="expedition pull-marker facility-marker"
      data-highlight={inspected ? 'selected' : related ? 'related' : undefined}
      data-stage={stage}
      data-recovery={badge?.kind}
      data-facility={kind}
      title={tooltip}
      aria-label={`${label}${activityEffectsLabel(pull.activity)}`}
      onClick={open}
      onPointerEnter={(event) => {
        if (event.pointerType !== 'touch') inspect(true, 'pointer');
      }}
      onPointerLeave={(event) => {
        if (event.pointerType !== 'touch') inspect(false, 'pointer');
      }}
      onFocus={() => inspect(true, 'focus')}
      onBlur={() => inspect(false, 'focus')}
    >
      {pulse !== undefined && (
        <span key={pulse} className="party-pulse" aria-hidden="true" />
      )}
      {isRunning && <RunningGlyph animated={hasActor} />}
      <ActivityAura activity={pull.activity} facility>
        <span
          className="facility-core"
          data-draft={pull.draft}
          aria-hidden="true"
        >
          <FacilityGlyph kind={kind} />
          <ReviewOpinionBadge opinion={pull.activity?.opinion?.state} />
          {!activeMembers.length && working && (
            <Tool className="facility-tool" size={13} />
          )}
          {!activeMembers.length && reviewing && (
            <ScrollText className="facility-tool" size={13} />
          )}
          {pull.stage === 'merging' && (
            <GitPullRequest className="facility-result" size={13} />
          )}
          {!members.length && !leader && badgeGlyph}
        </span>
      </ActivityAura>
      <small className="expedition-number">{`PR #${pull.number}`}</small>
      <AdventurerParty
        members={members}
        leader={leader}
        badge={badgeGlyph}
        resting="대기"
        forge
        showTitles={false}
      />
    </button>
  );
}

export function KingdomMonsters({
  quests,
  issueOrder,
  pulses,
  label,
  openQuest,
  highlight,
  related,
  inspect,
}: {
  quests: Quest[];
  issueOrder: Map<number, number>;
  pulses?: Record<string, number>;
  label: string;
  openQuest: (quest: Quest) => void;
  highlight?: number;
  related: ReadonlySet<number>;
  inspect: (number: number, active: boolean, source: InspectionSource) => void;
}) {
  const openQuests = quests.filter((quest) => quest.state === 'open');
  const visible = new Set(openQuests.map(({ number }) => number));
  const highlightedParent = openQuests.find(
    ({ number }) => number === highlight,
  )?.parent;
  const childrenByParent = new Map<number, Quest[]>();
  for (const quest of quests) {
    if (quest.parent === undefined) continue;
    const siblings = childrenByParent.get(quest.parent) ?? [];
    siblings.push(quest);
    childrenByParent.set(quest.parent, siblings);
  }

  const comparePlacement = (left: Quest, right: Quest) =>
    (issueOrder.get(left.number) ?? Infinity) -
      (issueOrder.get(right.number) ?? Infinity) || left.number - right.number;
  const roots = openQuests
    .filter(({ parent }) => parent === undefined || !visible.has(parent))
    .sort(comparePlacement);

  function render(quest: Quest) {
    const children = (childrenByParent.get(quest.number) ?? []).filter(
      ({ number }) => visible.has(number),
    );
    children.sort(comparePlacement);
    const boss =
      childrenByParent.has(quest.number) || Boolean(quest.subIssueCount);
    return (
      <li
        key={quest.number}
        className={children.length ? 'guild-branch' : undefined}
      >
        <MonsterMarker
          quest={quest}
          boss={boss}
          open={() => openQuest(quest)}
          pulse={pulses?.[`issue-${quest.number}`]}
          inspected={highlight === quest.number}
          related={
            related.has(quest.number) ||
            (highlight !== undefined && quest.parent === highlight) ||
            quest.number === highlightedParent
          }
          inspect={(active, source) => inspect(quest.number, active, source)}
        />
        {children.length > 0 && (
          <ul
            className="guild-parties"
            aria-label={`이슈 #${quest.number}의 하위 이슈`}
          >
            {children.map(render)}
          </ul>
        )}
      </li>
    );
  }

  if (!roots.length) return null;
  return (
    <div className="kingdom-fields">
      <ul className="expeditions" aria-label={label}>
        {roots.map(render)}
      </ul>
    </div>
  );
}

export function Badge({ stage, label }: { stage: Stage; label?: string }) {
  if (stage === 'failed') return null;
  const Icon = glyph[stage];
  const description =
    label ?? (stage === 'ci' ? `GitHub Actions · ${stages.ci}` : stages[stage]);
  if (alerts.has(stage) || stage === 'complete' || stage === 'ci') {
    return (
      <span className={`badge ${stage}`} role="img" aria-label={description}>
        {Icon && <Icon size={14} aria-hidden="true" />}
      </span>
    );
  }
  return (
    <span className={`badge ${stage}`}>
      {Icon && <Icon size={14} aria-hidden="true" />}
      {description}
    </span>
  );
}

export function IssueBadge({ quest }: { quest: Quest }) {
  return (
    <span className="monster-statuses">
      {quest.state === 'closed' && (
        <span
          className="badge complete"
          role="img"
          aria-label="몬스터 처치 완료"
        >
          <Check size={14} aria-hidden="true" />
        </span>
      )}
      {quest.victory && <Badge stage="complete" label="제작 결과 반영" />}
      {quest.stage !== 'idle' && quest.stage !== 'complete' ? (
        <Badge stage={quest.stage} />
      ) : quest.state === 'open' && !quest.victory ? (
        <span className="badge idle">몬스터 출현</span>
      ) : null}
    </span>
  );
}

export type MapEntry = { region: Region; number: number; kind?: 'pull' };
