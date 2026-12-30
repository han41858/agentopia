import { heritageTier } from './heritage-scale.ts';
import { WorldArt } from './world-art.tsx';
import { useState } from 'react';
import { ExternalLink, Moon, Sun, Trash2, X } from 'lucide-react';
import type {
  WorkflowRunRecord,
  PullQuest,
  Quest,
  Region,
} from '../server/model.ts';
import { stages } from '../server/model.ts';
import type { PlazaBacklog } from '../server/branch-roads.ts';
import { palaceWorkflowFailures } from '../server/palace-health.ts';
import { facilities, FacilityGlyph } from './facility-art.tsx';
import { facilityKind, isCurrentFacility } from './facility-kind.ts';
import { heritageBuildings } from './heritage-arc.tsx';
import type { HeritageMetric, HeritageRecord } from '../server/heritage.ts';
import type { Snapshot } from './snapshot.ts';
import { alerts } from './snapshot.ts';
import {
  issueMarkerBadge,
  pullMarkerBadge,
  recoveryDetail,
  pullStatus,
  recoveryLabel,
  Badge,
  kingdomTheme,
} from './map-markers.tsx';
import { releaseTime, OutLink, ResultLink, Dialog } from './dialog.tsx';
import {
  useActivityBrowser,
  ActivityEntries,
  useActivitySummary,
  IssueActivityCounters,
  IssuePullEntries,
} from './activity-browser.tsx';
import type { IssueActivityKind } from './activity-browser.tsx';
import { SubIssueSection } from './sub-issues.tsx';
import { PartyDetails } from './characters.tsx';
import { issueParty, pullParty } from './party-display.ts';
import './workflow-runs.css';

const workflowRunTime = new Intl.DateTimeFormat('ko-KR', {
  dateStyle: 'medium',
  timeStyle: 'short',
  hour12: false,
});

