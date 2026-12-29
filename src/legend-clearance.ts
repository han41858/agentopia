import { kingdomLayoutChange, kingdomZoomSettled } from './kingdom-layout.ts';

export function observeLegendClearance(world: HTMLElement) {
  const map = world.querySelector('.map-viewport');
  const kingdoms = map?.querySelector('.kingdoms');
  const footer = world.querySelector('.world-footer');
  const dock = world.querySelector('.map-dock');
  if (!map || !kingdoms || !footer || !dock) return;

  const update = () => {
    if (map.hasAttribute('data-pinching')) return;
    const mapStyle = getComputedStyle(map);
    const scale = Number.parseFloat(mapStyle.zoom) || 1;
    const viewportHeight = document.documentElement.clientHeight;
    // Project onto the scroll end without the existing clearance. The map grid
    // can stretch to fill the viewport, so use the content row, not the grid box.
    const naturalEnd =
      kingdoms.getBoundingClientRect().bottom +
      parseFloat(mapStyle.paddingBottom) * scale +
      window.scrollY;
    const naturalScroll = Math.max(0, naturalEnd - viewportHeight);
    const shift = window.scrollY - naturalScroll;
    const measure = (node: Element) => node.getBoundingClientRect();
    const targets = Array.from(
      kingdoms.querySelectorAll(
        'button, a[href], [role="button"], img, .adventurer-glyph',
      ),
      measure,
    ).filter((rect) => rect.height > 0 && rect.width > 0);
    const groups = [footer, ...dock.children].map((control) => ({
      box: measure(control),
      targets: control.matches('.app-update')
        ? Array.from(kingdoms.children, measure)
        : targets,
    }));

    let clearance = 0;
    let previous: number;
    do {
      previous = clearance;
      for (const { box, targets } of groups) {
        for (const target of targets) {
          if (target.left >= box.right || target.right <= box.left) continue;
          const top = target.top + shift - clearance;
          const bottom = target.bottom + shift - clearance;
          if (top < box.bottom && bottom > box.top) {
            // Round up and leave one pixel for scroll position rounding.
            clearance += Math.ceil(bottom - box.top) + 1;
          }
        }
      }
      // Extra scrolling can bring another target behind a fixed control.
    } while (clearance !== previous);

    const padding = clearance
      ? `${Math.ceil(clearance + Math.max(0, viewportHeight - naturalEnd))}px`
      : '';
    if (world.style.getPropertyValue('--legend-clearance') !== padding) {
      world.style.setProperty('--legend-clearance', padding);
    }
  };

  let frame: number | undefined;
  const schedule = () => {
    if (frame !== undefined) return;
    frame = window.requestAnimationFrame(() => {
      frame = undefined;
      update();
    });
  };
  const settle = () => {
    // Include the final clearance in the scroll range before correcting the
    // anchor. In-flight previews keep the existing clearance and skip scans.
    if (frame !== undefined) window.cancelAnimationFrame(frame);
    frame = undefined;
    update();
  };
  const observer = new ResizeObserver(schedule);
  observer.observe(footer, { box: 'border-box' });
  observer.observe(dock, { box: 'border-box' });
  observer.observe(kingdoms, { box: 'border-box' });
  let regions = new Set<Element>();
  const observeRegions = () => {
    const next = new Set(kingdoms.children);
    for (const region of regions) {
      if (!next.has(region)) observer.unobserve(region);
    }
    for (const region of next) {
      if (!regions.has(region)) observer.observe(region, { box: 'border-box' });
    }
    regions = next;
  };
  observeRegions();
  const changes = new MutationObserver((records) => {
    if (records.some(({ target }) => target === kingdoms)) observeRegions();
    schedule();
  });
  changes.observe(kingdoms, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    // Layout classes and interactive targets can affect overlap. Decorative
    // pose updates use inline CSS variables and should not trigger this scan.
    attributeFilter: ['class', 'hidden', 'href', 'role'],
  });
  changes.observe(map, {
    attributeFilter: ['data-map-zoom', 'data-pinching'],
  });
  // Repacking can move targets even when the container's height is unchanged.
  kingdoms.addEventListener(kingdomLayoutChange, schedule);
  kingdoms.addEventListener(kingdomZoomSettled, settle);
  window.addEventListener('resize', schedule);
  update();
  return () => {
    changes.disconnect();
    observer.disconnect();
    kingdoms.removeEventListener(kingdomLayoutChange, schedule);
    kingdoms.removeEventListener(kingdomZoomSettled, settle);
    window.removeEventListener('resize', schedule);
    if (frame !== undefined) window.cancelAnimationFrame(frame);
  };
}
