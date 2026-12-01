import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { createApp } from '../src/app.js';
import { createDatabase } from '../src/db.js';
import { newToken, tokenHash } from '../src/modules/auth/credentials.js';

test('staged report and announcement grants finalize once and preserve authorization', async t => {
  assert.equal(process.env.PGDATABASE, 'app_camin_photos_test', 'Use a disposable photo test database.');
  const database = createDatabase({ host: process.env.PGHOST, port: Number(process.env.PGPORT), user: process.env.PGUSER, database: process.env.PGDATABASE });
  t.after(() => database.close());
  const image = await sharp({ create: { width: 3, height: 3, channels: 3, background: '#fff' } }).jpeg().toBuffer();
  const uploaded = new Map();
  const processed = new Map();
  const staging = {
    signUpload: async id => { uploaded.set(id, image); return 'https://storage.invalid/' + id; },
    get: async id => ({ Body: (async function* () { yield uploaded.get(id); })() }),
  };
  const photos = { put: async (key, bytes) => processed.set(key, bytes), open: async key => Readable.from([processed.get(key)]), remove: async key => processed.delete(key) };
  const createAccount = async (email, operator = false) => {
    const { rows: [user] } = await database.query('INSERT INTO users (email, password_hash, can_manage_equipment) VALUES ($1, $2, $3) RETURNING id', [email, 'synthetic', operator]);
    const token = newToken();
    await database.query('INSERT INTO sessions (token_hash, user_id) VALUES ($1, $2)', [tokenHash(token), user.id]);
    return token;
  };
  const suffix = randomUUID();
  const resident = await createAccount(`resident-${suffix}@integration.invalid`);
  const otherResident = await createAccount(`other-${suffix}@integration.invalid`);
  const administrator = await createAccount(`operator-${suffix}@integration.invalid`, true);
  const limitResident = await createAccount(`limit-${suffix}@integration.invalid`);
  const server = createApp(database, undefined, undefined, photos, { staging }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = (path, token, body) => fetch(base + path, { method: 'POST', headers: { origin: 'http://localhost:5173', 'content-type': 'application/json', cookie: 'camin_session=' + token }, body: JSON.stringify(body) });
  const grant = async (token, purpose) => {
    const response = await post('/api/photo-uploads', token, { purpose });
    assert.equal(response.status, 201);
    return (await response.json()).id;
  };
  const issued = await Promise.all(Array.from({ length: 9 }, () => post('/api/photo-uploads', limitResident, { purpose: 'report' })));
  assert.equal(issued.filter(response => response.status === 201).length, 8);
  assert.equal(issued.filter(response => response.status === 429).length, 1);
  const reportGrant = await grant(resident, 'report');
  const reportBody = { category: 'other', locationType: 'room', location: 'test', description: 'test', photoUploadId: reportGrant };
  const report = await post('/api/laundry-reports', resident, reportBody);
  assert.equal(report.status, 201);
  const reportId = (await report.json()).id;
  const photoResponse = await fetch(base + '/api/laundry-reports/' + reportId + '/photo', { headers: { cookie: 'camin_session=' + resident } });
  assert.equal(photoResponse.status, 200);
  assert.equal((await sharp(Buffer.from(await photoResponse.arrayBuffer())).metadata()).format, 'jpeg');
  assert.equal((await fetch(base + '/api/laundry-reports/' + reportId + '/photo', { headers: { cookie: 'camin_session=' + otherResident } })).status, 404);
  assert.equal((await post('/api/laundry-reports', resident, reportBody)).status, 409);
  assert.equal((await post('/api/laundry-reports', administrator, reportBody)).status, 403);
  const foreign = await grant(resident, 'report');
  assert.equal((await post('/api/laundry-reports', otherResident, { ...reportBody, photoUploadId: foreign })).status, 404);
  await database.query("UPDATE photo_upload_grants SET created_at = clock_timestamp() - interval '20 minutes', expires_at = clock_timestamp() - interval '1 minute' WHERE id = $1", [foreign]);
  assert.equal((await post('/api/laundry-reports', resident, { ...reportBody, photoUploadId: foreign })).status, 409);
  const contested = await grant(resident, 'report');
  const results = await Promise.all([post('/api/laundry-reports', resident, { ...reportBody, photoUploadId: contested }),
    post('/api/laundry-reports', resident, { ...reportBody, photoUploadId: contested })]);
  assert.deepEqual(results.map(response => response.status).sort(), [201, 409]);
  const announcementGrants = [];
  for (let index = 0; index < 4; index++) announcementGrants.push(await grant(administrator, 'announcement'));
  const announcementBody = { requestId: '00000000-0000-4000-8000-000000000111', message: 'test', photoUploadIds: announcementGrants };
  const announcement = await post('/api/notifications/announcements', administrator, announcementBody);
  assert.equal(announcement.status, 201);
  const result = await announcement.json();
  const replay = await post('/api/notifications/announcements', administrator, announcementBody);
  assert.equal(replay.status, 200);
  assert.deepEqual(await replay.json(), result);
  const { rows: [record] } = await database.query('SELECT count(*)::int AS count FROM photo_upload_grants WHERE id = ANY($1::uuid[]) AND (report_id IS NOT NULL OR announcement_photo_id IS NOT NULL)', [[reportGrant, contested, ...announcementGrants]]);
  assert.equal(record.count, 6);
});
