import { useEffect } from 'react';

const REACH = 90; // px beyond the button's edge where the pull starts
const STRENGTH = 0.32; // share of the distance to the cursor the button moves
const MAX_PULL = 12; // px

// Buttons marked data-magnetic drift towards a nearby cursor and settle back
// when it leaves. One pointer listener serves them all; touch screens and
// reduced-motion settings get nothing.
export const useMagneticCtas = (): void => {
  useEffect(() => {
    if (!window.matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)').matches) return;
    let frame = 0;
    const pull = (x: number, y: number) => {
      frame = 0;
      document.querySelectorAll<HTMLElement>('[data-magnetic]').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (!r.width) return;
        const dx = x - (r.left + r.width / 2);
        const dy = y - (r.top + r.height / 2);
        const near = Math.abs(dx) < r.width / 2 + REACH && Math.abs(dy) < r.height / 2 + REACH;
        const cap = (v: number) => Math.max(-MAX_PULL, Math.min(MAX_PULL, v * STRENGTH));
        el.style.translate = near ? `${cap(dx)}px ${cap(dy)}px` : '';
      });
    };
    const onMove = (e: PointerEvent) => {
      if (!frame) frame = requestAnimationFrame(() => pull(e.clientX, e.clientY));
    };
    const reset = () => document.querySelectorAll<HTMLElement>('[data-magnetic]').forEach((el) => { el.style.translate = ''; });
    window.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', reset);
    return () => {
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', reset);
      if (frame) cancelAnimationFrame(frame);
      reset();
    };
  }, []);
};
