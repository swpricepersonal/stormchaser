import { Cartesian2, Cartesian3, Ellipsoid, Math as CMath, type Viewer } from 'cesium';
import { create } from 'zustand';
import { deviceInfo } from '../perf/tier';
import { useTour } from '../tour/tourStore';

/**
 * Keeps north at the top of the screen. On touch screens every pinch twists a little, which
 * turns the map and leaves it askew, so the lock is on there by default; the compass button
 * switches it off and on. With a mouse, turning takes a deliberate drag: the lock starts off.
 */
interface NorthState {
  locked: boolean;
  /** Map heading in whole degrees, for the compass needle. */
  heading: number;
  setLocked(locked: boolean): void;
}

export const useNorth = create<NorthState>((set) => ({
  locked: deviceInfo().coarse,
  heading: 0,
  setLocked: (locked) => set({ locked }),
}));

/** "Up" on the screen is meaningless this close to a pole. */
const MAX_LAT = CMath.toRadians(85);
/** Time constant for easing back to north when the lock comes on or a tour ends. */
const EASE_MS = 110;
const DONE = CMath.toRadians(0.2);

/**
 * How far the view is turned from north-up (radians, clockwise) at a ground point, from the
 * camera's right-hand direction. Unlike the forward direction, that also works looking straight
 * down. Undefined near the poles.
 */
export function headingAt(ground: Cartesian3, right: Cartesian3): number | undefined {
  const up = Cartesian3.normalize(ground, new Cartesian3());
  if (Math.abs(Math.asin(up.z)) > MAX_LAT) return undefined;
  const east = Cartesian3.normalize(
    Cartesian3.cross(Cartesian3.UNIT_Z, up, new Cartesian3()),
    new Cartesian3(),
  );
  const north = Cartesian3.cross(up, east, new Cartesian3());
  return Math.atan2(-Cartesian3.dot(right, north), Cartesian3.dot(right, east));
}

export function attachNorthLock(viewer: Viewer): () => void {
  const { camera, scene } = viewer;
  const mid = new Cartesian2();
  const ground = new Cartesian3();
  const axis = new Cartesian3();
  let easing = false;
  let last = performance.now();

  // Runs after Cesium has applied the gesture and before it draws, so a twist is never seen.
  const onUpdate = () => {
    const now = performance.now();
    const dt = now - last;
    last = now;
    if (useTour.getState().active) return; // the tour orbits its storms
    // Turn around the spot in the middle of the screen, so it stays put.
    mid.x = scene.canvas.clientWidth / 2;
    mid.y = scene.canvas.clientHeight / 2;
    const at = camera.pickEllipsoid(mid, Ellipsoid.WGS84, ground) ?? camera.positionWC;
    let heading = headingAt(at, camera.rightWC);
    if (heading === undefined) return;
    if (useNorth.getState().locked) {
      if (Math.abs(heading) < DONE) easing = false;
      const turn = easing ? heading * (1 - Math.exp(-dt / EASE_MS)) : heading;
      if (Math.abs(turn) > 1e-6) camera.rotate(Cartesian3.normalize(at, axis), -turn);
      heading -= turn;
    }
    const deg = Math.round(CMath.toDegrees(heading)) || 0;
    if (deg !== useNorth.getState().heading) useNorth.setState({ heading: deg });
  };
  const offUpdate = scene.preUpdate.addEventListener(onUpdate);

  const startEasing = () => {
    easing = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    scene.requestRender();
  };
  const applyLock = (locked: boolean) => {
    // Also stops a drag from carrying the view over a pole, where it would come out upside down.
    camera.constrainedAxis = locked ? Cartesian3.UNIT_Z : undefined!;
    if (locked) startEasing();
  };
  applyLock(useNorth.getState().locked);
  const unsubLock = useNorth.subscribe((s, p) => s.locked !== p.locked && applyLock(s.locked));
  const unsubTour = useTour.subscribe((s, p) => {
    if (p.active && !s.active) startEasing();
  });

  return () => {
    offUpdate();
    unsubLock();
    unsubTour();
  };
}
