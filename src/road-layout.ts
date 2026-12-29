import type { WorldSprite } from './world-art.tsx';
import { branchIssueNumber } from '../server/branch-roads.ts';
import type { BranchRoad } from '../server/branch-roads.ts';

type Point = { x: number; top: number; bottom: number };
type Position = { x: number; y: number };
type Rect = Position & { width: number; height: number };
type Curve = [Position, Position, Position, Position];
export type Path = {
  key: string;
  from: string;
  pull?: number;
  issue?: number;
  secondary?: boolean;
  merged?: boolean;
  guide?: boolean;
  d: string;
};
type FacilityRoute = { path: Path; start: Point; end: Point };
type Crossing = Position & { keys: [string, string] };

export type Layout = {
  width: number;
  height: number;
  paths: Path[];
  crossings: Crossing[];
  artwork: {
    sprite: WorldSprite;
    x: number;
    y: number;
    width: number;
    height: number;
  }[];
  obstacles: { x: number; y: number; width: number; height: number }[];
};

function roadCurve(start: Point, destination: Point): Curve {
  const level = Math.abs(start.top - destination.top) < 3;
  const descending = !level && start.bottom <= destination.top;
  const fromY = descending ? start.bottom : start.top;
  const toY = level || descending ? destination.top : destination.bottom;
  const middle = level
    ? Math.min(start.top, destination.top) - 13
    : (fromY + toY) / 2;
  return [
    { x: start.x, y: fromY },
    { x: start.x, y: middle },
    { x: destination.x, y: middle },
    { x: destination.x, y: toY },
  ];
}

const coordinates = ({ x, y }: Position) => `${x} ${y}`;

function curvePath([start, first, second, end]: Curve) {
  return `M${coordinates(start)} C${coordinates(first)} ${coordinates(second)} ${coordinates(end)}`;
}

function roadPath(start: Point, destination: Point) {
  return curvePath(roadCurve(start, destination));
}

// A shared bend band gives sibling roads the same horizontal progress at
// every Y. Different attachment heights are handled by vertical extensions.
function alignFacilityRow(routes: FacilityRoute[], crossings: Crossing[]) {
  if (routes.length < 2) return;
  const top = Math.max(...routes.map(({ start }) => start.bottom));
  const bottom = Math.min(...routes.map(({ end }) => end.top));
  if (top >= bottom) return;

  const middle = (top + bottom) / 2;
  for (const { path, start, end } of routes) {
    path.d = [
      `M${start.x} ${start.bottom}`,
      ...(start.bottom === top ? [] : [`V${top}`]),
      `C${start.x} ${middle} ${end.x} ${middle} ${end.x} ${bottom}`,
      ...(end.top === bottom ? [] : [`V${end.top}`]),
    ].join(' ');
  }

  for (const [index, left] of routes.entries()) {
    for (const right of routes.slice(index + 1)) {
      const startGap = left.start.x - right.start.x;
      const endGap = left.end.x - right.end.x;
      // A shared endpoint is a real junction, not a crossing.
      if (startGap * endGap >= 0) continue;
      const progress = startGap / (startGap - endGap);
      // Invert the cubic's x progress (smoothstep) to locate the crossing.
      let low = 0;
      let high = 1;
      for (let step = 0; step < 16; step++) {
        const t = (low + high) / 2;
        if (t * t * (3 - 2 * t) < progress) low = t;
        else high = t;
      }
      const t = (low + high) / 2;
      crossings.push({
        x: left.start.x + (left.end.x - left.start.x) * progress,
        y: top + (bottom - top) * ((3 * t * (1 - t)) / 2 + t ** 3),
        keys: [left.path.key, right.path.key],
      });
    }
  }
}

