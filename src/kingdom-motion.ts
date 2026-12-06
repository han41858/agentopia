export function observeKingdomMotion(kingdoms: HTMLElement) {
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
  };
}
