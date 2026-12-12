import { useEffect, useRef } from 'react';
import {
  Cartesian3,
  Color,
  EllipsoidTerrainProvider,
  ImageryLayer,
  Ion,
  Terrain,
  Viewer,
} from 'cesium';
import { baseImagery, nightLights, OVERLAYS, overlayProvider, type OverlayId } from './imagery';
import './GlobeView.css';

const ionToken = import.meta.env.VITE_CESIUM_ION_TOKEN;
if (ionToken) Ion.defaultAccessToken = ionToken;

interface Props {
  overlays: Record<OverlayId, boolean>;
}

export function GlobeView({ overlays }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<Viewer | null>(null);
  const overlayLayers = useRef(new Map<OverlayId, ImageryLayer>());

  // Create the viewer once.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const viewer = new Viewer(container, {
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
    viewerRef.current = viewer;

    const { scene } = viewer;
    scene.backgroundColor = Color.fromCssColorString('#06080B');
    scene.globe.baseColor = Color.fromCssColorString('#0A1018');
    scene.globe.enableLighting = true; // day/night terminator
    scene.globe.showGroundAtmosphere = true;
    scene.globe.atmosphereLightIntensity = 12;
    if (scene.skyAtmosphere) {
      scene.skyAtmosphere.hueShift = -0.05;
      scene.skyAtmosphere.brightnessShift = -0.2;
    }

    // City lights show on the night side only.
    const night = viewer.imageryLayers.addImageryProvider(nightLights());
    night.dayAlpha = 0.0;
    night.nightAlpha = 0.9;
    night.brightness = 1.6;

    // Start over the central US, the MVP focus region.
    viewer.camera.setView({ destination: Cartesian3.fromDegrees(-97, 33, 9_000_000) });

    const layers = overlayLayers.current;
    return () => {
      layers.clear();
      viewer.destroy();
      viewerRef.current = null;
    };
  }, []);

  // Sync satellite overlays with toggles.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    for (const id of Object.keys(OVERLAYS) as OverlayId[]) {
      const existing = overlayLayers.current.get(id);
      if (overlays[id] && !existing) {
        const def = OVERLAYS[id];
        const layer = new ImageryLayer(overlayProvider(id), {
          alpha: def.alpha,
          cutoutRectangle: def.cutoutRectangle,
        });
        // Keep a stable draw order (registry order) no matter which toggle came first.
        const order = Object.keys(OVERLAYS) as OverlayId[];
        const above = order
          .slice(order.indexOf(id) + 1)
          .map((o) => overlayLayers.current.get(o))
          .find((l) => l);
        viewer.imageryLayers.add(layer, above ? viewer.imageryLayers.indexOf(above) : undefined);
        overlayLayers.current.set(id, layer);
      } else if (!overlays[id] && existing) {
        viewer.imageryLayers.remove(existing, true);
        overlayLayers.current.delete(id);
      }
    }
    viewer.scene.requestRender();
  }, [overlays]);

  return <div ref={containerRef} className="globe" data-testid="globe" />;
}
