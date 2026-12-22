type Size = { width: number; height: number };
type Placement = Size & { x: number; y: number };

const epsilon = 0.00001;
export const kingdomLayoutChange = 'kingdom-layout-change';

export function packKingdoms(
  sizes: readonly Size[],
  width: number,
  columnGap: number,
  rowGap: number,
  prefix: readonly Placement[] = [],
) {
  const placed = [...prefix];
  for (let index = placed.length; index < sizes.length; index++) {
    const size = sizes[index];
    const last = placed.at(-1);
    let y = last?.y ?? 0;
    const maxX = Math.max(0, width - size.width);
    const obstacles = placed
      .filter((box) => box.y + box.height + rowGap > y + epsilon)
      .sort((a, b) => a.x - b.x);

    while (true) {
      // At the same top edge, a later kingdom cannot move back to the left.
      let x = last?.y === y ? last.x : 0;
      let nextY = Infinity;
      for (const box of obstacles) {
        const bottom = box.y + box.height + rowGap;
        if (bottom <= y + epsilon) continue;
        nextY = Math.min(nextY, bottom);
        const right = box.x + box.width + columnGap;
        if (x + size.width + columnGap > box.x + epsilon && x < right - epsilon)
          x = right;
      }
      if (x <= maxX + epsilon) {
        placed.push({ ...size, x, y });
        break;
      }
      // The available horizontal intervals only change at an obstacle's
      // bottom plus the row gap. Scan those heights from top to bottom.
      y = nextY;
    }
  }
  return placed;
}

export function observeKingdomLayout(map: HTMLElement, kingdoms: HTMLElement) {
  let previous:
    | {
        width: number;
        columnGap: number;
        rowGap: number;
        regions: HTMLElement[];
        boxes: Placement[];
      }
    | undefined;
  let frame: number | undefined;
  let observed = new Set<Element>();

  function update() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    if (map.hasAttribute('data-pinching')) return;

    // Read all sizes before writing any positions. The region border box
    // includes the courtyard and the issue parties outside the wall.
    const regions = Array.from(kingdoms.children).filter(
      (node): node is HTMLElement => node instanceof HTMLElement,
    );
    const current = new Set<Element>(regions);
    for (const node of observed) {
      if (!current.has(node)) resize.unobserve(node);
    }
    for (const node of current) {
      if (!observed.has(node)) resize.observe(node, { box: 'border-box' });
    }
    observed = current;

    const scale = Number.parseFloat(getComputedStyle(map).zoom) || 1;
    const width = kingdoms.getBoundingClientRect().width / scale;
    const style = getComputedStyle(kingdoms);
    const columnGap = Number.parseFloat(style.columnGap) || 0;
    const rowGap = Number.parseFloat(style.rowGap) || 0;
    const sizes = regions.map((region) => {
      const rect = region.getBoundingClientRect();
      return { width: rect.width / scale, height: rect.height / scale };
    });

    let prefix: Placement[] | undefined;
    if (
      previous?.width === width &&
      previous.columnGap === columnGap &&
      previous.rowGap === rowGap
    ) {
      let first = 0;
      while (
        first < regions.length &&
        regions[first] === previous.regions[first] &&
        Math.abs(sizes[first].width - previous.boxes[first].width) < epsilon &&
        Math.abs(sizes[first].height - previous.boxes[first].height) < epsilon
      )
        first++;
      if (first === regions.length && first === previous.regions.length) return;
      prefix = previous.boxes.slice(0, first);
    }
    const boxes = packKingdoms(sizes, width, columnGap, rowGap, prefix);
    previous = { width, columnGap, rowGap, regions, boxes };

    let right = 0;
    let bottom = 0;
    for (const box of boxes) {
      right = Math.max(right, box.x + box.width);
      bottom = Math.max(bottom, box.y + box.height);
    }
    const offset = Math.max(0, (width - right) / 2);
    let changed = false;
    function write(node: HTMLElement, property: string, value: number) {
      const next = `${value.toFixed(6)}px`;
      if (node.style.getPropertyValue(property) === next) return;
      node.style.setProperty(property, next);
      changed = true;
    }
    boxes.forEach(({ x, y }, index) => {
      write(regions[index], '--kingdom-left', x + offset);
      write(regions[index], '--kingdom-top', y);
    });
    write(kingdoms, '--kingdoms-height', bottom);
    if (changed) kingdoms.dispatchEvent(new Event(kingdomLayoutChange));
  }

  function schedule() {
    if (frame !== undefined || map.hasAttribute('data-pinching')) return;
    frame = requestAnimationFrame(update);
  }

  let observedWidth: number | undefined;
  const resize = new ResizeObserver((entries) => {
    for (const entry of entries) {
      if (entry.target === kingdoms) {
        const width =
          entry.borderBoxSize[0]?.inlineSize ?? entry.contentRect.width;
        if (width === observedWidth) continue;
        observedWidth = width;
      }
      // Ignore our own container-height writes and batch all other changes.
      schedule();
    }
  });
  resize.observe(kingdoms, { box: 'border-box' });
  const changes = new MutationObserver(schedule);
  changes.observe(kingdoms, { childList: true });
  changes.observe(map, { attributeFilter: ['data-pinching'] });
  window.addEventListener('resize', schedule);
  return {
    update,
    disconnect() {
      resize.disconnect();
      changes.disconnect();
      window.removeEventListener('resize', schedule);
      if (frame !== undefined) cancelAnimationFrame(frame);
    },
  };
}
