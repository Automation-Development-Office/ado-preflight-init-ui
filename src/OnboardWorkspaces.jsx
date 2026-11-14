import React, { useMemo, useState } from 'react';
import {
  Button,
  Checkbox,
  FormGroup,
  Grid,
  GridItem,
  Radio,
  TextInput,
  Title
} from '@patternfly/react-core';
import {
  ONBOARD_PLATFORMS,
  aapOnboardReview,
  applyAapOnboardCardToDraft,
  conceptualOnboardReview,
  defaultOnboardIntent,
  readAapOnboardCard
} from './onboardFlow.mjs';
import { FeatureStatusBadge, DisabledAction } from './FeatureStatus.jsx';
import { FEATURE_STATUS } from './featureStatus.mjs';

function Section({ title, children, borderColor }) {
  return (
    <div style={{
      border: `1px solid ${borderColor}`,
      borderRadius: 8,
      padding: '14px 16px',
      marginBottom: 14,
      background: 'transparent'
    }}
    >
      <div style={{ fontWeight: 700, marginBottom: 12 }}>{title}</div>
      {children}
    </div>
  );
}

function ensureIntent(data) {
  const base = defaultOnboardIntent();
  const intent = data?.onboard_intent || {};
  return {
    openshift: { ...base.openshift, ...(intent.openshift || {}) },
    satellite: { ...base.satellite, ...(intent.satellite || {}) }
  };
}

