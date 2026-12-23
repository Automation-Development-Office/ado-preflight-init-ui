import React, { useEffect, useMemo, useState } from 'react';
import {
  Button,
  Checkbox,
  FormGroup,
  Grid,
  GridItem,
  TextInput
} from '@patternfly/react-core';
import {
  grafanaOidcAttachGroupsScope,
  grafanaOidcCallbackUrl,
  grafanaOidcConnectionFingerprint,
  grafanaOidcDiscoveryCredentials,
  grafanaOidcGroupsScopeReport,
  grafanaOidcIssuerFromHostRealm,
  grafanaOidcListedClients,
  grafanaOidcMissingDiscoveryFields,
  grafanaOidcRedirectCheck,
  grafanaOidcRoleMappingRequiresGroups,
  grafanaOidcSkipTls,
  resolveGrafanaOidcSettings,
  savedRhbkConnection
} from './grafanaOidc.mjs';
import { FIELD_STATE } from './keycloakShared.mjs';

async function postJson(url, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  return { ok: response.ok, status: response.status, payload };
}

function patchOidc(prev, patch) {
  const copy = JSON.parse(JSON.stringify(prev));
  if (!copy.component_config) copy.component_config = {};
  if (!copy.component_config.grafana) copy.component_config.grafana = {};
  if (!copy.component_config.grafana.oidc) copy.component_config.grafana.oidc = {};
  Object.assign(copy.component_config.grafana.oidc, patch);
  return copy;
}

/**
 * Compact Grafana OIDC form. Discovery uses POST /api/keycloak/discover and
 * POST /api/rhbk/keycloak/connection-test. It never writes Keycloak.
 */
