type Size = { width: number; height: number };
type Placement = Size & { x: number; y: number };
type FitRange = { minWidth: number; maxWidth: number };

const epsilon = 0.00001;
const transitionPadding = 4; // Screen pixels on the far side of a fit boundary.
export const kingdomLayoutChange = 'kingdom-layout-change';
export const kingdomZoomSettled = 'kingdom-zoom-settled';

function fits(width: number, range?: FitRange, margin = 0) {
  return (
    !range ||
    (width >= range.minWidth - margin && width < range.maxWidth + margin)
  );
}

export function packKingdoms(
  sizes: readonly Size[],
  width: number,
  columnGap: number,
  rowGap: number,
  prefix: readonly Placement[] = [],
  ranges?: FitRange[],
) {
  const placed = [...prefix];
  // Each range includes the constraints of the entire prefix through that box.
  // Callers reusing placements can seed it with those same prefix ranges.
  let { minWidth, maxWidth } = ranges?.at(-1) ?? {
    minWidth: 0,
    maxWidth: Infinity,
  };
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
      // The candidate x depends only on earlier placements. An accepted
      // candidate sets a lower bound; each skipped candidate sets an upper
      // bound. At x=0 even an oversized kingdom is allowed to start a row.
      const required = x + size.width - epsilon;
      if (x <= maxX + epsilon) {
        if (x > epsilon) minWidth = Math.max(minWidth, required);
        ranges?.push({ minWidth, maxWidth });
        placed.push({ ...size, x, y });
        break;
      }
      maxWidth = Math.min(maxWidth, required);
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
        scale: number;
        padding: number;
        columnGap: number;
        rowGap: number;
        regions: HTMLElement[];
        boxes: Placement[];
        ranges: FitRange[];
        sizes: Map<Element, Size>;
      }
    | undefined;
  let frame: number | undefined;
  let observed = new Set<Element>();
  let dirty = true;
  let preview: (() => void) | undefined;

  function update() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    dirty = false;

    // The caller clears the preview transform before measuring. Read all
    // sizes before writing any positions. The region border box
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

    const mapStyle = getComputedStyle(map);
    const scale = Number.parseFloat(mapStyle.zoom) || 1;
    const padding =
      (Number.parseFloat(mapStyle.paddingLeft) || 0) +
      (Number.parseFloat(mapStyle.paddingRight) || 0);
    const width = kingdoms.getBoundingClientRect().width / scale;
    const style = getComputedStyle(kingdoms);
    const columnGap = Number.parseFloat(style.columnGap) || 0;
    const rowGap = Number.parseFloat(style.rowGap) || 0;
    const sizes = regions.map((region) => {
      const rect = region.getBoundingClientRect();
      return { width: rect.width / scale, height: rect.height / scale };
    });

    let prefix: Placement[] | undefined;
    let boxes: Placement[] | undefined;
    let ranges: FitRange[] = [];
    if (previous?.columnGap === columnGap && previous.rowGap === rowGap) {
      let first = 0;
      while (
        first < regions.length &&
        regions[first] === previous.regions[first] &&
        Math.abs(sizes[first].width - previous.boxes[first].width) < epsilon &&
        Math.abs(sizes[first].height - previous.boxes[first].height) < epsilon
      )
        first++;
      if (
        first === regions.length &&
        first === previous.regions.length &&
        fits(width, previous.ranges.at(-1))
      ) {
        boxes = previous.boxes;
        ranges = previous.ranges;
      } else if (previous.width === width) {
        prefix = previous.boxes.slice(0, first);
        ranges = previous.ranges.slice(0, first);
      }
    }
    boxes ??= packKingdoms(sizes, width, columnGap, rowGap, prefix, ranges);
    previous = {
      width,
      scale,
      padding,
      columnGap,
      rowGap,
      regions,
      boxes,
      ranges,
      sizes: new Map(regions.map((region, index) => [region, sizes[index]])),
    };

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
    if (frame !== undefined) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      if (preview) preview();
      else if (dirty) update();
    });
  }

  function invalidate() {
    dirty = true;
    schedule();
  }

  const resize = new ResizeObserver((entries) => {
    // ResizeObserver reports untransformed sizes. Ignore height writes to our
    // own container and notifications for boxes an update already measured.
    const differs = (actual: number, measured?: number) =>
      measured === undefined || Math.abs(actual - measured) > 1 / 32;
    for (const entry of entries) {
      const box = entry.borderBoxSize[0];
      const width = box?.inlineSize ?? entry.contentRect.width;
      if (entry.target === kingdoms) {
        if (!differs(width, previous?.width)) continue;
      } else {
        if (!observed.has(entry.target)) continue;
        const size = previous?.sizes.get(entry.target);
        const height = box?.blockSize ?? entry.contentRect.height;
        if (!differs(width, size?.width) && !differs(height, size?.height))
          continue;
      }
      invalidate();
      break;
    }
  });
  resize.observe(kingdoms, { box: 'border-box' });
  const changes = new MutationObserver(() => {
    const regions = previous?.regions;
    if (
      regions?.length === kingdoms.children.length &&
      regions.every((region, index) => region === kingdoms.children[index])
    )
      return;
    invalidate();
  });
  changes.observe(kingdoms, { childList: true });
  window.addEventListener('resize', invalidate);
  return {
    update,
    invalidate,
    schedule,
    setPreview(next?: () => void) {
      preview = next;
    },
    needsRebase(ratio: number) {
      if (dirty || !previous) return true;
      const { scale, width, padding, ranges } = previous;
      // The map fills the same physical grid track. Its padding is in the
      // map's local units, so project the full track and then subtract it.
      const targetWidth = (width + padding) / ratio - padding;
      return !fits(
        targetWidth,
        ranges.at(-1),
        transitionPadding / (scale * ratio),
      );
    },
    disconnect() {
      resize.disconnect();
      changes.disconnect();
      window.removeEventListener('resize', invalidate);
      if (frame !== undefined) cancelAnimationFrame(frame);
    },
  };
}
