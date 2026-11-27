/**
 * Compact Planned Automation list for Step 6: the operations and components in this run, grouped,
 * with Options / Preview / Explain. Status, operation, environment and target live in the Execution
 * Summary above Workflow Progress, not here. A focused run lists only what the server reviewed.
 */

import React from 'react';

export default function PlannedAutomationPanel({
  summary = null,
  onOptions = null,
  onPreview = null,
  onExplain = null
}) {
  if (!summary || !Array.isArray(summary.items) || summary.items.length === 0) {
    return null;
  }

  const groups = [];
  const seenGroups = new Set();
  summary.items.forEach((item) => {
    const group = item.group || 'Components';
    if (!seenGroups.has(group)) {
      seenGroups.add(group);
      groups.push(group);
    }
  });

  return (
    <section
      className="ado-planned-automation"
      data-testid="planned-automation"
      aria-label="Planned Automation"
    >
      <div className="ado-planned-automation-header">
        <h3 className="ado-planned-automation-title">Planned Automation</h3>
        <span className="ado-planned-automation-count" data-testid="planned-automation-count">
          {summary.items.length}
          {' '}
          {summary.items.length === 1 ? 'item' : 'items'}
        </span>
      </div>

      {groups.map((group) => {
        const groupItems = summary.items.filter((item) => (item.group || 'Components') === group);
        return (
          <div key={group} className="ado-planned-automation-group">
            <div className="ado-planned-automation-group-label">{group}</div>
            <ul className="ado-planned-automation-list">
              {groupItems.map((item) => (
                <li key={item.id} data-planned-id={item.id}>
                  <div className="ado-planned-automation-item">
                    <input
                      type="checkbox"
                      checked
                      disabled
                      readOnly
                      aria-label={`${item.label} is part of this run`}
                    />
                    <span className="ado-planned-automation-item-body">
                      <span className="ado-planned-automation-item-label">{item.label}</span>
                      {item.detail ? (
                        <span className="ado-planned-automation-item-detail">{item.detail}</span>
                      ) : null}
                      {item.runsDuringBootstrap ? (
                        <span
                          className="ado-planned-automation-item-warn"
                          role="status"
                          title={item.executionBadge || 'Runs during Bootstrap and may modify the target cluster.'}
                        >
                          Changes the cluster
                        </span>
                      ) : null}
                    </span>
                    <span className="ado-planned-automation-item-actions">
                      <button
                        type="button"
                        className="ado-playbook-text-link"
                        onClick={() => onOptions?.(item)}
                      >
                        Options
                      </button>
                      <span className="ado-playbook-text-sep" aria-hidden="true">|</span>
                      <button
                        type="button"
                        className="ado-playbook-text-link"
                        onClick={() => onPreview?.(item)}
                      >
                        Preview
                      </button>
                      <span className="ado-playbook-text-sep" aria-hidden="true">|</span>
                      <button
                        type="button"
                        className="ado-playbook-text-link"
                        onClick={() => onExplain?.(item)}
                      >
                        Explain
                      </button>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        );
      })}

    </section>
  );
}
