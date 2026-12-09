import { useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { createPortal } from 'react-dom';

function middleEllipsis(name: string, fits: (candidate: string) => boolean) {
  const characters = Array.from(
    new Intl.Segmenter().segment(name),
    ({ segment }) => segment,
  );
  let result = '…';
  let low = 2;
  let high = characters.length - 1;
  while (low <= high) {
    const count = Math.floor((low + high) / 2);
    const prefix = characters.slice(0, Math.ceil(count / 2)).join('');
    const suffix = characters.slice(-Math.floor(count / 2)).join('');
    const candidate = `${prefix}…${suffix}`;
    if (fits(candidate)) {
      result = candidate;
      low = count + 1;
    } else {
      high = count - 1;
    }
  }
  return result;
}

export function KingdomOrderName({
  name,
  active,
  mode,
  tapped,
  tooltipHost,
}: {
  name: string;
  active: boolean;
  mode: 'animate' | 'tooltip' | 'hidden';
  tapped: boolean;
  tooltipHost: HTMLDivElement | null;
}) {
  const viewport = useRef<HTMLSpanElement>(null);
  const full = useRef<HTMLSpanElement>(null);
  const probe = useRef<HTMLSpanElement>(null);
  const [fit, setFit] = useState({ text: name, overflow: 0 });

  useLayoutEffect(() => {
    const clip = viewport.current!;
    const original = full.current!;
    const measure = probe.current!;
    function update() {
      const width = clip.getBoundingClientRect().width;
      const overflow = Math.max(
        0,
        original.getBoundingClientRect().width - width,
      );
      const text = overflow
        ? middleEllipsis(name, (candidate) => {
            measure.textContent = candidate;
            return measure.getBoundingClientRect().width <= width;
          })
        : name;
      setFit((previous) =>
        previous.text === text && previous.overflow === overflow
          ? previous
          : { text, overflow },
      );
    }
    update();
    const observer = new ResizeObserver(update);
    observer.observe(clip);
    observer.observe(original);
    return () => observer.disconnect();
  }, [name]);

  const marquee = fit.overflow > 0 && active && mode === 'animate';
  const tooltip =
    fit.overflow > 0 && (tapped || (active && mode === 'tooltip'));
  const duration = fit.overflow / 30 + 1;
  return (
    <span className="kingdom-order-name" ref={viewport} aria-hidden="true">
      <span className="kingdom-name-static">{fit.text}</span>
      <span ref={probe} className="kingdom-name-measure" />
      <span
        ref={full}
        className="kingdom-name-measure"
        data-marquee={marquee || undefined}
        style={
          marquee
            ? ({
                '--name-travel': `-${fit.overflow}px`,
                '--name-duration': `${duration}s`,
                '--name-stop': `${50 / duration}%`,
              } as CSSProperties)
            : undefined
        }
      >
        {name}
      </span>
      {tooltip &&
        tooltipHost &&
        createPortal(
          <span className="kingdom-name-tooltip">{name}</span>,
          tooltipHost,
        )}
    </span>
  );
}
