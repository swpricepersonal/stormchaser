import type { Entity, EntityCollection } from 'cesium';

/**
 * Swap a collection's entities for new ones. The old ones are removed before batching the
 * adds: inside one suspended batch Cesium treats "remove id X, add id X" as no change, so
 * the map would keep drawing the old entity (old style, old availability) for every id
 * that survives a redraw.
 */
export function replaceEntities(collection: EntityCollection, entities: Iterable<Entity>): void {
  collection.removeAll();
  collection.suspendEvents();
  for (const e of entities) collection.add(e);
  collection.resumeEvents();
}
