export function move<T>(items: T[], from: number, to: number) {
  if (from < 0 || to < 0 || to >= items.length || from === to) return items;
  const next = [...items];
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
}
