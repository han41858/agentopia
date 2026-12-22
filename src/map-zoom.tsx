import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  clampMapZoom,
  currentWorld,
  defaultMapZoom,
  maxMapZoom,
  minMapZoom,
  replaceWorld,
} from './world-url.ts';

const step = 10;
const choices = Array.from(
  { length: (maxMapZoom - minMapZoom) / step + 1 },
  (_, index) => minMapZoom + index * step,
);
const currentZoom = () => currentWorld().zoom ?? defaultMapZoom;

type MapAnchor = { kingdom: Element; fraction: number; y: number };

function findAnchor(kingdoms: Element, x: number, y: number) {
  let anchor: MapAnchor | undefined;
  let nearest = Infinity;
  for (const kingdom of kingdoms.children) {
    const rect = kingdom.getBoundingClientRect();
    if (!rect.height || !rect.width) continue;
    const dx = Math.max(rect.left - x, x - rect.right, 0);
    const dy = Math.max(rect.top - y, y - rect.bottom, 0);
    const distance = Math.hypot(dx, dy);
    if (distance >= nearest) continue;
    nearest = distance;
    const yInKingdom = Math.min(rect.bottom, Math.max(rect.top, y));
    anchor = {
      kingdom,
      fraction: (yInKingdom - rect.top) / rect.height,
      y: yInKingdom,
    };
    if (!distance) break;
  }
  return anchor;
}

function distance(first: Touch, second: Touch) {
  return Math.hypot(
    first.clientX - second.clientX,
    first.clientY - second.clientY,
  );
}

