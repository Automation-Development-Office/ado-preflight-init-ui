/**
 * Install AAP → Automation Hub S3/MinIO secret detection helpers.
 *
 * AAP 2.6 Operator Hub S3 secret keys (docs.redhat.com):
 *   s3-access-key-id, s3-secret-access-key, s3-bucket-name, s3-region
 * Optional for S3-compatible (MinIO): s3-endpoint
 *
 * ADO MinIO Secret minio-creds uses MINIO_ROOT_USER / MINIO_ROOT_PASSWORD —
 * that layout is adaptable (copy+remap), not Hub-native compatible.
 *
 * Never return or log secret values from these helpers.
 */

/** Keys required by Automation Hub object_storage_s3_secret (AAP 2.6 Operator). */
export const AAP_HUB_S3_REQUIRED_KEYS = [
  's3-access-key-id',
  's3-secret-access-key',
  's3-bucket-name',
  's3-region'
];

/** Optional Hub S3 keys (MinIO / S3-compatible endpoints). */
export const AAP_HUB_S3_OPTIONAL_KEYS = ['s3-endpoint'];

/** ADO MinIO root credential Secret keys (roles/ocp_minio). */
export const MINIO_ROOT_SECRET_KEYS = ['MINIO_ROOT_USER', 'MINIO_ROOT_PASSWORD'];

export const DEFAULT_HUB_S3_DEST_SECRET = 'hub-s3-secret';
export const DEFAULT_MINIO_NAMESPACE = 'minio';
export const DEFAULT_MINIO_SECRET_NAME = 'minio-creds';
/** Default region for MinIO / S3-compatible signing (not a physical AWS location). */
export const HUB_S3_DEFAULT_REGION = 'us-east-1';

export const HUB_S3_REGION_FIELD_LABEL = 'S3 Region (AWS / S3 compatibility)';

export const HUB_S3_REGION_HELP =
  'On-premises MinIO: This value is used for S3 API compatibility and request signing. '
  + 'It does not determine where your data is physically stored. The default us-east-1 '
  + 'normally works and does not require an AWS account. '
  + 'AWS S3: set the real AWS region for the bucket. '
  + 'Other S3-compatible storage: enter the region your provider expects.';

/**
 * Infer Hub object-storage provider from the S3 endpoint URL.
 * @returns {'aws'|'minio'|'s3-compatible'|'unknown'}
 */
