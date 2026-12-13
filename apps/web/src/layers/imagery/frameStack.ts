import { ImageryLayer, type ImageryProvider, type Rectangle } from 'cesium';
import type { LayerContext } from '../types';
import { addImagery, removeImagery } from './stack';

/**
 * Animated imagery from fixed-time frames: one ImageryLayer per frame.
 *
 * - The frames just ahead of the shown one are kept loading at alpha 0 (Cesium loads tiles for
 *   shown layers but skips drawing alpha-0 ones), so a new frame is usually ready when the clock
 *   reaches it.
 * - A new frame fades in over the previous one (FADE_MS of wall time). Frames are never shown
 *   before their own time: the fade starts when the clock reaches the new frame.
 * - While playing, a frame whose tiles are still loading is not switched to: the previous one
 *   stays up (the loop briefly lags the clock) rather than flashing blank tiles.
 */
export const FADE_MS = 400;
/** While playing, wait at most this long (wall time) for a frame's tiles before showing it anyway. */
const MAX_WAIT_MS = 1500;

interface Frame {
  t: number;
  layer: ImageryLayer;
  /** Tile requests started / still open, to tell when the frame is ready. */
  started: number;
  pending: number;
  createdAt: number;
}

const prefersReducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export class FrameStack {
  private frames = new Map<number, Frame>();
  private current?: Frame;
  private fading: { from?: Frame; to: Frame; start: number } | null = null;
  private raf = 0;
  private visible = true;
  private opacity = 1;

  constructor(
    private ctx: LayerContext,
    private z: number,
    private providerFor: (t: number) => ImageryProvider,
    private cutout?: Rectangle,
  ) {}

  /** Frame time currently drawn (may lag `want` while playing and the next frame loads). */
  get shown(): number | undefined {
    return this.current?.t;
  }

  /**
   * Show frame `want` (undefined: nothing), keeping `ahead` frames loading.
   * `playing`: wait for a frame's tiles before switching to it.
   */
  set(want: number | undefined, ahead: number[], playing: boolean) {
    if (want === undefined) {
      this.dropAll();
      return;
    }
    if (this.current?.t !== want) {
      const next = this.frames.get(want) ?? this.make(want);
      const ready =
        next.started > 0 && next.pending === 0
          ? true
          : performance.now() - next.createdAt > MAX_WAIT_MS;
      if (!playing || !this.current || ready || want < this.current.t) this.switchTo(next);
    }
    // Keep only the current frame, the one fading out, and the look-ahead set.
    const keep = new Set<number>([...ahead, want]);
    if (this.current) keep.add(this.current.t);
    if (this.fading?.from) keep.add(this.fading.from.t);
    for (const [t, f] of this.frames) if (!keep.has(t)) this.remove(f);
    for (const t of ahead) if (!this.frames.has(t)) this.make(t);
    this.applyAlpha();
  }

  setVisible(v: boolean) {
    this.visible = v;
    for (const f of this.frames.values()) f.layer.show = v;
    this.ctx.requestRender();
  }

  setOpacity(o: number) {
    this.opacity = o;
    this.applyAlpha();
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.dropAll();
  }

  private make(t: number): Frame {
    const provider = this.providerFor(t);
    const frame: Frame = {
      t,
      layer: undefined!,
      started: 0,
      pending: 0,
      createdAt: performance.now(),
    };
    // Count tile requests to know when the frame has loaded what the view needs.
    const request = provider.requestImage.bind(provider);
    provider.requestImage = ((...args: Parameters<typeof request>) => {
      const p = request(...args);
      if (p) {
        frame.started++;
        frame.pending++;
        Promise.resolve(p)
          .catch(() => undefined)
          .finally(() => {
            frame.pending--;
            // A frame waiting to be shown may be ready now.
            this.ctx.requestRender();
          });
      }
      return p;
    }) as typeof provider.requestImage;
    frame.layer = addImagery(
      this.ctx.viewer,
      new ImageryLayer(provider, { alpha: 0, cutoutRectangle: this.cutout }),
      this.z,
    );
    frame.layer.show = this.visible;
    this.frames.set(t, frame);
    return frame;
  }

  private remove(f: Frame) {
    removeImagery(this.ctx.viewer, f.layer);
    this.frames.delete(f.t);
    if (this.current === f) this.current = undefined;
  }

  private dropAll() {
    cancelAnimationFrame(this.raf);
    this.fading = null;
    for (const f of [...this.frames.values()]) this.remove(f);
    this.ctx.requestRender();
  }

  private switchTo(next: Frame) {
    const from = this.current;
    this.current = next;
    // Draw the incoming frame above the outgoing one.
    if (from) {
      const col = this.ctx.viewer.imageryLayers;
      const i = col.indexOf(next.layer);
      const j = col.indexOf(from.layer);
      if (i >= 0 && j >= 0 && i < j) for (let k = i; k < j; k++) col.raise(next.layer);
    }
    if (this.fading?.from && this.fading.from !== from) this.remove(this.fading.from);
    if (!from || !this.visible || prefersReducedMotion()) {
      this.fading = null;
      if (from) this.remove(from);
      return;
    }
    this.fading = { from, to: next, start: performance.now() };
    cancelAnimationFrame(this.raf);
    const step = () => {
      const f = this.fading;
      if (!f) return;
      if (performance.now() - f.start >= FADE_MS) {
        this.fading = null;
        if (f.from && f.from !== this.current) this.remove(f.from);
      } else this.raf = requestAnimationFrame(step);
      this.applyAlpha();
    };
    this.raf = requestAnimationFrame(step);
  }

  private applyAlpha() {
    const f = this.fading;
    const k = f ? Math.min(1, (performance.now() - f.start) / FADE_MS) : 1;
    for (const fr of this.frames.values()) {
      let a = 0;
      if (fr === this.current) a = f && f.to === fr ? this.opacity * k : this.opacity;
      else if (f && fr === f.from) a = this.opacity; // stays solid underneath while the new one fades in
      fr.layer.alpha = a;
    }
    this.ctx.requestRender();
  }
}
