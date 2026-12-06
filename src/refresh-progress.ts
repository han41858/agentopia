// The refresh countdown is a paused CSS animation. Moving it in a few steps
// avoids producing a compositor frame on every display refresh.
export const refreshProgressSteps = 10;

export function stepRefreshProgress(duration: number) {
  const root = document.documentElement;
  const interval = duration / refreshProgressSteps;
  let step = 0;
  root.style.setProperty('--refresh-delay', '0ms');
  const timer = window.setInterval(() => {
    step++;
    root.style.setProperty('--refresh-delay', `${-step * interval}ms`);
    if (step >= refreshProgressSteps) window.clearInterval(timer);
  }, interval);
  return () => {
    window.clearInterval(timer);
    root.style.removeProperty('--refresh-delay');
  };
}
