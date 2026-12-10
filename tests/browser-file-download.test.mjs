import test from 'node:test';
import assert from 'node:assert/strict';
import { startBrowserFileDownload } from '../src/installOpenShiftOps.mjs';

test('startBrowserFileDownload returns false without a URL or document', () => {
  assert.equal(startBrowserFileDownload(''), false);
  assert.equal(startBrowserFileDownload('  '), false);
});

test('startBrowserFileDownload clicks an anchor with download attribute', () => {
  const clicks = [];
  const removed = [];
  const link = {
    href: '',
    download: '',
    rel: '',
    style: {},
    click() { clicks.push({ href: this.href, download: this.download, rel: this.rel }); },
    remove() { removed.push(true); }
  };
  const appended = [];
  globalThis.document = {
    body: {
      appendChild(el) { appended.push(el); return el; }
    },
    createElement(tag) {
      assert.equal(tag, 'a');
      return link;
    }
  };
  try {
    assert.equal(
      startBrowserFileDownload('/api/openshift-agent/iso/download/iso-1', 'agent.x86_64.iso'),
      true
    );
    assert.equal(appended.length, 1);
    assert.equal(clicks.length, 1);
    assert.equal(clicks[0].href, '/api/openshift-agent/iso/download/iso-1');
    assert.equal(clicks[0].download, 'agent.x86_64.iso');
    assert.equal(clicks[0].rel, 'noopener');
    assert.equal(removed.length, 1);
  } finally {
    delete globalThis.document;
  }
});
