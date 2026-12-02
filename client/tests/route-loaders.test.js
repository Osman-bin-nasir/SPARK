import test from 'node:test';
import assert from 'node:assert/strict';

import { prefetchRoute, routeLoaders } from '../src/app/route-loaders.js';

test('prefetchRoute invokes each route loader once and recovers after a failed load', async () => {
  const originalLoader = routeLoaders['/settings'];
  let attempts = 0;

  try {
    routeLoaders['/settings'] = async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('transient network failure');
      }
      return { default: () => null };
    };

    prefetchRoute('/non-existent-route');
    assert.equal(attempts, 0);

    // First attempt fails and clears the prefetch guard so a later hover can retry
    prefetchRoute('/settings');
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(attempts, 1);

    // Second attempt succeeds; subsequent calls are deduplicated
    prefetchRoute('/settings');
    prefetchRoute('/settings');
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(attempts, 2);
  } finally {
    routeLoaders['/settings'] = originalLoader;
  }
});