export function GrafanaOidcPanel({
  data,
  setData,
  renderSecretTextInput,
  mutedTextColor
}) {
  const oidc = data?.component_config?.grafana?.oidc || {};
  const settings = resolveGrafanaOidcSettings(data);
  const saved = savedRhbkConnection(data);
  const fingerprint = grafanaOidcConnectionFingerprint(data);
  const skipTls = grafanaOidcSkipTls(data);

  const [busy, setBusy] = useState('');
  const [connection, setConnection] = useState({ status: '', message: '', fingerprint: '' });
  const [discovery, setDiscovery] = useState(null);
  const [problem, setProblem] = useState('');
  const [clients, setClients] = useState([]);

  useEffect(() => {
    if (connection.fingerprint && connection.fingerprint !== fingerprint) {
      setConnection({ status: '', message: '', fingerprint: '' });
    }
    if (discovery && discovery.fingerprint !== fingerprint) {
      setDiscovery(null);
      setClients([]);
      setProblem('');
    }
  }, [fingerprint, connection.fingerprint, discovery]);

  const liveConnection = connection.fingerprint === fingerprint ? connection : { status: '', message: '' };

  const setOidc = (patch) => setData((prev) => patchOidc(prev, patch));

  const displayedUrl = oidc.keycloak_url || oidc.keycloak_hostname || settings.keycloakUrl || '';
  const displayedRealm = oidc.realm || settings.realm || '';
  const displayedUser = oidc.admin_user || settings.adminUser || '';
  const displayedPassword = oidc.admin_password || (settings.passwordSource === 'rhbk' ? settings.adminPassword : '') || '';

  const discoveryBody = (retrieveSecret, clientId, inspectClient = false) => {
    const creds = grafanaOidcDiscoveryCredentials(data, { readSecret: retrieveSecret === true });
    const username = creds.username || settings.adminUser;
    const password = creds.password || settings.adminPassword;
    const inherited = creds.source === 'rhbk';
    const selectedId = (retrieveSecret || inspectClient) ? (clientId || settings.clientId) : '';
    const extended = username && password
      ? {
        enabled: true,
        username,
        password,
        token: creds.token || '',
        admin_realm: 'master',
        client_id: selectedId,
        retrieve_secret: retrieveSecret === true,
        credential_source: inherited ? 'rhbk' : '',
        inherited_host: inherited ? (creds.inheritedHost || settings.hostname) : ''
      }
      : { enabled: false };
    return {
      url: creds.url || settings.keycloakUrl,
      realm: settings.realm,
      tls: { mode: settings.tlsMode },
      extended
    };
  };

  const missingFor = (forDiscover) => grafanaOidcMissingDiscoveryFields(data, { forDiscover });

  const explainMissing = (forDiscover) => {
    const missing = missingFor(forDiscover);
    if (!missing.length) return '';
    return `${forDiscover ? 'Discover Clients' : 'Test Connection'} needs ${missing.join(', ')}.`;
  };

  const testConnection = async () => {
    const missing = explainMissing(false);
    if (missing) {
      setProblem(missing);
      return;
    }
    setBusy('test');
    setProblem('');
    const creds = grafanaOidcDiscoveryCredentials(data);
    try {
      const answer = await postJson('/api/rhbk/keycloak/connection-test', {
        hostname: settings.hostname,
        realm: settings.realm,
        admin_user: creds.username || settings.adminUser,
        admin_password: creds.password || settings.adminPassword,
        tls: { mode: settings.tlsMode }
      });
      if (!answer.ok || answer.payload?.ok !== true) {
        setConnection({
          status: 'error',
          message: `Failed — ${answer.payload?.error || answer.payload?.summary || 'Keycloak connection failed.'}`,
          fingerprint
        });
        return;
      }
      setConnection({
        status: 'success',
        message: answer.payload.summary || 'Connected — Admin API access verified',
        fingerprint
      });
    } catch {
      setConnection({
        status: 'error',
        message: 'Failed — Keycloak could not be reached from Preflight.',
        fingerprint
      });
    } finally {
      setBusy('');
    }
  };

  const discoverClients = async ({ retrieveSecret = false, clientId } = {}) => {
    const missing = explainMissing(true);
    if (missing) {
      setProblem(missing);
      return;
    }
    setBusy(retrieveSecret ? 'secret' : 'discover');
    setProblem('');
    const body = discoveryBody(retrieveSecret, clientId);
    const answer = await postJson('/api/keycloak/discover', body);
    setBusy('');
    if (!answer.ok) {
      setDiscovery(null);
      setClients([]);
      setProblem(answer.payload?.error || 'Discovery could not be started.');
      return;
    }
    const result = answer.payload || {};
    if (result.error) {
      setDiscovery({ ...result, fingerprint });
      setProblem(result.error.message || 'Keycloak could not be read.');
      return;
    }
    const listed = grafanaOidcListedClients(result);
    setClients(listed);
    const selected = retrieveSecret
      ? (listed.find((row) => row.clientId === (clientId || settings.clientId)) || null)
      : null;
    const issuerField = (result.fields || []).find((field) => field.id === 'issuer');
    const secretField = (result.fields || []).find((field) => field.id === 'secret');
    const completeIssuer = issuerField?.value
      || grafanaOidcIssuerFromHostRealm(settings.hostname, settings.realm)
      || settings.derivedIssuer;
    const next = {};
    if (retrieveSecret && selected?.clientId) {
      next.client_id = selected.clientId;
      if (completeIssuer) {
        next.issuer = completeIssuer;
        next.issuer_derived = completeIssuer;
        next.issuer_manual = false;
      }
      if (secretField?.state === FIELD_STATE.discovered && secretField.value) {
        next.client_secret = secretField.value;
        next.client_secret_manual = true;
        next.fetch_secret_from_rhbk = false;
      }
    }
    if (Object.keys(next).length) setOidc(next);

    const redirect = selected
      ? grafanaOidcRedirectCheck(selected.redirectUris, data)
      : { status: 'not_checked', detail: listed.length ? 'Choose Use Client to fill the client ID, secret and issuer.' : 'No OpenID Connect client was listed.', callback: grafanaOidcCallbackUrl(data) };

    let groupsResult = result;
    let groupsClient = selected;
    if (!retrieveSecret && settings.clientId) {
      const inspect = await postJson('/api/keycloak/discover', discoveryBody(false, settings.clientId, true));
      if (inspect.ok && inspect.payload && !inspect.payload.error) {
        groupsResult = inspect.payload;
        const inspected = grafanaOidcListedClients(inspect.payload);
        groupsClient = inspected.find((row) => row.clientId === settings.clientId) || groupsClient;
      }
    }

    setDiscovery({
      fingerprint,
      issuer: completeIssuer,
      issuerState: issuerField?.state || '',
      clientsState: result.extended?.clientsState || '',
      client: selected || groupsClient,
      redirect,
      secretState: secretField?.state || '',
      secretDetail: secretField?.detail || '',
      groupsScope: grafanaOidcGroupsScopeReport(groupsResult, data),
      summary: result.tls?.note || '',
      warnings: result.warnings || [],
      extendedError: result.extended && !result.extended.signedIn ? result.extended.error?.message : ''
    });
    if (retrieveSecret && selected && !(secretField?.state === FIELD_STATE.discovered && secretField.value)) {
      setProblem(secretField?.detail || 'The selected client secret could not be read. Enter the secret yourself if needed.');
    }
  };

  const useClient = (clientId) => {
    discoverClients({ retrieveSecret: true, clientId });
  };

  const changeUrl = (value) => {
    const nextHost = String(value || '').replace(/^https?:\/\//i, '').replace(/\/.*$/, '').trim();
    const patch = {
      keycloak_url: value,
      keycloak_hostname: value,
      issuer_manual: false
    };
    if (saved.hostname && nextHost && nextHost.toLowerCase() !== saved.hostname.toLowerCase()) {
      if (!oidc.admin_password || oidc.admin_password === saved.adminPassword) {
        patch.admin_password = '';
      }
    }
    setOidc(patch);
  };

  const statusColor = liveConnection.status === 'success'
    ? '#3e8635'
    : liveConnection.status === 'error'
      ? '#c9190b'
      : mutedTextColor;

  const inheritNote = useMemo(() => {
    if (!saved.configured) return '';
    if (settings.hostsMatchSaved || (!oidc.keycloak_url && !oidc.keycloak_hostname && saved.hostname)) {
      return `Saved RHBK values are filled in and stay editable${saved.hostname ? ` · ${saved.hostname}` : ''}${saved.realm ? ` · realm ${saved.realm}` : saved.hostname ? ' · realm not saved' : ''}.`;
    }
    return 'This Keycloak URL does not match the saved RHBK host. Enter administrator credentials for this instance.';
  }, [saved, settings.hostsMatchSaved, oidc.keycloak_url, oidc.keycloak_hostname]);

  const confidentialClients = clients.filter((row) => row.publicClient !== true);

  return (
    <Grid hasGutter data-testid="grafana-oidc-panel">
      <GridItem span={12}>
        <Checkbox
          id="grafana-oidc-enabled"
          data-testid="grafana-oidc-enabled"
          label="Enable Grafana OIDC"
          isChecked={oidc.enabled !== false && oidc.enabled !== 'false'}
          onChange={(_, v) => setOidc({ enabled: v === true })}
        />
      </GridItem>
      {oidc.enabled !== false && oidc.enabled !== 'false' && (
        <>
          <GridItem span={12}>
            <div style={{ fontWeight: 700, marginBottom: '8px' }}>Keycloak Configuration</div>
            <div style={{ color: mutedTextColor, fontSize: '13px' }}>
              Use the Keycloak connection below to test and discover clients, or paste the client ID, secret and issuer URL. Discovery is optional. RHBK does not need to be selected for this run.
            </div>
          </GridItem>
          <GridItem span={12}>
            <FormGroup label="Keycloak URL" fieldId="grafana-oidc-keycloak-url">
              <TextInput
                id="grafana-oidc-keycloak-url"
                data-testid="grafana-oidc-keycloak-url"
                value={displayedUrl}
                onChange={(_, v) => changeUrl(v)}
                placeholder="https://keycloak.apps.example.com"
              />
              {inheritNote && (
                <div style={{ color: mutedTextColor, fontSize: '12px', marginTop: '4px' }} data-testid="grafana-oidc-inherited">
                  {inheritNote}
                </div>
              )}
            </FormGroup>
          </GridItem>
          <GridItem span={6}>
            <FormGroup label="Realm" fieldId="grafana-oidc-realm">
              <TextInput
                id="grafana-oidc-realm"
                data-testid="grafana-oidc-realm"
                value={displayedRealm}
                onChange={(_, v) => setOidc({ realm: v, issuer_manual: false })}
              />
            </FormGroup>
          </GridItem>
          <GridItem span={6}>
            <FormGroup label="OIDC Client ID" fieldId="component_config.grafana.oidc.client_id">
              <TextInput
                id="component_config.grafana.oidc.client_id"
                data-testid="grafana-oidc-client-id"
                value={oidc.client_id || ''}
                onChange={(_, v) => setOidc({ client_id: v })}
                placeholder="grafana-client"
              />
            </FormGroup>
          </GridItem>
          <GridItem span={6}>
            <FormGroup label="Administrator username" fieldId="grafana-oidc-admin-user">
              <TextInput
                id="grafana-oidc-admin-user"
                data-testid="grafana-oidc-admin-user"
                value={displayedUser}
                onChange={(_, v) => setOidc({ admin_user: v })}
              />
            </FormGroup>
          </GridItem>
          <GridItem span={6}>
            <FormGroup label="Administrator password">
              {renderSecretTextInput(
                'component_config.grafana.oidc.admin_password',
                displayedPassword,
                (_, v) => setOidc({ admin_password: v }),
                { 'data-testid': 'grafana-oidc-admin-password' }
              )}
            </FormGroup>
          </GridItem>
          <GridItem span={12}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
              <Button
                variant="secondary"
                isDisabled={Boolean(busy)}
                onClick={testConnection}
                data-testid="grafana-oidc-test-connection"
              >
                {busy === 'test' ? 'Testing…' : 'Test Connection'}
              </Button>
              <Button
                variant="secondary"
                isDisabled={Boolean(busy)}
                onClick={() => discoverClients({ retrieveSecret: false })}
                data-testid="grafana-oidc-discover-clients"
              >
                {busy === 'discover' || busy === 'secret' ? 'Discovering…' : 'Discover Clients'}
              </Button>
              <span
                data-testid="grafana-oidc-connection-status"
                role="status"
                style={{ color: statusColor, fontWeight: liveConnection.status ? 600 : 400, fontSize: '13px' }}
              >
                {liveConnection.message || 'Not tested'}
              </span>
            </div>
            {(missingFor(false).length > 0) && (
              <div style={{ color: mutedTextColor, fontSize: '12px', marginTop: '6px' }} data-testid="grafana-oidc-missing-fields">
                {explainMissing(false)} Discover Clients uses the same fields.
              </div>
            )}
          </GridItem>
          {confidentialClients.length > 0 && (
            <GridItem span={12}>
              <div style={{ fontWeight: 600, fontSize: '13px', marginBottom: '6px' }}>Discovered clients</div>
              {confidentialClients.map((row) => (
                <div
                  key={row.clientId}
                  style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '6px' }}
                  data-testid={`grafana-oidc-client-row-${row.clientId}`}
                >
                  <span style={{ fontSize: '13px' }}>
                    {row.name ? `${row.clientId} (${row.name})` : row.clientId}
                  </span>
                  <Button
                    variant="secondary"
                    isDisabled={Boolean(busy)}
                    onClick={() => useClient(row.clientId)}
                    data-testid={`grafana-oidc-use-client-${row.clientId}`}
                  >
                    Use Client
                  </Button>
                </div>
              ))}
              <div style={{ color: mutedTextColor, fontSize: '12px' }}>
                Discover Clients lists existing clients and does not read secrets. Use Client reads that client’s existing secret and fills the client ID, secret and issuer URL. It does not create or change Keycloak.
              </div>
            </GridItem>
          )}

          <GridItem span={12}>
            <FormGroup label="OIDC Client Secret">
              {renderSecretTextInput(
                'component_config.grafana.oidc.client_secret',
                oidc.client_secret || '',
                (_, v) => setOidc({
                  client_secret: v,
                  client_secret_manual: Boolean(String(v || '').trim()),
                  fetch_secret_from_rhbk: !String(v || '').trim()
                }),
                { 'data-testid': 'grafana-oidc-client-secret', placeholder: 'Enter or retrieve client secret' }
              )}
            </FormGroup>
          </GridItem>
          <GridItem span={12}>
            <FormGroup label="OIDC Issuer URL" fieldId="component_config.grafana.oidc.issuer">
              <TextInput
                id="component_config.grafana.oidc.issuer"
                data-testid="grafana-oidc-issuer"
                value={oidc.issuer || settings.issuer || ''}
                onChange={(_, v) => setOidc({
                  issuer: v,
                  issuer_manual: String(v || '').trim() !== String(settings.derivedIssuer || '').trim()
                })}
              />
            </FormGroup>
          </GridItem>
          <GridItem span={12}>
            <Checkbox
              id="grafana-oidc-skip-tls-verify"
              data-testid="grafana-oidc-skip-tls-verify"
              label="Skip TLS verification"
              isChecked={skipTls}
              onChange={(_, v) => setOidc({
                skip_tls_verify: v === true,
                verify_ssl: v !== true
              })}
            />
            <div style={{ color: mutedTextColor, fontSize: '12px', marginTop: '4px' }}>
              Used by Test Connection, discovery, and the Grafana OIDC job. Step 1 global Skip TLS sets this field; this checkbox still wins afterwards.
            </div>
          </GridItem>
          <GridItem span={12}>
            <Checkbox
              id="grafana-oidc-attach-groups-scope"
              data-testid="grafana-oidc-attach-groups-scope"
              label="Attach the existing realm groups client scope to the selected Keycloak client"
              isChecked={grafanaOidcAttachGroupsScope(data)}
              onChange={(_, v) => setOidc({ attach_groups_scope: v === true })}
            />
            <div style={{ color: mutedTextColor, fontSize: '12px', marginTop: '4px' }} data-testid="grafana-oidc-attach-groups-scope-help">
              Default is off. Discovery only reports whether groups is assigned and whether role mapping needs it. Tick this only to authorize Grafana OIDC to attach the existing realm groups scope. Without that authorization, Keycloak is not changed. Manual OIDC still works without Keycloak administrator credentials when the client already allows groups.
              {grafanaOidcRoleMappingRequiresGroups(data) ? ' Group-to-role mapping currently requires the groups scope.' : ''}
            </div>
          </GridItem>

          {problem && (
            <GridItem span={12}>
              <div role="alert" data-testid="grafana-oidc-problem" style={{ color: '#c9190b', fontSize: '13px' }}>
                {problem}
              </div>
            </GridItem>
          )}
          {discovery && discovery.fingerprint === fingerprint && (
            <GridItem span={12}>
              <div data-testid="grafana-oidc-discovery-result" style={{ fontSize: '13px' }}>
                {discovery.issuer && (
                  <div>Issuer: {discovery.issuer}{discovery.issuerState ? ` (${discovery.issuerState})` : ''}</div>
                )}
                {discovery.client && (
                  <div>
                    Client {discovery.client.clientId}
                    {discovery.client.enabled === false ? ' is disabled' : ''}
                    {discovery.client.publicClient ? ' is public and has no secret' : ''}
                    .
                  </div>
                )}
                {discovery.redirect && (
                  <div data-testid="grafana-oidc-redirect-check" data-status={discovery.redirect.status}>
                    Redirect URIs: {discovery.redirect.detail}
                  </div>
                )}
                {discovery.extendedError && (
                  <div>Administrator discovery did not run: {discovery.extendedError}. Public issuer values are still valid.</div>
                )}
                {discovery.secretDetail && discovery.client && (
                  <div>Client secret: {discovery.secretState || 'not checked'}. {discovery.secretDetail}</div>
                )}
                {discovery.groupsScope && (
                  <div data-testid="grafana-oidc-groups-scope" data-assigned={discovery.groupsScope.assigned === true ? 'yes' : (discovery.groupsScope.assigned === false ? 'no' : 'unknown')}>
                    Groups client scope: {discovery.groupsScope.assigned === true ? 'assigned' : (discovery.groupsScope.assigned === false ? 'not assigned' : 'not confirmed')}.
                    {' '}Role mapping {discovery.groupsScope.requires ? 'requires' : 'does not require'} groups.
                    {' '}{discovery.groupsScope.detail}
                  </div>
                )}
                {discovery.summary && <div style={{ color: mutedTextColor }}>{discovery.summary}</div>}
              </div>
            </GridItem>
          )}
        </>
      )}
    </Grid>
  );
}

export default GrafanaOidcPanel;
