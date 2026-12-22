import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  ExpandableSection,
  FormGroup,
  FormSelect,
  FormSelectOption,
  Grid,
  GridItem,
  Label,
  TextArea,
  TextInput
} from '@patternfly/react-core';
import { FIELD_STATE, keycloakTargetFromOidcUrl } from './keycloakShared.mjs';
import {
  discoveryHostsMatch,
  resolveDiscoveryCredentials,
  rhbkDiscoveryProfile
} from './keycloakDiscoveryCredentials.mjs';
import {
  buildReviewRows,
  defaultSelection,
  groupSuggestions,
  selectionToUpdates
} from './keycloakDiscoveryReview.mjs';
import {
  AUTH_STATE,
  authenticatorSignature,
  aapPrerequisites,
  deriveKeycloakAuthStatus
} from './keycloakAuthStatus.mjs';

const STATE_LABEL = {
  [FIELD_STATE.discovered]: { text: 'Discovered', color: 'green' },
  [FIELD_STATE.unverified]: { text: 'Unverified', color: 'orange' },
  [FIELD_STATE.ambiguous]: { text: 'Choose one', color: 'blue' },
  [FIELD_STATE.notDiscovered]: { text: 'Not discovered', color: 'grey' },
  [FIELD_STATE.notChecked]: { text: 'Not checked', color: 'grey' },
  [FIELD_STATE.denied]: { text: 'Access denied', color: 'red' },
  [FIELD_STATE.failed]: { text: 'Failed', color: 'red' }
};

const AUTH_STATE_COLOR = {
  [AUTH_STATE.disabled]: 'grey',
  [AUTH_STATE.configuredLocally]: 'blue',
  [AUTH_STATE.readyToApply]: 'teal',
  [AUTH_STATE.applied]: 'green',
  [AUTH_STATE.needsAttention]: 'red'
};

const CHECK_MARK = { pass: 'Pass', warn: 'Check', fail: 'Fix', not_checked: 'Not checked' };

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

/**
 * Where the Keycloak OIDC setting stands, and the two things the user can do about it:
 * read AAP (GET only) to see whether the authenticator is really there, and send the form to
 * Review and Run through the existing Configure AAP focused run. Nothing here applies anything.
 */
export function KeycloakAuthStatus({ config, aap, onReviewAndApply, mutedTextColor }) {
  const [remote, setRemote] = useState(null);
  const [busy, setBusy] = useState(false);
  const signature = useMemo(() => authenticatorSignature(config), [config]);
  const status = deriveKeycloakAuthStatus({ config, aap, remote });
  const prerequisites = aapPrerequisites(aap);

  const check = async () => {
    setBusy(true);
    const result = await postJson('/api/aap/gateway-authenticator/check', {
      aap: {
        hostname: aap?.hostname,
        oauth_token: aap?.oauth_token,
        admin_username: aap?.admin_username,
        admin_password: aap?.admin_password,
        skip_tls_verify: aap?.skip_tls_verify === true
      },
      keycloak_oidc: {
        name: config.name, slug: config.slug, key: config.key, authorization_url: config.authorization_url,
        access_token_url: config.access_token_url, public_key: config.public_key,
        groups_claim: config.groups_claim, verify_ssl: config.verify_ssl
      }
    });
    setBusy(false);
    if (!result.ok) {
      setRemote({ state: 'error', differences: [], unverifiable: [], message: result.payload?.error || 'The check could not be made.', signature });
      return;
    }
    setRemote({ ...result.payload, signature });
  };

  return (
    <div
      data-testid="kc-status"
      data-state={status.state}
      data-applied-known={status.appliedKnown ? 'true' : 'false'}
      data-secret={status.secretConfirmed ? 'confirmed' : 'unconfirmed'}
      style={{ margin: '12px 0' }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
        <Label color={AUTH_STATE_COLOR[status.state]} data-testid="kc-status-label">{status.label}</Label>
        <span style={{ fontSize: '13px' }} data-testid="kc-status-detail">{status.detail}</span>
      </div>
      {status.notes.map(note => (
        <div key={note} style={{ color: mutedTextColor, fontSize: '12px', marginTop: '4px' }}>{note}</div>
      ))}
      {status.state !== AUTH_STATE.disabled && (
        <div style={{ color: mutedTextColor, fontSize: '12px', marginTop: '4px' }} data-testid="kc-secret-status">
          Client secret: not confirmed. AAP never returns it, so only the other settings can be checked.
        </div>
      )}
      {status.state !== AUTH_STATE.disabled && (
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '8px' }}>
          <Button
            type="button"
            variant="secondary"
            isDisabled={busy || prerequisites.length > 0}
            onClick={check}
            data-testid="kc-check-aap"
          >
            {busy ? 'Checking AAP…' : 'Check in AAP'}
          </Button>
          {onReviewAndApply && (
            <Button
              type="button"
              variant="secondary"
              isDisabled={status.state !== AUTH_STATE.readyToApply && status.state !== AUTH_STATE.needsAttention}
              onClick={onReviewAndApply}
              data-testid="kc-review-apply"
            >
              Review and apply with Configure AAP
            </Button>
          )}
        </div>
      )}
      {status.state !== AUTH_STATE.disabled && (
        <div style={{ color: mutedTextColor, fontSize: '12px', marginTop: '6px' }}>
          Check in AAP only reads. Applying runs through Review and Run, the same focused Configure AAP run as the Next button.
        </div>
      )}
    </div>
  );
}

