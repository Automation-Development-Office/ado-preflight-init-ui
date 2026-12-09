/**
 * Fixed, secret-free form states used by the Helm render check and its test.
 * Documentation addresses only (example.com, RFC 5737 style private ranges).
 */

const node = (index, role = 'master') => ({
  hostname: `ocp-${role[0]}${index}`,
  role,
  macAddress: `aa:bb:cc:dd:ee:0${index}`,
  interfaceName: 'eno1',
  networkMode: 'static',
  ipAddress: `10.0.0.1${index}`,
  prefixLength: 24,
  gateway: '10.0.0.1',
  dnsServers: '10.0.0.53',
  bmcIP: `192.168.1.1${index}`,
  diskDevice: '/dev/sda'
});

export const FIXTURE_CLUSTER = 'edge-1';

export const FIXTURE_MIRRORS = [
  'quay.io/openshift-release-dev/ocp-release: registry.example.com:5000/openshift/release-images',
  'quay.io/openshift-release-dev/ocp-v4.0-art-dev: registry.example.com:5000/openshift/release'
].join('\n');

/**
 * @param {'agent_autoshift'|'autoshift'} method
 * @param {boolean} disconnected
 * @param {object} [autoshift]  overrides for the AutoShift section
 */
export function fixtureSource(method, disconnected, autoshift = {}) {
  const profile = disconnected ? 'managed-disconnected' : 'managed';
  return {
    deployment_mode: disconnected ? 'disconnected' : 'connected',
    aap: { git_url: 'https://git.example.com/bootstrap.git' },
    openshift: {
      api_host: 'https://api.hub.example.com:6443',
      agent_installer: {
        install_method: method,
        cluster_name: FIXTURE_CLUSTER,
        base_domain: 'example.com',
        // O2.1: only an exact release is an executable mirror plan. Option C takes its release
        // from the AutoShift patch version, so its form field stays the minor.
        openshift_version: method === 'autoshift' ? '4.20' : '4.20.8',
        machine_network_cidr: '10.0.0.0/24',
        cluster_network_cidr: '10.128.0.0/14',
        cluster_network_host_prefix: 23,
        service_network_cidr: '172.30.0.0/16',
        api_vip: '10.0.0.2',
        ingress_vip: '10.0.0.3',
        ssh_public_key: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleExampleExampleExampleExample user@example',
        ntp_sources: '10.0.0.1',
        disconnected_registry: disconnected ? FIXTURE_MIRRORS : '',
        nodes: [node(1), node(2), node(3)],
        autoshift: {
          git_repo_url: 'https://git.example.com/autoshiftv2.git',
          values_repo_url: 'https://git.example.com/site-config.git',
          openshift_patch_version: '4.20.8',
          profile,
          cluster_set: profile,
          // The managed-disconnected profile carries site1 example values that this fixture
          // does not replace. Rendering them is the point of the harness, so the person's
          // acknowledgement is part of the fixture.
          profile_examples_reviewed: disconnected ? 'true' : '',
          mirror_ca_ref_name: disconnected ? 'site-mirror-ca' : '',
          labels: [
            'cloudnative-pg: true',
            'cloudnative-pg-subscription-name: cloudnative-pg',
            'cloudnative-pg-channel: stable-v1.26',
            'cloudnative-pg-source: certified-operators'
          ].join('\n'),
          ...autoshift
        }
      }
    }
  };
}

export const FIXTURE_CASES = [
  { id: 'option-b-connected', method: 'agent_autoshift', disconnected: false },
  { id: 'option-b-disconnected', method: 'agent_autoshift', disconnected: true },
  { id: 'option-c-connected', method: 'autoshift', disconnected: false },
  { id: 'option-c-disconnected', method: 'autoshift', disconnected: true }
];
