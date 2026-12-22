import './MinorTag.css';

/** Marks a storm below the usual minimum score, listed only because the day is quiet. */
export function MinorTag() {
  return (
    <span className="minor-tag" title="Below the usual minimum score: shown because it is quiet">
      Minor
    </span>
  );
}