export function inferHubS3Provider({ endpoint = '' } = {}) {
  const ep = String(endpoint || '').trim().toLowerCase();
  if (!ep) return 'unknown';
  if (/amazonaws\.com|\.aws\./.test(ep)) return 'aws';
  if (/minio|\.svc(:|\/|$)|:9000\b/.test(ep)) return 'minio';
  // OpenShift apps routes and other custom endpoints are S3-compatible (often MinIO).
  if (/^https?:\/\//.test(ep)) return 's3-compatible';
  return 'unknown';
}

/**
 * Effective region + UI placement for Hub S3.
 * MinIO / S3-compatible / unknown → default us-east-1, prefer Advanced.
 * AWS → require an explicit region on the primary form.
 */
export function resolveHubS3RegionField({
  endpoint = '',
  region = '',
  regionMissingAttention = false
} = {}) {
  const provider = inferHubS3Provider({ endpoint });
  const raw = String(region || '').trim();
  const isAws = provider === 'aws';
  const value = raw || (isAws ? '' : HUB_S3_DEFAULT_REGION);
  const showInAdvanced = !isAws && !regionMissingAttention;
  return {
    provider,
    label: HUB_S3_REGION_FIELD_LABEL,
    help: HUB_S3_REGION_HELP,
    value,
    effectiveRegion: value || HUB_S3_DEFAULT_REGION,
    requireExplicit: isAws,
    showInAdvanced,
    placeholder: isAws ? 'e.g. us-east-1, eu-west-1' : HUB_S3_DEFAULT_REGION
  };
}

/**
 * Show Detect Secret only for OpenShift Install AAP with API host + token.
 * Standalone / missing connection → hidden. Local execution mode is irrelevant.
 */
export function shouldShowHubS3DetectButton({
  installTarget = 'openshift',
  apiHost = '',
  token = ''
} = {}) {
  if (String(installTarget || '').trim() === 'rhel') return false;
  if (!String(apiHost || '').trim()) return false;
  if (!String(token || '').trim()) return false;
  return true;
}

function keySet(keys = []) {
  return new Set((Array.isArray(keys) ? keys : []).map(k => String(k || '').trim()).filter(Boolean));
}

export function hasAllKeys(keys, required) {
  const set = keySet(keys);
  return required.every(k => set.has(k));
}

/**
 * Assess Secret key layout for Hub S3 (names only — never values).
 * @returns {{
 *   status: 'compatible'|'adaptable'|'incompatible',
 *   reason: string,
 *   missingHubKeys: string[],
 *   sourceLayout: 'hub'|'minio-root'|'unknown'
 * }}
 */
export function assessHubS3SecretKeys(keys = []) {
  const set = keySet(keys);
  const list = [...set];
  const missingHub = AAP_HUB_S3_REQUIRED_KEYS.filter(k => !set.has(k));

  if (missingHub.length === 0) {
    const hasEndpoint = set.has('s3-endpoint');
    return {
      status: 'compatible',
      reason: hasEndpoint
        ? 'Secret has Automation Hub S3 keys including s3-endpoint (MinIO / S3-compatible).'
        : 'Secret has Automation Hub S3 keys (s3-access-key-id, s3-secret-access-key, s3-bucket-name, s3-region). '
          + 's3-endpoint is missing — required for MinIO / non-AWS S3; update the Secret or Remap with an endpoint.',
      missingHubKeys: [],
      missingOptionalKeys: hasEndpoint ? [] : ['s3-endpoint'],
      hasEndpoint,
      sourceLayout: 'hub'
    };
  }

  if (hasAllKeys(list, MINIO_ROOT_SECRET_KEYS)) {
    return {
      status: 'adaptable',
      reason:
        'MinIO root Secret (MINIO_ROOT_USER / MINIO_ROOT_PASSWORD). '
        + 'Not Hub-compatible as-is — Copy to AAP Namespace remaps keys and adds bucket/region/endpoint.',
      missingHubKeys: missingHub,
      missingOptionalKeys: ['s3-endpoint'],
      hasEndpoint: false,
      sourceLayout: 'minio-root'
    };
  }

  return {
    status: 'incompatible',
    reason:
      'Secret keys do not match Automation Hub S3 or ADO MinIO root layouts. '
      + `Missing Hub keys: ${missingHub.join(', ') || '(none)'}.`,
    missingHubKeys: missingHub,
    missingOptionalKeys: [],
    hasEndpoint: false,
    sourceLayout: 'unknown'
  };
}

/**
 * Prove Install AAP Hub S3 form fields map to Operator / role vars (no secret values).
 * Used by Review and tests — CR does not receive endpoint/bucket/region.
 */
export function mapHubS3FormToInstallPayload(cfg = {}) {
  const storageType = String(cfg.hub_storage_type || 'file').trim() === 'S3' ? 'S3' : 'file';
  const secretName = String(cfg.hub_s3_secret || '').trim();
  return {
    aap_ocp_install_hub: {
      install: cfg.install_hub !== false,
      storage_type: storageType,
      object_storage_s3_secret: storageType === 'S3' ? secretName : '',
      file_storage_storage_class: storageType === 'file'
        ? String(cfg.hub_storage_class || cfg.storage || '').trim()
        : '',
      file_storage_size: String(cfg.hub_storage_size || '20Gi').trim() || '20Gi'
    },
    // Guidance for Secret contents (written by Detect/Copy — not CR fields).
    secret_content_plan: storageType === 'S3'
      ? {
        secret_name: secretName,
        's3-bucket-name': String(cfg.hub_s3_bucket || '').trim(),
        's3-region': resolveHubS3RegionField({
          endpoint: cfg.hub_s3_endpoint,
          region: cfg.hub_s3_region
        }).effectiveRegion,
        's3-endpoint': String(cfg.hub_s3_endpoint || '').trim(),
        note: 'Access keys stay in the Secret; never exported in redacted JSON.'
      }
      : null
  };
}

/** Name heuristic for discovery — compatibility still comes from key assessment. */
export function looksLikeHubOrMinioSecretName(name = '') {
  const n = String(name || '').toLowerCase();
  return /minio|s3|hub|object.?storage|aws.?s3/.test(n);
}

/**
 * Build discovery candidate list from namespace secret summaries.
 * Always prefer explicit minio/minio-creds when present in the input list.
 */
export function selectHubS3DetectCandidates(secretSummaries = [], {
  aapNamespace = '',
  preferMinioSecret = DEFAULT_MINIO_SECRET_NAME,
  preferMinioNamespace = DEFAULT_MINIO_NAMESPACE
} = {}) {
  const aapNs = String(aapNamespace || '').trim();
  const items = Array.isArray(secretSummaries) ? secretSummaries : [];
  const out = [];
  const seen = new Set();

  const push = (item) => {
    const name = String(item?.name || '').trim();
    const namespace = String(item?.namespace || '').trim();
    if (!name || !namespace) return;
    const id = `${namespace}/${name}`;
    if (seen.has(id)) return;
    seen.add(id);
    const assessment = assessHubS3SecretKeys(item.keys || []);
    out.push({
      name,
      namespace,
      keys: [...keySet(item.keys)],
      compatibility: assessment.status,
      reason: assessment.reason,
      sourceLayout: assessment.sourceLayout,
      missingHubKeys: assessment.missingHubKeys,
      missingOptionalKeys: assessment.missingOptionalKeys || [],
      hasEndpoint: assessment.hasEndpoint === true,
      sameNamespace: Boolean(aapNs) && namespace === aapNs,
      needsCopy: !(Boolean(aapNs) && namespace === aapNs && assessment.status === 'compatible'
        && assessment.hasEndpoint === true)
    });
  };

  // Prefer well-known MinIO Secret first when accessible.
  items
    .filter(s => s.name === preferMinioSecret && s.namespace === preferMinioNamespace)
    .forEach(push);

  items.forEach((item) => {
    const assessment = assessHubS3SecretKeys(item.keys || []);
    if (
      assessment.status !== 'incompatible'
      || looksLikeHubOrMinioSecretName(item.name)
      || (aapNs && item.namespace === aapNs && assessment.status === 'compatible')
    ) {
      push(item);
    }
  });

  return out;
}

/**
 * Map source Secret data → Hub S3 stringData for a destination Secret.
 * Values stay in memory for the caller; this function does not log them.
 *
 * @returns {{ ok: true, stringData: Record<string,string> }|{ ok: false, error: string }}
 */
export function buildHubS3DestinationStringData({
  sourceLayout = 'unknown',
  sourceData = {},
  bucket = '',
  region = 'us-east-1',
  endpoint = ''
} = {}) {
  const data = sourceData && typeof sourceData === 'object' ? sourceData : {};
  const stringData = {};

  if (sourceLayout === 'hub') {
    for (const key of [...AAP_HUB_S3_REQUIRED_KEYS, ...AAP_HUB_S3_OPTIONAL_KEYS]) {
      if (data[key] != null && String(data[key]).length) stringData[key] = String(data[key]);
    }
    for (const key of AAP_HUB_S3_REQUIRED_KEYS) {
      if (!stringData[key]) {
        return { ok: false, error: `Source Secret is missing required Hub key ${key}.` };
      }
    }
    // Form overlays fill missing optional / correction fields without logging values.
    const bucketName = String(bucket || '').trim();
    const regionName = String(region || '').trim();
    const ep = String(endpoint || '').trim();
    if (bucketName) stringData['s3-bucket-name'] = bucketName;
    if (regionName) stringData['s3-region'] = regionName;
    if (ep) stringData['s3-endpoint'] = ep;
    return { ok: true, stringData };
  }

  if (sourceLayout === 'minio-root') {
    const access = String(data.MINIO_ROOT_USER || '').trim();
    const secret = String(data.MINIO_ROOT_PASSWORD || '').trim();
    const bucketName = String(bucket || '').trim();
    const regionName = String(region || '').trim() || 'us-east-1';
    if (!access || !secret) {
      return { ok: false, error: 'Source MinIO Secret is missing MINIO_ROOT_USER or MINIO_ROOT_PASSWORD.' };
    }
    if (!bucketName) {
      return {
        ok: false,
        error: 'Bucket name is required when copying from a MinIO root Secret into a Hub S3 Secret.'
      };
    }
    stringData['s3-access-key-id'] = access;
    stringData['s3-secret-access-key'] = secret;
    stringData['s3-bucket-name'] = bucketName;
    stringData['s3-region'] = regionName;
    const ep = String(endpoint || '').trim();
    if (ep) stringData['s3-endpoint'] = ep;
    return { ok: true, stringData };
  }

  return {
    ok: false,
    error: 'Source Secret layout cannot be remapped to Automation Hub S3 keys.'
  };
}

/** Validate copy request before mutating OpenShift. */
export function validateHubS3CopyRequest({
  sourceName = '',
  sourceNamespace = '',
  destName = '',
  destNamespace = '',
  confirm = false,
  overwrite = false,
  destExists = false
} = {}) {
  const errors = [];
  if (!String(sourceName || '').trim()) errors.push('Source Secret name is required.');
  if (!String(sourceNamespace || '').trim()) errors.push('Source namespace is required.');
  if (!String(destName || '').trim()) errors.push('Destination Secret name is required.');
  if (!String(destNamespace || '').trim()) errors.push('AAP (destination) namespace is required.');
  if (String(destName).includes('/')) {
    errors.push('Destination must be a Secret name only (not namespace/name).');
  }
  if (!confirm) errors.push('Confirm the copy before creating a Secret in the AAP namespace.');
  if (destExists && !overwrite) {
    errors.push('Destination Secret already exists. Confirm overwrite separately.');
  }
  return { ok: errors.length === 0, errors };
}

/** Namespaces to probe during detection (configured AAP ns + minio). */
export function hubS3DetectNamespaces(aapNamespace = '') {
  const ns = String(aapNamespace || '').trim();
  const list = [];
  if (ns) list.push(ns);
  if (!list.includes(DEFAULT_MINIO_NAMESPACE)) list.push(DEFAULT_MINIO_NAMESPACE);
  return list;
}

/** Redact-safe event line for detect/copy (never includes values). */
export function hubS3DetectEventSummary({ action = 'detect', count = 0, destNamespace = '', destName = '' } = {}) {
  if (action === 'copy') {
    return `Hub S3 Secret copy requested → ${destNamespace}/${destName} (values not logged)`;
  }
  if (action === 'discover') {
    return `Hub S3 MinIO discovery completed (endpoint/bucket sources only — no secret values)`;
  }
  return `Hub S3 Secret detect found ${Number(count) || 0} candidate(s) (key names only)`;
}

/**
 * Prefer a same-cluster Service DNS endpoint; otherwise an HTTPS Route host.
 * Never invent DEV lab hostnames — only values present in the API payloads.
 *
 * @param {{
 *   services?: Array<{ name?: string, namespace?: string, ports?: Array<{ port?: number, name?: string }> }>,
 *   routes?: Array<{ name?: string, namespace?: string, host?: string, tls?: boolean }>,
 *   draftEndpoint?: string,
 *   preferInternal?: boolean
 * }} opts
 * @returns {{
 *   endpoint: string,
 *   endpointSource: 'service'|'route'|'draft'|'none',
 *   candidates: Array<{ endpoint: string, source: string, label: string }>
 * }}
 */
export function resolveDiscoveredMinioEndpoints({
  services = [],
  routes = [],
  draftEndpoint = '',
  preferInternal = true
} = {}) {
  const candidates = [];
  const seen = new Set();
  const push = (endpoint, source, label) => {
    const ep = String(endpoint || '').trim().replace(/\/$/, '');
    if (!ep || seen.has(ep)) return;
    seen.add(ep);
    candidates.push({ endpoint: ep, source, label });
  };

  (Array.isArray(services) ? services : []).forEach((svc) => {
    const name = String(svc?.name || '').trim();
    const ns = String(svc?.namespace || '').trim() || DEFAULT_MINIO_NAMESPACE;
    if (!name) return;
    const ports = Array.isArray(svc.ports) ? svc.ports : [];
    const apiPort = ports.find((p) => {
      const n = String(p?.name || '').toLowerCase();
      const port = Number(p?.port) || 0;
      return n.includes('api') || port === 9000;
    }) || ports[0];
    const port = Number(apiPort?.port) || 9000;
    // Cluster-local Service URL (AAP in same cluster). Not interchangeable with Route TLS.
    push(`https://${name}.${ns}.svc:${port}`, 'service', `Service ${ns}/${name}:${port}`);
    push(`http://${name}.${ns}.svc:${port}`, 'service', `Service ${ns}/${name}:${port} (http)`);
  });

  (Array.isArray(routes) ? routes : []).forEach((route) => {
    const host = String(route?.host || '').trim();
    if (!host) return;
    const tls = route?.tls !== false;
    push(`${tls ? 'https' : 'http'}://${host}`, 'route', `Route ${route.namespace || ''}/${route.name || host}`);
  });

  const draft = String(draftEndpoint || '').trim().replace(/\/$/, '');
  if (draft) push(draft, 'draft', 'Existing Hub S3 form value');

  let endpoint = '';
  let endpointSource = 'none';
  if (preferInternal) {
    const svc = candidates.find((c) => c.source === 'service' && c.endpoint.startsWith('https://'));
    const route = candidates.find((c) => c.source === 'route' && c.endpoint.startsWith('https://'));
    const pick = svc || route || candidates[0];
    if (pick) {
      endpoint = pick.endpoint;
      endpointSource = pick.source;
    }
  } else {
    const route = candidates.find((c) => c.source === 'route');
    const pick = route || candidates[0];
    if (pick) {
      endpoint = pick.endpoint;
      endpointSource = pick.source;
    }
  }

  return { endpoint, endpointSource, candidates };
}

/**
 * Merge discovered MinIO/Hub S3 settings for the Copy Secret popup + main form.
 * Never invents bucket names from Kubernetes Secret names.
 * Marks each field as discovered | verified | draft | manual_required.
 *
 * @param {{
 *   listedBuckets?: string[],
 *   bucketListOk?: boolean,
 *   bucketListError?: string,
 *   preferredBucket?: string,
 *   bucketVerified?: boolean
 * }} [extra]
 */
export function buildHubS3DiscoveryPlan({
  sourceCandidate = null,
  destNamespace = '',
  destName = '',
  destExists = false,
  destCompatible = false,
  draft = {},
  services = [],
  routes = [],
  discoveredBucket = '',
  discoveredRegion = '',
  preferInternalEndpoint = true,
  listedBuckets = [],
  bucketListOk = false,
  bucketListError = '',
  preferredBucket = '',
  bucketVerified = false
} = {}) {
  const sourceNs = String(sourceCandidate?.namespace || '').trim() || DEFAULT_MINIO_NAMESPACE;
  const sourceName = String(sourceCandidate?.name || '').trim() || DEFAULT_MINIO_SECRET_NAME;
  const destNs = String(destNamespace || '').trim();
  const dest = String(destName || '').trim() || DEFAULT_HUB_S3_DEST_SECRET;

  const draftBucket = String(draft.hub_s3_bucket || draft.bucket || '').trim();
  const draftRegion = String(draft.hub_s3_region || draft.region || '').trim();
  const draftEndpoint = String(draft.hub_s3_endpoint || draft.endpoint || '').trim();
  const draftSecret = String(draft.hub_s3_secret || '').trim();

  const endpoints = resolveDiscoveredMinioEndpoints({
    services,
    routes,
    draftEndpoint,
    preferInternal: preferInternalEndpoint !== false
  });

  const bucketFromSecret = String(discoveredBucket || '').trim();
  const regionFromApi = String(discoveredRegion || '').trim();
  const buckets = Array.isArray(listedBuckets)
    ? [...new Set(listedBuckets.map((b) => String(b || '').trim()).filter(Boolean))]
    : [];
  const prefer = String(preferredBucket || '').trim();

  let bucketValue = '';
  let bucketSource = 'manual_required';
  if (bucketVerified && prefer && buckets.includes(prefer)) {
    bucketValue = prefer;
    bucketSource = 'verified';
  } else if (bucketVerified && bucketFromSecret && buckets.includes(bucketFromSecret)) {
    bucketValue = bucketFromSecret;
    bucketSource = 'verified';
  } else if (bucketVerified && draftBucket && buckets.includes(draftBucket)) {
    bucketValue = draftBucket;
    bucketSource = 'verified';
  } else if (buckets.length === 1) {
    bucketValue = buckets[0];
    bucketSource = bucketListOk ? 'verified' : 'discovered';
  } else if (prefer && buckets.includes(prefer)) {
    bucketValue = prefer;
    bucketSource = 'discovered';
  } else if (bucketFromSecret) {
    bucketValue = bucketFromSecret;
    bucketSource = 'secret';
  } else if (draftBucket) {
    bucketValue = draftBucket;
    bucketSource = 'draft';
  } else if (buckets.length > 1) {
    bucketValue = '';
    bucketSource = 'manual_required';
  }

  const field = (value, source, manualWhenEmpty = true) => {
    const v = String(value || '').trim();
    if (v) {
      return {
        value: v,
        source,
        manualRequired: false,
        tone: source === 'verified' ? 'ok' : source === 'manual_required' ? 'error' : 'info'
      };
    }
    return {
      value: '',
      source: manualWhenEmpty ? 'manual_required' : 'none',
      manualRequired: Boolean(manualWhenEmpty),
      tone: manualWhenEmpty ? 'error' : 'info'
    };
  };

  const bucket = field(bucketValue, bucketSource || 'manual_required');
  if (buckets.length > 1 && !bucket.value) {
    bucket.manualRequired = true;
    bucket.source = 'manual_required';
    bucket.tone = 'error';
  }

  const region = regionFromApi
    ? field(regionFromApi, 'secret')
    : draftRegion
      ? field(draftRegion, 'draft')
      : field('us-east-1', 'default');

  const endpointSource = endpoints.endpointSource === 'draft'
    ? 'draft'
    : endpoints.endpointSource === 'route' || endpoints.endpointSource === 'service'
      ? 'discovered'
      : 'manual_required';
  const endpoint = endpoints.endpoint
    ? field(endpoints.endpoint, endpointSource === 'manual_required' ? 'discovered' : endpointSource)
    : field('', 'manual_required');

  const secretName = (destExists && destCompatible ? dest : (draftSecret || dest));
  const secretField = field(
    secretName,
    destExists && destCompatible ? 'verified' : (destExists ? 'discovered' : (draftSecret ? 'draft' : 'discovered'))
  );

  const notes = [
    destExists && destCompatible
      ? 'Existing compatible destination Secret detected — Use Existing Secret (no copy required).'
      : null,
    endpoint.source === 'discovered'
      ? `S3 endpoint discovered from OpenShift ${endpoints.endpointSource === 'route' ? 'Route' : 'Service'}.`
      : null,
    bucket.source === 'verified'
      ? 'S3 bucket verified through MinIO S3 API.'
      : bucket.source === 'secret'
        ? 'S3 bucket read from existing Hub Secret metadata (not ListBuckets).'
        : null,
    region.source === 'secret'
      ? 'S3 region from existing Secret.'
      : null,
    bucket.manualRequired
      ? (bucketListError
        ? `S3 bucket could not be listed (${bucketListError}) — enter the bucket name manually.`
        : buckets.length > 1
          ? `Multiple buckets found (${buckets.join(', ')}) — select one.`
          : 'S3 bucket could not be auto-discovered — enter the bucket name manually.')
      : null,
    endpoint.manualRequired
      ? 'MinIO endpoint could not be auto-discovered — enter the API URL manually.'
      : null,
    !destExists
      ? 'No compatible destination Secret in the AAP namespace yet — copy/remap if needed.'
      : null
  ].filter(Boolean);

  return {
    source: { namespace: sourceNs, name: sourceName },
    destination: {
      namespace: destNs,
      name: secretName,
      exists: destExists === true,
      compatible: destCompatible === true
    },
    useExistingRecommended: destExists === true && destCompatible === true,
    secret: secretField,
    bucket,
    region,
    endpoint,
    buckets,
    bucketListOk: bucketListOk === true,
    bucketListError: String(bucketListError || ''),
    endpointCandidates: endpoints.candidates,
    notes,
    fieldStatuses: {
      endpoint: endpoint.source,
      bucket: bucket.source,
      region: region.source,
      secret: secretField.source
    }
  };
}

/**
 * Apply a discovery plan onto Hub S3 form fields (no secret values).
 * By default fills empty fields; with overwriteDiscovered=true also replaces
 * values when the plan has a verified/discovered/secret source.
 * Never clears a filled field to empty.
 */
export function applyHubS3DiscoveryToFormFields(plan = {}, existing = {}, {
  overwriteDiscovered = false
} = {}) {
  const next = { ...existing };
  const setIf = (key, value, source) => {
    const v = String(value || '').trim();
    if (!v) return;
    const cur = String(next[key] || '').trim();
    const strong = source === 'verified' || source === 'discovered' || source === 'secret';
    if (!cur || (overwriteDiscovered && strong)) {
      next[key] = v;
    }
  };
  setIf('hub_s3_secret', plan?.destination?.name || plan?.secret?.value, plan?.secret?.source);
  setIf('hub_s3_bucket', plan?.bucket?.value, plan?.bucket?.source);
  setIf('hub_s3_region', plan?.region?.value, plan?.region?.source);
  setIf('hub_s3_endpoint', plan?.endpoint?.value, plan?.endpoint?.source);
  return next;
}

/** Human label for a discovery field source (UI helper). */
export function hubS3FieldSourceLabel(source = '') {
  switch (String(source || '')) {
    case 'verified':
      return 'Verified';
    case 'discovered':
      return 'Discovered from OpenShift';
    case 'secret':
      return 'From existing Secret';
    case 'draft':
      return 'From form';
    case 'default':
      return 'Default';
    case 'manual_required':
      return 'Manual input required';
    default:
      return '';
  }
}
