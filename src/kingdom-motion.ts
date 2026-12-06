// Decorative loops are paused CSS animations. Advancing their delay a few
// times per second redraws only at each pose instead of on every display
// frame, which keeps the browser's shared compositor mostly idle.
const motionPoseInterval = 500;

function startPoseClock() {
  const root = document.documentElement;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let step = 0;
  let timer: number | undefined;
  const advance = () => {
    step++;
    root.style.setProperty('--motion-pose', `${-step * motionPoseInterval}ms`);
  };
  const sync = () => {
    const run = document.visibilityState === 'visible' && !reduced?.matches;
    if (run && timer === undefined)
      timer = window.setInterval(advance, motionPoseInterval);
    if (!run && timer !== undefined) {
      window.clearInterval(timer);
      timer = undefined;
    }
  };
  reduced?.addEventListener('change', sync);
  document.addEventListener('visibilitychange', sync);
  sync();
  return () => {
    reduced?.removeEventListener('change', sync);
    document.removeEventListener('visibilitychange', sync);
    window.clearInterval(timer);
    root.style.removeProperty('--motion-pose');
  };
}

export function observeKingdomMotion(kingdoms: HTMLElement) {
  const stopPoseClock = startPoseClock();
  const observed = new Set<Element>();
  const visible = 'data-kingdom-visible';
  // The implicit root includes the viewport and clips through intervening
  // scroll containers. An explicit map root could itself be off screen.
  const intersection =
    typeof IntersectionObserver === 'undefined'
      ? undefined
      : new IntersectionObserver((entries) => {
          if (document.visibilityState !== 'visible') return;
          for (const { target, isIntersecting } of entries) {
            if (observed.has(target))
              target.toggleAttribute(visible, isIntersecting);
          }
        });

  function stop() {
    intersection?.takeRecords();
    intersection?.disconnect();
    for (const target of observed) target.removeAttribute(visible);
    observed.clear();
  }

  function sync() {
    if (document.visibilityState !== 'visible') {
      stop();
      return;
    }
    const current = new Set(Array.from(kingdoms.children));
    for (const target of observed) {
      if (current.has(target)) continue;
      intersection?.unobserve(target);
      target.removeAttribute(visible);
      observed.delete(target);
    }
    for (const target of current) {
      if (observed.has(target)) continue;
      observed.add(target);
      if (intersection) intersection.observe(target);
      else target.setAttribute(visible, '');
    }
  }

  // Reconcile only direct children. Report updates within a kingdom should
  // neither replace its observation nor restart its decorative timeline.
  const membership = new MutationObserver(sync);
  membership.observe(kingdoms, { childList: true });
  document.addEventListener('visibilitychange', sync);
  sync();
  return () => {
    document.removeEventListener('visibilitychange', sync);
    membership.disconnect();
    stop();
    stopPoseClock();
  };
}
