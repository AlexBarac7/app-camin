import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkerHealth } from '../src/worker-health.js';

test('enabled loops need a successful pass within the allowance', () => {
  let now = 1000;
  const health = createWorkerHealth(['queue', 'email'], () => now);
  assert.equal(health.healthy(), true);
  now += 59000;
  health.success('queue');
  now += 1001;
  assert.equal(health.healthy(), false);
  health.success('email');
  assert.equal(health.healthy(), true);
});
