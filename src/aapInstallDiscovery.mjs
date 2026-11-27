/**
 * Install AAP — existing-installation discovery, install modes, and clean-reinstall plans.
 *
 * Read-only planning helpers. Destructive cleanup is executed only when the user
 * explicitly confirms and the UI/server cleanup path runs — never automatically.
 */

export const AAP_INSTALL_MODES = Object.freeze({
  fresh: 'fresh',
  resume: 'resume',
  clean_reinstall: 'clean_reinstall'
});

export const AAP_INSTALL_MODE_LABELS = Object.freeze({
  fresh: 'Fresh Install',
  resume: 'Reuse / Resume Existing',
  clean_reinstall: 'Clean Reinstall'
});

/** Secret name suffixes / patterns owned by AAP platform installs (not generic prefixes). */
export const AAP_ENCRYPTION_SECRET_NAME_RE = Object.freeze([
  /-db-fields-encryption-secret$/i,
  /-gateway-settings$/i,
  /-controller-secret-key$/i,
  /-tower-secret-key$/i
]);

export const AAP_POSTGRES_PVC_NAME_RE = Object.freeze([
  /^postgres-\d+-/i,
  /-postgres-\d+-/i,
  /postgres.*aap/i
]);

const PLATFORM_KIND = 'AnsibleAutomationPlatform';

function list(value) {
  return Array.isArray(value) ? value.filter(Boolean) : [];
}

function meta(obj = {}) {
  return obj.metadata || {};
}

function ownerRefs(obj = {}) {
  return list(meta(obj).ownerReferences);
}

function isOwnedByAapPlatform(obj, platformNames = []) {
  const names = new Set(list(platformNames).map(String));
  return ownerRefs(obj).some((ref) => {
    const kind = String(ref?.kind || '');
    const name = String(ref?.name || '');
    if (kind === PLATFORM_KIND && (!names.size || names.has(name))) return true;
    if (/AutomationController|AutomationHub|EDA|AnsibleAutomationPlatform/i.test(kind)) {
      return true;
    }
    return false;
  });
}

function matchesAny(name, patterns) {
  const n = String(name || '');
  return patterns.some((re) => re.test(n));
}

function resourceRef(obj, kind) {
  const m = meta(obj);
  return {
    apiVersion: obj.apiVersion || '',
    kind: kind || obj.kind || '',
    name: m.name || '',
    namespace: m.namespace || '',
    uid: m.uid || '',
    resourceVersion: m.resourceVersion || '',
    creationTimestamp: m.creationTimestamp || '',
    labels: m.labels || {},
    ownerReferences: ownerRefs(obj).map((r) => ({
      apiVersion: r.apiVersion || '',
      kind: r.kind || '',
      name: r.name || '',
      uid: r.uid || '',
      controller: r.controller === true
    }))
  };
}

function conditionMap(status = {}) {
  const out = {};
  list(status.conditions).forEach((c) => {
    if (!c?.type) return;
    out[c.type] = {
      status: c.status,
      reason: c.reason || '',
      message: c.message || ''
    };
  });
  return out;
}

/**
 * Normalize raw OpenShift list/get payloads into an Install AAP discovery inventory.
 *
 * @param {{
 *   namespace: string,
 *   apiHost?: string,
 *   platformList?: object,
 *   controllerList?: object,
 *   hubList?: object,
 *   edaList?: object,
 *   pvcList?: object,
 *   secretList?: object,
 *   podList?: object,
 *   routeList?: object,
 *   csvList?: object,
 *   errors?: Array<{ path: string, error: string, status?: number }>
 * }} raw
 */
