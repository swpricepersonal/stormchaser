import {
  BoundingSphere,
  Cartesian2,
  Cartesian3,
  Cartographic,
  Entity,
  Rectangle,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  type Viewer,
} from 'cesium';
import { pickWithout } from '../globe/unpickable';
import { cellPositionAt } from '../layers/vector/cells';
import { useClock } from '../time/clockStore';
import { isClusterPick } from '../layers/vector/clusters';
import { useStations } from '../stations/stationsStore';
import { useUi } from '../ui/uiStore';
import { useWebcams } from '../webcams/webcamsStore';
import { selectedCell, selectedEvent, useEvents } from './eventsStore';

const CELL_VIEW_HEIGHT_M = 350_000;

/** Click a cell to select it; fly to picks from the list; keep a followed cell centered. */
export function attachStormInteraction(viewer: Viewer): () => void {
  const handler = new ScreenSpaceEventHandler(viewer.scene.canvas);
  // Fingers are blunt: on touch screens a tap picks anything within ~22 px.
  const coarse = matchMedia('(pointer: coarse)').matches;
  const pickPx = coarse ? 22 : 3;
  handler.setInputAction((m: { position: Cartesian2 }) => {
    const picks = pickWithout(() => viewer.scene.drillPick(m.position, 4, pickPx, pickPx));
    for (const p of picks) {
      if (isClusterPick(p?.id)) {
        // Zoom to the cluster's pins (they split apart once there's room).
        const pts = p.id.entities
          .map((x: Entity) => x.position?.getValue(viewer.clock.currentTime))
          .filter((x: Cartesian3 | undefined): x is Cartesian3 => !!x);
        if (pts.length) {
          const sphere = BoundingSphere.fromPoints(pts);
          sphere.radius = Math.max(sphere.radius, 8_000);
          viewer.camera.flyToBoundingSphere(sphere, { duration: 1.2 });
        }
        return;
      }
      const e = p?.id;
      if (!(e instanceof Entity) || !e.properties) continue;
      const sel = e.properties.getValue(viewer.clock.currentTime)?.select as
        { eventId: string; cellId: string } | undefined;
      if (sel) {
        useEvents.getState().select(sel.eventId, sel.cellId, false);
        return;
      }
      const stn = e.properties.getValue(viewer.clock.currentTime)?.station as string | undefined;
      if (stn) {
        useStations.getState().setOpen(stn);
        if (!useUi.getState().drawerOpen) useUi.getState().toggleDrawer();
        return;
      }
      const cam = e.properties.getValue(viewer.clock.currentTime)?.webcam as string | undefined;
      if (cam) {
        useWebcams.getState().open(cam);
        return;
      }
    }
  }, ScreenSpaceEventType.LEFT_CLICK);

  const flyToSelection = () => {
    const s = useEvents.getState();
    const cell = selectedCell(s);
    const t = useClock.getState().time;
    const at = cell && cellPositionAt(cell, t);
    if (at) {
      const c = Cartographic.fromCartesian(at);
      viewer.camera.flyTo({
        destination: Cartesian3.fromRadians(c.longitude, c.latitude, CELL_VIEW_HEIGHT_M),
        duration: 1.5,
      });
      return;
    }
    const e = selectedEvent(s);
    if (e) {
      const [w, so, ea, n] = e.bbox;
      const pad = Math.max(1, (ea - w) * 0.25);
      viewer.camera.flyTo({
        destination: Rectangle.fromDegrees(w - pad, so - pad, ea + pad, n + pad),
        duration: 1.8,
      });
    }
  };

  /** Follow: shift the camera so the cell stays at screen center, keeping height and heading. */
  const follow = () => {
    const s = useEvents.getState();
    const cell = s.following ? selectedCell(s) : undefined;
    const at = cell && cellPositionAt(cell, useClock.getState().time);
    if (!at) return;
    const c = Cartographic.fromCartesian(at);
    const h = viewer.camera.positionCartographic.height;
    viewer.camera.setView({
      destination: Cartesian3.fromRadians(c.longitude, c.latitude, h),
      orientation: { heading: viewer.camera.heading, pitch: viewer.camera.pitch, roll: 0 },
    });
  };

  const unsubEvents = useEvents.subscribe((s, prev) => {
    if (s.flyRequest !== prev.flyRequest) flyToSelection();
    // Turning follow on, or a newer run arriving with a longer track, re-centers the cell.
    else if ((s.following && !prev.following) || s.events !== prev.events) follow();
  });
  const unsubClock = useClock.subscribe((s, prev) => s.time !== prev.time && follow());
  // Dragging the globe ends follow mode.
  const stopFollow = () =>
    useEvents.getState().following && useEvents.setState({ following: false });
  handler.setInputAction(stopFollow, ScreenSpaceEventType.LEFT_DOWN);

  return () => {
    unsubEvents();
    unsubClock();
    handler.destroy();
  };
}
