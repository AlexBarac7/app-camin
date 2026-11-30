import { notificationDeliveryJoins, notificationDeliveryTiming } from './notification-delivery.js';

const retryDelayMs = 30_000;

export async function dispatchNotificationEmails(database, send) {
  // Claim before contacting SMTP. Only an explicit temporary rejection can requeue a claim.
  const { rows } = await database.query(`
    WITH due AS (
      SELECT notification_id FROM laundry_notification_emails
      WHERE next_attempt_at <= statement_timestamp()
      ORDER BY next_attempt_at, notification_id LIMIT 8 FOR UPDATE SKIP LOCKED
    ), claimed AS (
      UPDATE laundry_notification_emails delivery
      SET next_attempt_at = NULL, attempts = delivery.attempts + 1
      FROM due WHERE delivery.notification_id = due.notification_id
      RETURNING delivery.notification_id, delivery.attempts
    )
    SELECT claimed.*, account.email, notice.kind,
      coalesce(announcement.message, notice.message) AS message,
      reservation.starts_at AS reservation_start, ${notificationDeliveryTiming}
    FROM claimed
    JOIN laundry_notifications notice ON notice.id = claimed.notification_id
    JOIN users account ON account.id = notice.user_id
    LEFT JOIN admin_announcements announcement ON announcement.id = notice.announcement_id
    ${notificationDeliveryJoins}`);

  await Promise.all(rows.map(async delivery => {
    if (delivery.expires_at && (delivery.expires_at <= delivery.now || delivery.offer_status !== 'pending')) return;
    if (delivery.kind === 'queue-turn' && !delivery.expires_at) return;
    if (delivery.kind === 'reservation-end-reminder' && delivery.reservation_start > delivery.now) return;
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
