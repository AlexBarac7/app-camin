import { sendNotification } from 'web-push';
import { transaction } from '../../db.js';
import { notificationDeliveryJoins, notificationDeliveryTiming, notificationEmailEligibility } from './notification-delivery.js';

const reservationDay = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Bucharest', dateStyle: 'short',
});

export function pushEndpoint(value) {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.port && !url.username && !url.password && !url.hash &&
      (url.hostname === 'fcm.googleapis.com' || url.hostname.endsWith('.push.apple.com'));
  } catch {
    return false;
  }
}

export function subscriptionKeys(keys) {
  return typeof keys?.p256dh === 'string' && /^[A-Za-z0-9_-]{87}$/.test(keys.p256dh) &&
    Buffer.from(keys.p256dh, 'base64url')[0] === 4 &&
    typeof keys.auth === 'string' && /^[A-Za-z0-9_-]{22}$/.test(keys.auth);
}

export async function deliverPush(delivery, send) {
  if (!pushEndpoint(delivery.endpoint)) return 'unsubscribe';
  const offerTtl = delivery.expires_at
    ? Math.floor((delivery.expires_at - delivery.now) / 1000) : null;
  if (offerTtl !== null && (offerTtl < 1 || delivery.offer_status !== 'pending')) return 'done';
  const reservation = delivery.reservation_id && delivery.room ? {
    message: delivery.message,
    path: '/spalatorie/' + delivery.room + '?echipament=' + delivery.machine_id +
      '&zi=' + reservationDay.format(delivery.reservation_start) + '#rezervare-' + delivery.reservation_id,
  } : {};
  const title = delivery.kind === 'announcement' ? delivery.message
    : delivery.kind === 'laundry-policy' ? 'Reguli de utilizare'
    : delivery.kind === 'access-request' ? 'Cerere de acces nouă' : null;
  try {
    await send({
      endpoint: delivery.endpoint,
      keys: { p256dh: delivery.p256dh, auth: delivery.auth },
    }, JSON.stringify({ id: delivery.notification_id, unreadCount: delivery.unread_count, ...reservation,
      ...(delivery.kind === 'laundry-policy' && { policyMessage: delivery.message }),
      ...(title && { title }) }), {
      TTL: offerTtl ?? 3600, urgency: offerTtl === null ? 'normal' : 'high', timeout: 4000,
    });
    return 'done';
  } catch (error) {
    if ([404, 410].includes(error.statusCode)) return 'unsubscribe';
    const transient = !error.statusCode || error.statusCode === 429 || error.statusCode >= 500;
    return transient && delivery.attempts < 5 ? 'retry' : 'done';
  }
}

function removeExpiredSubscription(database, delivery) {
  return transaction(database, async client => {
    // Concurrent removals for the same recipient must agree which device was last.
    await client.query('SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE', [delivery.user_id]);
    // The statement snapshot includes the pending jobs and the revoked subscription.
    await client.query(`
      WITH revoked AS (
        DELETE FROM push_subscriptions WHERE id = $1 AND p256dh = $2 AND auth = $3
        RETURNING id, user_id
      ), pending AS (
        SELECT notice.id, notice.kind, reservation.starts_at AS reservation_start, ${notificationDeliveryTiming}
        FROM revoked JOIN push_deliveries delivery ON delivery.subscription_id = revoked.id
        JOIN laundry_notifications notice ON notice.id = delivery.notification_id
        ${notificationDeliveryJoins}
        WHERE $4::boolean AND notice.kind <> 'access-request'
          AND NOT EXISTS (
            SELECT 1 FROM push_subscriptions other
            WHERE other.user_id = revoked.user_id AND other.id <> revoked.id
          )
      )
      INSERT INTO laundry_notification_emails (notification_id, next_attempt_at)
      SELECT id, now FROM pending WHERE ${notificationEmailEligibility}
      ON CONFLICT (notification_id) DO NOTHING`,
    [delivery.subscription_id, delivery.p256dh, delivery.auth, pushEndpoint(delivery.endpoint)]);
  });
}

export async function dispatchPushDeliveries(database, send) {
  const { rows } = await database.query(`
    WITH due AS (
      SELECT notification_id, subscription_id FROM push_deliveries
      WHERE next_attempt_at <= statement_timestamp()
      ORDER BY next_attempt_at, notification_id, subscription_id LIMIT 8 FOR UPDATE SKIP LOCKED
    ), leased AS (
      UPDATE push_deliveries delivery SET attempts = delivery.attempts + 1,
        next_attempt_at = statement_timestamp() + interval '1 minute'
      FROM due WHERE delivery.notification_id = due.notification_id AND delivery.subscription_id = due.subscription_id
      RETURNING delivery.*
    )
    SELECT leased.*, subscription.user_id, subscription.endpoint, subscription.p256dh, subscription.auth,
      (SELECT count(*)::integer FROM laundry_notifications notice
       WHERE notice.user_id = subscription.user_id AND notice.read_at IS NULL) AS unread_count,
      notice.reservation_id, notice.kind, notice.message, notice.machine_id, machine.room, reservation.starts_at AS reservation_start,
      ${notificationDeliveryTiming}
    FROM leased JOIN push_subscriptions subscription ON subscription.id = leased.subscription_id
    JOIN laundry_notifications notice ON notice.id = leased.notification_id
    ${notificationDeliveryJoins}`);

  await Promise.all(rows.map(async delivery => {
    const result = await deliverPush(delivery, send);
    if (result === 'unsubscribe') {
      await removeExpiredSubscription(database, delivery);
    }
    if (result === 'retry') {
      await database.query(`
        UPDATE push_deliveries SET next_attempt_at = clock_timestamp() + ($4::integer * interval '1 second')
        WHERE notification_id = $1 AND subscription_id = $2 AND attempts = $3`,
      [delivery.notification_id, delivery.subscription_id, delivery.attempts, 5 * 2 ** (delivery.attempts - 1)]);
    } else {
      await database.query(`
        DELETE FROM push_deliveries WHERE notification_id = $1 AND subscription_id = $2 AND attempts = $3`,
      [delivery.notification_id, delivery.subscription_id, delivery.attempts]);
    }
  }));
}

export function startPushDelivery(database, vapidDetails, onSuccess = () => {}) {
  if (!vapidDetails) return async () => {};
  const send = (subscription, payload, options) =>
    sendNotification(subscription, payload, { ...options, vapidDetails });
  let current;
  const timer = setInterval(() => {
    if (current) return;
    current = dispatchPushDeliveries(database, send).then(() => onSuccess()).catch(() => {
      console.error('Could not process pending Web Push deliveries.');
    }).finally(() => { current = null; });
  }, 2000);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await current;
  };
}
