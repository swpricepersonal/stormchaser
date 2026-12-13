export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * The part of the view not covered by panels hugging its edges. Each panel trims the side it
 * sits against (a left rail trims the left, a bottom sheet the bottom); panels that cover the
 * middle of the view or almost all of it are ignored.
 */
export function freeArea(view: Box, panels: Box[]): Box {
  // Repeat so a panel stacked on another (the phone time bar above the sheet) hugs the new edge.
  let free = { ...view };
  for (let pass = 0; pass < 3; pass++) {
    const next = trim(free, panels);
    const same =
      next.left === free.left &&
      next.top === free.top &&
      next.right === free.right &&
      next.bottom === free.bottom;
    free = next;
    if (same) break;
  }
  return free;
}

function trim(view: Box, all: Box[]): Box {
  const free = { ...view };
  // Only the part of each panel inside the view matters (a phone sheet runs off the bottom).
  const panels = all.map((p) => ({
    left: Math.max(p.left, view.left),
    top: Math.max(p.top, view.top),
    right: Math.min(p.right, view.right),
    bottom: Math.min(p.bottom, view.bottom),
  }));
  const w = view.right - view.left;
  const h = view.bottom - view.top;
  for (const p of panels) {
    const pw = p.right - p.left;
    const ph = p.bottom - p.top;
    if (pw <= 0 || ph <= 0) continue;
    // Gap between the panel and each edge of the view; the smallest one is the edge it hugs.
    const gaps = [
      { side: 'left', gap: p.left - view.left, ok: pw < w * 0.6 },
      { side: 'right', gap: view.right - p.right, ok: pw < w * 0.6 },
      { side: 'top', gap: p.top - view.top, ok: ph < h * 0.6 },
      { side: 'bottom', gap: view.bottom - p.bottom, ok: ph < h * 0.75 },
    ].filter((g) => g.ok && g.gap < 40);
    // A wide strip (top bar, time bar) hugs the top or bottom, though it touches the sides too.
    const vertical = (g: (typeof gaps)[number]) => g.side === 'top' || g.side === 'bottom';
    const fit = pw > ph ? gaps.filter(vertical) : gaps.filter((g) => !vertical(g));
    const best = (fit.length ? fit : gaps).sort((a, b) => a.gap - b.gap)[0];
    if (!best) continue;
    if (best.side === 'left') free.left = Math.max(free.left, p.right);
    if (best.side === 'right') free.right = Math.min(free.right, p.left);
    if (best.side === 'top') free.top = Math.max(free.top, p.bottom);
    if (best.side === 'bottom') free.bottom = Math.min(free.bottom, p.top);
  }
  // Never shrink to nothing: fall back to the whole view.
  return free.right - free.left > 80 && free.bottom - free.top > 80 ? free : { ...view };
}

/** The globe area left visible by the app's open panels, in canvas pixels. */
export function visibleGlobeArea(canvas: HTMLCanvasElement): Box {
  const c = canvas.getBoundingClientRect();
  const panels = [...document.querySelectorAll<HTMLElement>('.panel')]
    .filter((el) => el.offsetParent !== null)
    .map((el) => el.getBoundingClientRect())
    .map((r) => ({
      left: r.left - c.left,
      top: r.top - c.top,
      right: r.right - c.left,
      bottom: r.bottom - c.top,
    }));
  return freeArea({ left: 0, top: 0, right: c.width, bottom: c.height }, panels);
}
