import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Button, Dropdown, DropdownItem, DropdownList, Label, MenuToggle, Tooltip
} from '@patternfly/react-core';
import EllipsisVIcon from '@patternfly/react-icons/dist/esm/icons/ellipsis-v-icon';
import ChevronDownIcon from '@patternfly/react-icons/dist/esm/icons/angle-down-icon';
import ChevronRightIcon from '@patternfly/react-icons/dist/esm/icons/angle-right-icon';
import { ChangeList } from './AgentNodeTools.jsx';
import {
  NODE_STATUS, densityForWidth, nodeInterfaceSummary, nodeKey, nodeNetworkLabel, nodeStatus, nodeValidationBody
} from './agentNodes.mjs';
import { errorsForNode } from './openshiftInstallerFlow.mjs';

/**
 * The node inventory on Install OpenShift: one compact row per node, every node collapsed
 * until Edit is pressed, and the full structured editor opening directly under its row.
 *
 * The row status is not a second validation engine. It comes from the existing installer
 * validator, run on the node and network fields only (POST /api/openshift-agent/validate-nodes),
 * and each
 * message is attributed to a node by the existing errorsForNode. See nodeStatus() in
 * agentNodes.mjs for how reported problems map to Ready / Needs configuration / Invalid.
 *
 * Selecting a row never edits it. Nothing here copies a hostname, MAC, IP, disk or BMC value.
 */

const STATUS_COLOR = { ready: 'green', needs_configuration: 'orange', invalid: 'red' };

/**
 * The installer's node checks, re-run shortly after the form changes. The request carries only
 * the node and network fields (see nodeValidationBody); it never carries the pull secret or any
 * other credential. Full validation stays behind the Validate action.
 */
