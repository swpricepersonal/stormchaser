import type { Viewer } from 'cesium';
import { BUDGETS, deviceInfo, renderScale, useQuality, type Tier } from './tier';

/** Apply a tier's renderer settings to the viewer; returns an unsubscribe for tier changes. */
export function attachQuality(viewer: Viewer): () => void {
  const apply = (tier: Tier) => {
    const b = BUDGETS[tier];
    const { scene } = viewer;
    const scale = renderScale(tier, deviceInfo().coarse, devicePixelRatio);
    // Above CSS resolution, resolutionScale counts from device pixels instead.
    viewer.useBrowserRecommendedResolution = scale <= 1;
    viewer.resolutionScale = scale <= 1 ? scale : scale / devicePixelRatio;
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
