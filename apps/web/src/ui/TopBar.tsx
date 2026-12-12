import { useEffect, useState } from 'react';
import './TopBar.css';

function utcClock(d: Date) {
  return d.toISOString().slice(11, 19) + 'Z';
}

export function TopBar() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  return (
    <header className="topbar panel">
      <div className="brand">
        <img src="/favicon.svg" alt="" width={22} height={22} />
        <span>STORMCHASER</span>
      </div>
      <div className="live">
        <span className="live-dot" aria-hidden /> LIVE
      </div>
      <time className="mono clock" dateTime={now.toISOString()}>
        {utcClock(now)}
      </time>
    </header>
  );
}