export function useLiveNodeValidation(getBody) {
  const body = JSON.stringify(nodeValidationBody(getBody()));
  const [state, setState] = useState({ phase: 'checking', errors: [] });
  useEffect(() => {
    const controller = new AbortController();
    setState((current) => (current.phase === 'unavailable' ? { ...current, phase: 'checking' } : current));
    const timer = setTimeout(async () => {
      try {
        const response = await fetch('/api/openshift-agent/validate-nodes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
          signal: controller.signal
        });
        const parsed = await response.json().catch(() => null);
        if (!parsed || !Array.isArray(parsed.errors)) {
          setState({ phase: 'unavailable', errors: [] });
          return;
        }
        setState({ phase: 'done', errors: parsed.errors.map(String) });
      } catch (error) {
        if (error?.name !== 'AbortError') setState({ phase: 'unavailable', errors: [] });
      }
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [body]);
  return state;
}

/** The first problem without the node name the row already shows. */
function issueText(error, node, index) {
  const name = String(node.hostname || '').trim();
  let shown = String(error).replace(new RegExp(`^Node ${index + 1} `), '');
  if (name && shown.startsWith(`${name} `)) shown = shown.slice(name.length + 1);
  return shown.charAt(0).toUpperCase() + shown.slice(1);
}

function StatusLabel({ index, phase, status, errors }) {
  if (phase === 'unavailable') {
    return <Label isCompact variant="outline" data-testid={`agent-node-status-${index}`}>Not checked</Label>;
  }
  if (phase === 'checking') {
    return <Label isCompact variant="outline" data-testid={`agent-node-status-${index}`}>Checking</Label>;
  }
  return (
    <Label
      isCompact
      color={STATUS_COLOR[status]}
      data-testid={`agent-node-status-${index}`}
      data-status={status}
      title={errors.join(' ')}
    >
      {NODE_STATUS[status]}
    </Label>
  );
}

function RowMenu({ index, hasPrevious, onMirror }) {
  const [open, setOpen] = useState(false);
  return (
    <Dropdown
      isOpen={open}
      onOpenChange={setOpen}
      onSelect={() => setOpen(false)}
      popperProps={{ position: 'right' }}
      toggle={(toggleRef) => (
        <MenuToggle
          ref={toggleRef}
          variant="plain"
          aria-label={`More actions for node ${index + 1}`}
          data-testid={`agent-node-more-${index}`}
          isExpanded={open}
          onClick={() => setOpen(!open)}
        >
          <EllipsisVIcon />
        </MenuToggle>
      )}
    >
      <DropdownList>
        <DropdownItem
          key="mirror"
          data-testid={`agent-node-mirror-${index}`}
          isDisabled={!hasPrevious}
          description={hasPrevious ? 'Copy network, bond, DNS, labels and taints from the node above' : 'The first node has no node above it'}
          onClick={() => onMirror(index)}
        >
          Mirror previous
        </DropdownItem>
      </DropdownList>
    </Dropdown>
  );
}

/**
 * How much of the table fits the inventory's own width (not the window's, so a side panel or the
 * Assistant narrows it too). Columns that do not fit are not rendered, which keeps the table within
 * its container and the editor row's colSpan equal to the columns actually shown.
 */
function useInventoryDensity(ref) {
  const [density, setDensity] = useState('full');
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const measure = () => setDensity(densityForWidth(element.getBoundingClientRect().width));
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return density;
}

export default function AgentNodeInventory({
  nodes, getBody, selectedKeys, setSelectedKeys, expandedKeys, setExpandedKeys,
  renderEditor, onClone, onRemove, onMirror, onMirrorApply, onMirrorCancel, mirrorPreview,
  removeKey, setRemoveKey, note, mutedTextColor, borderColor
}) {
  const live = useLiveNodeValidation(getBody);
  const headerCheckbox = useRef(null);
  const rootRef = useRef(null);
  const density = useInventoryDensity(rootRef);
  const showInterfaces = density === 'full';
  const showRoleNetwork = density === 'full' || density === 'medium';
  const columnCount = 4 + (showInterfaces ? 1 : 0) + (showRoleNetwork ? 2 : 0);
  const keys = nodes.map((node, index) => nodeKey(node, index));
  const selected = keys.filter((key) => selectedKeys.includes(key));
  const allSelected = nodes.length > 0 && selected.length === nodes.length;

  useEffect(() => {
    if (headerCheckbox.current) headerCheckbox.current.indeterminate = selected.length > 0 && !allSelected;
  });

  const toggleExpanded = (key) => setExpandedKeys((current) => (
    current.includes(key) ? current.filter((item) => item !== key) : [...current, key]
  ));

  return (
    <div className="ado-node-inventory" data-density={density} ref={rootRef} data-testid="agent-node-inventory" style={{ '--ado-inv-border': borderColor }}>
      <div className="ado-node-inventory-bar">
        <span data-testid="agent-nodes-selected-count" style={{ fontSize: 13, color: mutedTextColor }}>
          {selected.length} of {nodes.length} selected
        </span>
        <Button variant="link" size="sm" isInline type="button" data-testid="agent-nodes-select-all"
          isDisabled={allSelected || !nodes.length} onClick={() => setSelectedKeys(keys)}>Select all</Button>
        <Button variant="link" size="sm" isInline type="button" data-testid="agent-nodes-select-none"
          isDisabled={!selected.length} onClick={() => setSelectedKeys([])}>Clear selection</Button>
      </div>

      <table className="ado-node-table" aria-label="Cluster nodes">
        {/* One <col> per shown column; widths are fixed so a cell can never widen the table. */}
        <colgroup>
          <col className="ado-c-select" />
          <col className="ado-c-host" />
          {showRoleNetwork && <col className="ado-c-role" />}
          {showRoleNetwork && <col className="ado-c-network" />}
          {showInterfaces && <col className="ado-c-interfaces" />}
          <col className="ado-c-status" />
          <col className="ado-c-actions" />
        </colgroup>
        <thead>
          <tr>
            <th className="ado-col-select">
              <input
                ref={headerCheckbox}
                type="checkbox"
                checked={allSelected}
                aria-label="Select all nodes"
                data-testid="agent-nodes-select-header"
                onChange={(event) => setSelectedKeys(event.target.checked ? keys : [])}
              />
            </th>
            <th className="ado-col-host">Hostname</th>
            {showRoleNetwork && <th className="ado-col-role">Role</th>}
            {showRoleNetwork && <th className="ado-col-network">Network</th>}
            {showInterfaces && <th className="ado-col-interfaces">Interfaces</th>}
            <th className="ado-col-status">Status</th>
            <th className="ado-col-actions"><span className="ado-visually-hidden">Actions</span></th>
          </tr>
        </thead>
        {nodes.length === 0 && (
          <tbody>
            <tr><td colSpan={columnCount} style={{ color: mutedTextColor, padding: '12px' }} data-testid="agent-nodes-empty">
              No nodes yet. Use Add node or Generate nodes.
            </td></tr>
          </tbody>
        )}
        {nodes.map((node, index) => {
          const key = keys[index];
          const isOpen = expandedKeys.includes(key);
          const isSelected = selectedKeys.includes(key);
          const errors = errorsForNode(live.errors, node, index);
          const status = nodeStatus(errors, node);
          const name = node.hostname || `Node ${index + 1}`;
          const plan = mirrorPreview?.key === key ? mirrorPreview.plan : null;
          const showDetail = isOpen || removeKey === key || plan;
          return (
            <tbody key={node.id || `node-${index}`} className={isOpen ? 'is-open' : undefined}>
              <tr
                className={`ado-node-row${isSelected ? ' is-selected' : ''}`}
                data-testid={`agent-node-row-${index}`}
                data-status={live.phase === 'done' ? status : live.phase}
              >
                <td className="ado-col-select">
                  <input
                    type="checkbox"
                    checked={isSelected}
                    aria-label={`Select ${name}`}
                    data-testid={`agent-node-select-${index}`}
                    onChange={(event) => setSelectedKeys((current) => (event.target.checked
                      ? [...new Set([...current, key])]
                      : current.filter((item) => item !== key)))}
                  />
                </td>
                <td className="ado-col-host">
                  <div className="ado-node-name" data-testid={`agent-node-name-${index}`}>{node.hostname || <em>(no hostname)</em>}</div>
                  {/* Role and network move under the name when their columns do not fit. */}
                  {!showRoleNetwork && (
                    <div className="ado-node-meta" data-testid={`agent-node-meta-${index}`}>
                      {node.role === 'master' ? 'Control plane' : 'Worker'} · {nodeNetworkLabel(node)}
                    </div>
                  )}
                  {live.phase === 'done' && errors.length > 0 && !isOpen && (
                    <div className="ado-node-issue" data-testid={`agent-node-issue-${index}`} title={errors.join(' ')}>
                      {issueText(errors[0], node, index)}{errors.length > 1 ? ` (+${errors.length - 1} more)` : ''}
                    </div>
                  )}
                </td>
                {showRoleNetwork && <td className="ado-col-role" data-testid={`agent-node-role-${index}`}>{node.role === 'master' ? 'Control plane' : 'Worker'}</td>}
                {showRoleNetwork && <td className="ado-col-network" data-testid={`agent-node-network-${index}`}>{nodeNetworkLabel(node)}</td>}
                {showInterfaces && <td className="ado-col-interfaces" data-testid={`agent-node-interfaces-${index}`}>{nodeInterfaceSummary(node)}</td>}
                <td className="ado-col-status">
                  <StatusLabel index={index} phase={live.phase} status={status} errors={errors} />
                </td>
                <td className="ado-col-actions">
                  <Button
                    variant="link"
                    size="sm"
                    type="button"
                    icon={isOpen ? <ChevronDownIcon /> : <ChevronRightIcon />}
                    iconPosition="start"
                    aria-expanded={isOpen}
                    aria-controls={`agent-node-editor-${index}`}
                    aria-label={`${isOpen ? 'Collapse' : 'Edit'} ${name}`}
                    data-testid={`agent-node-edit-${index}`}
                    onClick={() => toggleExpanded(key)}
                  >
                    {isOpen ? 'Collapse' : 'Edit'}
                  </Button>
                  <Tooltip content="Adds a copy with this node's network, bond, DNS, labels and taints. Never its hostname, MAC, IP or disk.">
                    <Button variant="link" size="sm" type="button" aria-label={`Clone ${name}`}
                      data-testid={`agent-node-clone-${index}`} onClick={() => onClone(index)}>Clone</Button>
                  </Tooltip>
                  <Button variant="link" size="sm" type="button" isDanger aria-label={`Remove ${name}`}
                    data-testid={`agent-node-remove-${index}`} onClick={() => setRemoveKey(key)}>Remove</Button>
                  <RowMenu index={index} hasPrevious={index > 0} onMirror={onMirror} />
                </td>
              </tr>
              {showDetail && (
                <tr className="ado-node-detail">
                  <td colSpan={columnCount}>
                    {removeKey === key && (
                      <div className="ado-node-detail-note" data-testid={`agent-node-remove-confirm-${index}`}>
                        Remove {name} from the cluster?{' '}
                        <Button variant="danger" size="sm" type="button" data-testid={`agent-node-remove-yes-${index}`}
                          onClick={() => onRemove(index)}>Remove</Button>{' '}
                        <Button variant="link" size="sm" type="button" onClick={() => setRemoveKey('')}>Keep</Button>
                      </div>
                    )}
                    {plan && (
                      <div className="ado-node-detail-note" data-testid={`agent-node-mirror-preview-${index}`}>
                        {plan.changes.length === 0
                          ? <div>{name} already matches the node above. Nothing to change.</div>
                          : (
                            <>
                              <div>Mirror previous would change these on {name}. Hostname, MAC addresses, IP and disk stay as they are.</div>
                              <ChangeList changes={plan.changes} testId={`agent-node-mirror-changes-${index}`} />
                            </>
                          )}
                        <div style={{ marginTop: 4 }}>
                          {plan.changes.length > 0 && (
                            <Button variant="primary" size="sm" type="button" data-testid={`agent-node-mirror-apply-${index}`}
                              onClick={() => onMirrorApply(index)}>Apply</Button>
                          )}{' '}
                          <Button variant="link" size="sm" type="button" onClick={onMirrorCancel}>Cancel</Button>
                        </div>
                      </div>
                    )}
                    {isOpen && (
                      <div id={`agent-node-editor-${index}`} className="ado-node-editor" data-testid={`agent-node-editor-${index}`}>
                        {errors.length > 0 && live.phase === 'done' && (
                          <ul className="ado-node-errors" data-testid={`agent-node-errors-${index}`}>
                            {errors.map((error) => <li key={error}>{error}</li>)}
                          </ul>
                        )}
                        {renderEditor(index)}
                      </div>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          );
        })}
      </table>
      {note && <div style={{ marginTop: 8, fontSize: 13 }} data-testid="agent-node-note">{note}</div>}
    </div>
  );
}
