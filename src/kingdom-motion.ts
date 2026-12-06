// Decorative loops are paused CSS animations. Advancing their delay a few
// times per second redraws only at each pose instead of on every display
// frame, which keeps the browser's shared compositor mostly idle.
const motionPoseInterval = 500;

// A loop moves only while its kingdom is visible. Dialog artwork has no
// kingdom ancestor and follows the same clock.
function hasVisibleLoop() {
  return document.getAnimations().some((animation) => {
    const effect = animation.effect;
    if (
      animation.playState !== 'paused' ||
      !(effect instanceof KeyframeEffect) ||
      effect.getTiming().iterations !== Infinity
    )
      return false;
    return !effect.target?.closest(
      '.kingdom-region:not([data-kingdom-visible])',
    );
  });
}

function startPoseClock() {
  const root = document.documentElement;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let step = 0;
  let timer: number | undefined;
  const rest = () => {
    window.clearInterval(timer);
    timer = undefined;
  };
  const advance = () => {
    // Rest on a static map instead of restyling the document for nothing.
    // New loops (animationstart) or newly visible kingdoms wake the clock.
    if (!hasVisibleLoop()) {
      rest();
      return;
    }
    step++;
    root.style.setProperty('--motion-pose', `${-step * motionPoseInterval}ms`);
  };
  const wake = () => {
    const run = document.visibilityState === 'visible' && !reduced?.matches;
    if (!run) rest();
    else if (timer === undefined)
      timer = window.setInterval(advance, motionPoseInterval);
  };
  reduced?.addEventListener('change', wake);
  document.addEventListener('visibilitychange', wake);
  document.addEventListener('animationstart', wake, true);
  wake();
  return {
    wake,
    stop() {
      reduced?.removeEventListener('change', wake);
      document.removeEventListener('visibilitychange', wake);
      document.removeEventListener('animationstart', wake, true);
      rest();
      root.style.removeProperty('--motion-pose');
    },
  };
}

export function observeKingdomMotion(kingdoms: HTMLElement) {
  const poseClock = startPoseClock();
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
          poseClock.wake();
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
    poseClock.stop();
  };
}
