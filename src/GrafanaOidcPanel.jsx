import React, { useEffect, useMemo, useState } from 'react';
import {
  Button,
  Checkbox,
  FormGroup,
  FormSelect,
  FormSelectOption,
  Grid,
  GridItem,
  Radio,
  TextInput
} from '@patternfly/react-core';
import {
  grafanaOidcCallbackUrl,
  grafanaOidcConnectionFingerprint,
  grafanaOidcDiscoveryCredentials,
  grafanaOidcListedClients,
  grafanaOidcMode,
  grafanaOidcRedirectCheck,
  grafanaOidcSkipTls,
  resolveGrafanaOidcSettings,
  savedRhbkKeycloakConfigured
} from './grafanaOidc.mjs';
import { rhbkDiscoveryProfile } from './keycloakDiscoveryCredentials.mjs';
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
  const mode = grafanaOidcMode(data);
  const rhbkProfile = rhbkDiscoveryProfile(data?.component_config?.rhbk, data?.openshift?.apps_domain);
  const fingerprint = grafanaOidcConnectionFingerprint(data);
  const configuredAvailable = savedRhbkKeycloakConfigured(data) || rhbkProfile.configured;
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

  const setMode = (nextMode) => {
    const patch = { keycloak_mode: nextMode };
    if (nextMode === 'manual') {
      patch.issuer_manual = true;
      patch.fetch_secret_from_rhbk = false;
      patch.client_secret_manual = true;
      patch.retrieve_client_secret = false;
    } else if (nextMode === 'configured') {
      patch.issuer_manual = oidc.issuer_manual === true;
      if (!oidc.client_secret_manual) patch.fetch_secret_from_rhbk = true;
    } else {
      if (!oidc.client_secret_manual) patch.fetch_secret_from_rhbk = true;
    }
    setOidc(patch);
  };

  const discoveryBody = (retrieveSecret) => {
    const creds = grafanaOidcDiscoveryCredentials(data, { readSecret: retrieveSecret === true });
    const username = creds.username || settings.adminUser;
    const password = creds.password || settings.adminPassword;
    const inherited = creds.source === 'rhbk' || (mode === 'configured' && Boolean(password) && !creds.password);
    const extended = username && password
      ? {
        enabled: true,
        username,
        password,
        token: creds.token || '',
        admin_realm: 'master',
        client_id: settings.clientId,
        retrieve_secret: retrieveSecret === true,
        credential_source: inherited ? 'rhbk' : '',
        inherited_host: inherited ? (creds.inheritedHost || settings.hostname) : ''
      }
      : { enabled: false };
    return {
      url: creds.url || (settings.hostname ? `https://${settings.hostname}` : ''),
      realm: settings.realm,
      tls: { mode: settings.tlsMode },
      extended
    };
  };

  const testConnection = async () => {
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
    setBusy(retrieveSecret ? 'secret' : 'discover');
    setProblem('');
    const body = discoveryBody(retrieveSecret);
    if (body.extended?.enabled) {
      // List clients unless a secret read needs the selected client ID.
      body.extended.client_id = retrieveSecret ? (clientId || settings.clientId) : (clientId || '');
    }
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
    const selected = listed.find((row) => row.clientId === (clientId || settings.clientId)) || (listed.length === 1 ? listed[0] : null);
    const issuerField = (result.fields || []).find((field) => field.id === 'issuer');
    const secretField = (result.fields || []).find((field) => field.id === 'secret');
    const next = {};
    if (issuerField?.value && oidc.issuer_manual !== true) {
      next.issuer = issuerField.value;
      next.issuer_derived = issuerField.value;
    } else if (settings.derivedIssuer && oidc.issuer_manual !== true) {
      next.issuer = settings.derivedIssuer;
      next.issuer_derived = settings.derivedIssuer;
    }
    if (selected?.clientId) next.client_id = selected.clientId;
    if (retrieveSecret && secretField?.state === FIELD_STATE.discovered && secretField.value) {
      next.client_secret = secretField.value;
      next.client_secret_manual = true;
      next.retrieve_client_secret = true;
      next.fetch_secret_from_rhbk = false;
    }
    if (Object.keys(next).length) setOidc(next);

    const redirect = selected
      ? grafanaOidcRedirectCheck(selected.redirectUris, data)
      : { status: 'not_checked', detail: listed.length ? 'Choose a client to inspect redirect URIs.' : 'No OpenID Connect client was listed.', callback: grafanaOidcCallbackUrl(data) };

    setDiscovery({
      fingerprint,
      issuer: issuerField?.value || settings.derivedIssuer,
      issuerState: issuerField?.state || '',
      clientsState: result.extended?.clientsState || '',
      client: selected,
      redirect,
      secretState: secretField?.state || '',
      secretDetail: secretField?.detail || '',
      summary: result.tls?.note || '',
      warnings: result.warnings || [],
      extendedError: result.extended && !result.extended.signedIn ? result.extended.error?.message : ''
    });
  };

  const chooseClient = (clientId) => {
    setOidc({ client_id: clientId });
    discoverClients({ retrieveSecret: oidc.retrieve_client_secret === true, clientId });
  };

  const modeHelp = {
    configured: configuredAvailable
      ? 'Hostname, realm and administrator credentials come from the saved RHBK / Keycloak configuration. RHBK does not need to be selected for this run.'
      : 'No saved Keycloak configuration is on this form. Choose External Keycloak or Manual OIDC, or fill the RHBK hostname and realm without selecting RHBK for execution.',
    external: 'Enter a different Keycloak URL, realm and administrator credentials. Inherited RHBK credentials are not sent to a different host.',
    manual: 'Paste the Grafana OIDC client ID, secret and issuer URL. Discovery is not required.'
  }[mode];

  const statusColor = liveConnection.status === 'success'
    ? '#3e8635'
    : liveConnection.status === 'error'
      ? '#c9190b'
      : mutedTextColor;

  const inheritedSummary = useMemo(() => {
    if (mode !== 'configured') return '';
    if (!settings.hostname && !settings.realm) return 'Inherited from saved RHBK configuration';
    return `Inherited from saved RHBK configuration`;
  }, [mode, settings.hostname, settings.realm]);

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
            <Radio
              id="grafana-oidc-mode-configured"
              data-testid="grafana-oidc-mode-configured"
              name="grafana-oidc-mode"
              label="Use configured Keycloak / RHBK"
              isChecked={mode === 'configured'}
              onChange={() => setMode('configured')}
            />
            <Radio
              id="grafana-oidc-mode-external"
              data-testid="grafana-oidc-mode-external"
              name="grafana-oidc-mode"
              label="Use external Keycloak"
              isChecked={mode === 'external'}
              onChange={() => setMode('external')}
            />
            <Radio
              id="grafana-oidc-mode-manual"
              data-testid="grafana-oidc-mode-manual"
              name="grafana-oidc-mode"
              label="Manual OIDC configuration"
              isChecked={mode === 'manual'}
              onChange={() => setMode('manual')}
            />
            <div style={{ color: mutedTextColor, fontSize: '13px', marginTop: '8px' }}>{modeHelp}</div>
          </GridItem>

          {mode !== 'manual' && (
            <>
              <GridItem span={12}>
                <FormGroup label="Keycloak URL" fieldId="grafana-oidc-keycloak-url">
                  <TextInput
                    id="grafana-oidc-keycloak-url"
                    data-testid="grafana-oidc-keycloak-url"
                    value={mode === 'configured'
                      ? (settings.hostname ? `https://${settings.hostname}` : '')
                      : (oidc.keycloak_url || oidc.keycloak_hostname || '')}
                    isDisabled={mode === 'configured'}
                    onChange={(_, v) => setOidc({
                      keycloak_url: v,
                      keycloak_hostname: v,
                      issuer_manual: false
                    })}
                    placeholder="https://keycloak.apps.example.com"
                  />
                  {mode === 'configured' && (
                    <div style={{ color: mutedTextColor, fontSize: '12px', marginTop: '4px' }} data-testid="grafana-oidc-inherited">
                      {inheritedSummary}
                      {settings.hostname ? ` · ${settings.hostname}` : ''}
                      {settings.realm ? ` · realm ${settings.realm}` : ''}
                    </div>
                  )}
                </FormGroup>
              </GridItem>
              <GridItem span={6}>
                <FormGroup label="Realm" fieldId="grafana-oidc-realm">
                  <TextInput
                    id="grafana-oidc-realm"
                    data-testid="grafana-oidc-realm"
                    value={mode === 'configured' ? settings.realm : (oidc.realm || '')}
                    isDisabled={mode === 'configured'}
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
              {mode === 'external' && (
                <>
                  <GridItem span={6}>
                    <FormGroup label="Keycloak admin user" fieldId="grafana-oidc-admin-user">
                      <TextInput
                        id="grafana-oidc-admin-user"
                        data-testid="grafana-oidc-admin-user"
                        value={oidc.admin_user || ''}
                        onChange={(_, v) => setOidc({ admin_user: v })}
                      />
                    </FormGroup>
                  </GridItem>
                  <GridItem span={6}>
                    <FormGroup label="Keycloak admin password">
                      {renderSecretTextInput(
                        'component_config.grafana.oidc.admin_password',
                        oidc.admin_password || '',
                        (_, v) => setOidc({ admin_password: v }),
                        { 'data-testid': 'grafana-oidc-admin-password' }
                      )}
                    </FormGroup>
                  </GridItem>
                </>
              )}
              <GridItem span={12}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
                  <Button
                    variant="secondary"
                    isDisabled={Boolean(busy) || !settings.hostname || !settings.realm}
                    onClick={testConnection}
                    data-testid="grafana-oidc-test-connection"
                  >
                    {busy === 'test' ? 'Testing…' : 'Test Connection'}
                  </Button>
                  <Button
                    variant="secondary"
                    isDisabled={Boolean(busy) || !settings.hostname || !settings.realm}
                    onClick={() => discoverClients({ retrieveSecret: oidc.retrieve_client_secret === true })}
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
              </GridItem>
              {clients.length > 1 && (
                <GridItem span={12}>
                  <FormGroup label="Discovered clients" fieldId="grafana-oidc-client-choice">
                    <FormSelect
                      id="grafana-oidc-client-choice"
                      data-testid="grafana-oidc-client-choice"
                      value={oidc.client_id || ''}
                      onChange={(_, v) => chooseClient(v)}
                    >
                      <FormSelectOption value="" label="Choose a client…" />
                      {clients.filter((row) => row.publicClient !== true).map((row) => (
                        <FormSelectOption
                          key={row.clientId}
                          value={row.clientId}
                          label={row.name ? `${row.clientId} (${row.name})` : row.clientId}
                        />
                      ))}
                    </FormSelect>
                  </FormGroup>
                </GridItem>
              )}
              <GridItem span={12}>
                <Checkbox
                  id="grafana-oidc-retrieve-secret"
                  data-testid="grafana-oidc-retrieve-secret"
                  label="Allow retrieval of existing client secret"
                  isChecked={oidc.retrieve_client_secret === true}
                  onChange={(_, v) => setOidc({
                    retrieve_client_secret: v === true,
                    fetch_secret_from_rhbk: v === true && oidc.client_secret_manual !== true,
                    client_secret_manual: v === true ? oidc.client_secret_manual === true : oidc.client_secret_manual
                  })}
                />
                <div style={{ color: mutedTextColor, fontSize: '12px', marginTop: '4px' }}>
                  Retrieval is optional and read-only. Leave it unchecked to keep the secret as not checked. Reading a secret does not rotate it or change Keycloak.
                </div>
              </GridItem>
            </>
          )}

          {mode === 'manual' && (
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
          )}

          <GridItem span={12}>
            <FormGroup label="OIDC Client Secret">
              {renderSecretTextInput(
                'component_config.grafana.oidc.client_secret',
                oidc.client_secret || '',
                (_, v) => setOidc({
                  client_secret: v,
                  client_secret_manual: Boolean(String(v || '').trim()),
                  fetch_secret_from_rhbk: !String(v || '').trim() && oidc.retrieve_client_secret === true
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
                {discovery.secretDetail && oidc.retrieve_client_secret === true && (
                  <div>Client secret: {discovery.secretState || 'not checked'}. {discovery.secretDetail}</div>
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
