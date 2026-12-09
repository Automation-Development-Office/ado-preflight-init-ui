import React, { useState } from 'react';
import { Button, Checkbox, Tooltip } from '@patternfly/react-core';
import {
  NODE_FIELD_GROUPS, NODE_GROUP_IDS, generateNodes, planApplyToSelected, describeNodeValue, nodeKey
} from './agentNodes.mjs';

/**
 * The toolbar above the node inventory on Install OpenShift: Add node, Generate nodes and
 * Apply to selected. Generate and Apply open a panel only on request. Every bulk action shows
 * what it will change before it changes anything. The inventory table, its selection controls
 * and Clone / Mirror previous / Remove live in AgentNodeInventory.jsx; the rules for all of
 * them are in agentNodes.mjs.
 *
 * Nothing here copies a hostname, MAC address, IP address, disk or BMC value.
 */

/** A list of planned changes, one line each. */
export function ChangeList({ changes, testId }) {
  if (!changes.length) return null;
  return (
    <ul style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: 13 }} data-testid={testId}>
      {changes.map((change) => (
        <li key={change.field}>
          {change.label}: {describeNodeValue(change.from)} {'\u2192'} {describeNodeValue(change.to)}
        </li>
      ))}
    </ul>
  );
}

const panelStyle = (borderColor) => ({
  border: `1px solid ${borderColor}`, borderRadius: 8, padding: '10px 12px', marginBottom: 10
});

