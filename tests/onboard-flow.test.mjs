import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ONBOARD_PLATFORMS,
  aapOnboardReview,
  applyAapOnboardCardToDraft,
  conceptualOnboardReview,
  readAapOnboardCard
} from '../src/onboardFlow.mjs';

test('onboarding platforms are three dedicated cards', () => {
  assert.deepEqual(Object.keys(ONBOARD_PLATFORMS).sort(), ['aap', 'openshift', 'satellite']);
  assert.equal(ONBOARD_PLATFORMS.aap.implemented.includes('organization'), true);
  assert.equal(ONBOARD_PLATFORMS.openshift.implemented.length, 0);
});

test('AAP onboard review requires enablement and tenants', () => {
  const review = aapOnboardReview({
    aap: {
      hostname: 'https://aap.example.com',
      auth: { keycloak_oidc: { enabled: true } },
      onboard: { enabled: true, tenants: [{ organization: 'Acme', enabled: true }] }
    }
  });
  assert.equal(review.ready, true);
  assert.equal(review.executable, true);
  assert.ok(review.lines.some(line => line.includes('Acme')));
});

test('AAP card fields write aap.onboard tenant', () => {
  const next = applyAapOnboardCardToDraft({}, {
    identity_source: 'keycloak',
    subject: 'platform-admins',
    access_level: 'org_admin',
    use_existing_org: false,
    organization: 'Acme',
    team_name: 'Acme-Devs'
  });
  assert.equal(next.aap.onboard.enabled, true);
  assert.equal(next.aap.onboard.tenants[0].organization, 'Acme');
  assert.equal(next.aap.onboard.tenants[0].admin_groups, 'platform-admins');
  const card = readAapOnboardCard(next);
  assert.equal(card.organization, 'Acme');
});

test('OpenShift onboard stays non-executable', () => {
  const review = conceptualOnboardReview('openshift', { subject: 'admins', namespace: 'team-a' });
  assert.equal(review.executable, false);
  assert.equal(review.ready, false);
  assert.ok(review.lines.some(line => line.includes('team-a')));
});
