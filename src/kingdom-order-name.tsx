import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

function middleEllipsis(name: string, fits: (candidate: string) => boolean) {
  const characters =
    typeof Intl.Segmenter === 'function'
      ? Array.from(new Intl.Segmenter().segment(name), ({ segment }) => segment)
      : Array.from(name);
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
  const tooltipRef = useRef<HTMLSpanElement>(null);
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
  useLayoutEffect(() => {
    if (!marquee) return;
    const travel = fit.overflow / 30;
    const duration = 2 * travel + 2;
    const start = 'translateX(0px)';
    const end = `translateX(-${fit.overflow}px)`;
    // Show the first frame during the initial delay without changing the loop.
    const animation = full.current!.animate(
      [
        { transform: start, offset: 0 },
        { transform: end, offset: travel / duration },
        { transform: end, offset: (travel + 1) / duration },
        { transform: start, offset: (2 * travel + 1) / duration },
        { transform: start, offset: 1 },
      ],
      {
        delay: 1000,
        duration: duration * 1000,
        fill: 'backwards',
        iterations: Infinity,
      },
    );
    return () => animation.cancel();
  }, [fit.overflow, marquee]);

  useLayoutEffect(() => {
    const label = tooltipRef.current;
    const anchor = viewport.current;
    const card = anchor?.closest<HTMLButtonElement>('.kingdom-order-card');
    const body = tooltipHost?.closest<HTMLElement>('.dialog-body');
    if (!label || !anchor || !card || !body || !tooltipHost) return;

    const position = () => {
      const host = tooltipHost.getBoundingClientRect();
      const target = card.getBoundingClientRect();
      const bounds = body.getBoundingClientRect();
      const { width, height } = label.getBoundingClientRect();
      const center = target.left + target.width / 2 - host.left;
      const left = Math.max(
        0,
        Math.min(center - width / 2, host.width - width),
      );
      const above = target.top - height - 6;
      const below = target.bottom + 6;
      const top =
        above >= bounds.top
          ? above
          : Math.max(bounds.top, Math.min(below, bounds.bottom - height));
      label.style.left = `${left}px`;
      label.style.top = `${top - host.top}px`;
    };

    label.style.color = getComputedStyle(anchor).color;

    position();
    const observer = new ResizeObserver(position);
    observer.observe(body);
    observer.observe(label);
    body.addEventListener('scroll', position, true);
    return () => {
      observer.disconnect();
      body.removeEventListener('scroll', position, true);
    };
  }, [name, tooltip, tooltipHost]);
  return (
    <span className="kingdom-order-name" ref={viewport} aria-hidden="true">
      <span className="kingdom-name-static">{fit.text}</span>
      <span ref={probe} className="kingdom-name-measure" />
      <span
        ref={full}
        className="kingdom-name-measure"
        data-marquee={marquee || undefined}
      >
        {name}
      </span>
      {tooltip &&
        tooltipHost &&
        createPortal(
          <span className="kingdom-name-tooltip" ref={tooltipRef}>
            {name}
          </span>,
          tooltipHost,
        )}
    </span>
  );
}
