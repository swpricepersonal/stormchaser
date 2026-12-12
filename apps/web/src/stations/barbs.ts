/**
 * Wind barb images (WMO convention), drawn pointing north: the staff points toward the
 * direction the wind blows FROM; each full barb is 10 kt, a half barb 5 kt, a pennant 50 kt.
 * The globe rotates the image by the wind direction.
 */
const SIZE = 64;
const cache = new Map<string, HTMLCanvasElement>();

export function barbParts(kt: number): { pennants: number; barbs: number; half: boolean } {
  let k = Math.round(kt / 5) * 5;
  const pennants = Math.floor(k / 50);
  k -= pennants * 50;
  const barbs = Math.floor(k / 10);
  k -= barbs * 10;
  return { pennants, barbs, half: k >= 5 };
}

export function barbCanvas(kt: number | undefined, color: string): HTMLCanvasElement {
  const speed = kt === undefined ? -1 : Math.round(kt / 5) * 5;
  const key = `${speed}|${color}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const g = c.getContext('2d')!;
  const cx = SIZE / 2;
  const cy = SIZE / 2;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const stroke = (w: number, s: string) => {
    g.lineWidth = w;
    g.strokeStyle = s;
    g.fillStyle = s;
  };
  const draw = () => {
    if (speed < 0) return;
    if (speed < 5) {
      g.beginPath();
      g.arc(cx, cy, 6, 0, Math.PI * 2);
      g.stroke();
      return;
    }
    const top = cy - 26;
    g.beginPath();
    g.moveTo(cx, cy - 4);
    g.lineTo(cx, top);
    g.stroke();
    const { pennants, barbs, half } = barbParts(speed);
    let y = top;
    for (let i = 0; i < pennants; i++) {
      g.beginPath();
      g.moveTo(cx, y);
      g.lineTo(cx + 12, y + 3);
      g.lineTo(cx, y + 6);
      g.closePath();
      g.fill();
      y += 8;
    }
    for (let i = 0; i < barbs; i++) {
      g.beginPath();
      g.moveTo(cx, y);
      g.lineTo(cx + 12, y - 4);
      g.stroke();
      y += 5;
    }
    if (half) {
      if (!pennants && !barbs) y += 5;
      g.beginPath();
      g.moveTo(cx, y);
      g.lineTo(cx + 6, y - 2);
      g.stroke();
    }
  };
  stroke(4, 'rgba(0,0,0,0.75)');
  draw();
  stroke(1.8, color);
  draw();
  // Station dot.
  g.beginPath();
  g.arc(cx, cy, 3.5, 0, Math.PI * 2);
  g.fillStyle = color;
  g.fill();
  g.lineWidth = 1.5;
  g.strokeStyle = 'rgba(0,0,0,0.8)';
  g.stroke();
  cache.set(key, c);
  return c;
}
