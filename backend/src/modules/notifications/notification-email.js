import { notificationDeliveryJoins, notificationDeliveryTiming, notificationEmailEligibility } from './notification-delivery.js';

const retryDelayMs = 30_000;
const leaseDurationMs = 30_000;

export async function dispatchNotificationEmails(database, send) {
  const { rows } = await database.query(`
    WITH due AS (
      SELECT notification_id FROM laundry_notification_emails
      WHERE next_attempt_at <= statement_timestamp()
      ORDER BY next_attempt_at, notification_id LIMIT 8 FOR UPDATE SKIP LOCKED
    )
    UPDATE laundry_notification_emails delivery
    SET next_attempt_at = statement_timestamp() + $1::integer * interval '1 millisecond'
    FROM due WHERE delivery.notification_id = due.notification_id
    RETURNING delivery.notification_id, delivery.next_attempt_at::text AS lease_until`, [leaseDurationMs]);

  const deliveries = await Promise.allSettled(rows.map(async job => {
    // Close only this lease before invoking SMTP. A job abandoned earlier remains due after expiry.
    const { rows: [delivery] } = await database.query(`
      WITH started AS (
        UPDATE laundry_notification_emails
        SET next_attempt_at = NULL, attempts = attempts + 1
        WHERE notification_id = $1 AND next_attempt_at = $2::timestamptz AND next_attempt_at > statement_timestamp()
        RETURNING notification_id, attempts
      ), details AS (
        SELECT started.*, account.email, notice.kind,
          coalesce(announcement.message, notice.message) AS message,
          reservation.starts_at AS reservation_start, ${notificationDeliveryTiming}
        FROM started
        JOIN laundry_notifications notice ON notice.id = started.notification_id
        JOIN users account ON account.id = notice.user_id
        LEFT JOIN admin_announcements announcement ON announcement.id = notice.announcement_id
        ${notificationDeliveryJoins}
      )
      SELECT * FROM details WHERE ${notificationEmailEligibility}`, [job.notification_id, job.lease_until]);
    if (!delivery) return;
    try {
      await send(delivery.email, delivery.message, delivery);
    } catch (error) {
      const code = error?.responseCode;
      if (!(code >= 400 && code < 500)) return;
      if (!delivery.expires_at && delivery.attempts >= 3) return;
      await database.query(`
        UPDATE laundry_notification_emails
        SET next_attempt_at = statement_timestamp() + $2::integer * interval '1 millisecond'
        WHERE notification_id = $1
          AND ($3::timestamptz IS NULL OR $3 > statement_timestamp() + $2 * interval '1 millisecond')`,
      [delivery.notification_id, retryDelayMs, delivery.expires_at]);
    }
  }));
  const failure = deliveries.find(delivery => delivery.status === 'rejected');
  if (failure) throw failure.reason;
}

export function startNotificationEmails(database, send, onSuccess = () => {}) {
  if (!send) return async () => {};
  let current;
  const timer = setInterval(() => {
    if (current) return;
    current = dispatchNotificationEmails(database, send).then(() => onSuccess()).catch(() => {
      console.error('Could not process pending laundry notification emails.');
    }).finally(() => { current = null; });
  }, 2000);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await current;
  };
}
