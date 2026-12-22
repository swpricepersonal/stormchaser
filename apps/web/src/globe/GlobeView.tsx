import { useEffect, useRef, useState } from 'react';
import {
  Cartesian2,
  Cartesian3,
  Color,
  EllipsoidTerrainProvider,
  Entity,
  ImageryLayer,
  Ion,
  Rectangle,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  Terrain,
  Viewer,
  type ContextOptions,
} from 'cesium';
import { pickWithout } from './unpickable';
import { LayerManager } from '../layers/LayerManager';
import { LAYERS } from '../layers/registry';
import type { Tooltip } from '../layers/vector/geojsonLayer';
import { caseById } from '../time/cases';
import { useClock } from '../time/clockStore';
import { attachStormInteraction } from '../storms/globeSync';
import { attachTourCamera } from '../tour/tourCamera';
import { useHover } from './hoverStore';
import { clusterTooltip } from './clusterTooltip';
import { isClusterPick } from '../layers/vector/clusters';
import { baseImagery, nightLights } from './imagery';
import { attachQuality } from '../perf/applyQuality';
import { Compass } from './Compass';
import { attachNorthLock } from './northLock';
import './GlobeView.css';

const ionToken = import.meta.env.VITE_CESIUM_ION_TOKEN;
if (ionToken) Ion.defaultAccessToken = ionToken;

const HOME = Cartesian3.fromDegrees(-97, 33, 9_000_000);

/**
 * WebGL context settings to try in turn. Cesium asks for the high-performance GPU; on some
 * two-GPU laptops Chrome then fails to create any context ("The browser supports WebGL, but
 * initialization failed") although the browser's default GPU works. WebGL 1 is the last resort
 * (wind particles need WebGL 2 and say so).
 */
const CONTEXT_ATTEMPTS: ContextOptions[] = [
  {},
  { webgl: { powerPreference: 'default' } },
  { webgl: { powerPreference: 'low-power' } },
  { requestWebgl1: true, webgl: { powerPreference: 'default' } },
];

function createViewer(container: HTMLElement, options: Viewer.ConstructorOptions): Viewer | null {
  for (const contextOptions of CONTEXT_ATTEMPTS) {
    try {
      return new Viewer(container, { ...options, contextOptions });
    } catch (e) {
      console.warn('Globe: WebGL start failed with', contextOptions, e);
      container.replaceChildren(); // drop the half-built widget before the next try
    }
  }
  return null;
}

