import { useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { flushSync } from 'react-dom';
import { move } from './kingdom-order.ts';

const holdTime = 240;
const touchSlop = 8;

type Gesture = {
  id: number;
  scope: object;
  row: HTMLLIElement;
  content: HTMLElement;
  handle: HTMLButtonElement;
  scroller: HTMLElement;
  mode: 'pending' | 'scroll' | 'drag';
  before: string[];
  index: number;
  startX: number;
  startY: number;
  y: number;
  started: number;
  scrollStart: number;
  grabOffset: number;
  lastCenter: number;
  moved: boolean;
};

function listTop(list: HTMLElement) {
  return list.getBoundingClientRect().top + list.clientTop;
}

function slotCenter(row: HTMLLIElement) {
  return row.offsetTop + row.offsetHeight / 2;
}

function positionRow(list: HTMLElement, active: Gesture) {
  const center = active.y + active.grabOffset - listTop(list);
  const { row, content } = active;
  const height = row.offsetHeight;
  const top = Math.max(
    0,
    Math.min(list.clientHeight - height, center - height / 2),
  );
  const offset = top - row.offsetTop;
  // The list item stays in flow as the current insertion slot.
  content.style.translate = `0 ${offset}px`;
  row.toggleAttribute('data-insertion-slot', Math.abs(offset) >= 1);
  return center;
}

function scrollAtEdge(list: HTMLElement, { scroller, y }: Gesture) {
  const { top, bottom, height } = scroller.getBoundingClientRect();
  const bounds = list.getBoundingClientRect();
  const edge = Math.min(36, height / 4);
  if (y < top + edge && bounds.top < top) {
    const speed = Math.min(edge, top + edge - y) / 4;
    scroller.scrollTop -= Math.min(speed, top - bounds.top);
  } else if (y > bottom - edge && bounds.bottom > bottom) {
    const speed = Math.min(edge, y - bottom + edge) / 4;
    scroller.scrollTop += Math.min(speed, bounds.bottom - bottom);
  }
}

export function useRepositoryOrder(
  items: string[],
  scope: object,
  disabled: boolean,
  reorder: (items: string[]) => void,
) {
  const list = useRef<HTMLUListElement>(null);
  const gesture = useRef<Gesture>(null);
  const frame = useRef(0);
  const focus = useRef<{ handle: HTMLButtonElement; scroll: boolean }>(null);
  const [active, setActive] = useState(false);
  const [dragging, setDragging] = useState<string>();
  const [announcement, setAnnouncement] = useState('');

  function clear(current: Gesture) {
    gesture.current = null;
    cancelAnimationFrame(frame.current);
    current.content.style.removeProperty('translate');
    current.row.removeAttribute('data-insertion-slot');
    if (list.current?.hasPointerCapture(current.id))
      list.current.releasePointerCapture(current.id);
    setActive(false);
    setDragging(undefined);
  }

  useLayoutEffect(() => () => cancelAnimationFrame(frame.current), []);
  useLayoutEffect(() => {
    const current = gesture.current;
    if (current && current.scope !== scope) clear(current);
    else if (current?.mode === 'drag' && list.current)
      positionRow(list.current, current);

    const target = focus.current;
    if (!target) return;
    focus.current = null;
    target.handle.focus({ preventScroll: true });
    if (target.scroll)
      target.handle.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  });

  function announce(slug: string, index: number, length: number) {
    setAnnouncement(`${slug}, ${length}개 중 ${index + 1}번째`);
  }

  function track(current: Gesture, host: HTMLUListElement) {
    const center = positionRow(host, current);
    const direction = Math.sign(center - current.lastCenter);
    current.lastCenter = center;
    if (!direction) return;

    // Measure untransformed row slots. Commit each crossing before measuring
    // again so fast moves and direction changes use the current slots.
    const rows = Array.from(host.querySelectorAll('li[data-repository]'));
    const from = rows.indexOf(current.row);
    if (from < 0) return;
    let to = from;
    for (
      let next = from + direction;
      next >= 0 && next < rows.length;
      next += direction
    ) {
      const row = rows[next];
      if (!(row instanceof HTMLLIElement)) break;
      if (direction * (center - slotCenter(row)) <= 0) break;
      to = next;
    }
    if (from === to) return;
    current.index = to;
    if (document.activeElement === current.handle)
      focus.current = { handle: current.handle, scroll: false };
    const slugs = rows.map((row) => row.getAttribute('data-repository')!);
    flushSync(() => reorder(move(slugs, from, to)));
  }

  function tick(now: number) {
    const current = gesture.current;
    const host = list.current;
    if (!current || !host) return;
    if (current.mode === 'pending' && now - current.started >= holdTime) {
      current.mode = 'drag';
      setDragging(current.before[current.index]);
    }
    if (current.mode === 'drag' && current.moved) {
      scrollAtEdge(host, current);
      track(current, host);
    }
    if (gesture.current === current)
      frame.current = requestAnimationFrame(tick);
  }

  function start(event: PointerEvent<HTMLButtonElement>, index: number) {
    const host = list.current;
    const handle = event.currentTarget;
    const row = handle.closest('li');
    const content = handle.closest<HTMLElement>('.repository-edit-row');
    if (
      !host ||
      !row ||
      !content ||
      disabled ||
      items.length < 2 ||
      gesture.current ||
      !event.isPrimary ||
      event.button !== 0
    )
      return;
    const scroller = host.closest('.repository-dialog[data-body-scroll]')
      ? host.closest<HTMLElement>('.dialog-body')
      : host.closest<HTMLElement>('.repository-results');
    if (!scroller) return;

    const touch = event.pointerType === 'touch';
    event.preventDefault();
    if (!touch) handle.focus({ preventScroll: true });
    const center = slotCenter(row);
    gesture.current = {
      id: event.pointerId,
      scope,
      row,
      content,
      handle,
      scroller,
      mode: touch ? 'pending' : 'drag',
      before: items,
      index,
      startX: event.clientX,
      startY: event.clientY,
      y: event.clientY,
      started: performance.now(),
      scrollStart: scroller.scrollTop,
      grabOffset: listTop(host) + center - event.clientY,
      lastCenter: center,
      moved: false,
    };
    host.setPointerCapture(event.pointerId);
    setActive(true);
    setAnnouncement('');
    if (!touch) setDragging(items[index]);
    frame.current = requestAnimationFrame(tick);
  }

  function update(event: PointerEvent<HTMLUListElement>) {
    const current = gesture.current;
    if (!current || current.id !== event.pointerId) return;
    const delta = event.clientY - current.startY;
    if (
      current.mode === 'pending' &&
      Math.max(Math.abs(delta), Math.abs(event.clientX - current.startX)) >=
        touchSlop
    )
      current.mode = 'scroll';
    if (current.mode === 'scroll')
      current.scroller.scrollTop = current.scrollStart - delta;
    if (current.mode === 'drag' && current.y !== event.clientY)
      current.moved = true;
    current.y = event.clientY;
    if (current.mode === 'drag' && current.moved)
      track(current, event.currentTarget);
  }

  function end(event: PointerEvent<HTMLUListElement>, cancelled = false) {
    const current = gesture.current;
    if (!current || current.id !== event.pointerId) return;
    const slug = current.row.dataset.repository!;
    if (current.mode === 'drag') {
      if (cancelled) {
        if (document.activeElement === current.handle)
          focus.current = { handle: current.handle, scroll: false };
        reorder(current.before);
        setAnnouncement(`${slug} 순서 변경 취소`);
      } else {
        update(event);
        announce(slug, current.index, current.before.length);
      }
    }
    clear(current);
  }

  function keyboard(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (gesture.current || disabled) return;
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const to = index + (event.key === 'ArrowUp' ? -1 : 1);
    const next = move(items, index, to);
    if (next === items) return;
    focus.current = { handle: event.currentTarget, scroll: true };
    reorder(next);
    announce(items[index], to, items.length);
  }

  return {
    active,
    dragging,
    announcement,
    start,
    keyboard,
    listProps: {
      ref: list,
      onPointerMove: update,
      onPointerUp: (event: PointerEvent<HTMLUListElement>) => end(event),
      onPointerCancel: (event: PointerEvent<HTMLUListElement>) =>
        end(event, true),
      onLostPointerCapture: (event: PointerEvent<HTMLUListElement>) => {
        if (event.target === event.currentTarget) end(event, true);
      },
    },
  };
}
