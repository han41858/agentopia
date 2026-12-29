import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import {
  kingdomZoomSettled,
  type observeKingdomLayout,
} from './kingdom-layout.ts';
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

type KingdomLayout = ReturnType<typeof observeKingdomLayout>;
type Pinch = {
  span: number;
  start: number;
  base: number;
  next: number;
  y: number;
  anchor: MapAnchor | undefined;
};

function applyScale(zoom: number) {
  const style = document.documentElement.style;
  const scale = String(zoom / 100);
  if (style.getPropertyValue('--map-user-scale') === scale) return false;
  style.setProperty('--map-user-scale', scale);
  return true;
}

function anchorY(anchor?: MapAnchor) {
  if (!anchor?.kingdom.isConnected) return;
  const rect = anchor.kingdom.getBoundingClientRect();
  return rect.top + anchor.fraction * rect.height;
}

function restoreAnchor(anchor?: MapAnchor, y = anchorY(anchor)) {
  if (!anchor || y === undefined || Math.abs(y - anchor.y) < 0.5) return;
  window.scrollBy({ top: y - anchor.y, behavior: 'instant' });
}

function installPinch(
  map: HTMLElement,
  kingdoms: HTMLElement,
  layout: KingdomLayout,
  commit: (zoom: number) => void,
) {
  const listeners = new AbortController();
  const touch = { capture: true, passive: false, signal: listeners.signal };
  const passive = { capture: true, passive: true, signal: listeners.signal };
  let pinch: Pinch | undefined;
  let claimed = false;
  let suppressUntil = 0;

  function clearPreview() {
    pinch = undefined;
    layout.setPreview();
    kingdoms.style.removeProperty('--map-preview-scale');
    kingdoms.style.removeProperty('--map-preview-origin');
    map.style.removeProperty('--map-pinch-scale');
    map.removeAttribute('data-pinching');
  }

  function settle(zoom: number) {
    if (!pinch) return false;
    const { anchor } = pinch;
    applyScale(zoom);
    // Publish the confirmed geometry before releasing visibility observers.
    if (map.dataset.mapZoom !== String(zoom))
      map.dataset.mapZoom = String(zoom);
    clearPreview();
    layout.update();
    kingdoms.dispatchEvent(new Event(kingdomZoomSettled));
    restoreAnchor(anchor);
    return true;
  }

  function cancel() {
    if (pinch) settle(currentZoom());
  }

  function setOrigin(y: number) {
    const top = kingdoms.getBoundingClientRect().top;
    const scale = Number.parseFloat(getComputedStyle(map).zoom) || 1;
    // Center horizontally so equivalent centered packings line up at commit.
    kingdoms.style.setProperty(
      '--map-preview-origin',
      `50% ${(y - top) / scale}px`,
    );
  }

  function paint() {
    if (!pinch) return;
    if (layout.needsRebase(pinch.next / pinch.base)) {
      // Measure at the actual CSS zoom: a width-constrained region may wrap.
      // No transform or stale positions are exposed between these writes.
      kingdoms.style.removeProperty('--map-preview-scale');
      pinch.base = pinch.next;
      map.style.setProperty('--map-pinch-scale', String(pinch.base / 100));
      layout.update();
      const y = anchorY(pinch.anchor);
      setOrigin(y ?? pinch.y);
      restoreAnchor(pinch.anchor, y);
    }
    const ratio = String(pinch.next / pinch.base);
    if (kingdoms.style.getPropertyValue('--map-preview-scale') !== ratio)
      kingdoms.style.setProperty('--map-preview-scale', ratio);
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
    const anchor = findAnchor(kingdoms, x, y);
    pinch = { span, start: zoom, base: zoom, next: zoom, y, anchor };
    claimed = true;
    event.preventDefault();
    setOrigin(anchor?.y ?? y);
    map.setAttribute('data-pinching', '');
    layout.setPreview(paint);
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
    layout.schedule();
  }

  function end(event: TouchEvent) {
    if (!claimed) return;
    if (!event.touches.length) claimed = false;
    suppressUntil = performance.now() + 500;
    if (pinch && event.type === 'touchend') {
      const zoom = Math.round(pinch.next);
      settle(zoom);
      commit(zoom);
    } else {
      cancel();
    }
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
  return {
    settle,
    disconnect() {
      listeners.abort();
      if (pinch) clearPreview();
    },
  };
}

export function useMapZoom(layout: RefObject<KingdomLayout | undefined>) {
  const map = useRef<HTMLElement | null>(null);
  const [zoom, setZoom] = useState(currentZoom);
  const gestures = useRef<ReturnType<typeof installPinch>>(undefined);

  const commitZoom = useCallback((value: number) => {
    const percent = Math.round(clampMapZoom(value));
    replaceWorld({ ...currentWorld(), zoom: percent });
    setZoom(percent);
  }, []);

  useLayoutEffect(() => {
    if (gestures.current?.settle(zoom)) return;
    // Pinch completion has already applied and measured this exact scale.
    if (applyScale(zoom)) layout.current?.update();
  }, [layout, zoom]);

  useLayoutEffect(
    () => () => {
      document.documentElement.style.removeProperty('--map-user-scale');
    },
    [],
  );

  useEffect(() => {
    const restore = () => setZoom(currentZoom());
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);

  useEffect(() => {
    const viewport = map.current;
    const kingdoms = viewport?.querySelector<HTMLElement>('.kingdoms');
    const packing = layout.current;
    if (!viewport || !kingdoms || !packing) return;
    const controller = installPinch(viewport, kingdoms, packing, commitZoom);
    gestures.current = controller;
    return () => {
      gestures.current = undefined;
      controller.disconnect();
    };
  }, [commitZoom, layout]);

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
