import assert from 'node:assert/strict';
import test from 'node:test';
import { issuePhotoGrant } from '../src/modules/laundry/photo-uploads.js';

function databaseWithCount(count) {
  const calls = [];
  const client = {
    async query(sql) {
      calls.push(sql);
      if (sql.includes('count(*)')) return { rows: [{ count: String(count) }] };
      if (sql.includes('INSERT INTO photo_upload_grants')) return { rows: [{ expires_at: '2026-01-01T00:15:00Z' }] };
      return { rows: [] };
    },
    release() {},
  };
  return { calls, connect: async () => client };
}

test('grant issuance serializes the limit and returns a signed upload URL', async () => {
  const database = databaseWithCount(7);
  const grant = await issuePhotoGrant(database, { signUpload: async id => 'https://storage.test/' + id }, '1', 'report');
  assert.match(grant.id, /^[a-f0-9-]{36}$/);
  assert.equal(grant.uploadUrl, 'https://storage.test/' + grant.id);
  assert(database.calls.some(sql => sql.includes('FOR UPDATE')));
  assert(database.calls.some(sql => sql.includes('pg_advisory_xact_lock')));
});

test('grant issuance rejects an author who has eight outstanding grants', async () => {
  const database = databaseWithCount(8);
  let signed = false;
  const grant = await issuePhotoGrant(database, { signUpload: async () => { signed = true; } }, '1', 'report');
  assert.equal(grant, null);
  assert.equal(signed, false);
});

test('storage signing uses the scoped Supabase upload endpoint', async () => {
  const { createStagingStore } = await import('../src/modules/laundry/staging-store.js');
  let request;
  const storage = createStagingStore({ url: 'https://example.supabase.co', bucket: 'staging', secretKey: 'test-key' },
    async (url, options) => { request = { url, options }; return { ok: true, json: async () => ({ url: '/object/upload/sign/staging/00000000-0000-4000-8000-000000000001?token=signed-token' }) }; });
  const signed = await storage.signUpload('00000000-0000-4000-8000-000000000001');
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.headers.apikey, 'test-key');
  assert.equal(request.options.headers.Authorization, undefined);
  assert.equal(new URL(signed).searchParams.get('token'), 'signed-token');
  assert.equal(new URL(signed).pathname, '/storage/v1/object/upload/sign/staging/00000000-0000-4000-8000-000000000001');
});

test('failed storage signing rolls back the grant', async () => {
  const database = databaseWithCount(0);
  await assert.rejects(issuePhotoGrant(database, { signUpload: async () => { throw new Error('unavailable'); } }, '1', 'report'));
  assert(database.calls.includes('ROLLBACK'));
  assert(!database.calls.includes('COMMIT'));
});

test('staging storage lists with a continuation token and reads object metadata', async () => {
  const { createStagingStore } = await import('../src/modules/laundry/staging-store.js');
  const requests = [];
  const s3 = { send: async command => {
    requests.push(command);
    if (command.constructor.name === 'ListObjectsV2Command') return { Contents: [{ Key: 'a' }], NextContinuationToken: 'next' };
    return { LastModified: new Date('2026-01-01T00:00:00Z') };
  } };
  const storage = createStagingStore({ url: 'https://example.supabase.co', bucket: 'staging', secretKey: 'test-key' }, fetch, s3);
  assert.deepEqual(await storage.list('cursor'), { keys: ['a'], next: 'next' });
  assert.equal(requests[0].input.ContinuationToken, 'cursor');
  assert.equal((await storage.metadata('a')).modifiedAt.toISOString(), '2026-01-01T00:00:00.000Z');
});

test('grant validation rejects malformed and duplicate IDs', async () => {
  const { validGrantIds } = await import('../src/modules/laundry/photo-uploads.js');
  const id = '00000000-0000-4000-8000-000000000001';
  assert(validGrantIds([id], 1));
  assert(!validGrantIds([id, id], 4));
  assert(!validGrantIds(['bad'], 1));
});

test('staged upload rejects a stream over the photo limit', async () => {
  const { readStagedOriginal } = await import('../src/modules/laundry/photo-uploads.js');
  const stream = { async *[Symbol.asyncIterator]() { yield Buffer.alloc(10 * 1024 * 1024 + 1); }, destroy() {} };
  await assert.rejects(readStagedOriginal({ get: async () => ({ Body: stream }) }, 'id'), error => error.status === 413);
});

test('finalization checks ownership and expiry under row lock', async () => {
  const { lockPhotoGrants } = await import('../src/modules/laundry/photo-uploads.js');
  const id = '00000000-0000-4000-8000-000000000001';
  const queries = [];
  const client = { query: async sql => { queries.push(sql); return { rows: [{ id, author_id: '1', purpose: 'report', active: false, report_id: null, announcement_photo_id: null }] }; } };
  await assert.rejects(lockPhotoGrants(client, [id], '1', 'report'), error => error.status === 409);
  assert(queries.some(sql => sql.includes('FOR UPDATE')));
});

test('preparing a foreign grant returns not found before touching storage', async () => {
  const { prepareGrantPhoto } = await import('../src/modules/laundry/photo-uploads.js');
  const database = { query: async () => ({ rows: [] }) };
  await assert.rejects(prepareGrantPhoto(database, {}, {}, '00000000-0000-4000-8000-000000000001', '1', 'report'), error => error.status === 404);
});

test('report route rejects a malformed staged upload ID', async t => {
  const { createApp } = await import('../src/app.js');
  const { newToken } = await import('../src/modules/auth/credentials.js');
  const { once } = await import('node:events');
  const database = { query: async () => ({ rows: [{ id: '1', email: 'person@example.invalid', role: 'resident' }] }) };
  const app = createApp(database);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/laundry-reports`, {
    method: 'POST', headers: { origin: 'http://localhost:5173', 'content-type': 'application/json', cookie: `camin_session=${newToken()}` },
    body: JSON.stringify({ category: 'other', locationType: 'room', location: 'test', description: 'test', photoUploadId: 'bad' }),
  });
  assert.equal(response.status, 400);
});
