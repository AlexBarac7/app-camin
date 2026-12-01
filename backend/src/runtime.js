import { localOrigins } from './modules/auth/auth.routes.js';
import { loadConfig } from './config.js';
import { createDatabase } from './db.js';
import { createApp } from './app.js';
import { createReportPhotoStore } from './modules/laundry/report-photos.js';
import { localTestAccounts } from './modules/auth/account-roles.js';
import { createAuthMailer } from './modules/auth/auth-mail.js';
import { S3Client } from '@aws-sdk/client-s3';
import { createStagingStore } from './modules/laundry/staging-store.js';

export function validateHostedRuntime(role, config, appOrigin) {
  if (!appOrigin?.startsWith('https://')) throw new Error('An HTTPS APP_ORIGIN is required in production.');
  if (role === 'worker' && (!config.push || !config.authMail || !config.staging || !config.releaseSha)) {
    throw new Error('Incomplete worker configuration.');
  }
  if (role === 'api' && (!config.push || !config.authMail || !config.staging || !config.releaseSha)) {
    throw new Error('Incomplete API configuration.');
  }
}

export function createRuntime(role = 'local', { waitUntil } = {}) {
  const config = loadConfig(process.env, { role });
  const appOrigin = process.env.APP_ORIGIN || undefined;
  if (appOrigin) {
    const origin = new URL(appOrigin);
    if (!['http:', 'https:'].includes(origin.protocol) || appOrigin !== origin.origin) {
      throw new Error('APP_ORIGIN invalid.');
    }
  }
  if (process.env.NODE_ENV === 'production') validateHostedRuntime(role, config, appOrigin);
  const origins = appOrigin
    ? [...(process.env.NODE_ENV === 'production' ? [] : localOrigins), appOrigin]
    : undefined;
  const database = createDatabase(config.database);
  const photos = config.photos && createReportPhotoStore(config.photos);
  const staging = config.staging && createStagingStore(config.staging, fetch, new S3Client({
    endpoint: config.photos.endpoint, region: config.photos.region,
    credentials: { accessKeyId: config.photos.accessKeyId, secretAccessKey: config.photos.secretAccessKey },
    forcePathStyle: true, maxAttempts: 1,
  }));
  const authMail = config.authMail && createAuthMailer(config.authMail);
  const testAccounts = localTestAccounts();
  const app = createApp(database, origins, config.push?.publicKey, photos, {
    appOrigin, testAccounts, staging, secureCookies: process.env.NODE_ENV === 'production', waitUntil, ...authMail,
  });
  return { app, appOrigin, authMail, config, database, photos, staging, testAccounts };
}
