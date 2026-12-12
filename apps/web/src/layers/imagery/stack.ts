import type { ImageryLayer, Viewer } from 'cesium';

/** Inserts imagery so that higher `z` draws on top, regardless of the order layers are switched on. */
const zOf = new WeakMap<ImageryLayer, number>();

export function addImagery(viewer: Viewer, layer: ImageryLayer, z: number): ImageryLayer {
  zOf.set(layer, z);
  const col = viewer.imageryLayers;
  let index = col.length;
  for (let i = 0; i < col.length; i++) {
    const other = zOf.get(col.get(i));
    if (other !== undefined && other > z) {
      index = i;
      break;
    }
  }
  col.add(layer, index);
  return layer;
}

export function removeImagery(viewer: Viewer, layer: ImageryLayer | undefined) {
  if (layer && viewer.imageryLayers.contains(layer)) viewer.imageryLayers.remove(layer, true);
}
