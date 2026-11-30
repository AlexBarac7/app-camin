import { invitationEmail } from './modules/auth/credentials.js';
import { readFileSync } from 'node:fs';

function required(env, name) {
  if (!env[name]?.trim()) throw new Error(`Missing required environment variable: ${name}`);
  return env[name];
}

function port(env, name) {
  const value = required(env, name);
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535) {
    throw new Error(`Invalid port environment variable: ${name}`);
  }
  return Number(value);
}

export function loadDatabaseConfig(env = process.env) {
  const caPath = env.NODE_ENV === 'production' ? required(env, 'PGSSLROOTCERT') : env.PGSSLROOTCERT;
  const ca = caPath && (caPath.includes('-----BEGIN CERTIFICATE-----') ? caPath : readFileSync(caPath, 'utf8'));
  return {
    host: required(env, 'PGHOST'),
    port: port(env, 'PGPORT'),
    database: required(env, 'PGDATABASE'),
    user: required(env, 'PGUSER'),
    password: env.PGPASSWORD?.trim() ? env.PGPASSWORD : required(env, 'POSTGRES_PASSWORD'),
    ...(ca ? { ssl: { ca, rejectUnauthorized: true } } : {}),
  };
}

function authMailConfig(env) {
  if (!env.SMTP_HOST?.trim()) return undefined;
  const host = required(env, 'SMTP_HOST');
  const security = env.SMTP_SECURITY || 'starttls';
  const local = security === 'local';
  if (!['starttls', 'tls', 'local'].includes(security) || (local && (
    !['development', 'test'].includes(env.NODE_ENV) || !['mailpit', 'localhost', '127.0.0.1'].includes(host)
  ))) throw new Error('Invalid SMTP_SECURITY for this environment.');
  const from = invitationEmail(required(env, 'SMTP_FROM'));
  if (!from) throw new Error('Invalid SMTP_FROM.');
  return {
    host, port: port(env, 'SMTP_PORT'), secure: security === 'tls', requireTLS: security === 'starttls',
    from, ...(local ? { ignoreTLS: true } : {
      auth: { user: required(env, 'SMTP_USER'), pass: required(env, 'SMTP_PASSWORD') },
    }),
  };
}

export function loadConfig(env = process.env, { role = 'local' } = {}) {
  if (env.APP_RELEASE_SHA && !/^[0-9a-f]{40}$/i.test(env.APP_RELEASE_SHA)) {
    throw new Error('Invalid APP_RELEASE_SHA.');
  }
  const push = role === 'api' ? (env.VAPID_PUBLIC_KEY ? { publicKey: env.VAPID_PUBLIC_KEY } : undefined)
    : ['VAPID_SUBJECT', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY'].some(name => env[name])
    ? {
      subject: required(env, 'VAPID_SUBJECT'),
      publicKey: required(env, 'VAPID_PUBLIC_KEY'),
      privateKey: required(env, 'VAPID_PRIVATE_KEY'),
    }
    : undefined;
  const photos = env.PHOTO_S3_ACCESS_KEY || env.PHOTO_S3_SECRET_KEY ? {
    endpoint: required(env, 'PHOTO_S3_ENDPOINT'),
    bucket: required(env, 'PHOTO_S3_BUCKET'),
    region: env.PHOTO_S3_REGION || 'us-east-1',
    accessKeyId: required(env, 'PHOTO_S3_ACCESS_KEY'),
    secretAccessKey: required(env, 'PHOTO_S3_SECRET_KEY'),
  } : undefined;
  if (photos && env.NODE_ENV === 'production') {
    let protocol;
    try { protocol = new URL(photos.endpoint).protocol; } catch { /* Report no configured value. */ }
    if (protocol !== 'https:') throw new Error('Hosted photo storage requires HTTPS.');
  }
  const staging = env.PHOTO_STAGING_BUCKET ? {
    bucket: required(env, 'PHOTO_STAGING_BUCKET'),
    ...(role === 'worker' ? {} : {
      url: required(env, 'SUPABASE_URL'), secretKey: required(env, 'SUPABASE_STORAGE_SECRET_KEY'),
    }),
  } : undefined;
  if (staging && !photos) throw new Error('Photo storage credentials are required for staging.');
  if (staging && staging.bucket === photos.bucket) throw new Error('Staging and processed photo buckets must be separate.');
  return {
    releaseSha: env.APP_RELEASE_SHA || undefined,
    port: role === 'local' ? port(env, 'PORT') : undefined,
    database: { ...loadDatabaseConfig(env), ...(role === 'api' ? { max: 2 } : {}) },
    push,
    photos,
    staging,
    authMail: authMailConfig(env),
    internalReadinessPort: env.INTERNAL_READINESS_PORT === undefined
      ? undefined : port(env, 'INTERNAL_READINESS_PORT'),
  };
}
