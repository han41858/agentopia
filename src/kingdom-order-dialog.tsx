import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import type { Region } from '../server/model.ts';
import { KingdomOrderName } from './kingdom-order-name.tsx';
import { kingdomTheme } from './map-markers.tsx';
import { WorldArt } from './world-art.tsx';

type Gesture = {
  id: number;
  slug: string;
  mode: 'pending' | 'scroll' | 'drag';
  startX: number;
  startY: number;
  cardBox: DOMRect;
  scrollStart: number;
  x: number;
  y: number;
  started: number;
  before: Region[];
  nameTap: boolean;
  dragX: number;
  dragY: number;
  moved: boolean;
  lastCenter: number;
};

function measureCardOffsets(list: HTMLElement) {
  const cards = list.querySelectorAll<HTMLButtonElement>(
    'button[data-kingdom]',
  );
  return new Map(Array.from(cards, (card) => [card, card.offsetLeft]));
}

function move(regions: Region[], from: number, to: number) {
  if (from < 0 || to < 0 || to >= regions.length || from === to) return regions;
  const next = [...regions];
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
}

function positionDragCard(overlay: HTMLDivElement, active: Gesture) {
  const origin = overlay.parentElement!.getBoundingClientRect();
  const x = active.cardBox.left + active.x - active.startX - origin.left;
  const y = active.cardBox.top + active.y - active.startY - origin.top;
  overlay.style.translate = `${x}px ${y}px`;
}