export function buildAapInstallDiscoveryInventory(raw = {}) {
  const namespace = String(raw.namespace || '').trim();
  const errors = list(raw.errors).map((e) => ({
    path: e.path || '',
    error: e.error || String(e),
    status: e.status
  }));
  const permissionDenied = errors.some((e) => /403|401|rejected|RBAC|Forbidden/i.test(
    `${e.status || ''} ${e.error || ''}`
  ));

  const platforms = list(raw.platformList?.items).map((item) => {
    const st = item.status || {};
    const failCond = list(st.conditions).find((c) => c.type === 'Failure') || null;
    const hasSpecDatabase = item.spec?.database != null
      && typeof item.spec.database === 'object';
    // Mis-applied manifests sometimes put database at the CR root (sibling of spec).
    const rootDatabaseMisplaced = item.database != null
      && typeof item.database === 'object'
      && !hasSpecDatabase;
    return {
      ...resourceRef(item, PLATFORM_KIND),
      spec: {
        controllerDisabled: item.spec?.controller?.disabled === true,
        hubDisabled: item.spec?.hub?.disabled === true,
        edaDisabled: item.spec?.eda?.disabled === true,
        lightspeedDisabled: item.spec?.lightspeed?.disabled === true,
        hasDatabase: hasSpecDatabase,
        postgresStorageClass: item.spec?.database?.postgres_storage_class
          || item.spec?.postgres_storage_class
          || '',
        hubStorageType: item.spec?.hub?.storage_type || '',
        hubFileStorageClass: item.spec?.hub?.file_storage_storage_class || ''
      },
      conditions: conditionMap(st),
      failure: failCond,
      ansibleResult: failCond?.ansibleResult || null,
      rootDatabaseMisplaced
    };
  });

  const platformNames = platforms.map((p) => p.name);

  const controllers = list(raw.controllerList?.items).map((i) => resourceRef(i, 'AutomationController'));
  const hubs = list(raw.hubList?.items).map((i) => resourceRef(i, 'AutomationHub'));
  const edas = list(raw.edaList?.items).map((i) => resourceRef(i, 'EDA'));

  const pvcs = list(raw.pvcList?.items).map((item) => {
    const ref = resourceRef(item, 'PersistentVolumeClaim');
    const sc = item.spec?.storageClassName || '';
    const phase = item.status?.phase || '';
    const owned = isOwnedByAapPlatform(item, platformNames)
      || matchesAny(ref.name, AAP_POSTGRES_PVC_NAME_RE)
      || /aap|automation|gateway|postgres/i.test(JSON.stringify(ref.labels || {}));
    return {
      ...ref,
      storageClassName: sc,
      phase,
      volumeName: item.spec?.volumeName || '',
      accessModes: list(item.spec?.accessModes),
      aapRelated: owned,
      postgresLikely: matchesAny(ref.name, AAP_POSTGRES_PVC_NAME_RE)
        || /postgres/i.test(ref.name)
    };
  });

  const secrets = list(raw.secretList?.items).map((item) => {
    const ref = resourceRef(item, 'Secret');
    const encryptionLikely = matchesAny(ref.name, AAP_ENCRYPTION_SECRET_NAME_RE);
    const owned = isOwnedByAapPlatform(item, platformNames) || encryptionLikely;
    return {
      ...ref,
      type: item.type || 'Opaque',
      encryptionLikely,
      aapRelated: owned,
      // Never include secret data — names/metadata only.
      dataKeys: Object.keys(item.data || {})
    };
  });

  const pods = list(raw.podList?.items).map((item) => {
    const ref = resourceRef(item, 'Pod');
    const phase = item.status?.phase || '';
    const containerStatuses = list(item.status?.containerStatuses);
    const initStatuses = list(item.status?.initContainerStatuses);
    const waiting = [...initStatuses, ...containerStatuses]
      .map((c) => ({
        name: c.name,
        ready: c.ready === true,
        restartCount: c.restartCount || 0,
        state: c.state || {},
        reason: c.state?.waiting?.reason || c.state?.terminated?.reason || '',
        message: c.state?.waiting?.message || c.state?.terminated?.message || ''
      }));
    const crashLoop = waiting.some((c) => /CrashLoopBackOff/i.test(c.reason || c.message || ''));
    const isOperatorManager = /operator-controller-manager|eda-server-operator|automation-hub-operator|automation-controller-operator|aap-gateway-operator|resource-operator|lightspeed-operator/i.test(ref.name);
    const isGateway = /gateway/i.test(ref.name) && !isOperatorManager;
    const isPostgres = /postgres/i.test(ref.name) && !isOperatorManager;
    return {
      ...ref,
      phase,
      waiting,
      crashLoop,
      isOperatorManager,
      isGateway,
      isPostgres,
      aapWorkload: !isOperatorManager && (isGateway || isPostgres || /controller|hub|eda|redis|aap-/i.test(ref.name))
    };
  });

  const routes = list(raw.routeList?.items).map((item) => ({
    ...resourceRef(item, 'Route'),
    host: item.spec?.host || '',
    to: item.spec?.to?.name || ''
  }));

  const operatorCsvs = list(raw.csvList?.items)
    .filter((item) => /ansible-automation-platform|aap-operator/i.test(meta(item).name || ''))
    .map((item) => ({
      ...resourceRef(item, 'ClusterServiceVersion'),
      phase: item.status?.phase || '',
      displayName: item.spec?.displayName || ''
    }));

  const postgresPvcs = pvcs.filter((p) => p.aapRelated && p.postgresLikely);
  const encryptionSecrets = secrets.filter((s) => s.encryptionLikely || (s.aapRelated && /encryption|gateway-settings|secret-key/i.test(s.name)));
  const gatewayPods = pods.filter((p) => p.isGateway);
  const gatewayCrashLoop = gatewayPods.some((p) => p.crashLoop);
  const operatorManagerPods = pods.filter((p) => p.isOperatorManager);
  const edaOperatorManagers = operatorManagerPods.filter((p) => /eda-server-operator/i.test(p.name));
  const edaApplicationPresent = edas.length > 0;

  const hasPlatform = platforms.length > 0;
  const hasPostgresPvc = postgresPvcs.length > 0;
  const hasEncryptionSecrets = encryptionSecrets.length > 0;
  const hasChildCrs = controllers.length + hubs.length + edas.length > 0;
  const hasAapWorkloads = pods.some((p) => p.aapWorkload);
  const namespaceHasConflicts = hasPlatform || hasPostgresPvc || hasEncryptionSecrets
    || hasChildCrs || hasAapWorkloads;

  // Existing PVC + encryption secrets ⇒ cannot prove SECRET_KEY compatibility.
  // Presence alone never means keys match a future Fresh Install.
  let encryptionRisk = 'none';
  if (hasPostgresPvc && hasEncryptionSecrets) {
    encryptionRisk = gatewayCrashLoop ? 'incompatible_likely' : 'unknown_reuse';
  } else if (hasPostgresPvc || hasEncryptionSecrets) {
    encryptionRisk = 'partial';
  }

  const platformFailed = platforms.some((p) => {
    const fail = p.conditions?.Failure;
    return fail && String(fail.status).toLowerCase() === 'true';
  });
  const specDatabaseMissing = platforms.some(
    (p) => p.spec?.hasDatabase !== true || p.rootDatabaseMisplaced === true
  ) && platforms.length > 0;
  const gatewayReadyChildrenMissing = Boolean(
    gatewayPods.length
    && !gatewayCrashLoop
    && gatewayPods.every((p) => p.phase === 'Running')
    && !hasChildCrs
    && hasPlatform
  );

  return {
    apiHost: String(raw.apiHost || '').trim(),
    namespace,
    discoveredAt: new Date().toISOString(),
    permissionDenied,
    discoveryIncomplete: errors.length > 0,
    errors,
    platforms,
    controllers,
    hubs,
    edas,
    pvcs,
    postgresPvcs,
    secrets,
    encryptionSecrets,
    pods,
    gatewayPods,
    operatorManagerPods,
    edaOperatorManagers,
    edaApplicationPresent,
    routes,
    operatorCsvs,
    flags: {
      hasPlatform,
      hasPostgresPvc,
      hasEncryptionSecrets,
      hasChildCrs,
      hasAapWorkloads,
      namespaceHasConflicts,
      gatewayCrashLoop,
      platformFailed,
      encryptionRisk,
      specDatabaseMissing,
      gatewayReadyChildrenMissing,
      // Operator managers ≠ EDA application instance.
      edaOperatorPresentButInstanceDisabled: edaOperatorManagers.length > 0 && !edaApplicationPresent
    }
  };
}

