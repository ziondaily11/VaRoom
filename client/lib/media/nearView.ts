// Heavy things (a card's video, a listing's map) load once they come near the
// screen. One observer for the whole page; each element is watched once.

const callbacks = new Map<Element, () => void>();
let observer: IntersectionObserver | null = null;

/** Runs `callback` once `element` is within 240px of the screen; returns a stop function. */
export function observeNearView(element: Element, callback: () => void): () => void {
  if (typeof IntersectionObserver === 'undefined') {
    callback();
    return () => {};
  }
  if (!observer) {
    observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const run = callbacks.get(entry.target);
        callbacks.delete(entry.target);
        observer?.unobserve(entry.target);
        run?.();
      });
    }, { rootMargin: '240px' });
  }
  callbacks.set(element, callback);
  observer.observe(element);
  return () => {
    callbacks.delete(element);
    observer?.unobserve(element);
  };
}
