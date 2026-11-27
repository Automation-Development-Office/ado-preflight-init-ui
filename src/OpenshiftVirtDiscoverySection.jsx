import React from 'react';
import {
  Button,
  ExpandableSection,
  Label,
  Spinner,
  TextInput
} from '@patternfly/react-core';
import {
  PROVENANCE_LABELS,
  discoverySummary,
  namespaceDetails,
  permissionView,
  readinessView
} from './ocpVirtDiscoveryView.mjs';

const LABEL_COLOR = {
  success: 'green',
  warning: 'orange',
  danger: 'red',
  neutral: 'grey'
};

const PROVENANCE_COLOR = {
  discovered: 'green',
  manual: 'blue',
  not_verified: 'grey',
  unavailable: 'orange'
};

/** Small tag beside a field: where its value stands against discovery. Describes, never edits. */
export function ProvenanceLabel({ kind }) {
  if (!kind) return null;
  return (
    <Label isCompact color={PROVENANCE_COLOR[kind] || 'grey'} data-provenance={kind}>
      {PROVENANCE_LABELS[kind]}
    </Label>
  );
}

const formatTime = (iso) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString();
};

/**
 * Step 4, Section A. Pure display: the form decides when to call onDiscover / onVerify,
 * and nothing here writes a form value.
 */