export function GlobeView() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const viewer = createViewer(container, {
      baseLayer: new ImageryLayer(baseImagery(), {
        brightness: 0.55,
        saturation: 0.65,
        contrast: 1.15,
      }),
      terrain: ionToken ? Terrain.fromWorldTerrain() : undefined,
      terrainProvider: ionToken ? undefined : new EllipsoidTerrainProvider(),
      animation: false,
      timeline: false,
      baseLayerPicker: false,
      geocoder: false,
      homeButton: false,
      sceneModePicker: false,
      navigationHelpButton: false,
      fullscreenButton: false,
      infoBox: false,
      selectionIndicator: false,
      skyBox: false,
      requestRenderMode: true,
      maximumRenderTimeChange: Infinity,
    });
    if (!viewer) {
      setFailed(true);
      return;
    }

    const { scene } = viewer;
    scene.backgroundColor = Color.fromCssColorString('#06080B');
    scene.globe.baseColor = Color.fromCssColorString('#0A1018');
    scene.globe.enableLighting = true; // day/night terminator follows the app clock
    scene.globe.showGroundAtmosphere = true;
    scene.globe.atmosphereLightIntensity = 12;
    if (scene.skyAtmosphere) {
      scene.skyAtmosphere.hueShift = -0.05;
      scene.skyAtmosphere.brightnessShift = -0.2;
    }

    const night = viewer.imageryLayers.addImageryProvider(nightLights());
    night.dayAlpha = 0;
    night.nightAlpha = 0.9;
    night.brightness = 1.6;

    viewer.camera.setView({ destination: HOME });
    const detachQuality = attachQuality(viewer);

    // Dev only: lets browser tests move the camera (stripped from production builds).
    if (import.meta.env.DEV) (window as unknown as { __viewer?: unknown }).__viewer = viewer;

    const manager = new LayerManager(viewer, LAYERS);
    const detachStorms = attachStormInteraction(viewer);
    const detachTour = attachTourCamera(viewer);
    const detachNorth = attachNorthLock(viewer);

    // Hover: collect tooltips of everything under the cursor (stacked warnings, watches…).
    const handler = new ScreenSpaceEventHandler(scene.canvas);
    let pending = 0;
    handler.setInputAction((m: { endPosition: Cartesian2 }) => {
      cancelAnimationFrame(pending);
      const pos = Cartesian2.clone(m.endPosition);
      pending = requestAnimationFrame(() => {
        const picks = pickWithout(() => scene.drillPick(pos, 6));
        const seen = new Set<string>();
        const items: Tooltip[] = [];
        for (const p of picks) {
          if (isClusterPick(p?.id)) {
            const k = `cluster-${p.id.kind}`;
            if (!seen.has(k)) {
              seen.add(k);
              items.push(clusterTooltip(p.id));
            }
            continue;
          }
          const e = p?.id;
          if (!(e instanceof Entity) || !e.properties) continue;
          const tip = e.properties.getValue(viewer.clock.currentTime)?.tooltip as
            Tooltip | undefined;
          const key = e.properties.getValue(viewer.clock.currentTime)?.layerItem as
            string | undefined;
          if (tip && key && !seen.has(key)) {
            seen.add(key);
            items.push(tip);
          }
        }
        useHover.getState().set(items, pos.x, pos.y);
      });
    }, ScreenSpaceEventType.MOUSE_MOVE);

    // Fly to a case when one is opened.
    const flyToCase = (id: string | null) => {
      const c = caseById(id);
      if (!c) return;
      const [w, s, e, n] = c.bbox;
      const pad = 2.5;
      viewer.camera.flyTo({
        destination: Rectangle.fromDegrees(w - pad, s - pad, e + pad, n + pad),
        duration: 2.2,
      });
    };
    flyToCase(useClock.getState().caseId);
    const unsubCase = useClock.subscribe(
      (s, prev) => s.caseId !== prev.caseId && flyToCase(s.caseId),
    );

    // Debug/test hook (used by Playwright): the viewer, read-only.
    (window as unknown as { __stormchaser?: unknown }).__stormchaser = { viewer };

    return () => {
      unsubCase();
      detachQuality();
      detachNorth();
      detachTour();
      detachStorms();
      handler.destroy();
      cancelAnimationFrame(pending);
      manager.destroy();
      viewer.destroy();
    };
  }, []);

  return (
    <>
      <div ref={containerRef} className="globe" data-testid="globe" />
      {failed ? <GlobeFailed /> : <Compass />}
    </>
  );
}

/** Shown when no WebGL context could be created: the rest of the app still works. */
function GlobeFailed() {
  return (
    <div className="globe-failed" role="alert">
      <h2>The 3D globe couldn’t start</h2>
      <p>
        Your browser didn’t let Stormchaser use the graphics card. Usually one of these fixes it:
      </p>
      <ol>
        <li>
          In Chrome or Edge settings, open <b>System</b> and turn on{' '}
          <b>Use graphics acceleration when available</b>, then restart the browser.
        </li>
        <li>Quit the browser completely (all windows) and open Stormchaser again.</li>
        <li>Update your graphics driver.</li>
      </ol>
      <p className="globe-failed-note">
        The storm list, timeline and details still work without the globe.
      </p>
      <button type="button" onClick={() => location.reload()}>
        Try again
      </button>
    </div>
  );
}
