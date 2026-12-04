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

  const observer = new ResizeObserver(update);
  observer.observe(footer, { box: 'border-box' });
  observer.observe(kingdoms, { box: 'border-box' });
  for (const region of kingdoms.children) {
    observer.observe(region, { box: 'border-box' });
  }
  window.addEventListener('resize', update);
  update();
  return () => {
    observer.disconnect();
    window.removeEventListener('resize', update);
  };
}
