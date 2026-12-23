// Paused one-second work loops share two poses. Updating their delay only
// at the half-second boundary avoids continuous compositor work.
const motionPoseInterval = 500;
const workLoops = new Set([
  'attack',
  'review-nod',
  'read-scroll',
  'forge-test',
  'forge-hammer',
]);

function hasVisibleLoop(scope: HTMLElement) {
  return scope.getAnimations({ subtree: true }).some((animation) => {
    const effect = animation.effect;
    return (
      animation instanceof CSSAnimation &&
      workLoops.has(animation.animationName) &&
      animation.playState === 'paused' &&
      effect instanceof KeyframeEffect &&
      effect.getTiming().iterations === Infinity &&
      effect.target instanceof Element &&
      getComputedStyle(effect.target).visibility === 'visible'
    );
  });
}

function startPoseClock() {
  let scopes = new Set<HTMLElement>();
  const active = new Set<HTMLElement>();
  let pose = '0ms';
  let timer: number | undefined;

  const remove = (scope: HTMLElement) => {
    if (active.delete(scope)) scope.style.removeProperty('--motion-pose');
  };
  const advance = () => {
    pose = pose === '0ms' ? `-${motionPoseInterval}ms` : '0ms';
    for (const scope of active) scope.style.setProperty('--motion-pose', pose);
  };

  return {
    has: (scope: HTMLElement) => active.has(scope),
    sync(next: Set<HTMLElement>, dirty?: Set<HTMLElement>) {
      // Only changes to eligibility or contents require an animation query.
      for (const scope of active) if (!next.has(scope)) remove(scope);
      for (const scope of next) {
        if (scopes.has(scope) && !dirty?.has(scope)) continue;
        if (!hasVisibleLoop(scope)) remove(scope);
        else if (!active.has(scope)) {
          active.add(scope);
          scope.style.setProperty('--motion-pose', pose);
        }
      }
      scopes = next;
      if (!active.size) {
        window.clearInterval(timer);
        timer = undefined;
      } else if (timer === undefined) {
        timer = window.setInterval(advance, motionPoseInterval);
      }
    },
  };
}

export function observeKingdomMotion(kingdoms: HTMLElement, app: HTMLElement) {
  const poseClock = startPoseClock();
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const observed = new Set<Element>();
  const visible = 'data-kingdom-visible';

  function syncScopes(dirty?: Set<HTMLElement>) {
    const next = new Set<HTMLElement>();
    if (document.visibilityState === 'visible' && !reduced?.matches) {
      for (const target of observed) {
        if (target instanceof HTMLElement && target.hasAttribute(visible))
          next.add(target);
      }
      // Dialogs are siblings of the world and share its phase, not its scope.
      for (const child of app.children) {
        if (child instanceof HTMLDialogElement && child.open) next.add(child);
      }
    }
    poseClock.sync(next, dirty);
  }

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
          syncScopes();
        });

  function stopObserving() {
    intersection?.takeRecords();
    intersection?.disconnect();
    for (const target of observed) target.removeAttribute(visible);
    observed.clear();
  }

  function syncMembership() {
    if (document.visibilityState !== 'visible') {
      stopObserving();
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

  function scopeOf(target: EventTarget | null) {
    if (!(target instanceof Element)) return;
    const scope = target.closest<HTMLElement>('.kingdom-region, dialog');
    if (scope instanceof HTMLDialogElement)
      return scope.parentElement === app && scope.open ? scope : undefined;
    if (scope?.hasAttribute(visible) && observed.has(scope)) return scope;
  }

  function onAnimation(event: AnimationEvent) {
    if (!workLoops.has(event.animationName)) return;
    const scope = scopeOf(event.target);
    if (!scope || poseClock.has(scope) === (event.type === 'animationstart'))
      return;
    syncScopes(new Set([scope]));
  }

  // A detached actor may never bubble animationcancel. Recheck its former
  // scope on removal, without rebuilding the kingdom intersection observer.
  const changes = new MutationObserver((records) => {
    const dirty = new Set<HTMLElement>();
    let membershipChanged = false;
    let dialogsChanged = false;
    for (const { target, attributeName } of records) {
      if (target === kingdoms) membershipChanged = true;
      if (
        target === app ||
        (attributeName === 'open' && target.parentElement === app)
      )
        dialogsChanged = true;
      const scope = scopeOf(target);
      if (scope) dirty.add(scope);
    }
    if (membershipChanged) syncMembership();
    if (membershipChanged || dialogsChanged || dirty.size) syncScopes(dirty);
  });
  changes.observe(app, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'data-stage', 'hidden', 'open'],
  });

  const syncVisibility = () => {
    syncMembership();
    syncScopes();
  };
  const syncReducedMotion = () => syncScopes();
  document.addEventListener('visibilitychange', syncVisibility);
  reduced?.addEventListener('change', syncReducedMotion);
  app.addEventListener('animationstart', onAnimation);
  app.addEventListener('animationcancel', onAnimation);
  syncVisibility();
  return () => {
    document.removeEventListener('visibilitychange', syncVisibility);
    reduced?.removeEventListener('change', syncReducedMotion);
    app.removeEventListener('animationstart', onAnimation);
    app.removeEventListener('animationcancel', onAnimation);
    changes.disconnect();
    stopObserving();
    poseClock.sync(new Set());
  };
}
