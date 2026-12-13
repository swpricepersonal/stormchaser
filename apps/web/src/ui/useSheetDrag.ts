import { useRef, type PointerEvent as RPointerEvent } from 'react';
import { isNarrow, useUi } from './uiStore';

/** Visible part of the closed sheet (its header), px. */
const PEEK_PX = 52;
/** Share of the sheet hidden below the screen when half open. */
const HALF = 0.45;
/** A release faster than this (px/ms) snaps onward in its direction instead of to the nearest stop. */
const FLICK = 0.5;

/**
 * Drag the phone bottom sheet by its header: follows the finger, then snaps to peek / half / full
 * (nearest, or the next one onward after a flick). A plain tap is left to the header's click.
 */
export function useSheetDrag() {
  const drag = useRef<{
    el: HTMLElement;
    y0: number;
    t0: number;
    offset0: number;
    height: number;
    moved: boolean;
    lastY: number;
    lastT: number;
    v: number;
  } | null>(null);
  const suppressClick = useRef(false);

  const offsetFor = (state: 'peek' | 'half' | 'full', h: number) =>
    state === 'full' ? 0 : state === 'half' ? h * HALF : h - PEEK_PX;

  const onPointerDown = (e: RPointerEvent<HTMLElement>) => {
    if (!isNarrow() || e.button !== 0) return;
    const el = e.currentTarget.closest('.drawer') as HTMLElement | null;
    if (!el) return;
    const ui = useUi.getState();
    const state = ui.sheetFull ? 'full' : ui.drawerOpen ? 'half' : 'peek';
    const height = el.getBoundingClientRect().height;
    drag.current = {
      el,
      y0: e.clientY,
      t0: e.timeStamp,
      offset0: offsetFor(state, height),
      height,
      moved: false,
      lastY: e.clientY,
      lastT: e.timeStamp,
      v: 0,
    };
    suppressClick.current = false;
    // Capture now: a fast finger can leave the header before the first move event.
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: RPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    const dy = e.clientY - d.y0;
    if (!d.moved && Math.abs(dy) < 6) return;
    if (!d.moved) {
      d.moved = true;
      d.el.classList.add('dragging');
    }
    const dt = Math.max(1, e.timeStamp - d.lastT);
    d.v = 0.7 * d.v + (0.3 * (e.clientY - d.lastY)) / dt;
    d.lastY = e.clientY;
    d.lastT = e.timeStamp;
    const y = Math.min(d.height - PEEK_PX, Math.max(0, d.offset0 + dy));
    d.el.style.transform = `translateY(${y}px)`;
  };

  const onPointerUp = (e: RPointerEvent<HTMLElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d?.moved) return;
    suppressClick.current = true;
    d.el.classList.remove('dragging');
    d.el.style.transform = '';
    const y = Math.min(d.height - PEEK_PX, Math.max(0, d.offset0 + e.clientY - d.y0));
    const stops: ['full' | 'half' | 'peek', number][] = [
      ['full', 0],
      ['half', d.height * HALF],
      ['peek', d.height - PEEK_PX],
    ];
    let i = stops.reduce(
      (best, s, k) => (Math.abs(s[1] - y) < Math.abs(stops[best]![1] - y) ? k : best),
      0,
    );
    if (Math.abs(d.v) > FLICK) {
      // Flick: the next stop past where the finger let go, in the flick's direction.
      i =
        d.v > 0
          ? stops.findIndex((st) => st[1] >= y - 1)
          : stops.length - 1 - [...stops].reverse().findIndex((st) => st[1] <= y + 1);
    }
    useUi.getState().setSheet(stops[i]![0]);
  };

  /** Swallow the click that ends a drag, so it doesn't also toggle the sheet. */
  const onClickCapture = (e: React.MouseEvent) => {
    if (suppressClick.current) {
      suppressClick.current = false;
      e.stopPropagation();
      e.preventDefault();
    }
  };

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel: onPointerUp,
    onClickCapture,
  };
}
