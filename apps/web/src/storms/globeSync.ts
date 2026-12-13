import {
  BoundingSphere,
  Cartesian2,
  Cartesian3,
  Cartographic,
  Entity,
  Rectangle,
  SceneTransforms,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  type Viewer,
} from 'cesium';
import { pickWithout } from '../globe/unpickable';
import { visibleGlobeArea } from '../globe/visibleArea';
import { cellLastPositionAt, cellPositionAt } from '../layers/vector/cells';
import { useClock } from '../time/clockStore';
import { isClusterPick } from '../layers/vector/clusters';
import { useStations } from '../stations/stationsStore';
import { useUi } from '../ui/uiStore';
import { useWebcams } from '../webcams/webcamsStore';
import { selectedCell, selectedEvent, useEvents } from './eventsStore';

const CELL_VIEW_HEIGHT_M = 350_000;
/** Above this camera height picking a cell zooms in; below it the view only pans if needed. */
const PAN_ONLY_BELOW_M = 1_500_000;
/** A cell this close to the edge of the visible area counts as out of view. */
const EDGE_PX = 50;
/** Room on the right for the selected cell's map label. */
const LABEL_PX = 230;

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
    const at = cell && cellLastPositionAt(cell, t);
    if (at) {
      const c = Cartographic.fromCartesian(at);
      if (viewer.camera.positionCartographic.height < PAN_ONLY_BELOW_M) {
        panToShow(c);
        return;
      }
      // Looking straight down from CELL_VIEW_HEIGHT_M, shift the camera so the cell lands in
      // the middle of the area the panels leave visible rather than the screen centre.
      const canvas = viewer.scene.canvas;
      const area = visibleGlobeArea(canvas);
      const frustum = viewer.camera.frustum as { fovy?: number };
      const mPerPx =
        (2 * CELL_VIEW_HEIGHT_M * Math.tan((frustum.fovy ?? 1) / 2)) / canvas.clientHeight;
      const R = 6_371_000;
      const dx = ((area.left + area.right) / 2 - canvas.clientWidth / 2) * mPerPx;
      const dy = ((area.top + area.bottom) / 2 - canvas.clientHeight / 2) * mPerPx;
      viewer.camera.flyTo({
        destination: Cartesian3.fromRadians(
          c.longitude - dx / (R * Math.max(0.2, Math.cos(c.latitude))),
          c.latitude + dy / R,
          CELL_VIEW_HEIGHT_M,
        ),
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

  /**
   * Keep the zoom and angle; if the cell is off screen or under a panel, slide the view so it
   * sits in the middle of the part of the globe the panels leave visible.
   */
  const panToShow = (cell: Cartographic) => {
    const scene = viewer.scene;
    const area = visibleGlobeArea(scene.canvas);
    const at = Cartesian3.fromRadians(cell.longitude, cell.latitude);
    const px = SceneTransforms.worldToWindowCoordinates(scene, at);
    if (
      px &&
      px.x > area.left + EDGE_PX &&
      px.x < area.right - LABEL_PX &&
      px.y > area.top + EDGE_PX &&
      px.y < area.bottom - EDGE_PX
    )
      return;
    const mid = new Cartesian2((area.left + area.right) / 2, (area.top + area.bottom) / 2);
    const ground = viewer.camera.pickEllipsoid(mid, scene.globe.ellipsoid);
    if (!ground) return;
    const g = Cartographic.fromCartesian(ground);
    const cam = viewer.camera.positionCartographic;
    viewer.camera.flyTo({
      destination: Cartesian3.fromRadians(
        cam.longitude + (cell.longitude - g.longitude),
        cam.latitude + (cell.latitude - g.latitude),
        cam.height,
      ),
      orientation: { heading: viewer.camera.heading, pitch: viewer.camera.pitch, roll: 0 },
      duration: 0.8,
    });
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
