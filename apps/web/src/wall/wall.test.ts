import { beforeEach, describe, expect, it } from 'vitest';
import { MAX_TILES, tileKey, useWall } from './wallStore';

const ev = (id: string) => ({ kind: 'event' as const, id, title: id });

describe('monitor wall', () => {
  beforeEach(() => useWall.setState({ tiles: [], open: false }));
  it('pins once, unpins and reorders', () => {
    const w = useWall.getState();
    w.pin(ev('a'));
    w.pin(ev('a'));
    w.pin(ev('b'));
    expect(useWall.getState().tiles.map((t) => t.id)).toEqual(['a', 'b']);
    w.move('event:b', -1);
    expect(useWall.getState().tiles.map((t) => t.id)).toEqual(['b', 'a']);
    w.move('event:b', -1); // already first
    expect(useWall.getState().tiles.map((t) => t.id)).toEqual(['b', 'a']);
    w.unpin('event:b');
    expect(useWall.getState().tiles.map((t) => t.id)).toEqual(['a']);
  });
  it('keys stations by network so same ids in two states differ', () => {
    const st = (network: string) => ({
      kind: 'station' as const,
      id: 'X1',
      title: 'X1',
      station: { id: 'X1', name: 'x', network, lat: 0, lon: 0 },
    });
    expect(tileKey(st('OK_ASOS'))).not.toBe(tileKey(st('KS_ASOS')));
  });
  it(`keeps at most ${MAX_TILES} tiles`, () => {
    for (let i = 0; i < MAX_TILES + 3; i++) useWall.getState().pin(ev(`e${i}`));
    expect(useWall.getState().tiles).toHaveLength(MAX_TILES);
    expect(useWall.getState().tiles[0]!.id).toBe('e3');
  });
});
