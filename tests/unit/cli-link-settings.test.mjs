import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCliLinkReport } from '../../lib/platform/cli-link.ts';

void test('CLI link report parser accepts the host shape and fails closed', () => {
  const good = {
    supported: true,
    managed_by: 'app',
    state: 'linked',
    bundle_available: true,
    link_present: true,
    link_owned: true,
    transient_location: false,
    managed_profiles: ['.zprofile'],
    reason: 'stale-bundle',
  };
  assert.deepEqual(parseCliLinkReport(good), {
    supported: true,
    managedBy: 'app',
    state: 'linked',
    bundleAvailable: true,
    linkPresent: true,
    linkOwned: true,
    transientLocation: false,
    managedProfiles: ['.zprofile'],
    reason: 'stale-bundle',
  });
  assert.equal(parseCliLinkReport(null), null);
  assert.equal(parseCliLinkReport({ ...good, state: 'weird' }), null);
  assert.equal(parseCliLinkReport({ ...good, managed_by: 'root' }), null);
  assert.equal(
    parseCliLinkReport({ ...good, managed_profiles: ['/etc/zprofile'] }),
    null,
  );
  assert.equal(parseCliLinkReport({ ...good, link_owned: 'yes' }), null);
});
