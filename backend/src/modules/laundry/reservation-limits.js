import { residenceZone } from './reservation-rules.js';
import { noShowCancellationReason } from './reservation-attendance.js';

// Check after taking the resident lock used by the suspension check, before inserting.
export async function reservationLimitConflict(client, userId, machine, startsAt, useEndsAt, endsAt, originalId = null) {
  const { rows: [result] } = await client.query(`
    WITH RECURSIVE local_day AS (
      SELECT ($3::timestamptz AT TIME ZONE $5)::date AS day
    ), reservations AS (
      SELECT reservation.id, reservation.starts_at, reservation.cancelled_at,
             offer.original_reservation_id
      FROM laundry_reservations reservation
      CROSS JOIN local_day
      LEFT JOIN laundry_restoration_offers offer ON offer.new_reservation_id = reservation.id
      WHERE reservation.user_id = $1
        AND reservation.starts_at >= (day::timestamp AT TIME ZONE $5)
        AND reservation.starts_at < ((day + 1)::timestamp AT TIME ZONE $5)
    ), chains AS (
      -- Successive restorations share the original Reservation's daily slot.
      SELECT reservation.id, reservation.id AS root_id
      FROM reservations reservation
      WHERE NOT EXISTS (SELECT 1 FROM reservations WHERE id = reservation.original_reservation_id)
      UNION ALL
      SELECT reservation.id, chains.root_id
      FROM reservations reservation JOIN chains ON chains.id = reservation.original_reservation_id
    ), daily_slots AS (
      SELECT DISTINCT root_id FROM chains JOIN reservations USING (id)
      WHERE cancelled_at IS NULL OR cancelled_at >= starts_at
    )
    SELECT daily_reservation_limit AS daily_limit,
           (SELECT count(*) FROM daily_slots) >= daily_reservation_limit AS at_limit,
           EXISTS (SELECT 1 FROM daily_slots JOIN chains USING (root_id) WHERE chains.id = $6) AS already_counted,
           EXISTS (
             SELECT 1 FROM laundry_reservations reservation
             JOIN laundry_machines machine ON machine.id = reservation.machine_id
             WHERE reservation.user_id = $1 AND machine.type = $2 AND reservation.cancelled_at IS NULL
               AND reservation.machine_id <> $7
               AND reservation.starts_at < $4 AND reservation.ends_at > $3
           ) AS overlaps
    FROM laundry_attendance_policy`, [userId, machine.type, startsAt, endsAt, residenceZone, originalId, machine.id]);

  if (result.overlaps) {
    const equipment = machine.type === 'washer' ? 'o mașină de spălat' : 'un uscător';
    return [409, { message: `Ai deja rezervat ${equipment} în acest interval.` }];
  }
  if (result.at_limit && !result.already_counted) {
    const limit = result.daily_limit === 1 ? 'o rezervare' : `${result.daily_limit} rezervări`;
    return [409, { message: `Ai atins limita de ${limit} pentru ziua selectată.` }];
  }
  return usageQuotaConflict(client, userId, machine.type, startsAt, useEndsAt);
}

async function usageQuotaConflict(client, userId, type, startsAt, useEndsAt) {
  const { availableUntil } = await quotaAvailability(client, userId, type, startsAt, [useEndsAt]);
  if (availableUntil) return null;
  const use = type === 'washer' ? 'spălare' : 'uscare';
  return [409, { message: `Intervalul depășește cota de ${use} pe 7 zile.` }];
}

export async function quotaAvailability(database, userId, type, startsAt, usageEnds) {
  // Usage can peak as the window's left edge meets a usage start or its right
  // edge meets a usage end. Check these points and each affected range's edges.
  const { rows: [result] } = await database.query(`
    WITH candidates AS (
      SELECT DISTINCT use_ends_at FROM unnest($4::timestamptz[]) AS ends(use_ends_at)
    ), policy AS (
      SELECT $3::timestamptz AS starts_at,
             interval '168 hours' AS span,
             CASE WHEN $2 = 'washer' THEN washer_quota_minutes ELSE dryer_quota_minutes END AS quota_minutes
      FROM laundry_attendance_policy
    ), usage AS (
      SELECT reservation.starts_at, least(reservation.use_ends_at, reservation.cancelled_at) AS use_ends_at
      FROM laundry_reservations reservation
      JOIN laundry_machines machine ON machine.id = reservation.machine_id
      CROSS JOIN policy
      WHERE reservation.user_id = $1 AND machine.type = $2
        AND reservation.starts_at < (SELECT max(use_ends_at) FROM candidates) + policy.span
        AND least(reservation.use_ends_at, reservation.cancelled_at) > policy.starts_at - policy.span
        AND least(reservation.use_ends_at, reservation.cancelled_at) > reservation.starts_at
        AND reservation.cancellation_reason IS DISTINCT FROM $5
    ), window_starts AS (
      SELECT starts_at AS boundary FROM usage
      UNION
      SELECT usage.use_ends_at - policy.span FROM usage CROSS JOIN policy
      UNION
      SELECT starts_at FROM policy
      UNION
      SELECT starts_at - span FROM policy
      UNION
      SELECT use_ends_at - span FROM candidates CROSS JOIN policy
      UNION
      SELECT use_ends_at FROM candidates
    ), window_usage AS (
      SELECT boundary, coalesce(sum(least(usage.use_ends_at, boundary + policy.span) -
        greatest(usage.starts_at, boundary)) FILTER (WHERE usage.starts_at IS NOT NULL), interval '0') AS used
      FROM window_starts CROSS JOIN policy
      LEFT JOIN usage ON usage.starts_at < boundary + policy.span AND usage.use_ends_at > boundary
      GROUP BY boundary
    )
    SELECT quota_minutes AS "quotaMinutes", (
      SELECT max(candidate.use_ends_at) FROM candidates candidate
      WHERE NOT EXISTS (
        SELECT 1 FROM window_usage
        WHERE boundary BETWEEN policy.starts_at - policy.span AND candidate.use_ends_at
          AND used + (least(candidate.use_ends_at, boundary + policy.span) - greatest(policy.starts_at, boundary))
            > make_interval(mins => policy.quota_minutes)
      )
    ) AS "availableUntil"
    FROM policy`, [userId, type, startsAt, usageEnds, noShowCancellationReason]);
  return result;
}
