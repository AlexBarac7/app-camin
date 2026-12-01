import { writeFileSync, renameSync } from 'node:fs';
import { createRuntime } from './runtime.js';
import { createWorkerHealth } from './worker-health.js';
import { startQueueWorker } from './modules/laundry/live-queue.js';
import { startPushDelivery } from './modules/notifications/push.js';
import { startNotificationEmails } from './modules/notifications/notification-email.js';
import { startAccessRequestEmails } from './modules/notifications/access-request-email.js';
import { startPhotoCleanup } from './modules/laundry/photo-cleanup.js';

try {
  const { appOrigin, authMail, config, database, photos, staging, testAccounts } = createRuntime('worker');
  if (config.releaseSha) console.log(`Worker release ${config.releaseSha}.`);
  const health = createWorkerHealth(['queue', ...(config.push ? ['push'] : []),
    ...(authMail ? ['notificationEmail', 'accessEmail'] : []), ...(staging ? ['photoCleanup'] : [])]);
  const recordHealth = () => {
    writeFileSync('/tmp/app-camin-worker-health.tmp', JSON.stringify(health.snapshot()));
    renameSync('/tmp/app-camin-worker-health.tmp', '/tmp/app-camin-worker-health.json');
  };
  recordHealth();
  const healthTimer = setInterval(recordHealth, 5000);
  const stops = [
    startQueueWorker(database, testAccounts, () => health.success('queue')),
    startPushDelivery(database, config.push, () => health.success('push')),
    startNotificationEmails(database, authMail && ((to, message, delivery) => {
      const link = new URL('/notificari#notificare-' + delivery.notification_id, appOrigin ?? 'http://localhost:5173');
      return authMail.sendLaundryNotice(to, message, delivery.kind, link.href);
    }), () => health.success('notificationEmail')),
    startAccessRequestEmails(database, testAccounts, authMail && (to => authMail.sendAccessRequest(to,
      new URL('/admin/cereri-acces', appOrigin ?? 'http://localhost:5173').href)), () => health.success('accessEmail')),
    ...(staging ? [startPhotoCleanup(database, staging, photos, () => health.success('photoCleanup'))] : []),
  ];
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => {
    const deadline = setTimeout(() => process.exit(1), 30000);
    try {
      clearInterval(healthTimer);
      await Promise.all(stops.map(stop => stop()));
      await database.close();
      clearTimeout(deadline);
      process.exit(0);
    } catch {
      console.error('Worker shutdown failed.');
      process.exit(1);
    }
  });
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