// Reads marker positions inside one kingdom and returns the road geometry.
export function measureRoadLayout(
  area: HTMLElement,
  {
    palace,
    plaza,
    bridge,
    palaceRoad,
    visible,
    roads,
  }: {
    palace?: string;
    plaza?: string;
    bridge?: boolean;
    palaceRoad?: BranchRoad;
    visible: BranchRoad[];
    roads: BranchRoad[];
  },
  previewScale = 1,
): Layout {
  const bounds = area.getBoundingClientRect();
  const box = (element: Element) => {
    const rect = element.getBoundingClientRect();
    return {
      x: (rect.x - bounds.x) / previewScale,
      y: (rect.y - bounds.y) / previewScale,
      width: rect.width / previewScale,
      height: rect.height / previewScale,
    };
  };
  const point = (element: Element): Point => {
    const rect = box(element);
    return {
      x: rect.x + rect.width / 2,
      top: rect.y,
      bottom: rect.y + rect.height,
    };
  };
  const nodes = new Map<string, Point>();
  const palaceNode = area.querySelector('[data-road-palace]');
  if (palace && palaceNode) nodes.set(palace, point(palaceNode));
  for (const node of area.querySelectorAll<HTMLElement>('[data-road-node]'))
    if (node.dataset.roadNode)
      nodes.set(
        node.dataset.roadNode,
        point(node.querySelector('.branch-junction') ?? node),
      );
  // Roads enter the transparent margins of the artwork; the SVG mask
  // below trims them to the painted edge of the plaza or facility.
  const middle = (element: Element): Point => {
    const rect = box(element);
    const y = rect.y + rect.height / 2;
    return { x: rect.x + rect.width / 2, top: y, bottom: y };
  };
  const plazaArt = area.querySelector('[data-road-role="plaza"] img');
  const plazaAnchor = plazaArt ? middle(plazaArt) : undefined;
  if (plaza && plazaAnchor) nodes.set(plaza, plazaAnchor);
  const facilities = new Map(
    [...area.querySelectorAll<HTMLElement>('[data-road-pr]')].map((node) => {
      const marker = point(node);
      const art = node.querySelector('.facility-sprite');
      if (art) marker.top = middle(art).top;
      return [Number(node.dataset.roadPr), marker] as const;
    }),
  );
  const paths: Path[] = [];
  const crossings: Crossing[] = [];
  const facilityFans = new Map<string, FacilityRoute[]>();
  const hub = plazaAnchor ?? nodes.get(plaza ?? palace ?? '');
  for (const road of palaceRoad ? [palaceRoad, ...visible] : visible) {
    const start = nodes.get(road.name);
    if (!start) continue;
    const parent = road.parent ? nodes.get(road.parent) : undefined;
    if (parent && !(bridge && road.name === plaza && road.parent === palace)) {
      // Only the drawing starts at the plaza; the PR still targets the palace.
      const origin =
        road.role === 'road' && road.parent === palace
          ? (plazaAnchor ?? parent)
          : parent;
      paths.push({
        key: road.name,
        from: road.name,
        merged:
          road.pulls.length > 0 && road.pulls.every((pull) => pull.merged),
        d: roadPath(origin, start),
      });
    } else if (!parent && road.role === 'road' && hub) {
      // A map guide keeps the junction reachable without assigning a parent.
      paths.push({
        key: road.name,
        from: road.name,
        guide: true,
        d: roadPath(hub, start),
      });
    }
    for (const pull of road.pulls) {
      const endpoint = !pull.merged && facilities.get(pull.number);
      if (!endpoint) continue;
      const path: Path = {
        key: `pr-${pull.number}`,
        from: road.name,
        pull: pull.number,
        d: roadPath(start, endpoint),
      };
      paths.push(path);
      if (start.bottom >= endpoint.top) continue;
      const fan = (parent ? road.parent : undefined) ?? road.name;
      const routes = facilityFans.get(fan) ?? [];
      routes.push({ path, start, end: endpoint });
      facilityFans.set(fan, routes);
    }
  }
  for (const routes of facilityFans.values()) {
    routes.sort((a, b) => a.end.top - b.end.top || a.end.x - b.end.x);
    let row: FacilityRoute[] = [];
    let rowBottom = Infinity;
    for (const route of routes) {
      // Do not funnel wrapped cards through the row above them.
      if (route.end.top >= rowBottom) {
        alignFacilityRow(row, crossings);
        row = [];
        rowBottom = Infinity;
      }
      row.push(route);
      rowBottom = Math.min(rowBottom, route.end.bottom);
    }
    alignFacilityRow(row, crossings);
  }
  const issues = new Map(
    [...area.querySelectorAll<HTMLElement>('[data-road-issue]')].map((node) => {
      const rect = box(node);
      return [
        Number(node.dataset.roadIssue),
        {
          x: rect.x + rect.width / 2,
          top: rect.y,
          bottom: rect.y + rect.height,
        },
      ];
    }),
  );
  const pullBranches = new Map(
    roads.flatMap((road) =>
      road.pulls.map((pull) => [pull.number, road.name] as const),
    ),
  );
  // Keep the overview ordered on both banks. Additional many-to-many
  // connections appear when either endpoint is inspected.
  let lastIndex = -1;
  const issueRanks = new Map([...issues.keys()].map((id, i) => [id, i]));
  for (const node of area.querySelectorAll<HTMLElement>('[data-road-issues]')) {
    const pull = Number(node.dataset.roadPr);
    const start = facilities.get(pull);
    if (!start) continue;
    const targets = (node.dataset.roadIssues ?? '')
      .split(' ')
      .map(Number)
      .filter((id) => issues.has(id))
      .sort((a, b) => issueRanks.get(a)! - issueRanks.get(b)!);
    for (const issue of targets) {
      const index = issueRanks.get(issue)!;
      const secondary = index < lastIndex;
      if (!secondary) lastIndex = index;
      paths.push({
        key: `pr-${pull}-issue-${issue}`,
        from: pullBranches.get(pull) ?? '',
        pull,
        issue,
        secondary,
        d: roadPath(start, issues.get(issue)!),
      });
    }
  }
  for (const road of visible) {
    const issue = branchIssueNumber(road.name);
    if (issue === undefined || !issues.has(issue)) continue;
    if (paths.some((path) => path.from === road.name && path.issue === issue))
      continue;
    const start = nodes.get(road.name);
    if (start)
      paths.push({
        key: `branch-${road.name}-issue-${issue}`,
        from: road.name,
        issue,
        d: roadPath(start, issues.get(issue)!),
      });
  }
  return {
    width: bounds.width / previewScale,
    height: bounds.height / previewScale,
    paths,
    crossings,
    artwork: [
      ...area.querySelectorAll<HTMLImageElement>(
        '.branch-bridge, [data-road-role="plaza"] img, .plaza-cargo, .facility-core img',
      ),
    ].map((img) => ({
      sprite: img.dataset.sprite as WorldSprite,
      ...box(img),
    })),
    obstacles: [
      ...area.querySelectorAll(
        '.heritage-slot, .kingdom, .branch-junction, .branch-road-more, .facility-marker .expedition-number, .facility-marker .adventurer-party, .facility-core > :not(img), .monster-marker',
      ),
    ].map(box),
  };
}
