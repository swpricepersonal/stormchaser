import { useEffect } from 'react';
import { useLayers } from '../layers/layerStore';
import { useClock } from '../time/clockStore';
import { useTour } from '../tour/tourStore';
import { useWall } from '../wall/wallStore';
import { PANEL_LAYERS } from './LeftRail';
import { isNarrow, useUi } from './uiStore';

/** Global shortcuts (docs/DEVELOPMENT_PLAN.md §5.2): space, ←/→, L, W (monitor wall), T (tour), Esc, 1–9. */
export function useKeyboard() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        el.closest('input[type=text], textarea, [contenteditable]')
      )
        return;
      const clock = useClock.getState();
      if (e.key === ' ' && !el.closest('button')) {
        e.preventDefault();
        clock.togglePlay();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        if (el.closest('input[type=range]')) return;
        e.preventDefault();
        clock.step(e.key === 'ArrowLeft' ? -1 : 1, e.shiftKey ? 30 : 5);
      } else if (e.key === 'l' || e.key === 'L') {
        clock.goLive();
      } else if (e.key === 't' || e.key === 'T') {
        const tour = useTour.getState();
        if (tour.active) tour.stop();
        else tour.start();
      } else if (e.key === 'Escape' && useTour.getState().active) {
        useTour.getState().stop();
      } else if (e.key === 'Escape' && isNarrow()) {
        // Phone: Esc folds away the layer menu, then the details sheet.
        const ui = useUi.getState();
        if (ui.railOpen) ui.setRail(false);
        else if (ui.drawerOpen) ui.setSheet('peek');
      } else if (e.key === 'w' || e.key === 'W') {
        useWall.getState().toggle();
      } else if (/^[1-9]$/.test(e.key)) {
        const def = PANEL_LAYERS[Number(e.key) - 1];
        if (def) useLayers.getState().toggle(def.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
