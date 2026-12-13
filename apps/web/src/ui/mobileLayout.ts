import { useEvents } from '../storms/eventsStore';
import { useTour } from '../tour/tourStore';
import { isNarrow, useUi } from './uiStore';

/**
 * Phone layout glue: picking a storm (from the list or the globe) closes the layer drop-down and
 * raises the details sheet to half height, so the storm stays visible above it. Not during a tour,
 * which keeps the globe clear for its captions.
 */
export function startMobileLayout(): () => void {
  return useEvents.subscribe((s, p) => {
    if (!isNarrow() || useTour.getState().active) return;
    if (s.selectedEventId && s.selectedEventId !== p.selectedEventId) {
      const ui = useUi.getState();
      if (!ui.drawerOpen || ui.railOpen) ui.setSheet('half');
    }
  });
}
