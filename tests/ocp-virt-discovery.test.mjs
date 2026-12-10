import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GUEST_OS_FAMILY,
  STATIC_GUEST_OS_IMAGES,
  STATIC_INSTANCE_TYPES,
  buildVirtDiscovery,
  guestOsFamilies,
  guestOsFamily,
  instanceTypeSeriesList,
  instanceTypeSizeLabel,
  isWindowsImage,
  ocpVirtDiscoveryPaths,
  parseGuestOsImages,
  parseInstanceTypes,
  parseNamespaces,
  parseNetworkAttachments,
  seriesLabel,
  valueMissingFromDetected
} from '../src/ocpVirtDiscovery.mjs';
import {
  VIRT_JT_SURVEY_CHOICES,
  surveyChoiceWarnings,
  validateOpenshiftVirtLaunchConfig
} from '../src/openshiftVirtProvisioning.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const named = (name, extra = {}) => ({ metadata: { name, ...extra.metadata }, ...extra.rest });

const dataSource = (name, { preference, ready = true } = {}) => ({
  metadata: {
    name,
    labels: preference ? { 'instancetype.kubevirt.io/default-preference': preference } : {}
  },
  status: { conditions: [{ type: 'Ready', status: ready ? 'True' : 'False' }] }
});

const instanceType = (name, cpu, memory) => ({
  metadata: { name },
  spec: { cpu: { guest: cpu }, memory: { guest: memory } }
});

test('discovery reads only these cluster lists', () => {
  const paths = ocpVirtDiscoveryPaths();
  assert.equal(paths.namespaces, '/api/v1/namespaces');
  assert.equal(paths.networkAttachments, '/apis/k8s.cni.cncf.io/v1/network-attachment-definitions');
  assert.equal(
    paths.dataSources,
    '/apis/cdi.kubevirt.io/v1beta1/namespaces/openshift-virtualization-os-images/datasources'
  );
  assert.equal(
    paths.instanceTypes,
    '/apis/instancetype.kubevirt.io/v1beta1/virtualmachineclusterinstancetypes'
  );
  assert.match(ocpVirtDiscoveryPaths('my images').dataSources, /namespaces\/my%20images\/datasources/);
});

test('namespaces: system namespaces are left out, the rest sorted', () => {
  const list = { items: ['zeta', 'ado-built-vm', 'openshift-cnv', 'kube-system', 'default', 'openshift', 'app1']
    .map((name) => named(name)) };
  assert.deepEqual(parseNamespaces(list), ['ado-built-vm', 'app1', 'zeta']);
  assert.deepEqual(parseNamespaces({}), []);
});

test('network attachments are namespace/name', () => {
  const list = { items: [
    { metadata: { namespace: 'ado-built-vm', name: 'br-ex-network' } },
    { metadata: { namespace: 'default', name: 'lan' } },
    { metadata: { name: 'broken' } }
  ] };
  assert.deepEqual(parseNetworkAttachments(list).map((n) => n.id), ['ado-built-vm/br-ex-network', 'default/lan']);
});

test('guest OS images: RHEL first, Windows left out, preference from the cluster label', () => {
  const images = parseGuestOsImages({ items: [
    dataSource('fedora', { preference: 'fedora' }),
    dataSource('rhel9', { preference: 'rhel.9' }),
    dataSource('rhel10', { preference: 'rhel.10' }),
    dataSource('win2k22', { preference: 'windows.2k22' }),
    dataSource('centos-stream9', { preference: 'centos.stream9' }),
    dataSource('rhel8', { ready: false })
  ] });
  assert.equal(images.some((i) => i.id === 'win2k22'), false);
  assert.deepEqual(images.filter((i) => i.family === 'rhel').map((i) => i.id), ['rhel10', 'rhel9', 'rhel8']);
  assert.deepEqual(images.filter((i) => i.family === 'other_linux').map((i) => i.id).sort(), ['centos-stream9', 'fedora']);
  assert.equal(images.find((i) => i.id === 'rhel10').preference, 'rhel.10');
  assert.equal(images.find((i) => i.id === 'rhel10').label, 'RHEL 10');
  assert.equal(images.find((i) => i.id === 'rhel8').preference, 'rhel.8', 'guessed when no label');
  assert.equal(images.find((i) => i.id === 'rhel8').ready, false);
  assert.equal(images.find((i) => i.id === 'centos-stream9').label, 'CentOS Stream 9');
});