export default function AgentNodeTools({
  nodes, topology, selectedKeys, onNodesChange, makeId, onAddNode,
  inputStyle, borderColor, mutedTextColor
}) {
  const [panel, setPanel] = useState('');
  const [generate, setGenerate] = useState({ controlPlane: 0, workers: 2, masterPrefix: 'ocp-m', workerPrefix: 'ocp-w', useFirst: true });
  const [generateNote, setGenerateNote] = useState({ errors: [], done: '' });
  const [sourceKey, setSourceKey] = useState('');
  const [groups, setGroups] = useState([]);
  const [preview, setPreview] = useState(null);

  const keys = nodes.map((node, index) => nodeKey(node, index));
  const selected = keys.filter((key) => selectedKeys.includes(key));
  const label = (key) => {
    const index = keys.indexOf(key);
    return nodes[index]?.hostname || `Node ${index + 1}`;
  };
  const effectiveSource = keys.includes(sourceKey) ? sourceKey : (keys[0] || '');

  const run = () => {
    const result = generateNodes({
      nodes,
      controlPlane: generate.controlPlane,
      workers: generate.workers,
      masterPrefix: generate.masterPrefix,
      workerPrefix: generate.workerPrefix,
      template: generate.useFirst && nodes[0] ? nodes[0] : null,
      topology,
      makeId
    });
    if (!result.ok) {
      setGenerateNote({ errors: result.errors, done: '' });
      return;
    }
    onNodesChange(result.nodes);
    setGenerateNote({
      errors: [],
      done: `Added ${result.added.length} node${result.added.length === 1 ? '' : 's'}: ${result.added.map((node) => node.hostname).join(', ')}. Each needs its own MAC address (and IP or disk where used).`
    });
  };

  const toggleGroup = (group, on) => {
    setPreview(null);
    setGroups((current) => (on ? [...new Set([...current, group])] : current.filter((item) => item !== group)));
  };

  const makePreview = () => {
    setPreview({
      snapshot: JSON.stringify(nodes),
      plan: planApplyToSelected({ nodes, sourceKey: effectiveSource, targetKeys: selected, groups, topology })
    });
  };

  const applyPreview = () => {
    if (!preview?.plan?.ok) return;
    if (preview.snapshot !== JSON.stringify(nodes)) {
      setPreview(null);
      return;
    }
    onNodesChange(preview.plan.nodes);
    setPreview(null);
  };

  const stale = preview && preview.snapshot !== JSON.stringify(nodes);
  const field = { ...inputStyle, width: 'auto', maxWidth: 220 };

  return (
    <div style={{ marginBottom: 12 }} data-testid="agent-node-tools">
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }} data-testid="agent-nodes-toolbar">
        <Tooltip content="Adds a node with default settings and opens it. It copies nothing from another node. Use Clone on a row to copy network and bond settings.">
          <Button variant="primary" size="sm" type="button" data-testid="agent-nodes-add" onClick={onAddNode}>Add node</Button>
        </Tooltip>
        <Button variant="secondary" size="sm" type="button" data-testid="agent-nodes-generate-open"
          aria-expanded={panel === 'generate'}
          onClick={() => setPanel(panel === 'generate' ? '' : 'generate')}>Generate nodes</Button>
        <Button variant="secondary" size="sm" type="button" data-testid="agent-nodes-apply-open"
          aria-expanded={panel === 'apply'}
          onClick={() => { setPreview(null); setPanel(panel === 'apply' ? '' : 'apply'); }}>Apply to selected</Button>
      </div>

      {panel === 'generate' && (
        <div style={panelStyle(borderColor)} data-testid="agent-nodes-generate-panel">
          <div style={{ fontWeight: 600, marginBottom: 6 }}>Generate nodes</div>
          <p style={{ margin: '0 0 8px', fontSize: 13, color: mutedTextColor }}>
            New nodes get free hostnames. MAC addresses, IPs and disks start empty.
          </p>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'end' }}>
            <label style={{ fontSize: 13 }}>Control plane nodes<br />
              <input type="number" min="0" max="50" style={{ ...field, width: 90 }} data-testid="agent-generate-control-plane"
                value={generate.controlPlane} onChange={(e) => setGenerate({ ...generate, controlPlane: e.target.value })} />
            </label>
            <label style={{ fontSize: 13 }}>Name pattern<br />
              <input type="text" style={field} data-testid="agent-generate-master-prefix"
                value={generate.masterPrefix} onChange={(e) => setGenerate({ ...generate, masterPrefix: e.target.value })} />
            </label>
            <label style={{ fontSize: 13 }}>Workers<br />
              <input type="number" min="0" max="50" style={{ ...field, width: 90 }} data-testid="agent-generate-workers"
                value={generate.workers} onChange={(e) => setGenerate({ ...generate, workers: e.target.value })} />
            </label>
            <label style={{ fontSize: 13 }}>Name pattern<br />
              <input type="text" style={field} data-testid="agent-generate-worker-prefix"
                value={generate.workerPrefix} onChange={(e) => setGenerate({ ...generate, workerPrefix: e.target.value })} />
            </label>
          </div>
          <div style={{ marginTop: 8 }}>
            <Checkbox
              id="agent-generate-use-first"
              label="Start from the first node's network, bond, DNS, labels and taints"
              isChecked={generate.useFirst}
              onChange={(_, value) => setGenerate({ ...generate, useFirst: value })}
            />
          </div>
          <div style={{ marginTop: 8 }}>
            <Button variant="primary" size="sm" type="button" data-testid="agent-generate-run" onClick={run}>Generate</Button>
          </div>
          {generateNote.errors.map((error) => (
            <div key={error} style={{ color: '#c9190b', fontSize: 13, marginTop: 6 }} data-testid="agent-generate-error">{error}</div>
          ))}
          {generateNote.done && (
            <div style={{ fontSize: 13, marginTop: 6 }} data-testid="agent-generate-done">{generateNote.done}</div>
          )}
        </div>
      )}

      {panel === 'apply' && (
        <div style={panelStyle(borderColor)} data-testid="agent-nodes-apply-panel">
          <div style={{ fontWeight: 600, marginBottom: 6 }}>Apply to selected</div>
          <p style={{ margin: '0 0 8px', fontSize: 13, color: mutedTextColor }}>
            Copies the settings you choose to the checked nodes. Hostnames, MACs, IPs, disks and BMC values are never copied.
          </p>
          <label style={{ fontSize: 13 }}>Copy from<br />
            <select style={field} data-testid="agent-apply-source" value={effectiveSource}
              onChange={(e) => { setPreview(null); setSourceKey(e.target.value); }}>
              {keys.map((key) => <option key={key} value={key}>{label(key)}</option>)}
            </select>
          </label>
          <div style={{ marginTop: 8, fontSize: 13 }}>Settings to copy</div>
          {NODE_GROUP_IDS.map((group) => (
            <Checkbox
              key={group}
              id={`agent-apply-group-${group}`}
              data-testid={`agent-apply-group-${group}`}
              label={NODE_FIELD_GROUPS[group].label}
              isChecked={groups.includes(group)}
              onChange={(_, value) => toggleGroup(group, value)}
            />
          ))}
          <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
            <Button variant="secondary" size="sm" type="button" data-testid="agent-apply-preview" onClick={makePreview}>Preview</Button>
            <Button variant="primary" size="sm" type="button" data-testid="agent-apply-run"
              isDisabled={!preview?.plan?.ok || stale} onClick={applyPreview}>
              Apply to {selected.filter((key) => key !== effectiveSource).length || 'selected'} node(s)
            </Button>
          </div>
          {stale && (
            <div style={{ fontSize: 13, marginTop: 6 }} data-testid="agent-apply-stale">
              The nodes changed after this preview. Preview again.
            </div>
          )}
          {preview?.plan && !preview.plan.ok && preview.plan.errors.map((error) => (
            <div key={error} style={{ color: '#c9190b', fontSize: 13, marginTop: 6 }} data-testid="agent-apply-error">{error}</div>
          ))}
          {preview?.plan?.ok && !stale && (
            <div style={{ marginTop: 8 }} data-testid="agent-apply-preview-result">
              {preview.plan.skipped.map((item) => (
                <div key={item.group} style={{ color: '#c9190b', fontSize: 13 }} data-testid="agent-apply-skipped">
                  {NODE_FIELD_GROUPS[item.group].label} not applied. {item.reason}
                </div>
              ))}
              {preview.plan.targets.map((target) => (
                <div key={target.key} style={{ fontSize: 13, marginTop: 4 }}>
                  <strong>{target.hostname}</strong>
                  {target.changes.length === 0 && <span> already matches.</span>}
                  <ChangeList changes={target.changes} testId={`agent-apply-changes-${target.key}`} />
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
