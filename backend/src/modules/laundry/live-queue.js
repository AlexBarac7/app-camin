import { transaction } from '../../db.js';
import { notifyQueueTurn, notifyReservation, notifyStrike } from '../notifications/laundry-notifications.js';
import { fitQueueOffer, queueOpenings } from './live-queue-rules.js';
import { currentSchedule, fitsSchedule } from './schedule.js';
import { reservationLimitConflict } from './reservation-limits.js';
import {
  activeSuspension, attendanceState, confirmationDeadline, equipmentAllowsAttendance,
  excuseExpiredInspectionAttendance, issueStrike, noShowCancellationReason, suspendedBooking,
} from './reservation-attendance.js';

const endReminderDue = now => `
  reservation.cancelled_at IS NULL AND reservation.finished_at IS NULL
  AND reservation.starts_at <= reservation.use_ends_at - interval '15 minutes'
  AND COALESCE(reservation.created_at, reservation.starts_at) <= reservation.use_ends_at - interval '15 minutes'
  AND reservation.use_ends_at > ${now} AND reservation.use_ends_at <= ${now} + interval '15 minutes'
  AND (machine.technical_status = 'working' OR
       (machine.technical_status = 'inspection' AND machine.inspection_reservation_id = reservation.id))
  AND NOT EXISTS (
    SELECT 1 FROM laundry_notifications notice
    WHERE notice.reservation_id = reservation.id AND notice.kind = 'reservation-end-reminder'
  )`;

async function advanceEndReminders(client, machine, now) {
  const { rows } = await client.query(`
    SELECT reservation.id, reservation.user_id FROM laundry_reservations reservation
    JOIN laundry_machines machine ON machine.id = reservation.machine_id
    WHERE reservation.machine_id = $1 AND ${endReminderDue('$2::timestamptz')}`, [machine.id, now]);
  for (const reservation of rows) {
    await notifyReservation(client, machine, reservation, 'reservation-end-reminder',
      'Mai ai cel mult 15 minute până la finalul utilizării. Pregătește-te să eliberezi echipamentul.', now);
  }
}

async function advanceAttendance(client, machine, now, testAccounts) {
  const underInspection = machine.technical_status === 'inspection';
  if (underInspection) await excuseExpiredInspectionAttendance(client, machine, now);
  const { rows } = await client.query(`
    SELECT reservation.*,
      EXISTS (SELECT 1 FROM laundry_notifications
        WHERE reservation_id = reservation.id AND kind = 'reservation-reminder') AS reminded,
      EXISTS (SELECT 1 FROM laundry_notifications
        WHERE reservation_id = reservation.id AND kind = 'reservation-start') AS notified
    FROM laundry_reservations reservation
    WHERE machine_id = $1 AND attendance_tracked AND confirmed_at IS NULL AND attendance_excused_at IS NULL
      AND cancelled_at IS NULL AND starts_at <= $2::timestamptz + interval '10 minutes'
      AND (use_ends_at > $2 OR use_ends_at - starts_at >= make_interval(mins => confirmation_minutes))
    ORDER BY user_id, starts_at, id`, [machine.id, now]);

  for (const reservation of rows) {
    const state = attendanceState(reservation, now);
    const usable = equipmentAllowsAttendance(machine, reservation);
    if (state === 'expired') {
      const deadline = confirmationDeadline(reservation);
      // Under inspection, the update above already excused the blocked reservations.
      if (usable || underInspection) {
        const { rowCount } = await client.query(`
          UPDATE laundry_reservations SET cancelled_at = $2, cancellation_reason = $3
          WHERE id = $1 AND cancelled_at IS NULL`,
        [reservation.id, deadline, noShowCancellationReason]);
        if (rowCount) {
          const progress = await issueStrike(client, reservation, deadline);
          if (progress) await notifyStrike(client, machine, reservation, now, testAccounts, progress);
        }
      } else {
        await client.query('UPDATE laundry_reservations SET attendance_excused_at = $2 WHERE id = $1',
          [reservation.id, now]);
      }
    } else if (usable && reservation.starts_at > now && !reservation.reminded) {
      await notifyReservation(client, machine, reservation, 'reservation-reminder',
        'Rezervarea ta la spălătorie începe în curând. Pregătește-te pentru ora rezervată.', now);
    } else if (usable && reservation.starts_at <= now && !reservation.notified) {
      await notifyReservation(client, machine, reservation, 'reservation-start',
        state === 'pending'
          ? `Rezervarea ta a început. Confirmă începerea în ${reservation.confirmation_minutes} ${reservation.confirmation_minutes === 1 ? 'minut' : 'minute'}.`
          : 'Rezervarea ta a început.', now);
    }
  }
}

