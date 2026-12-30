import { Moon } from 'lucide-react';
import { memo } from 'react';
import type { PullQuest, Region } from '../server/model.ts';
import type { Heritage } from '../server/heritage.ts';
import { BranchRoadMap, placeBranchRoads } from './branch-road-map.tsx';
import type { RoadPlacement, RoadSelection } from './branch-road-map.tsx';
import type { HeritageSelection } from './detail-dialogs.tsx';
import { isCurrentFacility } from './facility-kind.ts';
import { HeritageArc } from './heritage-arc.tsx';
import { KingdomWall } from './kingdom-wall.tsx';
import {
  FacilityMarker,
  KingdomMonsters,
  kingdomTheme,
} from './map-markers.tsx';
import type { InspectionSource, MapEntry } from './map-markers.tsx';
import { objectSizes } from './object-sizes.ts';
import { requestHeritage } from './request.ts';
import { palaceWorkflowFailures } from '../server/palace-health.ts';
import { reportForges } from './snapshot.ts';
import type { Snapshot } from './snapshot.ts';
import { WorldArt } from './world-art.tsx';

const emptyPlacement = placeBranchRoads(undefined);
const privateLabel = '비공개 저장소';

// Part of the palace art: it adds no button, badge or touch area of its own.
export function PalaceLock({ size = objectSizes.palace }: { size?: number }) {
  return <WorldArt sprite="palaceLock" size={size} className="palace-lock" />;
}

export type RoadTarget = {
  region: Region;
  selection: RoadSelection | 'plaza';
};

// Memoized so that hovering or refreshing one kingdom leaves the others as-is.
export const KingdomRegion = memo(function KingdomRegion({
  region,
  snapshot,
  placement,
  localFocus,
  token,
  onHeritageLoad,
  openHeritage,
  select,
  openRoad,
  openPull,
  openQuest,
  inspect,
}: {
  region: Region;
  snapshot?: Snapshot;
  placement?: RoadPlacement;
  localFocus?: MapEntry;
  token: string;
  onHeritageLoad: (slug: string, data: Heritage) => void;
  openHeritage: (selection: HeritageSelection) => void;
  select: (region: Region) => void;
  openRoad: (target: RoadTarget) => void;
  openPull: (region: Region, pull: PullQuest) => void;
  openQuest: (entry: MapEntry) => void;
  inspect: (entry: MapEntry, active: boolean, source: InspectionSource) => void;
}) {
  const report = snapshot?.report;
  const forges = reportForges(report);
  const cracked = palaceWorkflowFailures(report).length > 0;
  // Only a report that read the repository as private shows the lock.
  const restricted = report?.branchInventory?.private === true;
  const palaceTitle = [
    placement?.palace && `왕궁 · ${placement.palace}`,
    restricted && privateLabel,
  ]
    .filter(Boolean)
    .join(' · ');
  const related = new Set(
    localFocus?.kind === 'pull'
      ? forges.find(({ number }) => number === localFocus.number)?.issues
      : [],
  );
  const visibleFacilities = forges
    .filter(isCurrentFacility)
    .sort(
      (left, right) =>
        (placement?.facilityOrder.get(left.number) ?? Infinity) -
          (placement?.facilityOrder.get(right.number) ?? Infinity) ||
        left.number - right.number,
    );
  const issueOrder = new Map<number, number>();
  visibleFacilities.forEach((pull, index) => {
    for (const issue of pull.issues ?? []) {
      if (!issueOrder.has(issue)) issueOrder.set(issue, index);
    }
  });
  return (
    <section
      className="kingdom-region"
      aria-label={region.name}
      style={kingdomTheme(region.slug)}
    >
      <div className="kingdom-area">
        <KingdomWall />
        {!snapshot?.accessDenied && (
          <HeritageArc
            slug={region.slug}
            name={region.name}
            token={token}
            load={requestHeritage}
            onLoad={onHeritageLoad}
            open={(metric, record) => openHeritage({ region, metric, record })}
          />
        )}
        <button
          className="kingdom"
          data-road-palace=""
          data-health={cracked ? 'failure' : undefined}
          data-private={restricted ? '' : undefined}
          aria-label={
            restricted ? `${region.name} · ${privateLabel}` : undefined
          }
          title={palaceTitle || undefined}
          onClick={() => select(region)}
        >
          <WorldArt
            sprite="palace"
            size={objectSizes.palace}
            className="kingdom-crest"
          />
          {cracked && (
            <WorldArt
              sprite="palaceCrack"
              size={objectSizes.palace}
              className="palace-crack"
            />
          )}
          {restricted && <PalaceLock />}
          <span className="kingdom-label">
            <strong>{region.name}</strong>
          </span>
        </button>
        <BranchRoadMap
          placement={placement ?? emptyPlacement}
          backlog={report?.plazaBacklog?.commits}
          highlightedIssue={
            localFocus?.kind !== 'pull' ? localFocus?.number : undefined
          }
          highlightedPull={
            localFocus?.kind === 'pull' ? localFocus.number : undefined
          }
          open={(selection) => openRoad({ region, selection })}
          openPlaza={() => openRoad({ region, selection: 'plaza' })}
        />
        {visibleFacilities.length > 0 && (
          <ul
            className="expeditions kingdom-workshops"
            aria-label={`${region.name} 왕국 내부`}
          >
            {visibleFacilities.map((item) => (
              <li
                key={item.number}
                data-road-pr={item.number}
                data-road-issues={item.issues?.join(' ')}
              >
                <FacilityMarker
                  pull={item}
                  open={() => openPull(region, item)}
                  pulse={snapshot?.pulses?.[`pr-${item.number}`]}
                  inspected={
                    localFocus?.kind === 'pull' &&
                    localFocus.number === item.number
                  }
                  related={
                    localFocus !== undefined &&
                    localFocus.kind !== 'pull' &&
                    Boolean(item.issues?.includes(localFocus.number))
                  }
                  inspect={(active, source) =>
                    inspect(
                      { region, number: item.number, kind: 'pull' },
                      active,
                      source,
                    )
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </div>
      {report && (
        <KingdomMonsters
          quests={report.quests}
          issueOrder={issueOrder}
          pulses={snapshot?.pulses}
          label={`${region.name} 왕국 외부 몬스터`}
          highlight={
            localFocus?.kind === undefined ? localFocus?.number : undefined
          }
          related={related}
          inspect={(number, active, source) =>
            inspect({ region, number }, active, source)
          }
          openQuest={(item) => openQuest({ region, number: item.number })}
        />
      )}
    </section>
  );
});

export function SleepingKingdom({
  region,
  restricted,
  select,
}: {
  region: Region;
  restricted?: boolean;
  select: (region: Region) => void;
}) {
  const label = `${region.name} · 잠든 왕국${restricted ? ` · ${privateLabel}` : ''}`;
  return (
    <section
      className="kingdom-region"
      aria-label={region.name}
      style={kingdomTheme(region.slug)}
    >
      <div className="kingdom-area sleeping-kingdom">
        <KingdomWall />
        <button
          className="kingdom"
          data-private={restricted ? '' : undefined}
          aria-label={label}
          title={label}
          onClick={() => select(region)}
        >
          <span className="kingdom-crest">
            <WorldArt sprite="palace" size={objectSizes.palace} />
            {restricted && <PalaceLock />}
            <Moon className="kingdom-moon" size={14} aria-hidden="true" />
          </span>
          <span className="kingdom-label">
            <strong>{region.name}</strong>
          </span>
        </button>
      </div>
    </section>
  );
}
