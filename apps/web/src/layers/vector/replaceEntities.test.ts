import { Entity, EntityCollection } from 'cesium';
import { describe, expect, it } from 'vitest';
import { replaceEntities } from './replaceEntities';

describe('replaceEntities', () => {
  it('reports a redrawn entity with the same id as new, so the map draws it', () => {
    const c = new EntityCollection();
    c.add(new Entity({ id: 'a', name: 'old' }));
    const added: Entity[] = [];
    c.collectionChanged.addEventListener((_c, add: Entity[]) => added.push(...add));
    const fresh = new Entity({ id: 'a', name: 'new' });
    replaceEntities(c, [fresh]);
    expect(added).toContain(fresh);
    expect(c.getById('a')).toBe(fresh);
  });
});