/**
 * Recommend install mode from discovery. Never silently picks clean_reinstall.
 */
export function recommendAapInstallMode(inventory = {}) {
  const f = inventory.flags || {};
  if (inventory.permissionDenied || inventory.discoveryIncomplete) {
    return {
      mode: null,
      blocked: true,
      reason: inventory.permissionDenied
        ? 'OpenShift discovery lacks permission — destructive reinstall is blocked until discovery succeeds.'
        : 'OpenShift discovery incomplete — fix API access before choosing Fresh or Clean Reinstall.'
    };
  }
  if (!f.namespaceHasConflicts) {
    return {
      mode: AAP_INSTALL_MODES.fresh,
      blocked: false,
      reason: 'No conflicting AAP platform, PostgreSQL PVC, encryption secret, or workload detected.'
    };
  }
  if (f.encryptionRisk === 'incompatible_likely' || f.gatewayCrashLoop || f.platformFailed) {
    return {
      mode: AAP_INSTALL_MODES.clean_reinstall,
      blocked: false,
      reason:
        'Existing AAP database/encryption state looks unsafe to reuse (Gateway failure or platform Failure). '
        + 'Choose Clean Reinstall (explicit) or Resume only if you intentionally keep the same SECRET_KEY and PVC.'
    };
  }
  return {
    mode: AAP_INSTALL_MODES.resume,
    blocked: false,
    reason: 'Existing AAP-related resources found. Resume preserves database/secrets; Clean Reinstall requires confirmation.'
  };
}

