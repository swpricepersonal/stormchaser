import { type CustomDataSource, type Entity, VerticalOrigin } from 'cesium';

const cache = new Map<string, HTMLCanvasElement>();

/** Round badge with a count, drawn once per (count bucket, colour). */
export function clusterBadge(count: number, color: string): HTMLCanvasElement {
  const text = count > 99 ? '99+' : String(count);
  const key = `${text}|${color}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = c.height = 68;
  const g = c.getContext('2d')!;
  g.scale(2, 2);
  g.fillStyle = 'rgba(6,8,11,0.88)';
  g.strokeStyle = color;
  g.lineWidth = 2;
  g.beginPath();
  g.arc(17, 17, 14, 0, Math.PI * 2);
  g.fill();
  g.stroke();
  g.fillStyle = color;
  g.font = '600 12px "JetBrains Mono", monospace';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 17, 17.5);
  cache.set(key, c);
  return c;
}

/**
 * Groups a layer's pins into count badges when they would overlap on screen
 * (docs/DEVELOPMENT_PLAN.md §5.2: "pins cluster when zoomed out").
 * The cluster's entity list rides on the billboard's `id`, which hover and click read.
 */
export function enableClustering(ds: CustomDataSource, color: string, kind: string): () => void {
  ds.clustering.enabled = true;
  ds.clustering.pixelRange = 28;
  ds.clustering.minimumClusterSize = 3;
  ds.clustering.clusterLabels = true;
  ds.clustering.clusterPoints = true;
  return ds.clustering.clusterEvent.addEventListener((entities, cluster) => {
    cluster.label.show = false;
    cluster.point.show = false;
    const b = cluster.billboard;
    b.show = true;
    const n = entities.length;
    // setImage reuses one texture per badge key instead of uploading a new one each time.
    b.setImage(`cluster-${kind}-${n > 99 ? '99+' : n}`, clusterBadge(n, color));
    b.width = 34;
    b.height = 34;
    b.verticalOrigin = VerticalOrigin.CENTER;
    b.disableDepthTestDistance = Number.POSITIVE_INFINITY;
    b.id = { cluster: true, kind, entities } satisfies ClusterPick;
  });
}

export interface ClusterPick {
  cluster: true;
  kind: string;
  entities: Entity[];
}

export const isClusterPick = (v: unknown): v is ClusterPick =>
  !!v && typeof v === 'object' && (v as ClusterPick).cluster === true;
