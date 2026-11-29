import { transaction } from '../../db.js';
import { residenceZone } from '../laundry/reservation-rules.js';
import { notifyLaundryPolicy } from '../notifications/laundry-notifications.js';

const weekdays = ['Luni', 'Marți', 'Miercuri', 'Joi', 'Vineri', 'Sâmbătă', 'Duminică'];

export async function readLaundrySchedule(database) {
  const { rows: [schedule] } = await database.query(`
    SELECT weekly, washer_minutes AS "washerMinutes", dryer_minutes AS "dryerMinutes",
      coalesce((SELECT json_agg(json_build_object('day', day, 'hours', hours) ORDER BY day)
        FROM laundry_schedule_exceptions
        WHERE day >= (statement_timestamp() AT TIME ZONE $1)::date), '[]') AS exceptions
    FROM laundry_schedule`, [residenceZone]);
  return schedule;
}

async function conflicts(client) {
  const { rows } = await client.query(`
    WITH protected AS (
      SELECT 'reservation' AS source, id, machine_id, starts_at, ends_at,
        extract(epoch FROM use_ends_at - starts_at) / 60 AS minutes
      FROM laundry_reservations WHERE cancelled_at IS NULL AND ends_at > statement_timestamp()
      UNION ALL
      SELECT 'restoration', id, machine_id, starts_at, ends_at, extract(epoch FROM use_ends_at - starts_at) / 60
      FROM laundry_restoration_offers WHERE status = 'pending' AND expires_at > statement_timestamp()
      UNION ALL
      SELECT 'queue', offer.id, offer.machine_id, offer.starts_at, offer.ends_at, entry.duration_minutes
      FROM laundry_queue_offers offer JOIN laundry_queue_entries entry ON entry.id = offer.entry_id
      WHERE offer.status = 'pending' AND offer.expires_at > statement_timestamp()
    )
    SELECT protected.source || ':' || protected.id AS key, machine.name,
      to_char(starts_at AT TIME ZONE $1, 'DD.MM.YYYY HH24:MI') AS start,
      to_char(ends_at AT TIME ZONE $1, 'HH24:MI') AS "end"
    FROM protected JOIN laundry_machines machine ON machine.id = protected.machine_id
    CROSS JOIN LATERAL laundry_schedule_for((starts_at AT TIME ZONE $1)::date) schedule
    WHERE machine.room IS NOT NULL AND
      (schedule.opens_at IS NULL OR starts_at < schedule.opens_at OR ends_at > schedule.closes_at
      OR minutes > CASE WHEN machine.type = 'washer' THEN schedule.washer_minutes ELSE schedule.dryer_minutes END
        + CASE WHEN ends_at = schedule.closes_at THEN 15 ELSE 0 END)
    ORDER BY starts_at, protected.id`, [residenceZone]);
  return rows;
}

class ScheduleConflict extends Error {}

async function changeSchedule(database, change) {
  try {
    await transaction(database, async client => {
      // Reservation and offer transactions already hold their equipment row.
      await client.query('SELECT id FROM laundry_machines WHERE room IS NOT NULL ORDER BY id FOR UPDATE');
      const prior = new Set((await conflicts(client)).map(row => row.key));
      await change(client);
      const conflict = (await conflicts(client)).find(row => !prior.has(row.key));
      if (conflict) {
        throw new ScheduleConflict(
          `Programul intră în conflict cu intervalul protejat ${conflict.start}–${conflict.end} (${conflict.name}).`);
      }
    });
    return null;
  } catch (error) {
    if (error instanceof ScheduleConflict) return error.message;
    throw error;
  }
}

export function saveLaundrySchedule(database, { weekly, washerMinutes, dryerMinutes }, testAccounts) {
  return changeSchedule(database, async client => {
    const { rows: [{ weekly: previous }] } = await client.query('SELECT weekly FROM laundry_schedule');
    await client.query(`
      UPDATE laundry_schedule SET weekly = $1, washer_minutes = $2, dryer_minutes = $3, revision = revision + 1
      WHERE (weekly, washer_minutes, dryer_minutes) IS DISTINCT FROM ($1::jsonb, $2::integer, $3::integer)`,
    [JSON.stringify(weekly), washerMinutes, dryerMinutes]);
    const changes = [];
    for (const [index, hours] of weekly.entries()) {
      if (hours?.opens === previous[index]?.opens && hours?.closes === previous[index]?.closes) continue;
      const detail = hours ? `${hours.opens}–${hours.closes}` : 'închis';
      changes.push(`${weekdays[index]}: ${detail}`);
    }
    if (changes.length) {
      await notifyLaundryPolicy(client, `Programul săptămânal al spălătoriilor și uscătoriei s-a schimbat. ${changes.join('. ')}.`,
        testAccounts);
    }
  });
}

async function localHours(client, day) {
  const { rows: [row] } = await client.query(`
    SELECT to_char(opens_at AT TIME ZONE $2, 'HH24:MI') AS opens,
           to_char(closes_at AT TIME ZONE $2, 'HH24:MI') AS closes,
           $1::date >= (statement_timestamp() AT TIME ZONE $2)::date AS upcoming
    FROM laundry_schedule_for($1)`, [day, residenceZone]);
  return row;
}

export function saveLaundryException(database, day, hours, testAccounts) {
  return changeSchedule(database, async client => {
    const before = await localHours(client, day);
    const { rowCount } = hours === undefined
      ? await client.query('DELETE FROM laundry_schedule_exceptions WHERE day = $1', [day])
      : await client.query(`
        INSERT INTO laundry_schedule_exceptions AS exception (day, hours) VALUES ($1, $2::jsonb)
        ON CONFLICT (day) DO UPDATE SET hours = excluded.hours WHERE exception.hours IS DISTINCT FROM excluded.hours`,
      [day, JSON.stringify(hours)]);
    if (!rowCount) return;
    await client.query('UPDATE laundry_schedule SET revision = revision + 1');
    const after = await localHours(client, day);
    if (before.upcoming && (before.opens !== after.opens || before.closes !== after.closes)) {
      const date = day.split('-').reverse().join('.');
      const detail = after.opens ? `sunt deschise între ${after.opens} și ${after.closes}` : 'sunt închise';
      await notifyLaundryPolicy(client, `Pe ${date}, spălătoriile și uscătoria ${detail}.`, testAccounts);
    }
  });
}
