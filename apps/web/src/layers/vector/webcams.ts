import { Cartesian3, CustomDataSource, Entity, VerticalOrigin } from 'cesium';
import { cellName } from '../../storms/cellNames';
import { selectedEvent, useEvents } from '../../storms/eventsStore';
import { ageText, NEAR_KM, useWebcams } from '../../webcams/webcamsStore';
import type { LayerContext, LayerDef, LayerInstance } from '../types';
import { enableClustering } from './clusters';

export const WEBCAM_COLOR = '#9be7c4';

let icon: HTMLCanvasElement | null = null;
/** A small camera in a dark pin, drawn once. */
function cameraIcon(): HTMLCanvasElement {
  if (icon) return icon;
  const c = document.createElement('canvas');
  c.width = c.height = 52;
  const g = c.getContext('2d')!;
  g.scale(2, 2);
  g.fillStyle = 'rgba(6,8,11,0.85)';
  g.strokeStyle = WEBCAM_COLOR;
  g.lineWidth = 1.5;
  g.beginPath();
  g.arc(13, 13, 11, 0, Math.PI * 2);
  g.fill();
  g.stroke();
  g.fillStyle = WEBCAM_COLOR;
  g.fillRect(6.5, 9.5, 10, 7);
  g.beginPath();
  g.moveTo(16.5, 13);
  g.lineTo(20.5, 10);
  g.lineTo(20.5, 16);
  g.closePath();
  g.fill();
  icon = c;
  return c;
}

function create(ctx: LayerContext): LayerInstance {
  const ds = new CustomDataSource('webcams');
  void ctx.viewer.dataSources.add(ds);
  const offCluster = enableClustering(ds, WEBCAM_COLOR, 'webcams');

  const draw = () => {
    const { webcams, state } = useWebcams.getState();
    const event = selectedEvent(useEvents.getState());
    // Remove before batching: see replaceEntities.ts.
    ds.entities.removeAll();
    ds.entities.suspendEvents();
    for (const w of webcams) {
      ds.entities.add(
        new Entity({
          id: `cam-${w.id}`,
          position: Cartesian3.fromDegrees(w.lon, w.lat),
          properties: {
            layerItem: `cam-${w.id}`,
            webcam: w.id,
            tooltip: {
              image: w.thumb ?? undefined,
              title: w.title,
              color: WEBCAM_COLOR,
              lines: [
                w.place,
                w.cellId ? `${Math.round(w.cellKm)} km from ${cellName(event, w.cellId)}` : '',
                `image ${ageText(w.updated) || 'time unknown'} · click to view`,
              ].filter(Boolean),
            },
          },
          billboard: {
            image: cameraIcon(),
            width: 26,
            height: 26,
            verticalOrigin: VerticalOrigin.CENTER,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        }),
      );
    }
    ds.entities.resumeEvents();
    ctx.report({
      state: state === 'loading' ? 'loading' : state === 'error' ? 'error' : 'ready',
      message:
        state === 'unavailable'
          ? 'webcams are not set up on the server'
          : state === 'error'
            ? 'webcam service unavailable'
            : webcams.length
              ? `${webcams.length} webcams within ${NEAR_KM} km of a storm cell`
              : useWebcams.getState().anchor
                ? `no webcams within ${NEAR_KM} km of the storm's cells`
                : 'select a storm to show webcams',
    });
    ctx.requestRender();
  };

  draw();
  const unsub = useWebcams.subscribe(
    (s, p) => (s.webcams !== p.webcams || s.state !== p.state) && draw(),
  );
  return {
    update: () => ctx.requestRender(),
    setVisible: (v) => {
      ds.show = v;
      ctx.requestRender();
    },
    setOpacity: () => {},
    destroy: () => {
      unsub();
      offCluster();
      void ctx.viewer.dataSources.remove(ds, true);
    },
  };
}

export const webcamsLayer: LayerDef = {
  id: 'webcams',
  label: 'Webcams',
  group: 'Observations',
  description:
    'Public webcams (Windy) and highway cameras (Texas, Kansas and Virginia DOTs) within 50 km of the selected storm’s cells. Images are the latest from each camera — live, not the replay time. Click a camera to view it.',
  attribution:
    'Webcams provided by windy.com; highway cameras by TxDOT, KDOT, KC Scout (MoDOT) and VDOT',
  defaultOn: true,
  defaultOpacity: 1,
  create,
};
