import { residenceZone } from '../laundry/reservation-rules.js';

export async function readStatistics(database, from, to) {
  const { rows: [statistics] } = await database.query(`
    WITH local_date AS (
      SELECT (statement_timestamp() AT TIME ZONE $3)::date AS today
    ), period AS (
      SELECT coalesce($1::date, today - 6) AS first_day, coalesce($2::date, today) AS last_day
      FROM local_date
    ), bounds AS (
      SELECT first_day::timestamp AT TIME ZONE $3 AS starts_at,
             (last_day + 1)::timestamp AT TIME ZONE $3 AS ends_at
      FROM period
    ), intervals AS (
      SELECT reservation.user_id, machine.room, machine.type,
             greatest(reservation.starts_at, reservation.confirmed_at, bounds.starts_at) AS used_from,
             least(reservation.use_ends_at, reservation.cancelled_at, bounds.ends_at,
                   statement_timestamp()) AS used_until
      FROM laundry_reservations reservation
      JOIN laundry_machines machine ON machine.id = reservation.machine_id
      CROSS JOIN bounds
      WHERE reservation.confirmed_at IS NOT NULL AND machine.room IS NOT NULL
        AND reservation.starts_at < bounds.ends_at AND reservation.use_ends_at > bounds.starts_at
    ), usage AS (
      SELECT * FROM intervals WHERE used_from < used_until
    ), hourly_usage AS (
      SELECT room, extract(hour FROM bucket.start_at AT TIME ZONE $3)::integer AS hour,
             sum(extract(epoch FROM (least(used_until, bucket.start_at + interval '1 hour') -
               greatest(used_from, bucket.start_at)))) / 60 AS minutes
      FROM usage
      CROSS JOIN LATERAL generate_series(date_trunc('hour', used_from, $3),
        used_until, interval '1 hour') AS bucket(start_at)
      WHERE bucket.start_at < used_until
      GROUP BY room, hour
    ), resident_usage AS (
      SELECT user_id, type, sum(extract(epoch FROM (used_until - used_from))) / 60 AS minutes
      FROM usage
      GROUP BY user_id, type
    ), ranking AS (
      SELECT users.email,
             coalesce(sum(minutes) FILTER (WHERE type = 'washer'), 0) AS "washerMinutes",
             coalesce(sum(minutes) FILTER (WHERE type = 'dryer'), 0) AS "dryerMinutes",
             sum(minutes) AS "totalMinutes"
      FROM resident_usage JOIN users ON users.id = resident_usage.user_id
      GROUP BY users.id
    ), maintenance AS (
      SELECT count(*) AS "resolvedCount",
             avg(extract(epoch FROM (resolved_at - created_at))) / 60 AS "averageMinutes"
      FROM laundry_reports CROSS JOIN bounds
      WHERE resolved_at >= bounds.starts_at AND resolved_at < bounds.ends_at
    )
    SELECT json_build_object('from', to_char(first_day, 'YYYY-MM-DD'),
                             'to', to_char(last_day, 'YYYY-MM-DD')) AS period,
           coalesce((SELECT json_agg(hourly_usage ORDER BY room, hour) FROM hourly_usage), '[]') AS "hourlyUsage",
           coalesce((SELECT json_agg(ranking ORDER BY "totalMinutes" DESC, email) FROM ranking), '[]') AS ranking,
           (SELECT row_to_json(maintenance) FROM maintenance) AS maintenance
    FROM period`, [from, to, residenceZone]);
  return statistics;
}