/**
 * Build an auditable clean-reinstall deletion plan from discovery.
 * Does NOT include Operator CSV, shared StorageClasses, or the namespace itself.
 */
export function buildAapCleanReinstallPlan(inventory = {}, options = {}) {
  const namespace = inventory.namespace || '';
  const includeOperatorCsv = options.includeOperatorCsv === true;
  const items = [];

  const push = (ref, consequence) => {
    if (!ref?.name || !ref?.kind) return;
    items.push({
      apiVersion: ref.apiVersion || '',
      kind: ref.kind,
      name: ref.name,
      namespace: ref.namespace || namespace,
      uid: ref.uid || '',
      resourceVersion: ref.resourceVersion || '',
      consequence,
      ownerReferences: ref.ownerReferences || []
    });
  };

  list(inventory.platforms).forEach((p) => {
    push(p, 'Removes the AnsibleAutomationPlatform instance; child CRs may be garbage-collected.');
  });
  list(inventory.controllers).forEach((p) => {
    push(p, 'Removes AutomationController CR and related workloads.');
  });
  list(inventory.hubs).forEach((p) => {
    push(p, 'Removes AutomationHub CR and related workloads.');
  });
  list(inventory.edas).forEach((p) => {
    push(p, 'Removes EDA application CR (not the Operator manager).');
  });

  list(inventory.postgresPvcs).forEach((p) => {
    push(
      p,
      `Deletes PostgreSQL PVC "${p.name}" (StorageClass ${p.storageClassName || 'unknown'}). `
      + 'A retained PV may remain if reclaimPolicy=Retain and must be handled separately.'
    );
  });

  // Other AAP-related PVCs (hub file storage) owned by platform.
  list(inventory.pvcs)
    .filter((p) => p.aapRelated && !p.postgresLikely)
    .forEach((p) => {
      push(p, `Deletes AAP-related PVC "${p.name}".`);
    });

  list(inventory.encryptionSecrets).forEach((p) => {
    push(
      p,
      'Deletes Gateway/DB encryption Secret so a new install cannot reuse incompatible ciphertext.'
    );
  });

  // Admin password / component secrets owned by platform (name heuristics + ownership).
  list(inventory.secrets)
    .filter((s) => s.aapRelated && !s.encryptionLikely)
    .filter((s) => /admin-password|postgres-configuration|gateway-|controller-|hub-|redis-|tower-/i.test(s.name))
    .forEach((s) => {
      push(s, 'Deletes AAP-managed Secret from the previous install.');
    });

  if (includeOperatorCsv) {
    list(inventory.operatorCsvs).forEach((c) => {
      push(c, 'Deletes AAP Operator CSV in this namespace (not default).');
    });
  }

  // Deduplicate by kind/name/uid
  const seen = new Set();
  const unique = [];
  items.forEach((item) => {
    const key = `${item.kind}/${item.namespace}/${item.name}/${item.uid}`;
    if (seen.has(key)) return;
    seen.add(key);
    unique.push(item);
  });

  const retainedPvNames = list(inventory.postgresPvcs)
    .map((p) => p.volumeName)
    .filter(Boolean);

  return {
    namespace,
    apiHost: inventory.apiHost || '',
    generatedAt: new Date().toISOString(),
    itemCount: unique.length,
    items: unique,
    excludedByDefault: [
      'Namespace itself',
      'AAP Operator CSV / Subscription (unless explicitly included)',
      'Cluster-scoped StorageClasses',
      'Unrelated Secrets/PVCs without AAP ownership or encryption/Postgres identity',
      'EDA/Controller/Hub operator manager Deployments owned by OLM CSV'
    ],
    retainedPvWarning: retainedPvNames.length
      ? `PostgreSQL PVs may remain after PVC delete if reclaimPolicy=Retain: ${retainedPvNames.join(', ')}`
      : '',
    planDigest: digestPlan(unique)
  };
}

