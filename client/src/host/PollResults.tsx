// Every poll that's been revealed, with who voted for what, to look up later
// ("who voted for me?"). Newest round last, most-voted answer first.

import { useState } from "react";
import type { HostView } from "../../../shared/types";

export function PollResultsPanel({ view }: { view: HostView }) {
  const [query, setQuery] = useState("");
  const results = view.pollResults;
  if (!results.length) return null;
  const q = query.trim().toLowerCase();
  const shown = q
    ? results.filter((r) => r.prompt.toLowerCase().includes(q) || r.options.some((o) => o.label.toLowerCase().includes(q) || o.voters.some((v) => v.toLowerCase().includes(q))))
    : results;
  return (
    <section className="panel poll-results" aria-labelledby="poll-results-h">
      <details>
        <summary className="panel__head">
          <h2 id="poll-results-h" className="panel__title">
            Poll results
          </h2>
          <span className="panel__meta">
            {results.length} {results.length === 1 ? "poll" : "polls"} · who voted for what
          </span>
        </summary>
        <label className="field poll-results__search">
          <span className="field__label">Search by question or name</span>
          <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. Gran" />
        </label>
        {shown.length === 0 && <p className="host__muted">Nothing matches.</p>}
        {shown.map((r) => (
          <article key={r.questionId} className="poll-results__poll">
            <h3 className="poll-results__q">
              <span className="host__muted">
                {r.activityName} · Q{r.number}
              </span>{" "}
              {r.prompt}
            </h3>
            <ul className="plain-list poll-results__options">
              {r.options
                .filter((o) => o.voters.length > 0)
                .map((o) => (
                  <li key={o.label}>
                    <strong>{o.label}</strong> <span className="host__muted">({o.voters.length})</span>: {o.voters.join(", ")}
                  </li>
                ))}
              {r.votes === 0 && <li className="host__muted">No votes.</li>}
            </ul>
          </article>
        ))}
      </details>
    </section>
  );
}