test('windows detection by name or preference; family from the image name', () => {
  assert.equal(isWindowsImage('win10'), true);
  assert.equal(isWindowsImage('golden', 'windows.11'), true);
  assert.equal(isWindowsImage('rhel9', 'rhel.9'), false);
  assert.equal(guestOsFamily('rhel9'), GUEST_OS_FAMILY.RHEL);
  assert.equal(guestOsFamily('fedora'), GUEST_OS_FAMILY.OTHER_LINUX);
  assert.equal(guestOsFamily(''), GUEST_OS_FAMILY.OTHER_LINUX);
});

test('static fallbacks match what the Controller survey ships', () => {
  assert.deepEqual(STATIC_GUEST_OS_IMAGES.map((i) => i.id).sort(), [...VIRT_JT_SURVEY_CHOICES.provision_openshift_virt_source_name].sort());
  assert.deepEqual(
    STATIC_GUEST_OS_IMAGES.map((i) => i.preference).sort(),
    [...VIRT_JT_SURVEY_CHOICES.provision_openshift_virt_preference].sort()
  );
  STATIC_INSTANCE_TYPES.forEach((t) => {
    assert.ok(VIRT_JT_SURVEY_CHOICES.provision_openshift_virt_instance_type.includes(t.id), t.id);
  });
  assert.deepEqual(guestOsFamilies(STATIC_GUEST_OS_IMAGES), ['rhel']);
});

test('instance types: series, sizes ordered by CPU then memory, readable label', () => {
  const types = parseInstanceTypes({ items: [
    instanceType('u1.xlarge', 4, '16Gi'),
    instanceType('u1.medium', 1, '4Gi'),
    instanceType('cx1.large', 4, '8Gi'),
    instanceType('u1.large', 2, '8Gi'),
    instanceType('u1.2xlarge', 8, '32Gi'),
    { metadata: { name: 'nodot' } }
  ] });
  assert.deepEqual(instanceTypeSeriesList(types), ['cx1', 'u1']);
  assert.deepEqual(types.filter((t) => t.series === 'u1').map((t) => t.size), ['medium', 'large', 'xlarge', '2xlarge']);
  assert.equal(instanceTypeSizeLabel(types.find((t) => t.id === 'u1.medium')), 'medium: 1 CPU, 4Gi memory');
  assert.equal(instanceTypeSizeLabel(types.find((t) => t.id === 'u1.large')), 'large: 2 CPUs, 8Gi memory');
  assert.equal(seriesLabel('u1'), 'General Purpose (U series)');
  assert.equal(seriesLabel('cx1'), 'Compute Exclusive (CX series)');
  assert.equal(seriesLabel('rt1'), 'Realtime (RT series)');
  assert.equal(seriesLabel('zz9'), 'zz9');
});

test('an unreadable list is "not detected", never "nothing exists"', () => {
  const result = buildVirtDiscovery(
    { namespaces: { items: [] }, dataSources: { items: [] } },
    {
      storageClasses: [{ name: 'fast', default: true }, { name: 'slow', default: false }],
      errors: { namespaces: 'OpenShift token was rejected. Check the token and RBAC.' }
    }
  );
  assert.equal(result.readOnly, true);
  assert.equal(result.detected.namespaces, false);
  assert.equal(result.detected.storageClasses, true);
  assert.equal(result.detected.guestOsImages, false, 'no images -> use the static fallback');
  assert.equal(result.detected.instanceTypes, false);
  assert.equal(result.detected.networkAttachments, true, 'readable and empty is a real answer');
  assert.deepEqual(result.storageClasses, [{ name: 'fast', default: true }, { name: 'slow', default: false }]);
  assert.match(result.errors.namespaces, /rejected/);
  assert.equal(result.sourceNamespace, 'openshift-virtualization-os-images');
});

test('missing-value note only applies to a typed value on a detected list', () => {
  assert.equal(valueMissingFromDetected('x', ['a', 'b'], true), true);
  assert.equal(valueMissingFromDetected('a', ['a', 'b'], true), false);
  assert.equal(valueMissingFromDetected('', ['a'], true), false);
  assert.equal(valueMissingFromDetected('x', [], false), false);
});