function digestPlan(items) {
  // Stable non-crypto fingerprint for confirmation binding (UID-aware).
  const raw = list(items)
    .map((i) => `${i.kind}|${i.namespace}|${i.name}|${i.uid}`)
    .sort()
    .join(';');
  let hash = 0;
  for (let i = 0; i < raw.length; i += 1) {
    hash = ((hash << 5) - hash) + raw.charCodeAt(i);
    hash |= 0;
  }
  return `aap-clean-${(hash >>> 0).toString(16)}-${list(items).length}`;
}

/**
 * Gate Run AAP Install based on discovery + selected mode + confirmation.
 *
 * @returns {{ ok: boolean, blockers: string[], warnings: string[], recommended?: object }}
 */
export function assessAapInstallModeGate({
  cfg = {},
  inventory = null,
  installTarget = 'openshift'
} = {}) {
  const blockers = [];
  const warnings = [];
  if (installTarget === 'rhel') {
    return { ok: true, blockers, warnings };
  }

  const mode = resolveAapInstallMode(cfg);
  const confirmed = cfg.clean_reinstall_confirmed === true;
  const confirmedDigest = String(cfg.clean_reinstall_plan_digest || '').trim();
  const confirmedCluster = String(cfg.clean_reinstall_confirm_api_host || '').trim();
  const confirmedNs = String(cfg.clean_reinstall_confirm_namespace || '').trim();

  if (!inventory) {
    blockers.push(
      'Discover existing AAP resources on the target OpenShift API before Run AAP Install '
      + '(Install AAP → Existing installation → Discover).'
    );
    return { ok: false, blockers, warnings };
  }

  if (inventory.permissionDenied || inventory.discoveryIncomplete) {
    blockers.push(
      inventory.permissionDenied
        ? 'OpenShift discovery permission denied — cannot safely choose Fresh or Clean Reinstall.'
        : `OpenShift discovery incomplete: ${(inventory.errors || []).map((e) => e.error).join('; ') || 'unknown error'}`
    );
    return { ok: false, blockers, warnings, recommended: recommendAapInstallMode(inventory) };
  }

  const recommended = recommendAapInstallMode(inventory);
  const f = inventory.flags || {};

  if (mode === AAP_INSTALL_MODES.fresh) {
    if (f.namespaceHasConflicts) {
      blockers.push(
        'Fresh Install is blocked: existing AAP platform, PostgreSQL PVC, encryption Secret, '
        + 'or AAP workload detected. Choose Resume or Clean Reinstall.'
      );
    }
    if (f.encryptionRisk === 'incompatible_likely' || f.encryptionRisk === 'unknown_reuse') {
      blockers.push(
        'Fresh Install cannot prove Gateway/DB encryption secrets are compatible with the existing PostgreSQL PVC. '
        + 'Use Clean Reinstall (explicit) or Resume with the original SECRET_KEY.'
      );
    }
  } else if (mode === AAP_INSTALL_MODES.resume) {
    if (!f.namespaceHasConflicts) {
      warnings.push('Resume selected but discovery found no existing AAP resources — install will behave like Fresh.');
    }
    if (f.encryptionRisk === 'incompatible_likely') {
      blockers.push(
        'Resume is blocked while Gateway CrashLoop / encryption mismatch is likely. '
        + 'Choose Clean Reinstall, or fix SECRET_KEY/PVC manually before Resume.'
      );
    } else if (f.encryptionRisk === 'unknown_reuse') {
      warnings.push(
        'Existing PostgreSQL PVC and encryption Secrets found — Resume keeps them. '
        + 'If SECRET_KEY does not match, Gateway migrations will fail again.'
      );
    }
  } else if (mode === AAP_INSTALL_MODES.clean_reinstall) {
    // Clean Reinstall is a cleanup workflow only — never Run Install while this
    // mode is selected. Confirmation unlocks Execute cleanup; after cleanup
    // verifies clear state the UI switches mode to Fresh.
    blockers.push(
      'Clean Reinstall cannot run Install yet. Confirm the cleanup plan, click '
      + 'Execute cleanup, and wait until verification switches Install mode to Fresh.'
    );
    if (!confirmed) {
      blockers.push(
        'Clean Reinstall requires explicit confirmation of the cleanup plan, target API, and namespace '
        + 'before Execute cleanup.'
      );
    }
    const plan = buildAapCleanReinstallPlan(inventory);
    if (confirmed && confirmedDigest && confirmedDigest !== plan.planDigest) {
      blockers.push(
        'Clean Reinstall plan changed since confirmation (resource UIDs/names differ). '
        + 'Re-run Discover and confirm the new plan.'
      );
    }
    if (confirmed && confirmedCluster
      && confirmedCluster !== String(inventory.apiHost || '').trim()) {
      blockers.push('Clean Reinstall confirmation API host does not match current OpenShift API host.');
    }
    if (confirmed && confirmedNs
      && confirmedNs !== String(inventory.namespace || '').trim()) {
      blockers.push('Clean Reinstall confirmation namespace does not match the Install AAP namespace.');
    }
    if (!plan.itemCount) {
      warnings.push('Clean Reinstall plan is empty — namespace may already be clear of AAP resources.');
    }
  } else {
    blockers.push(
      mode
        ? `Unknown Install AAP mode "${mode}". Select Fresh, Resume, or Clean Reinstall.`
        : 'Select Install mode: Fresh Install, Reuse / Resume Existing, or Clean Reinstall.'
    );
  }

  return {
    ok: blockers.length === 0,
    blockers,
    warnings,
    recommended,
    mode
  };
}