function WorkflowRuns({
  runs,
  evidenceUrl,
  heading = 'GitHub Actions',
}: {
  runs: WorkflowRunRecord[];
  evidenceUrl?: string;
  heading?: string;
}) {
  if (!runs.length) return null;

  return (
    <section className="workflow-runs" aria-label={heading}>
      <h4>{heading}</h4>
      <ul
        className="workflow-runs-list"
        aria-label="GitHub Actions 실행 목록"
        tabIndex={0}
      >
        {runs.map(({ url, title, status, startedAt }) => (
          <li key={url} className="workflow-run-row">
            {startedAt && Number.isFinite(Date.parse(startedAt)) ? (
              <time dateTime={startedAt}>
                {workflowRunTime.format(new Date(startedAt))}
              </time>
            ) : (
              <span>—</span>
            )}
            <span
              className="workflow-run-status"
              data-run-status={status}
              title={status || undefined}
            >
              {status || '—'}
            </span>
            {url === evidenceUrl && <span>근거</span>}
            <a href={url} title={title} target="_blank" rel="noreferrer">
              <span>{title}</span>
              <ExternalLink size={11} aria-hidden="true" />
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function QuestDetail({
  quest,
  region,
  token,
  close,
}: {
  quest: Quest;
  region: Region;
  token: string;
  close: () => void;
}) {
  const [selected, setSelected] = useState<IssueActivityKind>();
  const [visited, setVisited] = useState<IssueActivityKind[]>([]);
  const { automationStatus, evidence, issueAutomationRun } = quest;
  const headingStatus = automationStatus ?? issueAutomationRun;
  const headingStatusLabel = issueAutomationRun?.label ?? headingStatus?.status;
  const badge = issueMarkerBadge(quest);
  const previewUrl = badge?.kind === 'preview' ? badge.previewUrl : undefined;
  const reason =
    quest.reasonIsFallback || previewUrl ? undefined : quest.reason;
  const runsByUrl = new Map(quest.runs.map((run) => [run.url, run]));
  const evidenceRun = evidence && runsByUrl.get(evidence.url);
  const runs = [...runsByUrl.values()];
  return (
    <Dialog
      className="detail-dialog issue-dialog"
      title={`이슈 #${quest.number}`}
      titleHref={quest.url}
      showLinkIcon={false}
      headingStatus={
        headingStatus && (
          <a
            className="workflow-run-status"
            data-automation-status={headingStatus.status}
            href={headingStatus.url}
            target="_blank"
            rel="noreferrer"
            aria-label={`${headingStatus.title} · ${headingStatusLabel}`}
          >
            {headingStatusLabel}
          </a>
        )
      }
      headingActions={
        <div className="issue-heading-activity">
          <IssueActivityCounters
            key={`${region.slug}:${quest.number}:${quest.pulls.map(({ number }) => number).join(',')}`}
            region={region.slug}
            token={token}
            issue={quest.number}
            pulls={quest.pulls.map(({ number }) => number).join(',')}
            initial={quest.activity}
            fallbackComments={quest.issueComments}
            selected={selected}
            toggle={(kind) => {
              setVisited((previous) =>
                previous.includes(kind) ? previous : [...previous, kind],
              );
              setSelected((current) => (current === kind ? undefined : kind));
            }}
          />
        </div>
      }
      close={close}
    >
      <h3 className="issue-title">{quest.title}</h3>
      {quest.stage === 'failed' && <Badge stage={quest.stage} />}
      {badge && (
        <RecoveryStatus
          label={recoveryLabel(badge)}
          previewUrl={previewUrl}
          unverified={badge.kind === 'unverified'}
          lastConfirmedAt={quest.lastConfirmedAt}
          lastStage={stages[quest.stage]}
        />
      )}
      {quest.stateReason === 'not_planned' && (
        <p>GitHub 종료 사유 · 작업하지 않기로 함</p>
      )}
      {quest.stateReason === 'duplicate' && <p>GitHub 종료 사유 · 중복</p>}
      {quest.subIssues && (
        <SubIssueSection
          key={`${region.slug}:${quest.number}`}
          region={region.slug}
          number={quest.number}
          token={token}
          initial={quest.subIssues}
        />
      )}
      {reason && (
        <div className={`reason ${alerts.has(quest.stage) ? 'danger' : ''}`}>
          <p>{reason}</p>
        </div>
      )}
      {evidence && !evidenceRun && evidence.url !== headingStatus?.url && (
        <OutLink item={evidence} />
      )}
      <PartyDetails members={issueParty(quest)} />
      <WorkflowRuns runs={runs} evidenceUrl={evidenceRun?.url} />
      {visited.map((kind) => (
        <div key={kind} hidden={selected !== kind}>
          {kind === 'issueComments' ? (
            <ActivityEntries
              region={region.slug}
              number={quest.number}
              token={token}
              kind="comments"
              linkedEvidenceUrl={evidence?.url}
            />
          ) : (
            <IssuePullEntries
              region={region.slug}
              token={token}
              pulls={quest.pulls}
              kind={kind}
              linkedEvidenceUrl={evidence?.url}
            />
          )}
        </div>
      ))}
      {quest.commit && quest.commit.url !== evidence?.url && (
        <ResultLink item={quest.commit} />
      )}
      {quest.pulls
        .filter((item) => item.url !== evidence?.url)
        .map((item) => (
          <ResultLink
            key={item.number}
            item={{ ...item, title: `PR #${item.number} · ${item.title}` }}
          />
        ))}
    </Dialog>
  );
}

function RecoveryStatus({
  label,
  previewUrl,
  reason,
  unverified,
  lastConfirmedAt,
  lastStage,
}: {
  label: string;
  previewUrl?: string;
  reason?: string;
  unverified?: boolean;
  lastConfirmedAt?: string;
  lastStage?: string;
}) {
  if (!previewUrl && !reason && !unverified) return <p>{label}</p>;

  return (
    <div className="reason">
      <p>{label}</p>
      {previewUrl && (
        <OutLink item={{ title: '프리뷰 열기', url: previewUrl }} />
      )}
      {reason && <p>{reason}</p>}
      {unverified && lastConfirmedAt && lastStage && (
        <p>마지막 상태 · {lastStage}</p>
      )}
      {unverified && (
        <p>
          마지막 확인{' '}
          {lastConfirmedAt ? (
            <time dateTime={lastConfirmedAt}>
              {releaseTime.format(new Date(lastConfirmedAt))} KST
            </time>
          ) : (
            '기록 없음'
          )}
        </p>
      )}
    </div>
  );
}

export function PullDetail({
  pull,
  region,
  token,
  close,
  openIssue,
}: {
  pull: PullQuest;
  region: Region;
  token: string;
  close: () => void;
  openIssue: (number: number) => boolean;
}) {
  const kind = facilityKind(pull.title);
  const iconLabel = facilities[kind].name + (pull.draft ? ' · 초안 PR' : '');
  const badge = pullMarkerBadge(pull);
  const intervention =
    badge?.kind === 'stopped' || badge?.kind === 'failed' || badge?.ciFailed
      ? badge
      : undefined;
  const interventionReason =
    intervention &&
    [recoveryDetail(intervention), intervention.reason]
      .filter(Boolean)
      .join(' · ');
  const { activity, status } = useActivitySummary({
    region: region.slug,
    token,
    pulls: String(pull.number),
    initial: {
      ...pull.activity,
      commits: pull.activity?.partialCommits
        ? (pull.activities?.commits ?? pull.activity.commits)
        : (pull.activity?.commits ?? pull.activities?.commits),
      partialCommits:
        pull.activity?.partialCommits && pull.activities?.commits === undefined,
      pullComments: pull.activity?.pullComments ?? pull.activities?.comments,
      reviews: pull.activity?.reviews ?? pull.activities?.reviews,
    },
  });
  const { counters, entries } = useActivityBrowser(
    {
      region: region.slug,
      number: pull.number,
      token,
      counts: {
        commits: activity.commits,
        comments: activity.pullComments,
        reviews: activity.reviews,
      },
    },
    activity.partialCommits,
  );
  return (
    <Dialog
      className={`detail-dialog pull-dialog${pull.draft ? ' draft' : ''}`}
      title={`PR #${pull.number}`}
      titleHref={pull.url}
      showLinkIcon={false}
      titleIcon={
        <span role="img" aria-label={iconLabel} title={iconLabel}>
          <FacilityGlyph kind={kind} />
        </span>
      }
      headingActions={counters}
      close={close}
    >
      <h3>{pull.title}</h3>
      {badge && (
        <RecoveryStatus
          label={recoveryLabel(badge)}
          previewUrl={badge.kind === 'preview' ? badge.previewUrl : undefined}
          reason={interventionReason || undefined}
          unverified={badge.kind === 'unverified'}
          lastConfirmedAt={pull.lastConfirmedAt}
          lastStage={stages[pull.stage]}
        />
      )}
      {pull.review && (
        <p>
          AI 리뷰 결과 <strong>{pull.review}</strong>
        </p>
      )}
      {status && <small role="status">{status}</small>}
      {entries}
      {!!pull.issues?.length && (
        <ul className="facility-issues" aria-label="연결된 이슈">
          {pull.issues.map((number) => (
            <li key={number}>
              <a
                className="text-button"
                href={`https://github.com/${region.slug}/issues/${number}`}
                onClick={(event) => {
                  if (
                    !event.metaKey &&
                    !event.ctrlKey &&
                    !event.shiftKey &&
                    !event.altKey &&
                    openIssue(number)
                  )
                    event.preventDefault();
                }}
              >
                이슈 #{number}
              </a>
            </li>
          ))}
        </ul>
      )}
      <PartyDetails members={pullParty(pull)} />
      <WorkflowRuns runs={pull.runs} />
    </Dialog>
  );
}

function PullStatus({ pull }: { pull: PullQuest }) {
  if (pull.cancelled)
    return (
      <span className="badge idle">
        <X size={14} aria-hidden="true" /> 작업 취소
      </span>
    );
  if (pull.stage === 'idle') return null;
  if (pull.stage === 'failed')
    return <span className="badge failed">{pullStatus(pull)}</span>;
  return alerts.has(pull.stage) ||
    pull.stage === 'ci' ||
    pull.stage === 'complete' ? (
    <Badge stage={pull.stage} label={pullStatus(pull)} />
  ) : (
    <span className={`badge ${pull.stage}`}>{pullStatus(pull)}</span>
  );
}

export function FacilityRows({ entries }: { entries: PullQuest[] }) {
  return (
    <ul className="quest-tree">
      {entries.map((pull) => {
        const kind = facilityKind(pull.title);
        return (
          <li key={pull.number}>
            <a
              className="quest-row"
              href={pull.url}
              target="_blank"
              rel="noreferrer"
            >
              <span className="quest-row-identity">
                <span
                  role="img"
                  aria-label={facilities[kind].name}
                  title={facilities[kind].name}
                >
                  <FacilityGlyph kind={kind} />
                </span>
                <small>PR #{pull.number}</small>
              </span>
              <span className="quest-row-title">
                <strong>{pull.title}</strong>
                {!pull.merged && <PullStatus pull={pull} />}
              </span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}

export function PlazaDetail({
  region,
  pulls,
  backlog,
  close,
}: {
  region: Region;
  pulls: PullQuest[];
  backlog?: PlazaBacklog;
  close: () => void;
}) {
  const current = pulls.filter(isCurrentFacility);
  const facilityHistory = pulls
    .filter((pull) => !isCurrentFacility(pull))
    .sort((left, right) =>
      (right.finishedAt ?? '').localeCompare(left.finishedAt ?? ''),
    );
  return (
    <Dialog className="detail-dialog" title="개발 광장" close={close}>
      {backlog && (
        <p className="plaza-backlog">
          {backlog.commits > 0
            ? `${backlog.palace}에 반영되지 않은 ${backlog.plaza} 커밋 ${backlog.commits.toLocaleString('ko-KR')}개`
            : `${backlog.plaza}의 커밋이 모두 ${backlog.palace}에 반영되었습니다.`}
          {backlog.stale &&
            ' 최근 확인에 실패해 마지막으로 확인한 값을 표시합니다.'}
        </p>
      )}
      <h4>작업중</h4>
      {current.length ? (
        <FacilityRows entries={current} />
      ) : (
        <p>조회된 PR이 없습니다.</p>
      )}
      {facilityHistory.length > 0 && (
        <section className="facility-history" aria-label="작업 이력">
          <h4>작업 이력</h4>
          <FacilityRows entries={facilityHistory} />
          <OutLink
            item={{
              title: 'GitHub에서 종료된 PR 보기',
              url: `https://github.com/${region.slug}/pulls?q=is%3Apr+is%3Aclosed`,
            }}
          />
        </section>
      )}
    </Dialog>
  );
}

// Report warnings that can leave the release history missing or out of date.
// The labels are set where the report is loaded, in server/github-report.ts.
const releaseWarnings = new Set([
  '릴리스',
  '태그',
  '태그 커밋 시각',
  'GitHub API 사용 한도',
]);

export function RegionDetail({
  region,
  snapshot,
  sleeping,
  toggleSleeping,
  remove,
  close,
}: {
  region: Region;
  snapshot?: Snapshot;
  sleeping: boolean;
  toggleSleeping: () => void;
  remove: () => void;
  close: () => void;
}) {
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const [visibleCount, setVisibleCount] = useState(10);
  const report = snapshot?.report;
  const publishedTags = new Set(
    report?.releases.map((release) => release.title),
  );
  const tagRows = (report?.tags ?? [])
    .filter((tag) => !publishedTags.has(tag.name))
    .map((tag) => ({
      title: tag.name,
      url: `https://github.com/${region.slug}/tree/${tag.name.split('/').map(encodeURIComponent).join('/')}`,
      status: '태그',
      stage: 'idle',
      at: tag.committedAt,
    }));
  const history = [...(report?.releases ?? []), ...tagRows].sort((a, b) =>
    (b.at ?? '').localeCompare(a.at ?? ''),
  );
  const warnings =
    report?.warnings.filter((label) => releaseWarnings.has(label)) ?? [];
  const workflowFailures = palaceWorkflowFailures(report);
  if (confirmRemoval) {
    return (
      <Dialog
        key="confirm-removal"
        title="월드맵에서 제거"
        showCloseButton={false}
        close={() => setConfirmRemoval(false)}
      >
        <p>{region.slug} 저장소를 월드맵에서 제거할까요?</p>
        <div className="removal-actions">
          <button
            className="text-button"
            onClick={() => setConfirmRemoval(false)}
          >
            취소
          </button>
          <button className="primary remove-region" onClick={remove}>
            제거
          </button>
        </div>
      </Dialog>
    );
  }

  const sleepAction = sleeping ? '왕국 깨우기' : '왕국 잠들기';
  const SleepIcon = sleeping ? Moon : Sun;
  return (
    <Dialog
      title={region.slug}
      titleHref={`https://github.com/${region.slug}`}
      showLinkIcon={false}
      className="detail-dialog palace-dialog"
      close={close}
      headingActions={
        <>
          <button
            className="icon-button"
            type="button"
            onClick={toggleSleeping}
            aria-label={sleepAction}
            title={sleepAction}
          >
            <SleepIcon size={18} aria-hidden="true" />
          </button>
          <button
            className="icon-button remove-region"
            onClick={() => setConfirmRemoval(true)}
            aria-label="월드맵에서 제거"
            title="월드맵에서 제거"
          >
            <Trash2 size={18} aria-hidden="true" />
          </button>
        </>
      }
    >
      {sleeping ? (
        <p>잠든 왕국 · GitHub 기록을 조회하지 않습니다.</p>
      ) : (
        <>
          {snapshot?.error && <p className="fetch-error">{snapshot.error}</p>}
          {warnings.length > 0 && (
            <p className="fetch-error">
              일부 기록을 확인하지 못했습니다 · {warnings.join(', ')}
            </p>
          )}
          <WorkflowRuns
            runs={workflowFailures}
            heading="왕궁 브랜치 워크플로 실패"
          />
          {!report && !snapshot?.error && <p>배포 기록을 조회하고 있습니다.</p>}
          {report &&
            !history.length &&
            !warnings.length &&
            !snapshot?.error && <p>배포 기록이 없습니다.</p>}
          {history.length > 0 && (
            <section>
              <h4>
                배포 기록 <small className="detail-meta">(KST)</small>
              </h4>
              <div className="release-history">
                {history.slice(0, visibleCount).map((release) => {
                  const status = release.status;
                  return (
                    <a
                      className="release-row"
                      key={release.title}
                      href={release.url}
                      target="_blank"
                      rel="noreferrer"
                      title={[release.title, release.status]
                        .filter(Boolean)
                        .join(' · ')}
                    >
                      {release.at && Number.isFinite(Date.parse(release.at)) ? (
                        <time
                          className="detail-meta"
                          dateTime={release.at}
                          title={
                            status === '태그'
                              ? '태그 대상 커밋 시각'
                              : '릴리스 게시 시각'
                          }
                        >
                          {releaseTime.format(new Date(release.at))}
                        </time>
                      ) : (
                        <span className="detail-meta" aria-label="시각 미확인">
                          —
                        </span>
                      )}
                      <span className={`badge ${release.stage}`}>
                        {status === '태그' ? '태그 · 커밋' : status}
                      </span>
                      <span className="release-name detail-primary">
                        {release.title}
                      </span>
                    </a>
                  );
                })}
              </div>
              {visibleCount < history.length && (
                <button
                  className="text-button"
                  onClick={() => setVisibleCount((count) => count + 10)}
                >
                  더 보기 ({visibleCount}/{history.length})
                </button>
              )}
              {tagRows.some((tag) => !tag.at) &&
                !warnings.includes('태그 커밋 시각') && (
                  <p>
                    조회 범위에서 커밋 시각을 확인할 수 없는 태그는 목록 끝에
                    표시합니다.
                  </p>
                )}
              {report?.tagsPartial && (
                <p>
                  익명 조회는 GitHub가 반환한 첫 30개 태그 안에서 정렬합니다.
                </p>
              )}
            </section>
          )}
        </>
      )}
    </Dialog>
  );
}

export type HeritageSelection = {
  region: Region;
  metric: HeritageMetric;
  record?: HeritageRecord;
};

export function HeritageDetail({
  selection,
  close,
}: {
  selection: HeritageSelection;
  close: () => void;
}) {
  const { region, metric, record } = selection;
  const { title, label, sprite } = heritageBuildings[metric];
  return (
    <Dialog
      className="detail-dialog heritage-dialog"
      title={title}
      close={close}
    >
      <h3>{region.name}</h3>
      <section>
        <dl className="heritage-total">
          <dt className="detail-section-label">{label}</dt>
          <dd className="detail-primary">
            {record ? record.count.toLocaleString('ko-KR') : '미확인'}
          </dd>
        </dl>
        {!record && <p>현재 조회 범위에서 전체 합계를 확인하지 못했습니다.</p>}
        {record?.source === 'search' && (
          <p>GitHub 검색 인덱스 기준이며 최근 변경 반영이 늦을 수 있습니다.</p>
        )}
        {metric === 'comments' && record && (
          <p>이슈·PR 대화 댓글과 PR 코드 리뷰 댓글을 합산합니다.</p>
        )}
        <div
          className="facility-detail kingdom-theme"
          style={kingdomTheme(region.slug)}
        >
          <WorldArt
            sprite={sprite}
            heritageTier={heritageTier(metric, record?.count)}
            className="facility-sprite"
          />
        </div>
      </section>
    </Dialog>
  );
}