test('launch warns when a detected value is outside the Controller survey, and does not block', () => {
  assert.deepEqual(surveyChoiceWarnings({
    provision_openshift_virt_source_name: 'rhel9',
    provision_openshift_virt_preference: 'rhel.9',
    provision_openshift_virt_instance_type: 'custom',
    provision_openshift_virt_network_mode: 'bridge'
  }), []);
  const warnings = surveyChoiceWarnings({
    provision_openshift_virt_source_name: 'fedora',
    provision_openshift_virt_instance_type: 'u1.medium'
  });
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /Guest OS image "fedora" is not in the Controller job template survey/);
  assert.match(warnings[1], /Instance type "u1\.medium"/);

  const result = validateOpenshiftVirtLaunchConfig({
    environment: 'dev',
    components: ['provision'],
    component_apps: { provision: ['openshift_virt'] },
    component_config: {
      openshift_virt: {
        vm_name: 'vm1', namespace: 'ns1', source_name: 'fedora', preference: 'fedora',
        instance_type: 'u1.medium', ssh_public_key: 'ssh-rsa AAAA x', memory: '4Gi', storage_class: 'sc',
        network_mode: 'masquerade'
      }
    }
  });
  assert.ok(result.warnings.some((w) => /"fedora" is not in the Controller job template survey/.test(w)));
  assert.equal(result.errors.some((e) => /survey/i.test(e)), false);
});

test('survey choices mirror the ado job template', () => {
  const jt = path.join(
    HERE, '..', '..', 'ado', 'roles', 'bootstrap_controller', 'files', 'job_templates',
    'ado-provision-openshift-virt-vm-bootstrap.jt.yml'
  );
  if (!fs.existsSync(jt)) return; // ado checkout not beside this repo
  const yaml = fs.readFileSync(jt, 'utf8');
  const choicesFor = (variable) => {
    const block = yaml.split('variable: ').find((part) => part.startsWith(`${variable}\n`));
    const section = block.split('default:')[0];
    return [...section.matchAll(/^\s+- ([\w.]+)\s*$/gm)].map((m) => m[1]);
  };
  for (const [variable, allowed] of Object.entries(VIRT_JT_SURVEY_CHOICES)) {
    assert.deepEqual(choicesFor(variable).sort(), [...allowed].sort(), variable);
  }
});

test('the discovery endpoint is GET-only and never logs or returns the token', () => {
  const server = fs.readFileSync(path.join(HERE, '..', 'server.js'), 'utf8');
  const start = server.indexOf("app.post('/api/openshift/virt-discovery'");
  const end = server.indexOf('/**\n * Verify create permissions', start);
  assert.ok(start > 0 && end > start, 'handler found');
  const handler = server.slice(start, end);
  // Phase 2: the runner is handed only the transport's GET. A 404 is classified per resource
  // (api_missing vs unavailable) by the runner, never turned into an empty list in the handler.
  assert.match(handler, /const \{ get \} = createOpenshiftTransport\(/);
  assert.match(handler, /runVirtDiscovery\(\{\s*get,/);
  assert.doesNotMatch(handler, /selfSubjectAccessReview|openshiftApiSendJson|method:\s*['"](POST|PUT|PATCH|DELETE)/i);
  assert.doesNotMatch(handler, /event\([^)]*token/i);
  assert.doesNotMatch(handler, /res\.json\([^)]*token/i);
  assert.doesNotMatch(handler, /return \{ items: \[\] \}/);
});

test('the VM form uses detection for namespace, storage class, attachment, guest OS and sizing', () => {
  const app = fs.readFileSync(path.join(HERE, '..', 'src', 'App.jsx'), 'utf8');
  assert.match(app, /\/api\/openshift\/virt-discovery/);
  // Phase 2: freshness is a salted in-memory fingerprint of host + token + TLS, not just the host.
  assert.match(app, /discoveryRun = virtDiscovery && virtDiscovery\.fingerprint === fingerprint/);
  assert.doesNotMatch(app, /virtDiscovery\.apiHost === connection\.apiHost/);
  assert.match(app, /renderSuggestField\('Namespace'/);
  // Storage class uses the shared typeahead (not datalist suggest) so a selected
  // value does not hide other discovered classes.
  assert.match(app, /id="component_config\.openshift_virt\.storage_class"/);
  assert.match(app, /StorageClassSelect/);
  assert.match(app, /'Network attachment \(Multus NAD\)'/);
  assert.match(app, /'Guest operating system'/);
  assert.match(app, /label="Red Hat provided profile"/);
  assert.match(app, /label="Custom CPU and memory"/);
  // Both sizing modes keep the existing saved key; nothing new is stored.
  assert.match(app, /set\('component_config\.openshift_virt\.instance_type', 'custom'\)/);
  // Guest OS sets the existing boot-image keys together.
  assert.match(app, /set\('component_config\.openshift_virt\.source_name', image\.id\)/);
  assert.match(app, /set\('component_config\.openshift_virt\.preference', image\.preference\)/);
  // The hand-typed image fields remain as an override.
  assert.match(app, /Boot image details \(override\)/);
  // Windows is not offered.
  assert.doesNotMatch(app, /Microsoft Windows/);
});