export function resolveAapInstallMode(cfg = {}) {
  const raw = String(cfg.install_mode || '').trim();
  if (raw === AAP_INSTALL_MODES.fresh
    || raw === AAP_INSTALL_MODES.resume
    || raw === AAP_INSTALL_MODES.clean_reinstall) {
    return raw;
  }
  return '';
}

/**
 * Revalidate a previously confirmed plan against a fresh inventory (UID-aware).
 */
export function revalidateAapCleanReinstallPlan(plan = {}, inventory = {}) {
  const fresh = buildAapCleanReinstallPlan(inventory);
  const missing = [];
  const uidChanged = [];
  list(plan.items).forEach((item) => {
    const match = fresh.items.find(
      (f) => f.kind === item.kind && f.name === item.name && f.namespace === item.namespace
    );
    if (!match) {
      missing.push(`${item.kind}/${item.name}`);
      return;
    }
    if (item.uid && match.uid && item.uid !== match.uid) {
      uidChanged.push(`${item.kind}/${item.name}`);
    }
  });
  return {
    ok: missing.length === 0 && uidChanged.length === 0
      && (!plan.planDigest || plan.planDigest === fresh.planDigest),
    missing,
    uidChanged,
    freshPlan: fresh
  };
}

/**
 * Exact confirmation phrase required for Clean Reinstall cleanup.
 * @param {string} namespace
 * @returns {string}
 */
