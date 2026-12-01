import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileStagingObject } from '../src/modules/laundry/photo-cleanup.js';

const key = '00000000-0000-4000-8000-000000000001';
function db(grantExists) {
  const calls = [];
  return { calls, connect: async () => ({
    query: async sql => {
      calls.push(sql);
      if (sql.includes('EXISTS')) return { rows: [{ present: grantExists, now: new Date('2026-01-01T04:00:00Z') }] };
      return { rows: [] };
    }, release() {},
  }) };
}

test('late orphan is deleted under a grant lock after checking current object age', async () => {
  const database = db(false);
  let removed = false;
  const storage = { metadata: async () => ({ modifiedAt: new Date('2026-01-01T01:00:00Z') }), remove: async () => { removed = true; } };
  await reconcileStagingObject(database, storage, key);
  assert(removed);
  assert(database.calls.some(sql => sql.includes('pg_advisory_xact_lock')));
  assert(database.calls.includes('COMMIT'));
});

test('a live grant or a recently uploaded original is retained', async () => {
  let removed = false;
  const storage = { metadata: async () => ({ modifiedAt: new Date('2026-01-01T03:59:00Z') }), remove: async () => { removed = true; } };
  await reconcileStagingObject(db(true), storage, key);
  await reconcileStagingObject(db(false), storage, key);
  assert.equal(removed, false);
});

test('a storage failure rolls back and keeps the object for another pass', async () => {
  const database = db(false);
  const storage = { metadata: async () => ({ modifiedAt: new Date('2026-01-01T01:00:00Z') }),
    remove: async () => { throw new Error('unavailable'); } };
  await assert.rejects(reconcileStagingObject(database, storage, key));
  assert(database.calls.includes('ROLLBACK'));
});

test('due grant is removed only after storage deletion succeeds', async () => {
  const { cleanupDueGrant } = await import('../src/modules/laundry/photo-cleanup.js');
  const calls = [];
  const database = { connect: async () => ({ query: async sql => {
    calls.push(sql);
    return { rows: sql.includes('FOR UPDATE') ? [{ id: key }] : [] };
  }, release() {} }) };
  await assert.rejects(cleanupDueGrant(database, { remove: async () => { throw new Error('unavailable'); } }, key));
  assert(!calls.some(sql => sql.includes('DELETE FROM photo_upload_grants')));
  calls.length = 0;
  await cleanupDueGrant(database, { remove: async () => {} }, key);
  assert(calls.some(sql => sql.includes('DELETE FROM photo_upload_grants')));
  assert(calls.includes('COMMIT'));
});

test('cleanup advances past a failed grant so later grants can be processed', async () => {
  const { createPhotoCleanup } = await import('../src/modules/laundry/photo-cleanup.js');
  const second = '00000000-0000-4000-8000-000000000002';
  const removed = [];
  const database = {
    query: async () => ({ rows: [{ id: key, cursor_time: '2026-01-01T00:00:00Z' }, { id: second, cursor_time: '2026-01-01T00:00:01Z' }] }),
    connect: async () => ({ query: async (_sql, params) => ({ rows: params?.[0] ? [{ id: params[0] }] : [] }), release() {} }),
  };
  const storage = { list: async () => ({ keys: [] }), remove: async id => { removed.push(id); if (id === key) throw new Error('unavailable'); } };
  await assert.rejects(createPhotoCleanup(database, storage).run());
  assert.deepEqual(removed, [key, second]);
});

test('cleanup scheduler marks no-op checks successful but not after a failed pass', async () => {
  const { createCleanupTick } = await import('../src/modules/laundry/photo-cleanup.js');
  let now = 0;
  let success = 0;
  let fail = true;
  const tick = createCleanupTick({ run: async () => { if (fail) throw new Error('unavailable'); } }, () => { success++; }, () => now);
  await assert.rejects(tick());
  now = 2000;
  await tick();
  assert.equal(success, 0);
  fail = false;
  now = 300000;
  await tick();
  assert.equal(success, 1);
  now += 2000;
  await tick();
  assert.equal(success, 2);
});

test('processed reconciliation keeps referenced or unexpired photos', async () => {
  const { reconcileProcessedObject } = await import('../src/modules/laundry/photo-cleanup.js');
  const photo = `reports/${key}/00000000-0000-4000-8000-000000000002.jpg`;
  let removed = false;
  const database = { connect: async () => ({ query: async sql => {
    if (sql.includes('AS expired')) return { rows: [{ expired: false }] };
    return { rows: [] };
  }, release() {} }) };
  await reconcileProcessedObject(database, { remove: async () => { removed = true; } }, photo);
  assert.equal(removed, false);
});

test('processed reconciliation deletes old unreferenced objects after locking the grant', async () => {
  const { reconcileProcessedObject } = await import('../src/modules/laundry/photo-cleanup.js');
  const photo = `reports/${key}/00000000-0000-4000-8000-000000000002.jpg`;
  const queries = [];
  const database = { connect: async () => ({ query: async sql => {
    queries.push(sql);
    if (sql.includes('AS expired')) return { rows: [{ expired: true }] };
    if (sql.includes('referenced')) return { rows: [{ referenced: false, now: new Date('2026-01-03T00:00:00Z') }] };
    return { rows: [] };
  }, release() {} }) };
  let removed;
  await reconcileProcessedObject(database, { metadata: async () => ({ modifiedAt: new Date('2026-01-01T00:00:00Z') }),
    remove: async id => { removed = id; } }, photo);
  assert.equal(removed, photo);
  assert(queries.findIndex(sql => sql.includes('FOR UPDATE')) < queries.findIndex(sql => sql.includes('referenced')));
});