/**
 * Discover Keycloak settings for the form. Reads only. Shows what Keycloak said, field by field,
 * and writes to the form only the fields the user ticks.
 *
 * Administrator credentials live in this component's memory for one request and are cleared as
 * soon as the answer arrives. They are never put in the form data, so they cannot be saved,
 * exported or sent anywhere except that one request.
 */
export function KeycloakDiscoveryPanel({
  config,
  aap,
  rhbk,
  appsDomain,
  onApply,
  renderSecretTextInput,
  mutedTextColor,
  isDark
}) {
  const seeded = useMemo(
    () => keycloakTargetFromOidcUrl(config.authorization_url || config.access_token_url),
    [config.authorization_url, config.access_token_url]
  );
  const rhbkProfile = useMemo(
    () => rhbkDiscoveryProfile(rhbk, appsDomain),
    [rhbk, appsDomain]
  );
  const [url, setUrl] = useState(seeded.url || (rhbkProfile.hostname ? `https://${rhbkProfile.hostname}` : ''));
  const [realm, setRealm] = useState(seeded.realm || rhbkProfile.realm);
  const [tlsMode, setTlsMode] = useState('verify');
  const [caPem, setCaPem] = useState('');
  const [useAdmin, setUseAdmin] = useState(false);
  const [useManualAdmin, setUseManualAdmin] = useState(false);
  const [adminUser, setAdminUser] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminToken, setAdminToken] = useState('');
  const [adminRealm, setAdminRealm] = useState('master');
  const [readSecret, setReadSecret] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [result, setResult] = useState(null);
  const [choices, setChoices] = useState({});
  const [selected, setSelected] = useState([]);
  const [applied, setApplied] = useState(null);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    if (!url && seeded.url) setUrl(seeded.url);
    if (!url && !seeded.url && rhbkProfile.hostname) setUrl(`https://${rhbkProfile.hostname}`);
    if (!realm && seeded.realm) setRealm(seeded.realm);
    if (!realm && !seeded.realm && rhbkProfile.realm) setRealm(rhbkProfile.realm);
  }, [seeded.url, seeded.realm, rhbkProfile.hostname, rhbkProfile.realm]);

  const hostsMatch = rhbkProfile.configured && discoveryHostsMatch(url, rhbkProfile.hostname);
  const credentials = resolveDiscoveryCredentials({
    discoveryUrl: url,
    rhbk,
    appsDomain,
    useManual: useManualAdmin,
    inspect: useAdmin && (!hostsMatch || useManualAdmin || !rhbkProfile.hasPassword),
    manualUser: adminUser,
    manualPassword: adminPassword,
    manualToken: adminToken,
    readSecret
  });
  const inheritReady = credentials.source === 'rhbk';
  const extendedReady = inheritReady || (useAdmin && (adminToken.trim() || (adminUser.trim() && adminPassword)));
  const secretCheckboxVisible = inheritReady || useAdmin || useManualAdmin;

  const rows = useMemo(
    () => (result ? buildReviewRows({ discovery: result, current: config, choices }) : []),
    [result, config, choices]
  );
  const suggestions = useMemo(() => groupSuggestions(result), [result]);

  const discover = async () => {
    setBusy(true);
    setProblem('');
    setApplied(null);
    const resolved = resolveDiscoveryCredentials({
      discoveryUrl: url,
      rhbk,
      appsDomain,
      useManual: useManualAdmin,
      inspect: useAdmin && (!hostsMatch || useManualAdmin || !rhbkProfile.hasPassword),
      manualUser: adminUser,
      manualPassword: adminPassword,
      manualToken: adminToken,
      readSecret
    });
    if (resolved.sendInherited && !discoveryHostsMatch(url, resolved.inheritedHost)) {
      setBusy(false);
      setProblem('Inherited RHBK administrator credentials are not sent to a different Keycloak host.');
      return;
    }
    const body = {
      url,
      realm,
      tls: { mode: tlsMode, ca_pem: tlsMode === 'ca' ? caPem : '' },
      aap_hostname: aap?.hostname || '',
      extended: resolved.enabled
        ? {
          enabled: true,
          username: resolved.username,
          password: resolved.password,
          token: resolved.token,
          admin_realm: adminRealm,
          client_id: config.key || '',
          retrieve_secret: readSecret === true,
          credential_source: resolved.source,
          inherited_host: resolved.source === 'rhbk' ? resolved.inheritedHost : ''
        }
        : { enabled: false }
    };
    const answer = await postJson('/api/keycloak/discover', body);
    // Manual credentials were for that one request. Inherited RHBK values stay in the form.
    setAdminPassword('');
    setAdminToken('');
    setBusy(false);
    if (!answer.ok) {
      setResult(null);
      setProblem(answer.payload?.error || 'Discovery could not be started.');
      return;
    }
    const next = answer.payload;
    setResult(next);
    setChoices({});
    setSelected(defaultSelection(buildReviewRows({ discovery: next, current: config, choices: {} })));
  };

  const toggle = (id, on) => setSelected(prev => (on ? [...new Set([...prev, id])] : prev.filter(entry => entry !== id)));

  const choose = (id, value) => {
    setChoices(prev => ({ ...prev, [id]: value }));
    toggle(id, Boolean(value));
  };

  const applySelected = () => {
    const outcome = selectionToUpdates({ rows, selected, discovery: result });
    if (Object.keys(outcome.updates).length) onApply(outcome.updates);
    setApplied(outcome);
    setSelected([]);
  };

  const counts = useMemo(() => {
    const tally = {};
    rows.filter(row => !row.referenceOnly).forEach(row => { tally[row.state] = (tally[row.state] || 0) + 1; });
    return tally;
  }, [rows]);

  const preBox = { fontSize: '12px', color: mutedTextColor };

  return (
    <div data-testid="kc-discovery" style={{ margin: '12px 0' }}>
      <datalist id="kc-group-suggestions">
        {suggestions.values.map(value => <option key={value} value={value} />)}
      </datalist>
      <ExpandableSection
        toggleText="Discover configuration from Keycloak"
        isExpanded={open}
        onToggle={(_, expanded) => setOpen(expanded)}
        data-testid="kc-discovery-section"
      >
        <div style={{ ...preBox, marginBottom: '8px' }}>
          Reads Keycloak and shows what it finds for review. It never changes Keycloak or AAP, and it fills the form only with the values you tick.
        </div>
        <Grid hasGutter>
          <GridItem span={6}>
            <FormGroup label="Keycloak URL" fieldId="kc-discovery-url">
              <TextInput
                id="kc-discovery-url"
                data-testid="kc-url"
                value={url}
                onChange={(_, v) => setUrl(v)}
                placeholder="https://keycloak.apps.example.com"
              />
            </FormGroup>
          </GridItem>
          <GridItem span={3}>
            <FormGroup label="Realm" fieldId="kc-discovery-realm">
              <TextInput
                id="kc-discovery-realm"
                data-testid="kc-realm"
                value={realm}
                onChange={(_, v) => setRealm(v)}
                placeholder="myrealm"
              />
            </FormGroup>
          </GridItem>
          <GridItem span={3} style={{ display: 'flex', alignItems: 'flex-end' }}>
            <Button
              type="button"
              variant="primary"
              isDisabled={busy || !url.trim() || !realm.trim()}
              onClick={discover}
              data-testid="kc-discover"
            >
              {busy ? 'Discovering…' : 'Discover configuration'}
            </Button>
          </GridItem>
          <GridItem span={6}>
            <FormGroup label="Preflight to Keycloak TLS" fieldId="kc-discovery-tls">
              <FormSelect
                id="kc-discovery-tls"
                data-testid="kc-tls-mode"
                value={tlsMode}
                onChange={(_, v) => setTlsMode(v)}
              >
                <FormSelectOption value="verify" label="Verify the certificate (default)" />
                <FormSelectOption value="ca" label="Verify with the Keycloak CA certificate below" />
                <FormSelectOption value="skip" label="Skip verification for this check (lab only)" />
              </FormSelect>
            </FormGroup>
          </GridItem>
          {tlsMode === 'ca' && (
            <GridItem span={12}>
              <FormGroup label="Keycloak CA certificate (PEM, public certificate only)" fieldId="kc-discovery-ca">
                <TextArea
                  id="kc-discovery-ca"
                  data-testid="kc-ca-pem"
                  value={caPem}
                  onChange={(_, v) => setCaPem(v)}
                  rows={4}
                  placeholder="-----BEGIN CERTIFICATE-----"
                />
                <div style={preBox}>Used for this check only. It is not saved.</div>
              </FormGroup>
            </GridItem>
          )}
          {tlsMode === 'skip' && (
            <GridItem span={12}>
              <Alert isInline variant="warning" title="The Keycloak certificate will not be verified for this check" data-testid="kc-skip-warning">
                Use this only on a lab you control. It does not change the AAP gateway TLS setting below.
              </Alert>
            </GridItem>
          )}
          <GridItem span={12}>
            {rhbkProfile.configured ? (
              <div
                data-testid="kc-rhbk-inherit"
                data-hosts-match={hostsMatch ? 'true' : 'false'}
                data-credential-source={credentials.source}
                style={{
                  border: '1px solid #d2d2d2',
                  borderRadius: '6px',
                  padding: '10px 12px',
                  marginBottom: '10px',
                  fontSize: '13px'
                }}
              >
                {hostsMatch ? (
                  <>
                    <strong>Inherited from RHBK.</strong> Discovery target matches the configured RHBK instance
                    ({rhbkProfile.hostname}, realm {rhbkProfile.realm || 'not set'}).
                    Administrator user {rhbkProfile.adminUser || 'not set'}; password from the RHBK section
                    {rhbkProfile.hasPassword ? '' : ' (not set)'}.
                    Inherited credentials are used only for this matching host.
                  </>
                ) : (
                  <>
                    <strong>Different Keycloak host.</strong> The discovery URL does not match the configured RHBK
                    hostname ({rhbkProfile.hostname}). Administrator credentials from the RHBK section will not be sent.
                    Enter credentials for this Keycloak instance if you want to inspect clients.
                  </>
                )}
              </div>
            ) : null}
            {hostsMatch && rhbkProfile.hasPassword ? (
              <Checkbox
                id="kc-discovery-manual-admin"
                data-testid="kc-use-manual-admin"
                label="Use different administrator credentials for this discovery"
                isChecked={useManualAdmin}
                onChange={(_, v) => setUseManualAdmin(v === true)}
              />
            ) : (
              <Checkbox
                id="kc-discovery-admin"
                data-testid="kc-use-admin"
                label="Also inspect clients, groups and mappers with administrator access (optional)"
                isChecked={useAdmin}
                onChange={(_, v) => setUseAdmin(v === true)}
              />
            )}
            {(useAdmin || useManualAdmin) && (
              <div style={{ marginTop: '8px' }} data-testid="kc-admin-fields">
                <div style={{ ...preBox, marginBottom: '8px' }}>
                  Use a least-privilege account (view-clients, query-groups, and manage-clients only if you want the secret read) or a short-lived token.
                  Credentials are sent to Preflight for this one request, never saved or exported, and cleared when the answer arrives.
                </div>
                <Grid hasGutter>
                  <GridItem span={4}>
                    <FormGroup label="Administrator user name" fieldId="kc-admin-user">
                      <TextInput id="kc-admin-user" data-testid="kc-admin-user" value={adminUser} onChange={(_, v) => setAdminUser(v)} autoComplete="off" />
                    </FormGroup>
                  </GridItem>
                  <GridItem span={4}>
                    <FormGroup label="Administrator password">
                      {renderSecretTextInput(
                        'ui.keycloak_discovery.admin_password',
                        adminPassword,
                        (_, v) => setAdminPassword(v),
                        { autoComplete: 'new-password', 'data-testid': 'kc-admin-password' }
                      )}
                    </FormGroup>
                  </GridItem>
                  <GridItem span={4}>
                    <FormGroup label="Administrator realm" fieldId="kc-admin-realm">
                      <TextInput id="kc-admin-realm" data-testid="kc-admin-realm" value={adminRealm} onChange={(_, v) => setAdminRealm(v)} />
                    </FormGroup>
                  </GridItem>
                  <GridItem span={12}>
                    <FormGroup label="Or a short-lived access token (used instead of the password)">
                      {renderSecretTextInput(
                        'ui.keycloak_discovery.admin_token',
                        adminToken,
                        (_, v) => setAdminToken(v),
                        { autoComplete: 'off', 'data-testid': 'kc-admin-token' }
                      )}
                    </FormGroup>
                  </GridItem>
                </Grid>
              </div>
            )}
            {secretCheckboxVisible ? (
              <div style={{ marginTop: '8px' }} data-testid="kc-read-secret-wrap">
                <Checkbox
                  id="kc-read-secret"
                  data-testid="kc-read-secret"
                  label="Also read the client secret (needs manage-clients; reading does not rotate it)"
                  isChecked={readSecret}
                  isDisabled={!extendedReady}
                  onChange={(_, v) => setReadSecret(v === true)}
                />
                <div style={preBox}>
                  Secret retrieval is optional. Leave it unchecked to keep the Client secret row as Not checked.
                  The client is the one named in Client ID (KEY) below. Leave Client ID empty to list the clients and choose one.
                </div>
              </div>
            ) : (
              <div style={{ ...preBox, marginTop: '8px' }} data-testid="kc-read-secret-help">
                To read the client secret, use inherited RHBK administrator credentials on the matching Keycloak host,
                or tick administrator inspection and enter credentials for this instance. Secret retrieval stays optional.
              </div>
            )}
          </GridItem>
        </Grid>
      </ExpandableSection>

      {problem && (
        <Alert isInline variant="danger" title="Discovery did not run" data-testid="kc-problem" style={{ marginTop: '8px' }}>
          {problem}
        </Alert>
      )}

      {result && (
        <div data-testid="kc-result" style={{ marginTop: '12px' }}>
          {result.error && (
            <Alert isInline variant="danger" title="Keycloak could not be read" data-testid="kc-result-error">
              {result.error.message}
            </Alert>
          )}
          {result.extended && !result.extended.signedIn && (
            <Alert isInline variant="warning" title="Administrator discovery did not run" data-testid="kc-extended-error" style={{ marginTop: '8px' }}>
              {result.extended.error?.message}
              {' '}The public values below are still valid.
            </Alert>
          )}
          {!result.error && (
            <div style={{ fontSize: '13px', marginBottom: '8px' }} data-testid="kc-summary">
              Reviewed {result.target.realmUrl}.{' '}
              {Object.entries(counts).map(([state, count]) => `${count} ${STATE_LABEL[state]?.text.toLowerCase() || state}`).join(', ')}.
              {' '}{result.tls?.note}
            </div>
          )}
          {result.warnings?.map(text => (
            <div key={text} style={{ fontSize: '12px', color: isDark ? '#f0ab00' : '#8a6d3b', marginBottom: '4px' }}>{text}</div>
          ))}
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }} data-testid="kc-review-table">
            <thead>
              <tr style={{ textAlign: 'left' }}>
                <th style={{ padding: '4px 6px' }}>Use</th>
                <th style={{ padding: '4px 6px' }}>Setting</th>
                <th style={{ padding: '4px 6px' }}>Result</th>
                <th style={{ padding: '4px 6px' }}>Keycloak value</th>
                <th style={{ padding: '4px 6px' }}>Form now</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(row => (
                <tr key={row.id} data-testid={`kc-row-${row.id}`} data-state={row.state} data-relation={row.relation} style={{ verticalAlign: 'top', borderTop: '1px solid #d2d2d2' }}>
                  <td style={{ padding: '6px' }}>
                    {row.referenceOnly ? (
                      <span style={preBox}>reference</span>
                    ) : (
                      <Checkbox
                        id={`kc-use-${row.id}`}
                        data-testid={`kc-use-${row.id}`}
                        aria-label={`Use discovered ${row.label}`}
                        isChecked={selected.includes(row.id)}
                        isDisabled={!row.canApply}
                        onChange={(_, v) => toggle(row.id, v === true)}
                      />
                    )}
                  </td>
                  <td style={{ padding: '6px' }}>{row.label}</td>
                  <td style={{ padding: '6px' }}>
                    <Label color={STATE_LABEL[row.state]?.color || 'grey'} isCompact>{STATE_LABEL[row.state]?.text || row.state}</Label>
                    <div style={preBox}>{row.detail}</div>
                    {row.relation === 'differs' && (
                      <div style={{ ...preBox, color: isDark ? '#f0ab00' : '#8a6d3b' }}>
                        The form holds a different value. It is kept unless you tick Use.
                      </div>
                    )}
                  </td>
                  <td style={{ padding: '6px', wordBreak: 'break-all', maxWidth: '280px' }}>
                    {row.ambiguous ? (
                      <FormSelect
                        aria-label={`Choose ${row.label}`}
                        data-testid={`kc-choose-${row.id}`}
                        value={choices[row.id] || ''}
                        onChange={(_, v) => choose(row.id, v)}
                      >
                        <FormSelectOption value="" label="Choose…" />
                        {row.candidates.map(candidate => (
                          <FormSelectOption
                            key={candidate.value}
                            value={candidate.value}
                            label={candidate.label || (candidate.kid ? `kid ${candidate.kid} (${candidate.fingerprint})` : candidate.value.slice(0, 24))}
                          />
                        ))}
                      </FormSelect>
                    ) : row.secret && row.discovered ? (
                      renderSecretTextInput(
                        'ui.keycloak_discovery.secret_preview',
                        row.discovered,
                        () => {},
                        { isReadOnly: true, 'aria-label': 'Discovered client secret' }
                      )
                    ) : (
                      <code style={{ fontSize: '12px' }}>
                        {row.discovered
                          ? (row.id === 'public_key' ? `${row.discovered.slice(0, 32)}… (${row.discovered.length} characters)` : row.discovered)
                          : '—'}
                      </code>
                    )}
                  </td>
                  <td style={{ padding: '6px', wordBreak: 'break-all', maxWidth: '240px' }}>
                    {row.secret
                      ? (row.current ? 'set' : '—')
                      : (row.current
                        ? (row.id === 'public_key' ? `${row.current.slice(0, 20)}…` : row.current)
                        : '—')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {result.checks?.length > 0 && (
            <div style={{ marginTop: '10px' }} data-testid="kc-checks">
              <div style={{ fontWeight: 600, fontSize: '13px' }}>Checks</div>
              {result.checks.map(check => (
                <div key={check.id} style={{ fontSize: '12px', marginTop: '2px' }} data-testid={`kc-check-${check.id}`} data-status={check.status}>
                  <strong>{CHECK_MARK[check.status] || check.status}</strong>
                  {' '}{check.label}: {check.detail}
                </div>
              ))}
            </div>
          )}
          {result.groups?.length > 0 && (
            <div style={{ ...preBox, marginTop: '10px' }} data-testid="kc-groups">
              Groups in this realm ({suggestions.style === 'path' ? 'as tokens carry them, with the full path' : 'by name'}):
              {' '}{result.groups.map(group => (suggestions.style === 'path' ? group.path : group.name)).join(', ')}.
              {' '}Preflight does not choose superuser or organization groups. Enter them in the fields below.
            </div>
          )}
          {result.extended?.groupsState === FIELD_STATE.denied && (
            <div style={{ ...preBox, marginTop: '6px' }}>The account cannot list groups.</div>
          )}
          <div style={{ display: 'flex', gap: '8px', marginTop: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
            <Button
              type="button"
              variant="primary"
              isDisabled={!selected.length}
              onClick={applySelected}
              data-testid="kc-apply-selected"
            >
              Apply selected to the form
            </Button>
            <Button type="button" variant="link" onClick={() => { setResult(null); setApplied(null); }} data-testid="kc-clear">
              Clear results
            </Button>
            {applied && (
              <span style={{ fontSize: '13px' }} data-testid="kc-applied">
                Filled {applied.applied.length} field{applied.applied.length === 1 ? '' : 's'}
                {applied.applied.length ? `: ${applied.applied.join(', ')}` : ''}.
                {applied.skipped.length ? ` Skipped: ${applied.skipped.map(entry => `${entry.id} (${entry.reason})`).join('; ')}` : ''}
                {' '}Nothing was changed in Keycloak or AAP.
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default KeycloakDiscoveryPanel;
