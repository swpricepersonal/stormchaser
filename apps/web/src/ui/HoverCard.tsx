import { useHover } from '../globe/hoverStore';
import './HoverCard.css';

export function HoverCard() {
  const { items, x, y } = useHover();
  if (!items.length) return null;
  const left = x + 16 + 300 > window.innerWidth ? x - 16 - 300 : x + 16;
  return (
    <div
      className="hover-card panel"
      style={{ left, top: Math.min(y + 12, window.innerHeight - 40 - items.length * 70) }}
      role="tooltip"
    >
      {items.slice(0, 4).map((t, i) => (
        <div key={i} className="hc-item" style={{ borderColor: t.color }}>
          {t.image && <img className="hc-img" src={t.image} alt="" referrerPolicy="no-referrer" />}
          <div className="hc-title">{t.title}</div>
          {t.lines.map((l, j) => (
            <div key={j} className="hc-line">
              {l}
            </div>
          ))}
        </div>
      ))}
      {items.length > 4 && <div className="hc-more mono">+{items.length - 4} more</div>}
    </div>
  );
}