function installPinch(
  map: HTMLElement,
  kingdoms: HTMLElement,
  commit: (zoom: number, anchor?: MapAnchor) => void,
) {
  const listeners = new AbortController();
  const touch = { capture: true, passive: false, signal: listeners.signal };
  const passive = { capture: true, passive: true, signal: listeners.signal };
  let pinch:
    | {
        span: number;
        start: number;
        next: number;
        anchor: MapAnchor | undefined;
      }
    | undefined;
  let claimed = false;
  let suppressUntil = 0;

  function cancel() {
    if (!pinch) return;
    pinch = undefined;
    map.removeAttribute('data-pinching');
    kingdoms.style.removeProperty('--map-preview-scale');
    kingdoms.style.removeProperty('--map-preview-origin');
  }

  function start(event: TouchEvent) {
    const { touches } = event;
    if (touches.length === 1) {
      cancel();
      claimed = false;
      suppressUntil = 0;
      return;
    }
    if (claimed || touches.length !== 2 || !event.cancelable) return;
    const first = touches.item(0);
    const second = touches.item(1);
    if (
      !first ||
      !second ||
      !(first.target instanceof Node) ||
      !(second.target instanceof Node) ||
      !map.contains(first.target) ||
      !map.contains(second.target)
    )
      return;

    const span = distance(first, second);
    if (!span) return;
    const x = (first.clientX + second.clientX) / 2;
    const y = (first.clientY + second.clientY) / 2;
    const zoom = currentZoom();
    const rect = kingdoms.getBoundingClientRect();
    const scale = Number.parseFloat(getComputedStyle(map).zoom) || 1;
    pinch = {
      span,
      start: zoom,
      next: zoom,
      anchor: findAnchor(kingdoms, x, y),
    };
    claimed = true;
    event.preventDefault();
    kingdoms.style.setProperty(
      '--map-preview-origin',
      `${(x - rect.left) / scale}px ${(y - rect.top) / scale}px`,
    );
    map.setAttribute('data-pinching', '');
  }

  function move(event: TouchEvent) {
    if (!claimed) return;
    if (!event.cancelable || event.touches.length > 2) {
      cancel();
      return;
    }
    event.preventDefault();
    if (!pinch || event.touches.length !== 2) return;
    const first = event.touches.item(0);
    const second = event.touches.item(1);
    if (!first || !second) return;
    pinch.next = clampMapZoom(
      (pinch.start * distance(first, second)) / pinch.span,
    );
    kingdoms.style.setProperty(
      '--map-preview-scale',
      String(pinch.next / pinch.start),
    );
  }

  function end(event: TouchEvent) {
    if (!claimed) return;
    const finished = pinch;
    cancel();
    if (!event.touches.length) claimed = false;
    suppressUntil = performance.now() + 500;
    if (finished && event.type === 'touchend')
      commit(finished.next, finished.anchor);
  }

  function click(event: MouseEvent) {
    if (!event.detail || performance.now() > suppressUntil) return;
    if (event instanceof PointerEvent && event.pointerType === 'mouse') return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  // Only the map may claim a pinch. Observe extra contacts outside it without
  // blocking the browser's default touch behavior there.
  map.addEventListener('touchstart', start, touch);
  map.addEventListener('touchmove', move, touch);
  map.addEventListener('click', click, touch);
  document.addEventListener(
    'touchstart',
    (event) => {
      if (event.touches.length > 2) cancel();
    },
    passive,
  );
  document.addEventListener('touchend', end, passive);
  document.addEventListener('touchcancel', end, passive);
  window.addEventListener('resize', cancel, passive);
  screen.orientation?.addEventListener('change', cancel, passive);
  window.addEventListener('blur', cancel, passive);
  window.addEventListener('popstate', cancel, passive);
  return () => {
    listeners.abort();
    cancel();
  };
}

export function useMapZoom() {
  const map = useRef<HTMLElement | null>(null);
  const [zoom, setZoom] = useState(currentZoom);
  const anchor = useRef<MapAnchor | undefined>(undefined);

  const commitZoom = useCallback((value: number, keep?: MapAnchor) => {
    const percent = Math.round(clampMapZoom(value));
    const configuration = currentWorld();
    replaceWorld({ ...configuration, zoom: percent });
    if (percent === (configuration.zoom ?? defaultMapZoom)) return;
    anchor.current = keep;
    setZoom(percent);
  }, []);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--map-user-scale', String(zoom / 100));
    const keep = anchor.current;
    anchor.current = undefined;
    // Restore the point's vertical position after the kingdom layout updates.
    const frame =
      keep &&
      requestAnimationFrame(() => {
        if (!keep.kingdom.isConnected) return;
        const rect = keep.kingdom.getBoundingClientRect();
        window.scrollBy({
          top: rect.top + keep.fraction * rect.height - keep.y,
          behavior: 'instant',
        });
      });
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      root.style.removeProperty('--map-user-scale');
    };
  }, [zoom]);

  useEffect(() => {
    const restore = () => {
      anchor.current = undefined;
      setZoom(currentZoom());
    };
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);

  useEffect(() => {
    const viewport = map.current;
    const kingdoms = viewport?.querySelector<HTMLElement>('.kingdoms');
    if (viewport && kingdoms)
      return installPinch(viewport, kingdoms, commitZoom);
  }, [commitZoom]);

  return { map, zoom, commitZoom };
}

type Controls = { zoom: number; commitZoom: (value: number) => void };

export function MapZoomControls({ zoom, commitZoom }: Controls) {
  const reset = '지도 배율 100%로 되돌리기';
  return (
    <div className="map-zoom" role="group" aria-label="지도 배율 조절">
      <button
        type="button"
        className="map-zoom-step"
        aria-label="지도 축소"
        title="지도 축소"
        disabled={zoom <= minMapZoom}
        onClick={() => commitZoom(zoom - step)}
      >
        −
      </button>
      <button
        type="button"
        aria-label={`${zoom}% · ${reset}`}
        title={reset}
        onClick={() => commitZoom(defaultMapZoom)}
      >
        {zoom}%
      </button>
      <button
        type="button"
        className="map-zoom-step"
        aria-label="지도 확대"
        title="지도 확대"
        disabled={zoom >= maxMapZoom}
        onClick={() => commitZoom(zoom + step)}
      >
        +
      </button>
    </div>
  );
}

export function MapZoomSelect({ zoom, commitZoom }: Controls) {
  const options = choices.includes(zoom)
    ? choices
    : [...choices, zoom].sort((a, b) => a - b);
  return (
    <label className="map-zoom-select">
      지도 배율
      <select
        aria-label="지도 배율 선택"
        value={zoom}
        onChange={(event) => commitZoom(Number(event.currentTarget.value))}
      >
        {options.map((value) => (
          <option key={value} value={value}>
            {value}%
          </option>
        ))}
      </select>
    </label>
  );
}
