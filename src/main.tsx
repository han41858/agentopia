import {
  DisplayModeProvider,
  ModeSwitch,
  useDisplayMode,
} from './display-mode.tsx';
import { WorldArt } from './world-art.tsx';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createRoot } from 'react-dom/client';
import {
  ChevronDown,
  ChevronUp,
  ListChecks,
  RefreshCw,
  Ticket,
} from 'lucide-react';
import { repositoryRegion } from '../server/model.ts';
import type { PullQuest, Region, Report, Repository } from '../server/model.ts';
import { PartyRoleGlyph } from './characters.tsx';
import { partyOrder, partyRoleNames } from './party-display.ts';
import type { Heritage } from '../server/heritage.ts';
import { GitHubUsage, useCoreUsage } from './github-usage.tsx';
import { placeBranchRoads } from './branch-road-map.tsx';
import type { RoadPlacement } from './branch-road-map.tsx';
import { getRefreshResult, reportForges } from './snapshot.ts';
import type { Snapshot } from './snapshot.ts';
import { storeToken } from './settings.ts';
import { getTokenStatus } from './token-status.ts';
import {
  protectHistory,
  readHistory,
  recordHistory,
} from './repository-history.ts';
import type { GitHubSettings } from './settings.ts';
import {
  canRememberWorldAccess,
  cleanWorldAddress,
  currentWorld,
  initializeWorld,
  rememberCurrentWorld,
  rememberWorldAccess,
  replaceWorld,
  resetPwaWorldAuthorization,
} from './world-url.ts';
import type { MapEntry } from './map-markers.tsx';
import { OutLink, Dialog } from './dialog.tsx';
import {
  QuestDetail,
  PullDetail,
  PlazaDetail,
  RegionDetail,
  HeritageDetail,
} from './detail-dialogs.tsx';
import type { HeritageSelection } from './detail-dialogs.tsx';
import { TokenDialog, RepositoryDialog } from './settings-dialogs.tsx';
import { observeKingdomLayout } from './kingdom-layout.ts';
import { observeKingdomMotion } from './kingdom-motion.ts';
import {
  remainingRefreshSeconds,
  stepRefreshProgress,
} from './refresh-progress.ts';
import { KingdomRegion, SleepingKingdom } from './kingdom-region.tsx';
import type { RoadTarget } from './kingdom-region.tsx';
import { useRegionRefresh } from './use-region-refresh.ts';
import type {
  RefreshJobs,
  RefreshProgress,
  RefreshUsage,
} from './use-region-refresh.ts';
import { useAppBadge } from './use-app-badge.ts';
import { installTouchPress } from './touch-press.ts';
import { useHeaderTools } from './use-header-tools.ts';
import { observeLegendClearance } from './legend-clearance.ts';
import { useSettingsStorage } from './use-settings-storage.ts';
import { ErrorBoundary } from './error-boundary.tsx';
import { AppUpdate } from './app-update.tsx';
import { MapZoomControls, MapZoomSelect, useMapZoom } from './map-zoom.tsx';
import { applyMeadowSeason, observeMeadowSeason } from './meadow-season.ts';
import './styles.css';

const initialSettings = initializeWorld();
const refreshMessages = {
  unknown: '아직 GitHub 조회 결과를 확인하지 못했습니다.',
  success: 'GitHub 조회를 완료했습니다.',
  loading: 'GitHub 기록을 조회하고 있습니다.',
  partial: '일부 GitHub 기록을 확인하지 못했습니다.',
  failed: '모든 왕국의 GitHub 조회에 실패했습니다.',
};

function writeRepositoryWorld(repositories: Repository[]) {
  replaceWorld({
    ...currentWorld(),
    slugs: repositories.map(({ slug }) => slug),
    sleeping: repositories
      .filter((repo) => repo.sleeping)
      .map(({ slug }) => slug),
  });
}

