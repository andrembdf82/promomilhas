import test from 'node:test';
import assert from 'node:assert/strict';
import { retryAfterNavigation } from './navigation-retry.js';

test('recovers after navigation without recreating the browser session', async () => {
  let calls = 0;
  const delays = [];
  const result = await retryAfterNavigation(async () => {
    if (++calls < 3) throw new Error('Execution context was destroyed, most likely because of a navigation.');
    return 'ready';
  }, { wait: async delay => delays.push(delay) });
  assert.equal(result, 'ready');
  assert.equal(calls, 3);
  assert.deepEqual(delays, [1500, 1500]);
});

test('propagates unrelated errors without retrying', async () => {
  const error = new Error('Authentication failed');
  await assert.rejects(retryAfterNavigation(async () => { throw error; }, {
    wait: async () => assert.fail('unexpected retry')
  }), actual => actual === error);
});

test('bounds retries when navigation never settles', async () => {
  let calls = 0;
  const error = new Error('Execution context was destroyed');
  await assert.rejects(retryAfterNavigation(async () => {
    calls += 1;
    throw error;
  }, { wait: async () => {} }), actual => actual === error);
  assert.equal(calls, 4);
});
