/**
 * Things drawn for context (city labels) that must never be picked: drillPick has a small limit,
 * so a label under the pointer could crowd out the storm or warning beneath it. Cesium has no
 * per-collection "not pickable" switch for labels, so they are hidden for the (synchronous) pick.
 */
interface Showable {
  show: boolean;
}

const hidden = new Set<Showable>();

export function registerUnpickable(c: Showable): () => void {
  hidden.add(c);
  return () => hidden.delete(c);
}

export function pickWithout<T>(pick: () => T): T {
  const was = [...hidden].map((c) => [c, c.show] as const);
  for (const [c] of was) c.show = false;
  try {
    return pick();
  } finally {
    for (const [c, show] of was) c.show = show;
  }
}
