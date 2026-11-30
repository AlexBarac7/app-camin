import { closingExtensionMinutes, effectiveDay, validDay } from './reservation-rules.js';
export { effectiveDay } from './reservation-rules.js';
const clock = /^(?:[01][0-9]|2[0-3]):[0-5][05]$/;

export function validHours(hours) {
  return hours === null || (hours && typeof hours.opens === 'string' && typeof hours.closes === 'string' &&
    clock.test(hours.opens) && clock.test(hours.closes) && hours.opens < hours.closes);
}

export function scheduleDay(row, type, day, now) {
  const opens = row.opens_at ? +row.opens_at : null;
  const closes = row.closes_at ? +row.closes_at : null;
  return {
    day, opens, closes, open: opens !== null && opens <= now && now < closes,
    maximumCycleMinutes: type === 'washer' ? row.washer_minutes : row.dryer_minutes,
    confirmationMinutes: row.confirmation_minutes,
    handoverMinutes: row.handover_minutes,
    queueOfferMinutes: row.queue_offer_minutes,
  };
}

export async function scheduleFor(database, type, day, now) {
  if (!validDay(day)) return null;
  const { rows: [row] } = await database.query(`
    SELECT schedule.*, policy.confirmation_minutes, policy.handover_minutes, policy.queue_offer_minutes
    FROM laundry_schedule_for($1) schedule CROSS JOIN laundry_attendance_policy policy`, [day]);
  return scheduleDay(row, type, day, now);
}

export function currentSchedule(database, type, now) {
  return scheduleFor(database, type, effectiveDay(now), now);
}

export function fitsSchedule(schedule, start, useEnd, end) {
  return schedule && schedule.opens !== null && schedule.closes !== null &&
    +start >= schedule.opens && +end <= schedule.closes &&
    useEnd - start <= (schedule.maximumCycleMinutes + (+end === schedule.closes ? closingExtensionMinutes : 0)) * 60_000;
}
