const seasons = ['winter', 'spring', 'summer', 'autumn'] as const;

export function applyMeadowSeason() {
  const root = document.documentElement;
  // Shift the zero-based local month so that December starts winter.
  const month = (new Date().getMonth() + 1) % 12;
  const season = seasons[Math.floor(month / 3)];
  if (root.dataset.meadowSeason !== season) root.dataset.meadowSeason = season;
}

export function observeMeadowSeason() {
  function updateWhenVisible() {
    if (document.visibilityState === 'visible') applyMeadowSeason();
  }

  applyMeadowSeason();
  document.addEventListener('visibilitychange', updateWhenVisible);
  window.addEventListener('pageshow', updateWhenVisible);
  window.addEventListener('focus', updateWhenVisible);
  return () => {
    document.removeEventListener('visibilitychange', updateWhenVisible);
    window.removeEventListener('pageshow', updateWhenVisible);
    window.removeEventListener('focus', updateWhenVisible);
  };
}