export function requiredCleanReinstallPhrase(namespace = '') {
  const ns = String(namespace || '').trim();
  return ns ? `DELETE ${ns}` : 'DELETE <namespace>';
}

/**
 * Client-side enablement for Execute cleanup (server still revalidates).
 * Acknowledgement may be toggled even when the phrase is incomplete —
 * the button stays disabled until both requirements are met.
 *
 * @returns {{
 *   requiredPhrase: string,
 *   phraseOk: boolean,
 *   ackOk: boolean,
 *   canExecute: boolean,
 *   missing: string[],
 *   phraseHint: string
 * }}
 */
export function assessCleanReinstallCleanupEnablement({
  namespace = '',
  phrase = '',
  acknowledged = false,
  cleanupBusy = false,
  planDigest = '',
  planItemCount = 0
} = {}) {
  const requiredPhrase = requiredCleanReinstallPhrase(namespace);
  const typed = String(phrase || '').trim();
  const phraseOk = Boolean(String(namespace || '').trim()) && typed === requiredPhrase;
  const ackOk = acknowledged === true;
  const hasPlan = Boolean(String(planDigest || '').trim()) && Number(planItemCount) > 0;
  const missing = [];
  if (!hasPlan) {
    missing.push('Discover a cleanup plan before Execute cleanup.');
  }
  if (!phraseOk) {
    missing.push(`Enter ${requiredPhrase} exactly to enable cleanup.`);
  }
  if (!ackOk) {
    missing.push('Check the acknowledgement box to enable cleanup.');
  }
  if (cleanupBusy) {
    missing.push('Cleanup is already running.');
  }
  return {
    requiredPhrase,
    phraseOk,
    ackOk,
    canExecute: !cleanupBusy && phraseOk && ackOk && hasPlan,
    missing,
    phraseHint: 'Type the complete phrase shown above, including the namespace.'
  };
}

/**
 * Clear Clean Reinstall confirmation fields (never leaves delete authorized).
 */
export function clearedCleanReinstallConfirmation(cfg = {}) {
  return {
    ...cfg,
    clean_reinstall_confirmed: false,
    clean_reinstall_plan_digest: '',
    clean_reinstall_confirm_api_host: '',
    clean_reinstall_confirm_namespace: '',
    clean_reinstall_confirm_phrase: ''
  };
}

/**
 * JSON export: never auto-authorize deletion.
 */
export function scrubAapInstallModeForExport(cfg = {}, { includeSecrets = false } = {}) {
  const copy = { ...(cfg || {}) };
  // Confirmation must never survive export as an authorization to delete.
  delete copy.clean_reinstall_confirmed;
  delete copy.clean_reinstall_plan_digest;
  delete copy.clean_reinstall_confirm_api_host;
  delete copy.clean_reinstall_confirm_namespace;
  delete copy.clean_reinstall_confirm_phrase;
  if (!includeSecrets) {
    // mode itself is safe non-secret config
  }
  return copy;
}
