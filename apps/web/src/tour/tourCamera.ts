import {
  BoundingSphere,
  Cartesian3,
  EasingFunction,
  HeadingPitchRange,
  Math as CMath,
  Matrix4,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  type Viewer,
} from 'cesium';
import { useEvents } from '../storms/eventsStore';
import type { StormEvent } from '../storms/types';
import { useTour } from './tourStore';

const PITCH = CMath.toRadians(-38);
const FLIGHT_S = 3.5;
/** Slow orbit while dwelling on a storm, radians per second. */
const ORBIT_RATE = CMath.toRadians(2.2);
const MIN_RANGE_M = 160_000;
const MAX_RANGE_M = 1_400_000;

/** Camera distance that frames an event's box at the tour's tilt. */
export function viewRange(bbox: [number, number, number, number]): number {
  const [w, s, e, n] = bbox;
  const midLat = CMath.toRadians((s + n) / 2);
  const widthKm = (e - w) * 111 * Math.cos(midLat);
  const heightKm = (n - s) * 111;
  const span = Math.hypot(widthKm, heightKm) * 1000;
  return Math.min(MAX_RANGE_M, Math.max(MIN_RANGE_M, span * 1.5));
}

const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Drives the camera while a tour runs: a tilted fly-in to each stop, then a slow orbit around
 * it. Any drag, click or wheel on the globe ends the tour and hands the camera back.
 */
export function attachTourCamera(viewer: Viewer): () => void {
  const camera = viewer.camera;
  let orbit: { center: Cartesian3; heading: number; range: number; last: number } | null = null;

  const release = () => {
    orbit = null;
    camera.lookAtTransform(Matrix4.IDENTITY);
  };

  const flyTo = (ev: StormEvent) => {
    release();
    camera.cancelFlight();
    const [w, s, e, n] = ev.bbox;
    const center = Cartesian3.fromDegrees((w + e) / 2, (s + n) / 2);
    const range = viewRange(ev.bbox);
    // Look east-ish (north-east to south-east), varying per stop so flights differ.
    const heading = CMath.toRadians(20 + ((useTour.getState().index * 47) % 120));
    const calm = reducedMotion();
    camera.flyToBoundingSphere(new BoundingSphere(center, 1), {
      offset: new HeadingPitchRange(heading, PITCH, range),
      duration: calm ? 0 : FLIGHT_S,
      easingFunction: EasingFunction.QUADRATIC_IN_OUT,
      complete: () => {
        const t = useTour.getState();
        if (!t.active || calm) return;
        orbit = { center, heading, range, last: performance.now() };
      },
    });
  };

  const onTick = () => {
    if (!orbit) return;
    const now = performance.now();
    const dt = Math.min(0.1, (now - orbit.last) / 1000);
    orbit.last = now;
    if (useTour.getState().paused) return;
    orbit.heading += ORBIT_RATE * dt;
    camera.lookAt(orbit.center, new HeadingPitchRange(orbit.heading, PITCH, orbit.range));
  };
  const offTick = viewer.clock.onTick.addEventListener(onTick);

  const unsub = useTour.subscribe((t, prev) => {
    if (!t.active) {
      if (prev.active) {
        camera.cancelFlight();
        release();
      }
      return;
    }
    if (t.visit !== prev.visit || !prev.active) {
      const ev = useEvents.getState().events.find((e) => e.id === t.ids[t.index]);
      if (ev) flyTo(ev);
    }
  });

  // The user taking the camera ends the tour.
  const handler = new ScreenSpaceEventHandler(viewer.scene.canvas);
  const stop = () => useTour.getState().active && useTour.getState().stop();
  handler.setInputAction(stop, ScreenSpaceEventType.LEFT_DOWN);
  handler.setInputAction(stop, ScreenSpaceEventType.RIGHT_DOWN);
  handler.setInputAction(stop, ScreenSpaceEventType.MIDDLE_DOWN);
  handler.setInputAction(stop, ScreenSpaceEventType.WHEEL);
  handler.setInputAction(stop, ScreenSpaceEventType.PINCH_START);

  return () => {
    unsub();
    offTick();
    handler.destroy();
    useTour.getState().stop();
    release();
  };
}