export default function OpenshiftVirtDiscoverySection({
  connectionReady,
  connectionSource,
  run,
  stale,
  discovery,
  scope,
  namespace,
  readiness,
  readinessBusy,
  onDiscover,
  onCheckReadiness,
  permissions,
  permissionsStale,
  permissionsBusy,
  onVerifyPermissions,
  extraNamespaces,
  onExtraNamespacesChange,
  mutedTextColor,
  borderColor,
  labelWithHelp,
  help
}) {
  const busy = Boolean(run?.busy);
  const summary = run && !busy ? discoverySummary(run) : null;
  const readinessInfo = readinessView(readiness);
  const details = discovery && scope?.namespaceCovered ? namespaceDetails(discovery, namespace) : null;
  const permissionInfo = permissions ? permissionView(permissions, { source: connectionSource }) : null;
  const other = discovery?.otherBootSources;
  const muted = { fontSize: 13, color: mutedTextColor };

  return (
    <div style={{ margin: '0 0 14px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <strong>{labelWithHelp('Discover from the cluster', help.discover)}</strong>
        <Button variant="secondary" isDisabled={!connectionReady || busy} onClick={onDiscover}>
          {busy ? <Spinner size="md" /> : null}
          {busy ? ' Discovering…' : 'Discover OpenShift resources'}
        </Button>
        {!connectionReady && <span style={muted}>Needs an API host and token.</span>}
        {connectionReady && !run && !stale && (
          <span style={muted}>Not discovered yet. Fields accept typed values.</span>
        )}
      </div>

      {stale && (
        <p role="status" style={{ ...muted, margin: '6px 0 0' }}>
          The connection changed since the last discovery. The earlier results are hidden because they
          describe a different cluster or identity. Discover again.
        </p>
      )}

      {summary && (
        <div role="status" style={{ marginTop: 8 }}>
          <Label color={LABEL_COLOR[summary.tone]} isCompact>{summary.tone === 'success' ? 'Complete' : (summary.tone === 'warning' ? 'Partial' : 'Failed')}</Label>
          {' '}
          <span style={{ fontSize: 13 }}>{summary.headline}</span>
          {discovery?.discoveredAt && (
            <div style={muted}>
              Discovered {formatTime(discovery.discoveredAt)}
              {discovery.apiHost ? ` · ${discovery.apiHost}` : ''}
              {discovery.cluster?.version ? ` · Kubernetes ${discovery.cluster.version}` : ''}
              {' · '}
              {connectionSource === 'shared' ? 'shared connection from Step 3' : "this VM's own connection"}
            </div>
          )}
        </div>
      )}

      <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <strong>{labelWithHelp('OpenShift Virtualization readiness', help.readiness)}</strong>
        {readinessInfo
          ? <Label color={LABEL_COLOR[readinessInfo.tone]} isCompact>{readinessInfo.label}</Label>
          : <span style={muted}>Not checked</span>}
        <Button variant="link" isInline isDisabled={!connectionReady || readinessBusy} onClick={onCheckReadiness}>
          {readinessBusy ? 'Checking…' : 'Check readiness only'}
        </Button>
      </div>
      {readinessInfo?.message && <p style={{ margin: '4px 0 0', fontSize: 13 }}>{readinessInfo.message}</p>}
      {readinessInfo?.missingApis.length > 0 && (
        <p style={{ margin: '4px 0 0', fontSize: 13 }}>
          Readiness does not cover these APIs the VM role needs, which this cluster does not serve:
          {' '}{readinessInfo.missingApis.join(', ')}.
        </p>
      )}

      {summary && summary.rows.length > 0 && (
        <ul
          aria-label="Resources found"
          style={{
            listStyle: 'none', margin: '10px 0 0', padding: 0, display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '2px 16px', fontSize: 13
          }}
        >
          {summary.rows.map((row) => (
            <li key={row.key} data-resource={row.key} data-state={row.state}>
              {row.label}: <strong>{row.state === 'ok' ? row.count : row.stateLabel}</strong>
              {row.state === 'ok' && row.truncated ? ' (first page)' : ''}
            </li>
          ))}
        </ul>
      )}

      {summary && summary.notices.length > 0 && (
        <ul style={{ margin: '8px 0 0 18px', fontSize: 13, color: mutedTextColor }}>
          {summary.notices.map((notice) => <li key={notice}>{notice}</li>)}
        </ul>
      )}

      {discovery && scope && !scope.sourceCovered && (
        <p style={{ ...muted, margin: '8px 0 0' }}>
          Boot images were read from {discovery.scope?.sourceNamespace}, which is not the DataSource namespace
          set below. Discover again to read the current one. The image list below is not from discovery.
        </p>
      )}
      {discovery && scope && !scope.namespaceCovered && namespace && (
        <p style={{ ...muted, margin: '8px 0 0' }}>
          Quota, limit range and VM details were read for {(discovery.scope?.namespaces || []).join(', ') || 'no namespace'},
          not {namespace}. Discover again to read {namespace}.
        </p>
      )}
      {details && (
        <div style={{ marginTop: 8, fontSize: 13 }}>
          <strong>{namespace}</strong>
          <ul style={{ margin: '2px 0 0 18px' }}>
            {details.lines.map((line) => <li key={line}>{line}</li>)}
            {details.nameConflict === 'conflict' && (
              <li><strong>A virtual machine with this name already exists in this namespace.</strong></li>
            )}
            {details.nameConflict === 'unknown' && (
              <li>Whether the VM name is already used could not be verified.</li>
            )}
          </ul>
        </div>
      )}

      {other && (
        <ExpandableSection toggleText="Other resources found (not used by the provisioning role)" style={{ marginTop: 8 }}>
          <p style={{ ...muted, margin: '0 0 6px' }}>{other.note}</p>
          <ul style={{ margin: '0 0 0 18px', fontSize: 13 }}>
            {[['pvcs', 'PersistentVolumeClaims'], ['dataVolumes', 'DataVolumes'], ['templates', 'VM templates']].map(([key, label]) => (
              <li key={key} data-other-boot-source={key}>
                {label}: {other[key].state === 'ok'
                  ? `${other[key].count} (${other[key].items.slice(0, 8).map((item) => item.name).join(', ')}${other[key].count > 8 ? ', …' : ''})`
                  : other[key].message || 'None found.'}
              </li>
            ))}
            <li>
              Namespaced instance types: {discovery.instanceTypeDetails?.namespaced?.length ?? 0},
              namespaced preferences: {discovery.instanceTypeDetails?.namespacedPreferences?.length ?? 0}
              {' '}(the role uses cluster-wide ones only).
            </li>
          </ul>
        </ExpandableSection>
      )}

      <div style={{ marginTop: 14, paddingTop: 10, borderTop: `1px solid ${borderColor}` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <strong>{labelWithHelp('Verify create permissions', help.permissions)}</strong>
          <Button
            variant="secondary"
            isDisabled={!connectionReady || !namespace || permissionsBusy}
            onClick={onVerifyPermissions}
          >
            {permissionsBusy ? <Spinner size="md" /> : null}
            {permissionsBusy ? ' Verifying…' : 'Verify create permissions'}
          </Button>
          {!namespace && <span style={muted}>Choose a namespace first.</span>}
        </div>
        <ExpandableSection toggleText="Check more namespaces" style={{ marginTop: 6 }}>
          <TextInput
            id="openshift-virt-permission-extra-namespaces"
            type="text"
            value={extraNamespaces}
            placeholder="Other namespaces, comma separated (up to 4)"
            onChange={(_, v) => onExtraNamespacesChange(v)}
            style={{ maxWidth: 480 }}
          />
        </ExpandableSection>

        {permissionsStale && (
          <p role="status" style={{ ...muted, margin: '6px 0 0' }}>
            The connection, namespace or network mode changed since the last permission check. The earlier
            answer is hidden. Verify again.
          </p>
        )}
        {permissionInfo && (
          <div style={{ marginTop: 8 }} role="status">
            <div style={muted}>
              {permissionInfo.identity}
              {permissions.checkedAt ? ` ${formatTime(permissions.checkedAt)}.` : ''}
              {' '}Nothing was created or changed.
            </div>
            {permissionInfo.namespaces.map((item) => (
              <div key={item.namespace} style={{ marginTop: 6 }} data-permission-namespace={item.namespace}>
                <strong>{item.namespace}</strong>{' '}
                <Label color={LABEL_COLOR[item.tone]} isCompact data-permission-overall={item.overall}>
                  {item.overallLabel}
                </Label>
                <ul style={{ margin: '4px 0 0 18px', fontSize: 13 }}>
                  {item.checks.map((check) => (
                    <li key={check.id} data-permission-check={check.id} data-state={check.state}>
                      {check.label}:{' '}
                      <strong>{check.stateLabel}</strong>
                      {check.requirement === 'optional' ? ' (optional)' : ''}
                      {check.reason ? ` — ${check.reason}` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