function App() {
  useLayoutEffect(observeMeadowSeason, []);
  const mode = useDisplayMode();
  const isSimple = mode === 'simple';
  const kingdomLayout =
    useRef<ReturnType<typeof observeKingdomLayout>>(undefined);
  const { map, zoom, commitZoom } = useMapZoom(kingdomLayout);
  const [settings, setSettings] = useState(initialSettings);
  const configuration = useRef({ settings: initialSettings, epoch: 0 });
  const repositoryEpoch = configuration.current.epoch;
  const { token, repositories } = settings;
  const sleeping = new Set(
    repositories.filter((repo) => repo.sleeping).map(({ slug }) => slug),
  );
  const repositoryMembership = repositories
    .filter((repo) => !repo.sleeping)
    .map(({ slug }) => slug)
    .sort()
    .join('\n');
  const refreshRegions = useMemo(
    () =>
      repositoryMembership
        ? repositoryMembership.split('\n').map(repositoryRegion)
        : [],
    [repositoryMembership],
  );
  const previousRegions = useRef(new Map<string, Region>());
  const worldRegions = useMemo(
    () =>
      repositories.map(
        ({ slug }) =>
          previousRegions.current.get(slug) ?? repositoryRegion(slug),
      ),
    [repositories],
  );
  useLayoutEffect(() => {
    // Keep identities for memoized kingdoms across reorder/add/remove, but
    // retain only the current membership in this cache.
    previousRegions.current = new Map(
      worldRegions.map((region) => [region.slug, region]),
    );
  }, [worldRegions]);
  const kingdoms = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const app = world.current?.parentElement;
    if (!map.current || !kingdoms.current || !app) return;
    const layout = observeKingdomLayout(map.current, kingdoms.current);
    kingdomLayout.current = layout;
    const stopMotion = observeKingdomMotion(kingdoms.current, app);
    return () => {
      kingdomLayout.current = undefined;
      layout.disconnect();
      stopMotion();
    };
  }, [map]);
  useLayoutEffect(() => {
    if (map.current?.hasAttribute('data-pinching'))
      kingdomLayout.current?.invalidate();
    else kingdomLayout.current?.update();
  }, [isSimple, map, repositories]);
  const [snapshots, setSnapshots] = useState<Record<string, Snapshot>>({});
  // The lock needs a confirmation made with the current token on this page.
  // The stored flag also protects unconfirmed entries, so it is not used.
  const confirmedPrivate = useRef({ token, slugs: new Map<string, boolean>() });
  if (confirmedPrivate.current.token !== token)
    confirmedPrivate.current = { token, slugs: new Map() };
  for (const repo of repositories) {
    if (repo.sleeping) continue;
    const snapshot = snapshots[repo.slug];
    if (!snapshot) continue;
    // A skipped branch lookup keeps the answer in the snapshot, so a missing
    // one means the lookup failed or never answered.
    if (snapshot.accessDenied || snapshot.private === undefined)
      confirmedPrivate.current.slugs.delete(repo.slug);
    else confirmedPrivate.current.slugs.set(repo.slug, snapshot.private);
  }
  const privateKingdoms = new Set(
    repositories
      .filter((repo) =>
        repo.sleeping
          ? confirmedPrivate.current.slugs.get(repo.slug) === true
          : snapshots[repo.slug]?.private === true,
      )
      .map(({ slug }) => slug),
  );
  useLayoutEffect(() => {
    if (world.current) return observeLegendClearance(world.current);
  }, [isSimple]);
  const [selected, setSelected] = useState<Region>();
  const [showLegend, setShowLegend] = useState(false);
  const [selectedQuest, setSelectedQuest] = useState<MapEntry>();
  const [refreshUsage, setRefreshUsage] = useState<RefreshUsage>();
  const [selectedRoad, setSelectedRoad] = useState<RoadTarget>();
  const [selectedHeritage, setSelectedHeritage] = useState<HeritageSelection>();
  const [inspections, setInspections] = useState<
    { entry: MapEntry; source: 'pointer' | 'focus' }[]
  >([]);
  const inspected = inspections.at(-1)?.entry;
  const updateSelectedHeritage = useCallback((slug: string, data: Heritage) => {
    setSelectedHeritage((current) => {
      if (!current || current.region.slug !== slug) return current;
      const record = data[current.metric];
      return record ? { ...current, record } : current;
    });
  }, []);
  const inspect = useCallback(
    (entry: MapEntry, active: boolean, source: 'pointer' | 'focus') => {
      setInspections((current) => {
        // Keep the other input active while giving the latest entry priority.
        const remaining = current.filter(
          (item) =>
            item.source !== source ||
            (!active &&
              (item.entry.region.slug !== entry.region.slug ||
                item.entry.number !== entry.number ||
                item.entry.kind !== entry.kind)),
        );
        if (active) return [...remaining, { entry, source }];
        return remaining.length === current.length ? current : remaining;
      });
    },
    [],
  );
  const refresh = useRef<(() => void) | null>(null);
  const [refreshActivity, setLoading] = useState<boolean | 'quota'>(false);
  const loading = Boolean(refreshActivity);
  const [documentVisible, setDocumentVisible] = useState(
    () => document.visibilityState === 'visible',
  );
  const refreshInterval = token ? 20_000 : 60_000;
  const [progress, setProgress] = useState<RefreshProgress>();
  const [remaining, setRemaining] = useState(0);
  useLayoutEffect(() => {
    if (!loading && progress)
      return stepRefreshProgress(progress, setRemaining);
  }, [loading, progress]);
  const refreshJobs = useRef<RefreshJobs>({
    token,
    interval: refreshInterval,
    jobs: new Map(),
  });
  const [showConnect, setShowConnect] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const { toolsOpen, setToolsOpen, narrowHeader, headerTools, bookmark } =
    useHeaderTools();
  const settingsTrigger = useRef<HTMLButtonElement>(null);
  useEffect(installTouchPress, []);
  useEffect(() => {
    if (showAdd || showConnect || !settingsTrigger.current) return;

    const trigger = narrowHeader ? bookmark.current : settingsTrigger.current;
    settingsTrigger.current = null;
    // The settings dialog is unmounted on close, so restore focus explicitly.
    // Do not take focus from another dialog opened in the same update.
    if (!document.querySelector('dialog[open]')) {
      trigger?.focus({ preventScroll: true });
    }
  }, [bookmark, narrowHeader, showAdd, showConnect]);

  function openSettings(
    kind: 'repository' | 'token',
    trigger: HTMLButtonElement,
  ) {
    settingsTrigger.current = trigger;
    if (toolsOpen) {
      bookmark.current?.focus({ preventScroll: true });
      setToolsOpen(false);
    }
    if (kind === 'repository') {
      setShowAdd(true);
    } else setShowConnect(true);
  }

  const restoreSettings = useCallback((next: GitHubSettings) => {
    const previous = configuration.current.settings;
    const tokenChanged = next.token !== previous.token;
    const retained = new Set(next.repositories.map(({ slug }) => slug));
    const sameMembership =
      retained.size === previous.repositories.length &&
      previous.repositories.every(({ slug }) => retained.has(slug));
    const sameObservation =
      sameMembership &&
      next.repositories.every(
        (repo) =>
          Boolean(repo.sleeping) ===
          Boolean(
            previous.repositories.find(({ slug }) => slug === repo.slug)
              ?.sleeping,
          ),
      );
    const observed = new Set(
      next.repositories
        .filter((repo) => !repo.sleeping)
        .map(({ slug }) => slug),
    );
    configuration.current.settings = next;
    if (tokenChanged || !sameObservation) configuration.current.epoch++;
    setSettings(next);
    if (!tokenChanged && sameObservation) return;

    setShowAdd(false);
    setSelected(undefined);
    setSelectedQuest(undefined);
    setSelectedHeritage(undefined);
    setSelectedRoad(undefined);
    setInspections([]);
    if (tokenChanged) {
      refreshJobs.current.jobs.clear();
      setSnapshots({});
    } else {
      setSnapshots((current) =>
        Object.fromEntries(
          Object.entries(current).filter(([slug]) => observed.has(slug)),
        ),
      );
    }
  }, []);
  useSettingsStorage(
    useCallback(
      (value: string) => {
        const { token, repositories } = configuration.current.settings;
        if (value !== token) restoreSettings({ token: value, repositories });
      },
      [restoreSettings],
    ),
  );

  useEffect(() => {
    function restoreWorld() {
      cleanWorldAddress();
      rememberCurrentWorld();
      const { token, repositories } = configuration.current.settings;
      const { slugs, sleeping } = currentWorld();
      if (
        slugs.length === repositories.length &&
        slugs.every(
          (slug, index) =>
            slug === repositories[index].slug &&
            Boolean(sleeping?.includes(slug)) ===
              Boolean(repositories[index].sleeping),
        )
      )
        return;
      const bySlug = new Map(repositories.map((repo) => [repo.slug, repo]));
      restoreSettings({
        token,
        repositories: slugs.map((slug) => ({
          slug,
          private:
            refreshJobs.current.jobs.get(slug)?.restricted ??
            bySlug.get(slug)?.private ??
            false,
          sleeping: sleeping?.includes(slug),
        })),
      });
    }
    window.addEventListener('popstate', restoreWorld);
    return () => window.removeEventListener('popstate', restoreWorld);
  }, [restoreSettings]);

  // Record each kingdom once per page load, when its first report confirms
  // access. A later refresh must not bring back an entry the user deleted,
  // but it still protects an entry whose repository became private.
  const recordedHistory = useRef(new Set<string>());
  useEffect(() => {
    if (
      configuration.current.settings !== settings ||
      !canRememberWorldAccess(token)
    )
      return;
    const used: Repository[] = [];
    const hidden: string[] = [];
    const observed = new Map<string, boolean | 'denied'>();
    for (const repo of repositories) {
      if (repo.sleeping) continue;
      const snapshot = snapshots[repo.slug];
      if (snapshot?.accessDenied) observed.set(repo.slug, 'denied');
      const report = snapshot?.report;
      if (!report) continue;
      const visibility = report.branchInventory?.private;
      if (visibility !== undefined) observed.set(repo.slug, visibility);
      else if (!token && !repo.private) observed.set(repo.slug, false);
      // Without a token only public repositories can be read.
      const isPrivate =
        repo.private || (report.branchInventory?.private ?? Boolean(token));
      if (!recordedHistory.current.has(repo.slug)) {
        recordedHistory.current.add(repo.slug);
        used.push({ slug: repo.slug, private: isPrivate });
      } else if (repo.private || report.branchInventory?.private) {
        hidden.push(repo.slug);
      }
    }
    if (used.length) recordHistory(used);
    if (hidden.length) protectHistory(hidden);
    rememberWorldAccess(token, observed);
  }, [repositories, settings, snapshots, token]);

  function saveRepositories(next: Repository[], observationChanged: boolean) {
    writeRepositoryWorld(next);
    const updated = {
      token: configuration.current.settings.token,
      repositories: next,
    };
    configuration.current.settings = updated;
    if (observationChanged) configuration.current.epoch++;
    setSettings(updated);
  }

  useRegionRefresh({
    token,
    worldRegions: refreshRegions,
    refreshInterval,
    refresh,
    refreshJobs,
    setLoading,
    setDocumentVisible,
    setProgress,
    setRefreshUsage,
    setSnapshots,
  });

  useEffect(() => {
    function refreshOnKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.shiftKey || event.altKey) return;

      const refreshKey = event.key === 'F5' && !event.ctrlKey && !event.metaKey;
      const refreshChord =
        event.key.toLowerCase() === 'r' && event.ctrlKey !== event.metaKey;
      if (!refreshKey && !refreshChord) return;

      // Holding a matched shortcut must not fall back to a browser reload.
      event.preventDefault();
      if (!event.repeat) refresh.current?.();
    }

    window.addEventListener('keydown', refreshOnKeyDown);
    return () => window.removeEventListener('keydown', refreshOnKeyDown);
  }, []);

  function toggleSleeping(region: Region) {
    const repo = configuration.current.settings.repositories.find(
      ({ slug }) => slug === region.slug,
    );
    if (repo)
      changeRepositories(
        [],
        [],
        [],
        [],
        new Map([[repo.slug, !repo.sleeping]]),
      );
  }

  function setToken(value: string) {
    if (value === token) return;
    const knownPrivate = new Set(
      readHistory()
        .filter((repo) => repo.private)
        .map(({ slug }) => slug),
    );
    let next = repositories.filter(
      ({ slug, sleeping, private: restricted }) =>
        !(
          refreshJobs.current.jobs.get(slug)?.restricted ??
          (restricted || (sleeping && knownPrivate.has(slug)))
        ),
    );
    if (next.length !== repositories.length) {
      try {
        writeRepositoryWorld(next);
      } catch {
        // Keep the configuration when the address cannot be updated.
        next = repositories;
      }
    }
    storeToken(value);
    resetPwaWorldAuthorization(value);
    recordedHistory.current.clear();
    restoreSettings({ token: value, repositories: next });
  }

  const select = useCallback((region: Region) => {
    setSelected(region);
    setSelectedQuest(undefined);
  }, []);

  function saveRepositoryDraft(
    added: Repository[],
    removed: string[],
    order: string[],
    sleepChanges: ReadonlyMap<string, boolean>,
  ) {
    const current = configuration.current;
    if (current.epoch !== repositoryEpoch) return false;
    // If only the order was restored, keep it while applying confirmations
    // and sleep changes against the same membership and credentials.
    const sameConfiguration = current.settings === settings;
    if (!sameConfiguration && removed.length) return false;
    const additionOrder = new Set(added.map(({ slug }) => slug));
    changeRepositories(
      added,
      removed,
      sameConfiguration ? order : [],
      order.filter((slug) => additionOrder.has(slug)),
      sleepChanges,
    );
    return true;
  }

  function changeRepositories(
    added: Repository[],
    removed: string[],
    order: string[] = [],
    appended: string[] = [],
    sleepChanges?: ReadonlyMap<string, boolean>,
  ) {
    const { repositories } = configuration.current.settings;
    const present = new Set(repositories.map(({ slug }) => slug));
    const dropped = new Set(removed.filter((slug) => present.has(slug)));
    const fresh = added.filter(({ slug }) => !present.has(slug));
    const kept = repositories.filter(({ slug }) => !dropped.has(slug));
    const remaining = new Map(
      [...kept, ...fresh].map((repo) => [repo.slug, repo]),
    );
    const invalidated = new Set(dropped);
    if (sleepChanges?.size) {
      const knownPrivate = new Set(
        readHistory()
          .filter((repo) => repo.private)
          .map(({ slug }) => slug),
      );
      for (const [slug, sleeping] of sleepChanges) {
        const repo = remaining.get(slug);
        if (!repo || sleeping === Boolean(repo.sleeping)) continue;
        const restricted = present.has(slug)
          ? (refreshJobs.current.jobs.get(slug)?.restricted ??
            (repo.private || knownPrivate.has(slug)))
          : repo.private;
        remaining.set(slug, { ...repo, private: restricted, sleeping });
        invalidated.add(slug);
      }
    }
    const desired = order.length
      ? order
      : [...kept.map(({ slug }) => slug), ...appended];
    const next = desired.flatMap((slug) => {
      const repo = remaining.get(slug);
      remaining.delete(slug);
      return repo ? [repo] : [];
    });
    next.push(...remaining.values());
    const observationChanged = invalidated.size > 0 || fresh.length > 0;
    // An explicit add is recorded again even after its entry was deleted.
    const { token } = configuration.current.settings;
    if (fresh.length && canRememberWorldAccess(token)) {
      rememberWorldAccess(
        token,
        new Map(fresh.map(({ slug, private: flag }) => [slug, flag])),
      );
      for (const { slug } of fresh) recordedHistory.current.add(slug);
      recordHistory(fresh);
    }
    if (
      observationChanged ||
      next.some((repo, index) => repo !== repositories[index])
    )
      saveRepositories(next, observationChanged);
    if (!invalidated.size) return;
    setInspections((current) =>
      current.filter(({ entry }) => !invalidated.has(entry.region.slug)),
    );
    setSnapshots((current) => {
      const remaining = { ...current };
      for (const slug of invalidated) delete remaining[slug];
      return remaining;
    });
    if (selected && dropped.has(selected.slug)) setSelected(undefined);
    if (selectedQuest && invalidated.has(selectedQuest.region.slug))
      setSelectedQuest(undefined);
    if (selectedHeritage && invalidated.has(selectedHeritage.region.slug))
      setSelectedHeritage(undefined);
    if (selectedRoad && invalidated.has(selectedRoad.region.slug))
      setSelectedRoad(undefined);
  }

  function removeRegion(region: Region) {
    changeRepositories([], [region.slug]);
  }

  const placementCache = useRef(
    new Map<
      string,
      {
        inventory: Report['branchInventory'];
        pulls: Report['branchPulls'];
        placement: RoadPlacement;
      }
    >(),
  );
  const roadPlacements = useMemo(() => {
    // Reuse a region's placement while its branch data is the same object, so
    // refreshing one repository does not re-measure the roads of the others.
    const cache = placementCache.current;
    const placements = new Map<string, RoadPlacement>();
    for (const [slug, { report }] of Object.entries(snapshots)) {
      if (!report) continue;
      const cached = cache.get(slug);
      const placement =
        cached &&
        cached.inventory === report.branchInventory &&
        cached.pulls === report.branchPulls
          ? cached.placement
          : placeBranchRoads(report.branchInventory, report.branchPulls);
      cache.set(slug, {
        inventory: report.branchInventory,
        pulls: report.branchPulls,
        placement,
      });
      placements.set(slug, placement);
    }
    for (const slug of [...cache.keys()])
      if (!placements.has(slug)) cache.delete(slug);
    return placements;
  }, [snapshots]);

  const regionSnapshots = refreshRegions.map(({ slug }) => snapshots[slug]);
  useAppBadge(regionSnapshots, sleeping);
  const usageReading = useCoreUsage(token);
  const tokenStatus = getTokenStatus({
    snapshots: regionSnapshots,
    core: usageReading?.core,
  });
  const refreshStatus = loading ? 'loading' : getRefreshResult(regionSnapshots);
  const quest =
    selectedQuest &&
    selectedQuest.kind !== 'pull' &&
    snapshots[selectedQuest.region.slug]?.report?.quests.find(
      ({ number }) => number === selectedQuest.number,
    );
  const pull =
    selectedQuest?.kind === 'pull'
      ? reportForges(snapshots[selectedQuest.region.slug]?.report).find(
          ({ number }) => number === selectedQuest.number,
        )
      : undefined;

  const openPull = useCallback((region: Region, item: PullQuest) => {
    setSelectedQuest({ region, number: item.number, kind: 'pull' });
  }, []);

  const closeAllDialogs = useCallback(() => {
    setSelected(undefined);
    setShowAdd(false);
    setShowConnect(false);
    setSelectedHeritage(undefined);
    setSelectedRoad(undefined);
    setSelectedQuest(undefined);
  }, []);

  const toolsLabel = toolsOpen ? '상단 도구 접기' : '상단 도구 열기';
  const waitMessage =
    !loading && progress
      ? `${progress.retry ? '다음 재시도' : '다음 자동 갱신'}까지 약 ${remaining}초`
      : undefined;
  const refreshDescription =
    refreshActivity === 'quota'
      ? 'GitHub API 한도 확인 중'
      : [refreshMessages[refreshStatus], waitMessage].filter(Boolean).join(' ');
  const refreshFill = refreshRegions.length > 0 && !loading && progress && (
    <span
      className="refresh-fill"
      style={{ animationDuration: `${progress.until - progress.from}ms` }}
      aria-hidden="true"
    />
  );
  const updateRemaining = () => {
    if (!loading && progress)
      setRemaining(remainingRefreshSeconds(progress.until));
  };

  const refreshIcon = useRef<SVGSVGElement>(null);
  const refreshSpinning =
    loading && documentVisible && (!narrowHeader || toolsOpen);
  useLayoutEffect(() => {
    const icon = refreshIcon.current;
    if (!icon || !refreshSpinning) return;

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let timer: number | undefined;
    function stop() {
      window.clearInterval(timer);
      timer = undefined;
      icon?.style.removeProperty('--refresh-pose');
    }
    function sync() {
      if (motion.matches) {
        stop();
        return;
      }
      if (timer !== undefined || !icon) return;

      // Update only this icon, once per pose boundary.
      let pose = 0;
      const showPose = () =>
        icon.style.setProperty('--refresh-pose', `${pose}deg`);
      showPose();
      timer = window.setInterval(() => {
        pose = (pose + 90) % 360;
        showPose();
      }, 500);
    }
    motion.addEventListener('change', sync);
    sync();
    return () => {
      motion.removeEventListener('change', sync);
      stop();
    };
  }, [narrowHeader, refreshSpinning]);

  const refreshButton = (
    <button
      key="refresh"
      className="refresh-button"
      aria-label="새로 고침"
      aria-description={refreshDescription}
      aria-busy={loading}
      data-status={refreshStatus}
      title={
        refreshStatus === 'success' && waitMessage
          ? waitMessage
          : refreshDescription
      }
      disabled={!refreshRegions.length}
      onMouseEnter={updateRemaining}
      onFocus={updateRemaining}
      onClick={() => refresh.current?.()}
    >
      {refreshFill}
      <RefreshCw ref={refreshIcon} size={16} aria-hidden="true" />
    </button>
  );

  // Keep usage next to refresh in tab order in both layouts.
  const refreshUsageLine = (
    <div className="refresh-usage">
      <GitHubUsage
        reading={usageReading}
        refresh={refreshUsage?.token === token ? refreshUsage.usage : undefined}
        refreshStale={refreshUsage?.token === token && refreshUsage.stale}
        progress={loading ? undefined : progress}
      />
    </div>
  );

  return (
    <>
      <main ref={world} className="world" aria-labelledby="world-title">
        <header className="world-header">
          <div className="world-heading">
            <span className="crest" aria-hidden="true">
              <WorldArt sprite="palace" size={22} />
            </span>
            <h1 id="world-title" className="brand">
              Agentopia
            </h1>
          </div>
          <div ref={headerTools} className="header-tools" data-open={toolsOpen}>
            <button
              ref={bookmark}
              type="button"
              className="header-bookmark"
              aria-label={toolsLabel}
              aria-description={!toolsOpen ? refreshDescription : undefined}
              aria-expanded={toolsOpen}
              aria-controls="world-controls"
              title={toolsLabel}
              onMouseEnter={updateRemaining}
              onFocus={updateRemaining}
              onClick={() => setToolsOpen(!toolsOpen)}
            >
              <span className="header-bookmark-face">
                {refreshFill}
                {toolsOpen ? (
                  <ChevronUp size={20} aria-hidden="true" />
                ) : (
                  <ChevronDown size={20} aria-hidden="true" />
                )}
              </span>
            </button>
            <div
              id="world-controls"
              className="world-controls"
              inert={narrowHeader && !toolsOpen}
            >
              {narrowHeader && refreshButton}
              {narrowHeader && refreshUsageLine}
              <ModeSwitch />
              <button
                className="connect add-repository-button"
                aria-label="저장소 관리"
                title="저장소 관리"
                onClick={(event) =>
                  openSettings('repository', event.currentTarget)
                }
              >
                <ListChecks size={19} aria-hidden="true" />
              </button>
              <button
                className="connect ticket-button"
                data-filled={Boolean(token)}
                data-tone={token ? tokenStatus.tone : undefined}
                aria-label={token ? tokenStatus.label : 'GitHub 연결'}
                title={token ? tokenStatus.label : 'GitHub 연결'}
                onClick={(event) => openSettings('token', event.currentTarget)}
              >
                <Ticket size={19} aria-hidden="true" />
              </button>
              {!narrowHeader && refreshButton}
              {!narrowHeader && refreshUsageLine}
              <MapZoomSelect zoom={zoom} commitZoom={commitZoom} />
            </div>
          </div>
        </header>

        <section
          ref={map}
          className="map-viewport"
          data-map-zoom={zoom}
          aria-label="저장소 왕국"
        >
          <div className="kingdoms" ref={kingdoms}>
            {worldRegions.map((region) => {
              if (sleeping.has(region.slug))
                return (
                  <SleepingKingdom
                    key={region.slug}
                    region={region}
                    restricted={privateKingdoms.has(region.slug)}
                    select={select}
                  />
                );
              const focus = selectedQuest ?? inspected;
              const snapshot = snapshots[region.slug];
              return (
                <ErrorBoundary
                  key={region.slug}
                  label={region.slug}
                  resetKey={`${region.slug}:${snapshot?.report?.updatedAt ?? ''}:${snapshot?.error ?? ''}:${snapshot?.accessDenied ? '1' : '0'}`}
                >
                  <KingdomRegion
                    region={region}
                    snapshot={snapshot}
                    placement={roadPlacements.get(region.slug)}
                    localFocus={
                      focus?.region.slug === region.slug ? focus : undefined
                    }
                    token={token}
                    onHeritageLoad={updateSelectedHeritage}
                    openHeritage={setSelectedHeritage}
                    select={select}
                    openRoad={setSelectedRoad}
                    openPull={openPull}
                    openQuest={setSelectedQuest}
                    inspect={inspect}
                  />
                </ErrorBoundary>
              );
            })}
          </div>
        </section>

        <footer className="world-footer">
          <ul
            id="expedition-legend"
            className="expedition-legend"
            aria-label={isSimple ? '활동 범례' : '기본 파티 구성'}
            hidden={!showLegend}
          >
            {partyOrder.map((role) => (
              <li key={role}>
                <PartyRoleGlyph role={role} />
                {partyRoleNames[role]}
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="legend-toggle"
            aria-expanded={showLegend}
            aria-controls="expedition-legend"
            onClick={() => setShowLegend((shown) => !shown)}
          >
            범례
            {showLegend ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
          </button>
        </footer>
        <div className="map-dock">
          <MapZoomControls zoom={zoom} commitZoom={commitZoom} />
          <AppUpdate />
        </div>
      </main>
      <ErrorBoundary
        resetKey={[
          selected && `region:${selected.slug}`,
          showAdd && 'add',
          showConnect && 'connect',
          selectedHeritage &&
            `heritage:${selectedHeritage.region.slug}:${selectedHeritage.metric}`,
          selectedRoad &&
            `road:${selectedRoad.region.slug}:${
              selectedRoad.selection === 'plaza'
                ? 'plaza'
                : selectedRoad.selection.roads
                    .map((road) => road.name)
                    .join(',')
            }`,
          selectedQuest &&
            `quest:${selectedQuest.region.slug}:${selectedQuest.kind ?? 'issue'}:${selectedQuest.number}`,
        ]
          .filter(Boolean)
          .join('|')}
        fallback={(reset) => (
          <Dialog title="화면 오류" close={closeAllDialogs}>
            <div className="error-boundary-fallback" role="alert">
              <p>화면을 표시하는 중 오류가 발생했습니다.</p>
              <div className="error-boundary-actions">
                <button
                  type="button"
                  className="error-boundary-retry"
                  onClick={reset}
                >
                  다시 시도
                </button>
                <button
                  type="button"
                  className="error-boundary-retry"
                  onClick={closeAllDialogs}
                >
                  닫기
                </button>
              </div>
            </div>
          </Dialog>
        )}
      >
        {selected && (
          <RegionDetail
            key={selected.slug}
            region={selected}
            snapshot={snapshots[selected.slug]}
            sleeping={sleeping.has(selected.slug)}
            toggleSleeping={() => toggleSleeping(selected)}
            remove={() => removeRegion(selected)}
            close={() => setSelected(undefined)}
          />
        )}
        {showAdd && (
          <RepositoryDialog
            token={token}
            repositories={repositories}
            privateKingdoms={privateKingdoms}
            save={saveRepositoryDraft}
            close={() => setShowAdd(false)}
          />
        )}
        {showConnect && (
          <TokenDialog
            token={token}
            status={tokenStatus}
            setToken={setToken}
            openAdd={() => setShowAdd(true)}
            close={() => setShowConnect(false)}
          />
        )}
        {selectedHeritage &&
          !snapshots[selectedHeritage.region.slug]?.accessDenied && (
            <HeritageDetail
              selection={selectedHeritage}
              close={() => setSelectedHeritage(undefined)}
            />
          )}
        {selectedRoad?.selection === 'plaza' &&
          !snapshots[selectedRoad.region.slug]?.accessDenied && (
            <PlazaDetail
              region={selectedRoad.region}
              pulls={reportForges(snapshots[selectedRoad.region.slug]?.report)}
              backlog={
                snapshots[selectedRoad.region.slug]?.report?.plazaBacklog
              }
              close={() => setSelectedRoad(undefined)}
            />
          )}
        {selectedRoad &&
          !snapshots[selectedRoad.region.slug]?.accessDenied &&
          selectedRoad.selection !== 'plaza' && (
            <Dialog
              title={
                selectedRoad.selection.roads.length === 1
                  ? selectedRoad.selection.roads[0].name
                  : '브랜치 도로망'
              }
              close={() => setSelectedRoad(undefined)}
            >
              {selectedRoad.selection.partial && (
                <p>브랜치 목록의 첫 페이지와 열린 PR에서 확인한 경로입니다.</p>
              )}
              <ul className="branch-road-details">
                {selectedRoad.selection.roads.map((road, _, roads) => (
                  <li key={road.name}>
                    {roads.length > 1 && <strong>{road.name}</strong>}
                    {road.role === 'palace' && <small>왕궁</small>}
                    {road.role === 'plaza' && <small>개발 광장</small>}
                    {road.parent && (
                      <small>관측된 PR 대상 · {road.parent}</small>
                    )}
                    {road.pulls.map((pull) => (
                      <OutLink
                        key={pull.number}
                        item={{
                          title: `PR #${pull.number} · ${pull.base}`,
                          status: pull.merged ? '머지됨' : '열림',
                          url: `https://github.com/${selectedRoad.region.slug}/pull/${pull.number}`,
                        }}
                      />
                    ))}
                  </li>
                ))}
              </ul>
            </Dialog>
          )}
        {selectedQuest && pull && (
          <PullDetail
            key={`${selectedQuest.region.slug}-pr-${pull.number}`}
            pull={pull}
            region={selectedQuest.region}
            token={token}
            openIssue={(number) => {
              const region = selectedQuest.region;
              if (
                !snapshots[region.slug]?.report?.quests.some(
                  (item) => item.number === number,
                )
              )
                return false;
              setSelectedQuest({ region, number });
              return true;
            }}
            close={() => setSelectedQuest(undefined)}
          />
        )}
        {selectedQuest && quest && (
          <QuestDetail
            key={`${selectedQuest.region.slug}-${quest.number}`}
            quest={quest}
            region={selectedQuest.region}
            token={token}
            close={() => setSelectedQuest(undefined)}
          />
        )}
      </ErrorBoundary>
    </>
  );
}

const mount = document.getElementById('root')!;
// Use the restored mode until the provider renders its own mode marker.
mount.dataset.initialDisplayMode = currentWorld().mode;
applyMeadowSeason();

const fonts = document.createElement('link');
fonts.rel = 'stylesheet';
fonts.href =
  'https://fonts.googleapis.com/css2?family=Cinzel:wght@600;700;800&family=Noto+Sans+KR:wght@400;500;600;700&display=swap';
document.head.append(fonts);

createRoot(mount).render(
  <DisplayModeProvider>
    <App />
  </DisplayModeProvider>,
);