export function KingdomOrderPanel({
  regions,
  setPanelStatus,
  apply,
}: {
  regions: Region[];
  setPanelStatus: (status: { dirty: boolean; busy: boolean }) => void;
  apply: (slugs: string[]) => void;
}) {
  const [draft, setDraft] = useState(regions);
  const [gesturing, setGesturing] = useState(false);
  const [dragging, setDragging] = useState<string>();
  const [hovered, setHovered] = useState<string>();
  const [focused, setFocused] = useState<string>();
  const [tapped, setTapped] = useState<string>();
  const [tooltipHost, setTooltipHost] = useState<HTMLDivElement | null>(null);
  const [nameMode, setNameMode] = useState<'animate' | 'tooltip' | 'hidden'>(
    'hidden',
  );
  const [announcement, setAnnouncement] = useState('');
  const strip = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  const dragCard = useRef<HTMLDivElement | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const cardOffsets = useRef(new Map<HTMLButtonElement, number>());
  const draggedRegion = draft.find(({ slug }) => slug === dragging);
  const changed = draft.some(
    ({ slug }, index) => slug !== regions[index]?.slug,
  );

  useLayoutEffect(() => {
    setPanelStatus({ dirty: changed, busy: gesturing });
  }, [changed, gesturing, setPanelStatus]);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  useEffect(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const updateMode = () =>
      setNameMode(
        document.hidden ? 'hidden' : reduced.matches ? 'tooltip' : 'animate',
      );
    updateMode();
    reduced.addEventListener('change', updateMode);
    document.addEventListener('visibilitychange', updateMode);
    return () => {
      reduced.removeEventListener('change', updateMode);
      document.removeEventListener('visibilitychange', updateMode);
    };
  }, []);

  useEffect(() => {
    if (!tapped) return;
    const dismiss = () => setTapped(undefined);
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('keydown', dismiss, true);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('keydown', dismiss, true);
    };
  }, [tapped]);

  useLayoutEffect(() => {
    const list = strip.current;
    if (!list) return;
    const previous = cardOffsets.current;
    const next = measureCardOffsets(list);
    cardOffsets.current = next;
    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const origin =
      list.getBoundingClientRect().left + list.clientLeft - list.scrollLeft;

    for (const [card, offset] of next) {
      const before = previous.get(card);
      const active = card.dataset.kingdom === dragging;
      if (!active && !reduceMotion && before === offset) continue;

      // Retarget from the current visual position during rapid direction changes.
      const translation = card.getBoundingClientRect().left - origin - offset;
      for (const animation of card.getAnimations()) {
        if (animation.id === 'kingdom-card-reorder') animation.cancel();
      }
      if (active || reduceMotion || !dragging || before === undefined) continue;
      const distance = before - offset + translation;
      if (Math.abs(distance) < 1) continue;
      const animation = card.animate(
        [{ translate: `${distance}px` }, { translate: '0px' }],
        { duration: 180, easing: 'ease-out' },
      );
      animation.id = 'kingdom-card-reorder';
    }
  }, [draft, dragging]);

  function track(now: number) {
    const active = gesture.current;
    const list = strip.current;
    if (!active || !list) return;
    if (active.mode === 'pending' && now - active.started >= 240) {
      active.mode = 'drag';
      active.dragX = active.x;
      active.dragY = active.y;
      setTapped(undefined);
      setDragging(active.slug);
    }
    if (active.mode === 'drag' && dragCard.current)
      positionDragCard(dragCard.current, active);
    // Keep the list and slots still until the pointer moves during the drag.
    if (active.mode === 'drag' && active.moved) {
      const { left, right } = list.getBoundingClientRect();
      const edge = 36;
      const speed =
        active.x < left + edge
          ? -Math.min(edge, left + edge - active.x)
          : Math.min(edge, Math.max(0, active.x - right + edge));
      if (speed) list.scrollLeft += speed / 4;

      const cards = Array.from(
        list.querySelectorAll<HTMLButtonElement>('button[data-kingdom]'),
      );
      // Compare in list coordinates so scrolling counts as movement, but
      // the visual translations of the animated cards do not.
      const origin = left + list.clientLeft - list.scrollLeft;
      const center =
        active.cardBox.left +
        active.cardBox.width / 2 +
        (active.x - active.startX) -
        origin;
      const direction = Math.sign(center - active.lastCenter);
      active.lastCenter = center;
      const from = cards.findIndex(
        (card) => card.getAttribute('data-kingdom') === active.slug,
      );
      if (from !== -1 && direction !== 0) {
        let to = from;
        for (
          let next = from + direction;
          next >= 0 && next < cards.length;
          next += direction
        ) {
          const card = cards[next];
          const midpoint = card.offsetLeft + card.offsetWidth / 2;
          if (direction * (center - midpoint) <= 0) break;
          to = next;
        }
        if (to !== from)
          setDraft((prior) =>
            move(
              prior,
              prior.findIndex(({ slug }) => slug === active.slug),
              to,
            ),
          );
      }
    }
    frame.current = requestAnimationFrame(track);
  }

  function start(event: PointerEvent<HTMLButtonElement>, slug: string) {
    const list = strip.current;
    if (!list || !event.isPrimary || event.button !== 0 || gesture.current)
      return;
    const touch = event.pointerType === 'touch';
    if (touch) {
      setHovered(undefined);
      setFocused(undefined);
    }
    setTapped(undefined);
    const cardBox = event.currentTarget.getBoundingClientRect();
    const origin =
      list.getBoundingClientRect().left + list.clientLeft - list.scrollLeft;
    setGesturing(true);
    gesture.current = {
      id: event.pointerId,
      slug,
      mode: touch ? 'pending' : 'drag',
      startX: event.clientX,
      startY: event.clientY,
      cardBox,
      scrollStart: list.scrollLeft,
      x: event.clientX,
      y: event.clientY,
      started: performance.now(),
      before: draft,
      nameTap:
        touch &&
        event.target instanceof Element &&
        Boolean(event.target.closest('.kingdom-order-name')),
      dragX: event.clientX,
      dragY: event.clientY,
      moved: false,
      lastCenter: cardBox.left + cardBox.width / 2 - origin,
    };
    // Offsets recorded before the dialog was laid out are stale; refresh them
    // so starting a drag does not animate cards from outdated slots.
    cardOffsets.current = measureCardOffsets(list);
    list.setPointerCapture(event.pointerId);
    if (!touch) setDragging(slug);
    frame.current = requestAnimationFrame(track);
  }

  function update(event: PointerEvent<HTMLDivElement>) {
    const active = gesture.current;
    if (!active || active.id !== event.pointerId) return;
    active.x = event.clientX;
    active.y = event.clientY;
    const delta = active.x - active.startX;
    if (
      active.mode === 'drag' &&
      !active.moved &&
      (active.x !== active.dragX || active.y !== active.dragY)
    )
      active.moved = true;
    if (active.mode === 'pending') {
      if (Math.abs(delta) >= 8) active.mode = 'scroll';
      if (active.mode === 'scroll' || Math.abs(active.y - active.startY) >= 8)
        active.nameTap = false;
    }
    if (active.mode === 'scroll')
      event.currentTarget.scrollLeft = active.scrollStart - delta;
  }

  function end(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    const active = gesture.current;
    if (!active || active.id !== event.pointerId) return;
    gesture.current = null;
    setGesturing(false);
    cancelAnimationFrame(frame.current);
    setDragging(undefined);
    if (!cancelled) {
      const target = document.elementFromPoint(event.clientX, event.clientY);
      const card = target?.closest<HTMLButtonElement>('button[data-kingdom]');
      if (
        event.pointerType !== 'touch' &&
        matchMedia('(any-hover: hover)').matches
      )
        setHovered(
          card && strip.current?.contains(card)
            ? card.dataset.kingdom
            : undefined,
        );
      if (
        active.mode === 'pending' &&
        active.nameTap &&
        performance.now() - active.started < 240 &&
        target?.closest('.kingdom-order-name') &&
        card?.dataset.kingdom === active.slug
      )
        setTapped(active.slug);
    } else {
      setHovered(undefined);
    }
    if (cancelled && active.mode === 'drag') setDraft(active.before);
  }

  return (
    <>
      <p>왕궁을 좌우로 드래그하여 배치 순서를 변경하세요.</p>
      <div
        className="kingdom-order-strip"
        aria-label="왕국 목록"
        role="group"
        ref={strip}
        onPointerMove={update}
        onScroll={() => setTapped(undefined)}
        onPointerUp={(event) => end(event)}
        onPointerCancel={(event) => end(event, true)}
        onLostPointerCapture={(event) => end(event, true)}
      >
        {draft.map((region, index) => (
          <button
            key={region.slug}
            type="button"
            className="kingdom-theme kingdom-order-card"
            style={kingdomTheme(region.slug)}
            data-kingdom={region.slug}
            data-dragging={dragging === region.slug || undefined}
            aria-label={`${region.name}, ${index + 1}/${draft.length}`}
            aria-keyshortcuts="ArrowLeft ArrowRight"
            onPointerEnter={(event) => {
              if (
                !gesture.current &&
                event.pointerType !== 'touch' &&
                matchMedia('(any-hover: hover)').matches
              )
                setHovered(region.slug);
            }}
            onPointerLeave={() =>
              setHovered((current) =>
                current === region.slug ? undefined : current,
              )
            }
            onFocus={(event) => {
              if (event.currentTarget.matches(':focus-visible'))
                setFocused(region.slug);
            }}
            onBlur={() =>
              setFocused((current) =>
                current === region.slug ? undefined : current,
              )
            }
            onPointerDown={(event) => start(event, region.slug)}
            onKeyDown={(event) => {
              if (!gesture.current) setFocused(region.slug);
              if (
                gesture.current ||
                !['ArrowLeft', 'ArrowRight'].includes(event.key)
              )
                return;
              event.preventDefault();
              const to = index + (event.key === 'ArrowLeft' ? -1 : 1);
              const next = move(draft, index, to);
              if (next === draft) return;
              setDraft(next);
              setAnnouncement(`${region.name}, ${to + 1}/${draft.length}`);
              const card = event.currentTarget;
              requestAnimationFrame(() => {
                card.focus({ preventScroll: true });
                card.scrollIntoView({ block: 'nearest', inline: 'nearest' });
              });
            }}
          >
            <WorldArt sprite="palace" size={52} />
            <KingdomOrderName
              name={region.name}
              active={
                !dragging &&
                !tapped &&
                (nameMode === 'tooltip'
                  ? (hovered ?? focused) === region.slug
                  : hovered === region.slug || focused === region.slug)
              }
              mode={nameMode}
              tapped={!dragging && tapped === region.slug}
              tooltipHost={tooltipHost}
            />
          </button>
        ))}
      </div>
      <div
        ref={setTooltipHost}
        className="kingdom-name-tooltip-host"
        aria-hidden="true"
      />
      {draggedRegion && (
        <div className="kingdom-order-drag-layer" aria-hidden="true">
          <div
            className="kingdom-theme kingdom-order-card kingdom-order-drag-card"
            style={kingdomTheme(draggedRegion.slug)}
            ref={(card) => {
              dragCard.current = card;
              const active = gesture.current;
              if (!card || !active) return;
              card.style.width = `${active.cardBox.width}px`;
              card.style.height = `${active.cardBox.height}px`;
              positionDragCard(card, active);
            }}
          >
            <WorldArt sprite="palace" size={52} />
            <KingdomOrderName
              name={draggedRegion.name}
              active={false}
              mode="hidden"
              tapped={false}
              tooltipHost={null}
            />
          </div>
        </div>
      )}
      <span className="sr-only" role="status">
        {announcement}
      </span>
      <div className="kingdom-order-actions">
        <button
          className="primary"
          type="button"
          disabled={!changed || Boolean(dragging)}
          onClick={() => apply(draft.map(({ slug }) => slug))}
        >
          저장
        </button>
      </div>
    </>
  );
}
