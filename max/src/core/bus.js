/* App-wide events. See ARCHITECTURE.md for the list. */
const listeners = new Map();
/** Listens to an event. Returns a function that stops listening. */
export function on(name, fn) {
  if (!listeners.has(name)) listeners.set(name, new Set());
  listeners.get(name).add(fn);
  return () => listeners.get(name).delete(fn);
}
export function emit(name, data) {
  for (const fn of listeners.get(name) ?? []) {
    try { fn(data); } catch (error) { console.error(`Listener for "${name}" failed:`, error); }
  }
}
