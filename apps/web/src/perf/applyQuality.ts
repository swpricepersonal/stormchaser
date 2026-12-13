import type { Viewer } from 'cesium';
import { BUDGETS, useQuality, type Tier } from './tier';

/** Apply a tier's renderer settings to the viewer; returns an unsubscribe for tier changes. */
export function attachQuality(viewer: Viewer): () => void {
  const apply = (tier: Tier) => {
    const b = BUDGETS[tier];
    const { scene } = viewer;
    viewer.useBrowserRecommendedResolution = b.resolution === 'css';
    // Full device resolution is capped at 2x: 3x phones would triple the fragment work.
    viewer.resolutionScale =
      b.resolution === 'device' && devicePixelRatio > 2
        ? (b.resolutionScale * 2) / devicePixelRatio
        : b.resolutionScale;
    scene.globe.maximumScreenSpaceError = b.screenSpaceError;
    scene.globe.showGroundAtmosphere = b.effects;
    scene.postProcessStages.fxaa.enabled = b.effects;
    scene.requestRender();
  };
  apply(useQuality.getState().tier);
  return useQuality.subscribe((s, p) => {
    if (s.tier !== p.tier) apply(s.tier);
  });
}
