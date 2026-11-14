/**
 * Compact Planned Automation block for Step 6 — shown before Bootstrap
 * produces runnable Generated Playbooks. Display-only generation intent;
 * Options / Preview / Explain reuse existing drawers and command preview.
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
        <span
          className={`ado-planned-automation-status is-${String(summary.statusLabel || 'pending')
            .toLowerCase()
            .replace(/\s+/g, '-')}`}
        >
          {summary.statusLabel || 'Not started'}
        </span>
      </div>

      <div className="ado-planned-automation-meta" role="list">
        <span className="ado-planned-automation-chip" role="listitem">
          <span className="ado-planned-automation-chip-label">Operation</span>
          <span className="ado-planned-automation-chip-value">{summary.operation?.label || '—'}</span>
        </span>
        <span className="ado-planned-automation-chip" role="listitem">
          <span className="ado-planned-automation-chip-label">Environment</span>
          <span className="ado-planned-automation-chip-value">{summary.environment}</span>
        </span>
        <span className="ado-planned-automation-chip" role="listitem">
          <span className="ado-planned-automation-chip-label">Mode</span>
          <span className="ado-planned-automation-chip-value">{summary.mode}</span>
        </span>
        {summary.platform && summary.platform !== '—' ? (
          <span className="ado-planned-automation-chip" role="listitem">
            <span className="ado-planned-automation-chip-label">Platform</span>
            <span className="ado-planned-automation-chip-value">{summary.platform}</span>
          </span>
        ) : null}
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
                      aria-label={`${item.label} selected, pending generation`}
                    />
                    <span className="ado-planned-automation-item-body">
                      <span className="ado-planned-automation-item-label">{item.label}</span>
                      {item.detail ? (
                        <span className="ado-planned-automation-item-detail">{item.detail}</span>
                      ) : null}
                      {item.runsDuringBootstrap ? (
                        <span className="ado-planned-automation-item-warn" role="status">
                          {item.executionBadge || 'Runs during Bootstrap — may modify the target cluster.'}
                        </span>
                      ) : item.executionBadge ? (
                        <span className="ado-planned-automation-item-detail">{item.executionBadge}</span>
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

      <p className="ado-planned-automation-footnote">{summary.footnote}</p>
      {summary.target ? (
        <p className="ado-planned-automation-target">
          Target:
          {' '}
          <code>{summary.target}</code>
        </p>
      ) : null}
      <p className="ado-planned-automation-hint">{summary.generationHint}</p>
    </section>
  );
}
