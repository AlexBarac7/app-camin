import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';

const database = { PGHOST: 'localhost', PGPORT: '5432', PGDATABASE: 'test', PGUSER: 'test', PGPASSWORD: 'test' };

test('API configuration accepts a public push key without a private key or listener port', () => {
  const config = loadConfig({ ...database, VAPID_PUBLIC_KEY: 'public' }, { role: 'api' });
  assert.equal(config.push.publicKey, 'public');
  assert.equal(config.port, undefined);
});

test('worker configuration requires a complete push key set when enabled', () => {
  assert.throws(() => loadConfig({ ...database, VAPID_PUBLIC_KEY: 'public' }, { role: 'worker' }), /VAPID_SUBJECT/);
});

test('hosted roles require a CA certificate for PostgreSQL', () => {
  assert.throws(() => loadConfig({ ...database, NODE_ENV: 'production' }, { role: 'api' }), /PGSSLROOTCERT/);
});

test('release identity must be a full commit SHA when supplied', () => {
  assert.throws(() => loadConfig({ ...database, PORT: '3000', APP_RELEASE_SHA: 'bad' }), /APP_RELEASE_SHA/);
  assert.equal(loadConfig({ ...database, PORT: '3000', APP_RELEASE_SHA: 'a'.repeat(40) }).releaseSha, 'a'.repeat(40));
});

test('worker staging cleanup uses S3 credentials without a URL signing secret', () => {
  const config = loadConfig({ ...database, PHOTO_S3_ENDPOINT: 'https://storage.test', PHOTO_S3_BUCKET: 'processed',
    PHOTO_S3_ACCESS_KEY: 'access', PHOTO_S3_SECRET_KEY: 'secret', PHOTO_STAGING_BUCKET: 'staging' }, { role: 'worker' });
  assert.equal(config.staging.bucket, 'staging');
  assert.equal(config.staging.secretKey, undefined);
});

test('hosted API uses a small PostgreSQL connection pool', () => {
  const config = loadConfig(database, { role: 'api' });
  assert.equal(config.database.max, 2);
});

test('hosted runtime requires its origin and enabled delivery dependencies', async () => {
  const { validateHostedRuntime } = await import('../src/runtime.js');
  assert.throws(() => validateHostedRuntime('api', {}, undefined), /APP_ORIGIN/);
  assert.throws(() => validateHostedRuntime('worker', {}, 'https://example.test'), /worker configuration/);
});

test('hosted database can receive its CA certificate through an environment value', () => {
  const ca = '-----BEGIN CERTIFICATE-----\ntest\n-----END CERTIFICATE-----';
  const config = loadConfig({ ...database, NODE_ENV: 'production', PGSSLROOTCERT: ca }, { role: 'api' });
  assert.equal(config.database.ssl.ca, ca);
  assert.equal(config.database.ssl.rejectUnauthorized, true);
});

test('hosted database accepts the Supabase integration password', () => {
  const { PGPASSWORD, ...connection } = database;
  const config = loadConfig({ ...connection, NODE_ENV: 'production',
    PGSSLROOTCERT: '-----BEGIN CERTIFICATE-----\ntest\n-----END CERTIFICATE-----',
    POSTGRES_PASSWORD: 'integration-password' }, { role: 'api' });
  assert.equal(config.database.password, 'integration-password');
  assert.equal(config.database.ssl.rejectUnauthorized, true);
});

test('temporary and processed photos require separate buckets', () => {
  assert.throws(() => loadConfig({ ...database, PHOTO_S3_ENDPOINT: 'https://storage.test', PHOTO_S3_BUCKET: 'same',
    PHOTO_S3_ACCESS_KEY: 'access', PHOTO_S3_SECRET_KEY: 'secret', PHOTO_STAGING_BUCKET: 'same' }, { role: 'worker' }), /separate/);
});

test('hosted photo storage does not accept an insecure endpoint', () => {
  const env = { ...database, NODE_ENV: 'production', PGSSLROOTCERT: '-----BEGIN CERTIFICATE-----\ntest\n-----END CERTIFICATE-----',
    PHOTO_S3_ENDPOINT: 'http://storage.test', PHOTO_S3_BUCKET: 'processed', PHOTO_S3_ACCESS_KEY: 'access', PHOTO_S3_SECRET_KEY: 'secret' };
  assert.throws(() => loadConfig(env, { role: 'worker' }), /HTTPS/);
});
