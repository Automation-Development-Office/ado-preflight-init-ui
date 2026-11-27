import React from 'react';

/**
 * Step 5: "Leave out saved AAP actions for this run".
 *
 * Shown when the run would start components and also run saved AAP actions (for example a VM and
 * Galaxy setup). Ticking an action leaves it out of THIS run only: the saved setting stays, the
 * Step 4 selection stays, and nothing is deleted. The choice lives in session memory and is sent
 * to the server only as a request that the server reviews.
 *
 * Text and ids only. No credential value.
 */
export default function LeaveOutSavedActions({ offers = [], leftOut = [], onChange, disabled = false, mutedTextColor }) {
  if (!offers.length) return null;
  const toggle = (id, checked) => {
    const next = new Set(leftOut);
    if (checked) next.add(id); else next.delete(id);
    onChange([...next]);
  };
  return (
    <div data-testid="leave-out-saved-actions" style={{ marginTop: 8, fontSize: 13 }}>
      <div style={{ fontWeight: 700, marginBottom: 4 }}>Saved AAP actions in this run</div>
      <div style={{ fontSize: 12, color: mutedTextColor, marginBottom: 4 }}>
        Leave one out to run the selected components without it. The saved setting is kept and applies to future runs.
      </div>
      {offers.map((offer) => (
        <label key={offer.id} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 2 }}>
          <input
            type="checkbox"
            data-testid={`leave-out-${offer.id}`}
            checked={leftOut.includes(offer.id)}
            disabled={disabled}
            onChange={(event) => toggle(offer.id, event.target.checked)}
          />
          {`Leave out ${offer.label} for this run`}
        </label>
      ))}
    </div>
  );
}