async function releaseSuspendedHolds(client, machineId, now) {
  await client.query(`
    WITH suspended AS (
      SELECT user_id FROM laundry_suspensions WHERE lifted_at IS NULL AND ends_at > $2
    ), queue AS (
      UPDATE laundry_queue_offers offer SET status = 'withdrawn'
      FROM laundry_queue_entries entry JOIN suspended USING (user_id)
      WHERE offer.entry_id = entry.id AND offer.machine_id = $1
        AND offer.status = 'pending' AND offer.expires_at > $2
    )
    UPDATE laundry_restoration_offers offer SET status = 'withdrawn'
    FROM laundry_notifications notice JOIN suspended USING (user_id)
    WHERE offer.notification_id = notice.id AND offer.machine_id = $1
      AND offer.status = 'pending' AND offer.expires_at > $2`, [machineId, now]);
}

export async function advanceQueue(client, machine, now) {
  await releaseSuspendedHolds(client, machine.id, now);
  const schedule = await currentSchedule(client, machine.type, now);
  const { day, open, closes, handoverMinutes } = schedule;
  const closedForDay = closes === null || +now >= closes;
  await client.query(`
    WITH expired AS (
      UPDATE laundry_queue_offers SET status = 'expired'
      WHERE machine_id = $1 AND status = 'pending' AND expires_at <= $2
      RETURNING entry_id
    )
    UPDATE laundry_queue_entries SET ended_at = $2,
      end_reason = CASE WHEN day < $3 OR $4 THEN 'Închis' ELSE 'Ofertă expirată' END
    WHERE machine_id = $1 AND ended_at IS NULL
      AND (day < $3 OR $4 OR id IN (SELECT entry_id FROM expired))`, [machine.id, now, day, closedForDay]);
  if (!open || machine.technical_status !== 'working') return;
  const { rows: waiting } = await client.query(`
    SELECT id, user_id, duration_minutes FROM laundry_queue_entries entry
    WHERE machine_id = $1 AND ended_at IS NULL AND day = $2
      AND NOT EXISTS (SELECT 1 FROM laundry_queue_offers WHERE entry_id = entry.id AND status = 'pending')
      AND NOT EXISTS (SELECT 1 FROM laundry_suspensions WHERE user_id = entry.user_id
        AND lifted_at IS NULL AND ends_at > $3)
    ORDER BY id`, [machine.id, day, now]);
  if (!waiting.length) return;

  const { rows: blocks } = await client.query(`
    SELECT starts_at, ends_at FROM laundry_reservations
    WHERE machine_id = $1 AND cancelled_at IS NULL AND ends_at > $2 AND starts_at < $3
    UNION ALL
    SELECT starts_at, ends_at FROM laundry_restoration_offers
    WHERE machine_id = $1 AND status = 'pending' AND expires_at > $2 AND ends_at > $2 AND starts_at < $3
    UNION ALL
    SELECT starts_at, ends_at FROM laundry_queue_offers
    WHERE machine_id = $1 AND status = 'pending' AND expires_at > $2 AND ends_at > $2 AND starts_at < $3`,
  [machine.id, now, new Date(closes)]);
  const { rows: releases } = await client.query(`
    SELECT starts_at, ends_at FROM laundry_reservations
    WHERE machine_id = $1 AND cancelled_at IS NOT NULL AND ends_at > $2 AND starts_at < $3
    UNION ALL
    SELECT ends_at, original_ends_at FROM laundry_reservations
    WHERE machine_id = $1 AND original_ends_at > $2 AND ends_at < $3
    UNION ALL
    SELECT starts_at, ends_at FROM laundry_restoration_offers
    WHERE machine_id = $1 AND ends_at > $2 AND starts_at < $3
      AND (status = 'declined' OR (status = 'pending' AND expires_at <= $2)
        OR (status = 'withdrawn' AND withdrawn_by_fault_at IS NULL))
    ORDER BY starts_at`, [machine.id, now, new Date(closes)]);

  for (const entry of waiting) {
    const offer = queueOpenings(blocks, releases, +now, closes)
      .map(gap => fitQueueOffer(gap, entry.duration_minutes, +now, schedule))
      .find(Boolean);
    if (!offer) continue;
    const notificationId = await notifyQueueTurn(client, machine, entry.user_id, offer.immediate, now);
    const startsAt = new Date(offer.startsAt);
    const endsAt = new Date(offer.endsAt);
    await client.query(`
      INSERT INTO laundry_queue_offers
        (entry_id, machine_id, notification_id, starts_at, ends_at, expires_at, immediate, handover_minutes)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [entry.id, machine.id, notificationId, startsAt, endsAt, new Date(offer.expiresAt), offer.immediate, handoverMinutes]);
    blocks.push({ starts_at: startsAt, ends_at: endsAt });
  }
}

export async function withdrawQueueOffers(client, machineId, entryId = null) {
  await client.query(`
    UPDATE laundry_queue_offers SET status = 'withdrawn'
    WHERE machine_id = $1 AND status = 'pending' AND ($2::bigint IS NULL OR entry_id = $2)`,
  [machineId, entryId]);
}

export async function closeBrokenQueue(client, machineId, now) {
  await withdrawQueueOffers(client, machineId);
  const { rows } = await client.query(`
    UPDATE laundry_queue_entries SET ended_at = $2, end_reason = 'Echipament defect'
    WHERE machine_id = $1 AND ended_at IS NULL RETURNING user_id`, [machineId, now]);
  return rows.map(entry => entry.user_id);
}

export async function answerQueueOffer(client, machine, offerId, userId, action, now) {
  const { rows: [offer] } = await client.query(`
    SELECT offer.*, entry.duration_minutes, entry.ended_at FROM laundry_queue_offers offer
    JOIN laundry_queue_entries entry ON entry.id = offer.entry_id
    WHERE offer.id = $1 AND offer.machine_id = $2 AND entry.user_id = $3`, [offerId, machine.id, userId]);
  if (!offer) return [404];
  if (action === 'accept' && offer.status === 'accepted') return [200, { id: offer.reservation_id }];
  if (action === 'decline' && offer.status === 'declined') return [204];
  if (offer.status !== 'pending' || offer.expires_at <= now || offer.ended_at ||
    machine.technical_status !== 'working') return [409];

  if (action === 'decline') {
    await client.query("UPDATE laundry_queue_offers SET status = 'declined' WHERE id = $1", [offerId]);
    await client.query(`
      UPDATE laundry_queue_entries SET ended_at = $2, end_reason = 'Ofertă refuzată' WHERE id = $1`, [offer.entry_id, now]);
    await advanceQueue(client, machine, now);
    return [204];
  }

  const suspension = await activeSuspension(client, userId, { lock: true });
  if (suspension) return suspendedBooking(suspension);
  const { rows: [{ now: acceptedAt }] } = await client.query('SELECT clock_timestamp() AS now');
  if (offer.expires_at <= acceptedAt) return [409];
  const startsAt = offer.immediate ? acceptedAt : offer.starts_at;
  const useEndsAt = new Date(+startsAt + offer.duration_minutes * 60_000);
  const schedule = await currentSchedule(client, machine.type, acceptedAt);
  const endsAt = +useEndsAt === schedule.closes ? useEndsAt : new Date(+useEndsAt + offer.handover_minutes * 60_000);
  if (endsAt > offer.ends_at || !fitsSchedule(schedule, startsAt, useEndsAt, endsAt)) return [409];
  const conflict = await reservationLimitConflict(client, userId, machine, startsAt, useEndsAt, endsAt);
  if (conflict) return conflict;
  const { rows: [reservation] } = await client.query(`
    INSERT INTO laundry_reservations
      (machine_id, user_id, starts_at, use_ends_at, ends_at, attendance_tracked, confirmed_at, confirmation_minutes, handover_minutes)
    SELECT $1::integer, $2::bigint, $3::timestamptz, $4::timestamptz, $5::timestamptz, $6::boolean, $7::timestamptz, $8::integer, $9::integer
    WHERE NOT EXISTS (SELECT 1 FROM laundry_reservations
      WHERE machine_id = $1 AND cancelled_at IS NULL AND starts_at < $5 AND ends_at > $3)
    RETURNING id`,
  [machine.id, userId, startsAt, useEndsAt, endsAt, !offer.immediate, offer.immediate ? acceptedAt : null,
    schedule.confirmationMinutes, offer.handover_minutes]);
  if (!reservation) {
    await withdrawQueueOffers(client, machine.id, offer.entry_id);
    return [409];
  }
  await client.query(`
    UPDATE laundry_queue_offers SET status = 'accepted', reservation_id = $2 WHERE id = $1`, [offerId, reservation.id]);
  await client.query(`
    UPDATE laundry_queue_entries SET ended_at = $2, end_reason = 'Interval preluat' WHERE id = $1`, [offer.entry_id, acceptedAt]);
  await advanceQueue(client, machine, acceptedAt);
  return [201, reservation];
}

export async function advanceWaitingQueues(database, testAccounts = false) {
  const { rows } = await database.query(`
    SELECT machine_id FROM laundry_queue_entries WHERE ended_at IS NULL
    UNION
    SELECT reservation.machine_id FROM laundry_reservations reservation
    WHERE attendance_tracked AND confirmed_at IS NULL AND attendance_excused_at IS NULL AND cancelled_at IS NULL
      AND starts_at <= statement_timestamp() + interval '10 minutes'
      AND (use_ends_at - starts_at >= make_interval(mins => confirmation_minutes) AND
           starts_at <= statement_timestamp() - make_interval(mins => confirmation_minutes)
        OR use_ends_at > statement_timestamp() AND NOT EXISTS (
          SELECT 1 FROM laundry_notifications notice WHERE notice.reservation_id = reservation.id
            AND notice.kind = CASE WHEN starts_at > statement_timestamp()
                                   THEN 'reservation-reminder' ELSE 'reservation-start' END
        ))
    UNION
    SELECT reservation.machine_id FROM laundry_reservations reservation
    JOIN laundry_machines machine ON machine.id = reservation.machine_id
    WHERE ${endReminderDue('statement_timestamp()')}
    UNION
    SELECT offer.machine_id FROM laundry_restoration_offers offer
    JOIN laundry_notifications notice ON notice.id = offer.notification_id
    JOIN laundry_suspensions suspension ON suspension.user_id = notice.user_id
    WHERE offer.status = 'pending' AND offer.expires_at > statement_timestamp()
      AND suspension.lifted_at IS NULL AND suspension.ends_at > statement_timestamp()
    ORDER BY machine_id`);
  const failures = [];
  for (const { machine_id: machineId } of rows) {
    try {
      await transaction(database, async client => {
        const { rows: [machine] } = await client.query(
          'SELECT * FROM laundry_machines WHERE id = $1 FOR UPDATE SKIP LOCKED', [machineId]);
        if (!machine) return;
        const { rows: [{ now }] } = await client.query('SELECT clock_timestamp() AS now');
        await advanceAttendance(client, machine, now, testAccounts);
        await advanceEndReminders(client, machine, now);
        await advanceQueue(client, machine, now);
      });
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length) throw new AggregateError(failures, 'Could not process laundry equipment.');
}

export function startQueueWorker(database, testAccounts, onSuccess = () => {}) {
  let current;
  const run = () => {
    if (current) return;
    current = advanceWaitingQueues(database, testAccounts).then(() => onSuccess()).catch(() => {
      console.error('Could not process laundry reservations and queues.');
    }).finally(() => { current = null; });
  };
  run();
  const timer = setInterval(run, 2000);
  timer.unref();
  return async () => { clearInterval(timer); await current; };
}
