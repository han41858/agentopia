export function observeLegendClearance(world: HTMLElement) {
  const map = world.querySelector('.map-viewport');
  const kingdoms = map?.querySelector('.kingdoms');
  const footer = world.querySelector('.world-footer');
  if (!map || !kingdoms || !footer) return;

  const update = () => {
    const legend = footer.getBoundingClientRect();
    const mapStyle = getComputedStyle(map);
    const scale = Number(mapStyle.getPropertyValue('--map-scale')) || 1;
    const viewportHeight = document.documentElement.clientHeight;
    // Project onto the scroll end without the existing clearance. The map grid
    // can stretch to fill the viewport, so use the content row, not the grid box.
    const naturalEnd =
      kingdoms.getBoundingClientRect().bottom +
      parseFloat(mapStyle.paddingBottom) * scale +
      window.scrollY;
    const naturalScroll = Math.max(0, naturalEnd - viewportHeight);
    const shift = window.scrollY - naturalScroll;
    const targets = Array.from(
      kingdoms.querySelectorAll(
        'button, a[href], [role="button"], img, .adventurer-glyph',
      ),
      (target) => target.getBoundingClientRect(),
    ).filter(
      (rect) =>
        rect.height > 0 &&
        rect.width > 0 &&
        rect.left < legend.right &&
        rect.right > legend.left,
    );

    let clearance = 0;
    let previous: number;
    do {
      previous = clearance;
      for (const target of targets) {
        const top = target.top + shift - clearance;
        const bottom = target.bottom + shift - clearance;
        if (top < legend.bottom && bottom > legend.top) {
          // Round up and leave one pixel for scroll position rounding.
          clearance += Math.ceil(bottom - legend.top) + 1;
        }
      }
      // Extra scrolling may bring an element below the legend into its way.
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
  const observer = new ResizeObserver(schedule);
  observer.observe(footer, { box: 'border-box' });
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
  window.addEventListener('resize', schedule);
  update();
  return () => {
    changes.disconnect();
    observer.disconnect();
    window.removeEventListener('resize', schedule);
    if (frame !== undefined) window.cancelAnimationFrame(frame);
  };
}