export default function OnboardWorkspaces({
  platform, // aap | openshift | satellite
  data,
  setData,
  set,
  mutedTextColor,
  borderColor,
  pingAap,
  pingOpenShift,
  aapPingBusy,
  ocpPingBusy
}) {
  const [status, setStatus] = useState('');
  const [preview, setPreview] = useState('');
  const meta = ONBOARD_PLATFORMS[platform] || ONBOARD_PLATFORMS.aap;
  const intent = useMemo(() => ensureIntent(data), [data]);
  const aapCard = useMemo(() => readAapOnboardCard(data), [data]);

  const setIntent = (plat, field, value) => {
    setData(prev => {
      const copy = JSON.parse(JSON.stringify(prev));
      if (!copy.onboard_intent) copy.onboard_intent = defaultOnboardIntent();
      if (!copy.onboard_intent[plat]) copy.onboard_intent[plat] = defaultOnboardIntent()[plat];
      copy.onboard_intent[plat][field] = value;
      return copy;
    });
  };

  const patchAapCard = (patch) => {
    setData(prev => applyAapOnboardCardToDraft(prev, { ...readAapOnboardCard(prev), ...patch }));
  };

  const toast = (msg) => {
    setStatus(msg);
    window.setTimeout(() => setStatus(cur => (cur === msg ? '' : cur)), 4000);
  };

  const runPreview = () => {
    if (platform === 'aap') {
      const review = aapOnboardReview(data);
      setPreview([...review.lines, ...(review.missing.length ? [`Still needed: ${review.missing.join(', ')}`] : ['Ready to Save Configuration, then Run Bootstrap.'])].join('\n'));
      return;
    }
    const review = conceptualOnboardReview(platform, intent[platform]);
    setPreview(review.lines.join('\n'));
  };

  return (
    <div data-onboard-platform={platform}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start', marginBottom: 8 }}>
        <div>
          <Title headingLevel="h2" style={{ margin: 0 }}>{meta.title}</Title>
          <p style={{ color: mutedTextColor, margin: '4px 0 0', fontSize: 14 }}>{meta.subtitle}</p>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'flex-end' }}>
          <FeatureStatusBadge
            status={platform === 'aap' ? FEATURE_STATUS.available : FEATURE_STATUS.under_construction}
            reason={platform === 'aap'
              ? ''
              : 'Under Construction — collection onboard contract pending.'}
          />
          <span style={{
            fontSize: 12,
            color: mutedTextColor,
            border: `1px solid ${borderColor}`,
            borderRadius: 999,
            padding: '4px 10px',
            whiteSpace: 'nowrap'
          }}
          >
            {meta.label} only
          </span>
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
        {platform === 'aap' && (
          <Button
            type="button"
            variant="secondary"
            isDisabled={aapPingBusy}
            onClick={() => {
              if (typeof pingAap === 'function') pingAap();
              else toast('Use Configure AAP → General → Test Connection.');
            }}
          >
            {aapPingBusy ? 'Testing…' : 'Test Connection'}
          </Button>
        )}
        {platform === 'openshift' && (
          <Button
            type="button"
            variant="secondary"
            isDisabled={ocpPingBusy}
            onClick={() => {
              if (typeof pingOpenShift === 'function') pingOpenShift();
              else toast('Enter OpenShift API host/token on Configure OpenShift → General.');
            }}
          >
            {ocpPingBusy ? 'Testing…' : 'Test Connection'}
          </Button>
        )}
        {platform === 'satellite' && (
          <Button
            type="button"
            variant="secondary"
            onClick={() => toast('Satellite discover uses platform config when a Satellite onboard API is added.')}
          >
            Test Connection
          </Button>
        )}
        <Button
          type="button"
          variant="secondary"
          onClick={() => toast(
            platform === 'aap'
              ? 'Discover Existing will list Contoller orgs/teams when wired.'
              : platform === 'openshift'
                ? 'Discover Existing will list namespaces / RoleBindings when wired.'
                : 'Discover Existing will list orgs/locations when wired.'
          )}
        >
          Discover Existing
        </Button>
      </div>

      {platform === 'aap' && (
        <>
          <Section title="Identity & access" borderColor={borderColor}>
            <Grid hasGutter>
              <GridItem span={6}>
                <FormGroup label="Identity source">
                  <select
                    value={aapCard.identity_source}
                    onChange={e => patchAapCard({ identity_source: e.target.value })}
                    style={{ width: '100%', padding: 8 }}
                  >
                    <option value="keycloak">Keycloak / RHBK</option>
                    <option value="local">Local account</option>
                    <option value="existing">Existing platform identity</option>
                  </select>
                </FormGroup>
              </GridItem>
              <GridItem span={6}>
                <FormGroup label="Onboard as">
                  <div style={{ display: 'flex', gap: 16 }}>
                    <Radio id="aap-kind-group" name="aap-kind" label="Group" isChecked={aapCard.onboard_as === 'group'} onChange={() => patchAapCard({ onboard_as: 'group' })} />
                    <Radio id="aap-kind-user" name="aap-kind" label="User" isChecked={aapCard.onboard_as === 'user'} onChange={() => patchAapCard({ onboard_as: 'user' })} />
                  </div>
                </FormGroup>
              </GridItem>
              <GridItem span={6}>
                <FormGroup label="Group / user name">
                  <TextInput value={aapCard.subject} onChange={(_, v) => patchAapCard({ subject: v })} placeholder="platform-admins" />
                </FormGroup>
              </GridItem>
              <GridItem span={6}>
                <FormGroup label="Access level">
                  <select
                    value={aapCard.access_level}
                    onChange={e => patchAapCard({ access_level: e.target.value })}
                    style={{ width: '100%', padding: 8 }}
                  >
                    <option value="org_admin">Organization administrator</option>
                    <option value="execute">Execute</option>
                    <option value="read">Read</option>
                  </select>
                </FormGroup>
              </GridItem>
            </Grid>
          </Section>

          <Section title="AAP resources" borderColor={borderColor}>
            <Checkbox
              id="aap-existing-org"
              label="Use existing organization"
              isChecked={aapCard.use_existing_org === true}
              onChange={(_, checked) => patchAapCard({ use_existing_org: checked === true })}
            />
            <Grid hasGutter style={{ marginTop: 12 }}>
              <GridItem span={6}>
                <FormGroup label="Organization">
                  <TextInput value={aapCard.organization} onChange={(_, v) => patchAapCard({ organization: v })} placeholder="ADO" />
                  <div style={{ color: mutedTextColor, fontSize: 12, marginTop: 4 }}>
                    Writes <code>aap.onboard</code> tenant org (collection-backed).
                  </div>
                </FormGroup>
              </GridItem>
              <GridItem span={6}>
                <FormGroup label="Team name">
                  <TextInput value={aapCard.team_name} onChange={(_, v) => patchAapCard({ team_name: v })} placeholder="platform-admins" />
                </FormGroup>
              </GridItem>
            </Grid>
          </Section>

          <details style={{ border: `1px dashed ${borderColor}`, borderRadius: 8, padding: '10px 14px', marginBottom: 14 }}>
            <summary style={{ cursor: 'pointer', fontWeight: 600, color: '#0066cc' }}>Additional setup (optional)</summary>
            <Grid hasGutter style={{ marginTop: 12 }}>
              <GridItem span={6}>
                <FormGroup label="Project">
                  <TextInput value={aapCard.project} onChange={(_, v) => patchAapCard({ project: v })} placeholder="ADO-project" />
                </FormGroup>
              </GridItem>
              <GridItem span={6}>
                <FormGroup label="Inventory">
                  <TextInput value={aapCard.inventory} onChange={(_, v) => patchAapCard({ inventory: v })} placeholder="ADO-inventory" />
                </FormGroup>
              </GridItem>
              <GridItem span={6}>
                <FormGroup label="Credential">
                  <TextInput value={aapCard.credential} onChange={(_, v) => patchAapCard({ credential: v })} placeholder="(optional — not in onboard contract yet)" />
                </FormGroup>
              </GridItem>
              <GridItem span={6}>
                <FormGroup label="Execution environment">
                  <TextInput value={aapCard.execution_environment} onChange={(_, v) => patchAapCard({ execution_environment: v })} placeholder="(optional)" />
                </FormGroup>
              </GridItem>
            </Grid>
            <p style={{ color: mutedTextColor, fontSize: 12, marginTop: 10 }}>
              Project / inventory / EE update shared AAP resource defaults. Job templates and credentials are not part of the onboard contract yet.
            </p>
          </details>
        </>
      )}

      {platform === 'openshift' && (
        <>
          <Section title="Identity & access" borderColor={borderColor}>
            <Grid hasGutter>
              <GridItem span={6}>
                <FormGroup label="Identity source">
                  <select
                    value={intent.openshift.identity_source}
                    onChange={e => setIntent('openshift', 'identity_source', e.target.value)}
                    style={{ width: '100%', padding: 8 }}
                  >
                    <option value="keycloak_group">Keycloak / RHBK group</option>
                    <option value="ocp_group">OpenShift group</option>
                    <option value="user">User</option>
                  </select>
                  <div style={{ color: mutedTextColor, fontSize: 12, marginTop: 4 }}>
                    Keycloak groups map to OpenShift RBAC — do not recreate locally unless needed.
                  </div>
                </FormGroup>
              </GridItem>
              <GridItem span={6}>
                <FormGroup label="Subject">
                  <TextInput value={intent.openshift.subject} onChange={(_, v) => setIntent('openshift', 'subject', v)} placeholder="platform-admins" />
                </FormGroup>
              </GridItem>
              <GridItem span={6}>
                <FormGroup label="Role">
                  <select
                    value={intent.openshift.role}
                    onChange={e => setIntent('openshift', 'role', e.target.value)}
                    style={{ width: '100%', padding: 8 }}
                  >
                    <option value="admin">admin</option>
                    <option value="edit">edit</option>
                    <option value="view">view</option>
                    <option value="custom">Custom RoleBinding…</option>
                  </select>
                </FormGroup>
              </GridItem>
              <GridItem span={6}>
                <FormGroup label="Binding scope">
                  <div style={{ display: 'flex', gap: 16 }}>
                    <Radio id="ocp-scope-ns" name="ocp-scope" label="Namespace" isChecked={intent.openshift.binding_scope === 'namespace'} onChange={() => setIntent('openshift', 'binding_scope', 'namespace')} />
                    <Radio id="ocp-scope-cluster" name="ocp-scope" label="Cluster" isChecked={intent.openshift.binding_scope === 'cluster'} onChange={() => setIntent('openshift', 'binding_scope', 'cluster')} />
                  </div>
                </FormGroup>
              </GridItem>
            </Grid>
          </Section>
          <Section title="Namespace" borderColor={borderColor}>
            <Checkbox
              id="ocp-existing-ns"
              label="Use existing namespace"
              isChecked={intent.openshift.use_existing_namespace === true}
              onChange={(_, checked) => setIntent('openshift', 'use_existing_namespace', checked === true)}
            />
            <Grid hasGutter style={{ marginTop: 12 }}>
              <GridItem span={6}>
                <FormGroup label="Namespace">
                  <TextInput value={intent.openshift.namespace} onChange={(_, v) => setIntent('openshift', 'namespace', v)} placeholder="team-platform" />
                </FormGroup>
              </GridItem>
              <GridItem span={6}>
                <FormGroup label="Display name">
                  <TextInput value={intent.openshift.display_name} onChange={(_, v) => setIntent('openshift', 'display_name', v)} placeholder="Team Platform" />
                </FormGroup>
              </GridItem>
            </Grid>
          </Section>
          <details style={{ border: `1px dashed ${borderColor}`, borderRadius: 8, padding: '10px 14px', marginBottom: 14 }}>
            <summary style={{ cursor: 'pointer', fontWeight: 600, color: '#0066cc' }}>Additional setup (optional)</summary>
            <Grid hasGutter style={{ marginTop: 12 }}>
              <GridItem span={6}><FormGroup label="ResourceQuota"><TextInput value={intent.openshift.quota} onChange={(_, v) => setIntent('openshift', 'quota', v)} placeholder="(optional)" /></FormGroup></GridItem>
              <GridItem span={6}><FormGroup label="LimitRange"><TextInput value={intent.openshift.limit_range} onChange={(_, v) => setIntent('openshift', 'limit_range', v)} placeholder="(optional)" /></FormGroup></GridItem>
              <GridItem span={6}><FormGroup label="Service account"><TextInput value={intent.openshift.service_account} onChange={(_, v) => setIntent('openshift', 'service_account', v)} placeholder="(optional)" /></FormGroup></GridItem>
              <GridItem span={6}><FormGroup label="NetworkPolicy"><TextInput value={intent.openshift.network_policy} onChange={(_, v) => setIntent('openshift', 'network_policy', v)} placeholder="(optional)" /></FormGroup></GridItem>
            </Grid>
          </details>
          <Section title="RBAC mapping (draft)" borderColor={borderColor}>
            <p style={{ color: mutedTextColor, fontSize: 13, marginTop: 0 }}>
              When automation is wired, ADO will create or reuse the namespace, then bind the subject to the selected role.
              Keycloak groups are mapped to OpenShift RBAC — they are not recreated as local users unless you choose that identity source.
            </p>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: mutedTextColor }}>
              <li>Subject: <code>{intent.openshift.subject || '(empty)'}</code> via {intent.openshift.identity_source}</li>
              <li>Namespace: <code>{intent.openshift.namespace || '(empty)'}</code>{intent.openshift.use_existing_namespace ? ' (existing)' : ' (create if missing)'}</li>
              <li>RoleBinding: <code>{intent.openshift.role}</code> · scope {intent.openshift.binding_scope}</li>
            </ul>
          </Section>
        </>
      )}

      {platform === 'satellite' && (
        <>
          <Section title="Identity & access" borderColor={borderColor}>
            <Grid hasGutter>
              <GridItem span={6}>
                <FormGroup label="Identity source">
                  <select
                    value={intent.satellite.identity_source}
                    onChange={e => setIntent('satellite', 'identity_source', e.target.value)}
                    style={{ width: '100%', padding: 8 }}
                  >
                    <option value="keycloak">Keycloak / RHBK</option>
                    <option value="local">Local Satellite user</option>
                    <option value="external">External auth</option>
                  </select>
                </FormGroup>
              </GridItem>
              <GridItem span={6}>
                <FormGroup label="Onboard as">
                  <div style={{ display: 'flex', gap: 16 }}>
                    <Radio id="sat-kind-group" name="sat-kind" label="Group / usergroup" isChecked={intent.satellite.onboard_as === 'group'} onChange={() => setIntent('satellite', 'onboard_as', 'group')} />
                    <Radio id="sat-kind-user" name="sat-kind" label="User" isChecked={intent.satellite.onboard_as === 'user'} onChange={() => setIntent('satellite', 'onboard_as', 'user')} />
                  </div>
                </FormGroup>
              </GridItem>
              <GridItem span={6}>
                <FormGroup label="Name">
                  <TextInput value={intent.satellite.name} onChange={(_, v) => setIntent('satellite', 'name', v)} placeholder="rhel-admins" />
                </FormGroup>
              </GridItem>
              <GridItem span={6}>
                <FormGroup label="Permission / role">
                  <select
                    value={intent.satellite.permission}
                    onChange={e => setIntent('satellite', 'permission', e.target.value)}
                    style={{ width: '100%', padding: 8 }}
                  >
                    <option value="organization_admin">Organization admin</option>
                    <option value="viewer">Viewer</option>
                    <option value="manager">Manager</option>
                  </select>
                </FormGroup>
              </GridItem>
            </Grid>
          </Section>
          <Section title="Organization & location" borderColor={borderColor}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginBottom: 12 }}>
              <Checkbox id="sat-existing-org" label="Use existing organization" isChecked={intent.satellite.use_existing_org === true} onChange={(_, c) => setIntent('satellite', 'use_existing_org', c === true)} />
              <Checkbox id="sat-existing-loc" label="Use existing location" isChecked={intent.satellite.use_existing_location === true} onChange={(_, c) => setIntent('satellite', 'use_existing_location', c === true)} />
            </div>
            <Grid hasGutter>
              <GridItem span={6}><FormGroup label="Organization"><TextInput value={intent.satellite.organization} onChange={(_, v) => setIntent('satellite', 'organization', v)} placeholder="Default Organization" /></FormGroup></GridItem>
              <GridItem span={6}><FormGroup label="Location"><TextInput value={intent.satellite.location} onChange={(_, v) => setIntent('satellite', 'location', v)} placeholder="Default Location" /></FormGroup></GridItem>
            </Grid>
          </Section>
          <details style={{ border: `1px dashed ${borderColor}`, borderRadius: 8, padding: '10px 14px', marginBottom: 14 }}>
            <summary style={{ cursor: 'pointer', fontWeight: 600, color: '#0066cc' }}>Additional setup (optional)</summary>
            <Grid hasGutter style={{ marginTop: 12 }}>
              <GridItem span={6}><FormGroup label="Host group"><TextInput value={intent.satellite.host_group} onChange={(_, v) => setIntent('satellite', 'host_group', v)} placeholder="(optional)" /></FormGroup></GridItem>
              <GridItem span={6}><FormGroup label="Activation key"><TextInput value={intent.satellite.activation_key} onChange={(_, v) => setIntent('satellite', 'activation_key', v)} placeholder="(optional)" /></FormGroup></GridItem>
              <GridItem span={6}><FormGroup label="Content view"><TextInput value={intent.satellite.content_view} onChange={(_, v) => setIntent('satellite', 'content_view', v)} placeholder="(optional)" /></FormGroup></GridItem>
              <GridItem span={6}><FormGroup label="Lifecycle environment"><TextInput value={intent.satellite.lifecycle_environment} onChange={(_, v) => setIntent('satellite', 'lifecycle_environment', v)} placeholder="(optional)" /></FormGroup></GridItem>
            </Grid>
          </details>
          <Section title="Permission mapping (draft)" borderColor={borderColor}>
            <p style={{ color: mutedTextColor, fontSize: 13, marginTop: 0 }}>
              When automation is wired, ADO will map the identity into the Satellite organization and location with the selected permission.
            </p>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: mutedTextColor }}>
              <li>{intent.satellite.onboard_as}: <code>{intent.satellite.name || '(empty)'}</code> via {intent.satellite.identity_source}</li>
              <li>Organization: <code>{intent.satellite.organization || '(empty)'}</code></li>
              <li>Location: <code>{intent.satellite.location || '(empty)'}</code></li>
              <li>Permission: <code>{intent.satellite.permission}</code></li>
            </ul>
          </Section>
        </>
      )}

      <Section title="Review & automation" borderColor={borderColor}>
        <p style={{ color: mutedTextColor, fontSize: 13, marginTop: 0 }}>
          {platform === 'aap'
            ? 'Inspect proposed tenant maps, then Save Configuration. Bootstrap still runs from Step 6.'
            : 'Forms are usable and store draft intent. Preview summarizes what automation will do once a collection contract exists.'}
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <Button type="button" variant="secondary" onClick={runPreview}>Preview Changes</Button>
          {platform === 'aap' ? (
            <Button
              type="button"
              variant="primary"
              onClick={() => toast('Use Save Configuration in the toolbar, then Bootstrap Execution → Run Bootstrap.')}
            >
              Ready for Bootstrap
            </Button>
          ) : (
            <span style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
              <DisabledAction
                status={FEATURE_STATUS.under_construction}
                reason="Under Construction — collection onboard contract pending."
                variant="primary"
              >
                Generate Automation
              </DisabledAction>
              <span style={{ color: mutedTextColor, fontSize: 12, maxWidth: 280, textAlign: 'right' }}>
                Under Construction — Ansible automation integration pending.
              </span>
            </span>
          )}
        </div>
        {status && <div style={{ color: '#3e8635', fontSize: 12, marginTop: 8 }}>{status}</div>}
        {preview && (
          <pre style={{
            marginTop: 10,
            padding: 10,
            border: `1px solid ${borderColor}`,
            borderRadius: 6,
            whiteSpace: 'pre-wrap',
            fontSize: 12,
            color: mutedTextColor
          }}
          >
            {preview}
          </pre>
        )}
      </Section>

      {typeof set === 'function' ? null : null}
    </div>
  );
}
