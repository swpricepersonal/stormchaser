import { selectedEvent, useEvents } from '../storms/eventsStore';
import { pct } from '../storms/format';

/** Screen readers hear which storm was picked (from the list, the globe or a tour). */
export function LiveAnnouncer() {
  const event = useEvents(selectedEvent);
  return (
    <div className="sr-only" role="status" aria-live="polite">
      {event ? `Selected ${event.name}, score ${pct(event.score)}.` : ''}
    </div>
  );
}
