// Both delivery choices use the same subscription snapshot as the notice insert.
export const notificationDeliveryJobs = `
  pushes AS (
    INSERT INTO push_deliveries (notification_id, subscription_id)
    SELECT eligible.id, subscription.id FROM eligible
    JOIN push_subscriptions subscription USING (user_id)
  ), emails AS (
    INSERT INTO laundry_notification_emails (notification_id, next_attempt_at)
    SELECT eligible.id, eligible.created_at FROM eligible
    WHERE NOT EXISTS (SELECT 1 FROM push_subscriptions subscription WHERE subscription.user_id = eligible.user_id)
  )`;

export const notificationDeliveryJoins = `
  LEFT JOIN laundry_restoration_offers offer ON offer.notification_id = notice.id
  LEFT JOIN laundry_queue_offers queue ON queue.notification_id = notice.id
  LEFT JOIN laundry_reservations reservation ON reservation.id = notice.reservation_id
  LEFT JOIN laundry_machines machine ON machine.id = notice.machine_id`;

export const notificationDeliveryTiming = `
  COALESCE(offer.expires_at, queue.expires_at, CASE notice.kind
    WHEN 'reservation-reminder' THEN reservation.starts_at
    WHEN 'reservation-start' THEN LEAST(
      reservation.starts_at + make_interval(mins => reservation.confirmation_minutes), reservation.use_ends_at)
    WHEN 'reservation-end-reminder' THEN reservation.use_ends_at
  END) AS expires_at,
  COALESCE(offer.status, queue.status,
    CASE WHEN reservation.id IS NOT NULL AND reservation.cancelled_at IS NULL AND (
      (notice.kind = 'reservation-end-reminder' AND reservation.finished_at IS NULL
        AND (machine.technical_status = 'working' OR
             (machine.technical_status = 'inspection' AND machine.inspection_reservation_id = reservation.id)))
      OR (notice.kind <> 'reservation-end-reminder'
        AND reservation.confirmed_at IS NULL AND reservation.attendance_excused_at IS NULL)
    ) THEN 'pending' END
  ) AS offer_status, statement_timestamp() AS now`;

export const notificationEmailEligibility = `
  (expires_at IS NULL OR (expires_at > now AND offer_status = 'pending'))
  AND (kind <> 'queue-turn' OR expires_at IS NOT NULL)
  AND (kind <> 'reservation-end-reminder' OR reservation_start IS NULL OR reservation_start <= now)`;
