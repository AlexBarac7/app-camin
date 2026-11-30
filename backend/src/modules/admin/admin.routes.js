import { json, Router } from 'express';
import { localOrigins, requireSession } from '../auth/auth.routes.js';
import { accountRole, isTestAccount, testAdminEmail } from '../auth/account-roles.js';
import { normalizeEmail } from '../auth/credentials.js';
import {
  finishAccessRejection, finishInvitationDelivery, listAccessRequests, startAccessRejection, startInvitationDelivery,
} from '../auth/invitations.js';
import { transaction } from '../../db.js';
import { correctStrike, maxStrikeWindowDays, maxSuspensionHours } from '../laundry/reservation-attendance.js';
import { residenceZone, validDay } from '../laundry/reservation-rules.js';
import { readStatistics } from './statistics.js';
import { readLaundrySchedule, saveLaundryException, saveLaundrySchedule } from './laundry-schedule.js';
import { validHours } from '../laundry/schedule.js';
import { notifyLaundryPolicy } from '../notifications/laundry-notifications.js';

const pageSize = 25;
const columnTypes = { 20: 'bigint', 23: 'integer', 25: 'text', 1184: 'timestamptz' };
const reservationTimingPolicy = `
  SELECT confirmation_minutes AS "confirmationMinutes", strike_threshold AS "strikeThreshold",
         handover_minutes AS "handoverMinutes", queue_offer_minutes AS "queueOfferMinutes"
  FROM laundry_attendance_policy`;

const tables = new Map([
  ['equipment', `SELECT id, name, location, room, type, label, technical_status
    FROM laundry_machines ORDER BY id LIMIT $1 OFFSET $2`],
  ['reservations', `SELECT id, machine_id, user_id, starts_at, use_ends_at, ends_at, cancelled_at
    FROM laundry_reservations ORDER BY id LIMIT $1 OFFSET $2`],
  ['migrations', `SELECT version, filename, applied_at
    FROM public.schema_migrations ORDER BY version LIMIT $1 OFFSET $2`],
  ['accounts', `SELECT id, email, can_view_service_status, can_manage_equipment
    FROM users ORDER BY id LIMIT $1 OFFSET $2`],
]);

function validReservationId(value) {
  return typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n;
}

function readPage(value = '1') {
  return typeof value === 'string' && /^[1-9]\d{0,5}$/.test(value) ? Number(value) : null;
}

function pageResult(rows, page) {
  return { page, hasNext: rows.length > pageSize };
}

export function adminRoutes(database, origins = localOrigins, appOrigin, { sendInvitation, sendAccessRejection }) {
  const router = Router();
  const authorize = requireSession(database, { admin: true });
  const operator = requireSession(database, { manageEquipment: true });
  const write = (req, res, next) => origins.includes(req.get('origin')) ? next() : res.sendStatus(403);

  router.get('/access-requests', authorize, async (_req, res) => {
    res.json(await listAccessRequests(database));
  });

  for (const action of ['approve', 'retry']) {
    router.post('/access-requests/:id/' + action, authorize, write, async (req, res) => {
      const { id } = req.params;
      if (!/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) return res.sendStatus(404);
      if (!sendInvitation) return res.status(503).json({ message: 'Trimiterea e-mailurilor nu este configurată.' });
      const attempt = await startInvitationDelivery(database, id, action === 'retry');
      if (!attempt) return res.status(409).json({ message: 'Starea cererii s-a schimbat. Lista a fost actualizată.' });
      if (attempt.invalidEmail) return res.status(422).json({ message: 'Adresa din cerere nu poate primi invitația.' });

      const link = new URL('/activeaza#' + attempt.token, appOrigin).href;
      let state = 'sent';
      try {
        await sendInvitation(attempt.email, link);
      } catch (error) {
        console.error('Invitation SMTP failure:', ['EAUTH', 'ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EENVELOPE', 'EMESSAGE', 'EPROTOCOL', 'EDNS', 'ECONNRESET'].includes(error?.code) ? error.code : 'OTHER');
        state = 'failed';
      }
      const current = await finishInvitationDelivery(database, id, attempt.hash, state);
      if (!current) return res.status(409).json({ message: 'Starea cererii s-a schimbat. Lista a fost actualizată.' });
      if (state === 'failed') return res.status(502).json({ message: 'E-mailul nu a putut fi trimis. Poți reîncerca.' });
      res.status(201).json({ delivery: 'sent' });
    });
  }

  for (const action of ['reject', 'retry-rejection']) {
    router.post('/access-requests/:id/' + action, authorize, write, async (req, res) => {
      const { id } = req.params;
      if (!/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) return res.sendStatus(404);
      const rejection = await startAccessRejection(database, id, action === 'retry-rejection');
      const conflict = () => res.status(409).json({ message: 'Starea cererii s-a schimbat. Lista a fost actualizată.' });
      if (!rejection) return conflict();

      let state = 'failed';
      if (sendAccessRejection) {
        try {
          await sendAccessRejection(rejection.email);
          state = 'sent';
        } catch {
          state = 'failed';
        }
      }
      if (!await finishAccessRejection(database, id, rejection.attempt, state)) return conflict();
      if (state === 'failed') {
        return res.status(502).json({ message: 'Cererea este respinsă. Trimiterea e-mailului a eșuat. Poți reîncerca.' });
      }
      res.json({ delivery: 'sent' });
    });
  }

  router.post('/account-role', authorize, write, json({ limit: '2kb' }), async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const role = req.body?.role;
    if (!email || !['administrator', 'resident'].includes(role)) {
      return res.status(400).json({ message: 'Verifică adresa și rolul ales.' });
    }
    if (isTestAccount(email) && !req.app.locals.testAccounts) return res.sendStatus(404);
    const { rowCount } = await database.query(`
      UPDATE users SET can_manage_equipment = $2
      WHERE email = $1 AND NOT can_view_service_status AND email <> $3`,
    [email, role === 'administrator', testAdminEmail]);
    if (!rowCount) return res.status(404).json({ message: 'Nu există un cont activ eligibil pentru această adresă.' });
    res.sendStatus(204);
  });

  router.get('/reservation-attendance-policy', operator, async (_req, res) => {
    const { rows: [policy] } = await database.query(`
      SELECT strike_window_days AS "strikeWindowDays", suspension_hours AS "suspensionHours"
      FROM laundry_attendance_policy`);
    res.json(policy);
  });

  router.get('/reservation-timing-policy', operator, async (_req, res) => {
    const { rows: [policy] } = await database.query(reservationTimingPolicy);
    res.json(policy);
  });

  router.put('/reservation-timing-policy', operator, write, json({ limit: '1kb' }), async (req, res) => {
    const { confirmationMinutes, strikeThreshold, handoverMinutes, queueOfferMinutes } = req.body ?? {};
    const limits = [[confirmationMinutes, 1, 60], [strikeThreshold, 1, 20],
      [handoverMinutes, 0, 60], [queueOfferMinutes, 1, 30]];
    if (limits.some(([value, min, max]) => !Number.isInteger(value) || value < min || value > max) ||
        handoverMinutes % 5 !== 0) {
      return res.status(400).json({ message: 'Verifică intervalele permise pentru cele patru reguli.' });
    }
    await transaction(database, async client => {
      const { rows: [before] } = await client.query(reservationTimingPolicy + ' FOR UPDATE');
      const changes = [];
      if (before.confirmationMinutes !== confirmationMinutes) changes.push(`confirmarea începerii: ${confirmationMinutes} min`);
      if (before.strikeThreshold !== strikeThreshold) {
        changes.push(`prag de suspendare: ${strikeThreshold} ${strikeThreshold === 1 ? 'strike' : 'strike-uri'}`);
      }
      if (before.handoverMinutes !== handoverMinutes) changes.push(`pauza de predare: ${handoverMinutes} min`);
      if (before.queueOfferMinutes !== queueOfferMinutes) changes.push(`oferta Live-queue: ${queueOfferMinutes} min`);
      if (!changes.length) return;

      await client.query(`
        UPDATE laundry_attendance_policy SET confirmation_minutes = $1, strike_threshold = $2,
          handover_minutes = $3, queue_offer_minutes = $4`,
      [confirmationMinutes, strikeThreshold, handoverMinutes, queueOfferMinutes]);
      await notifyLaundryPolicy(client, `Regulile de rezervare s-au schimbat (${changes.join(', ')}). ` +
        'Rezervările și ofertele deja emise își păstrează termenele.', req.app.locals.testAccounts);
    });
    res.sendStatus(204);
  });

  router.get('/reservation-daily-limit', operator, async (_req, res) => {
    const { rows: [policy] } = await database.query(`
      SELECT daily_reservation_limit AS "dailyLimit" FROM laundry_attendance_policy`);
    res.json(policy);
  });

  router.put('/reservation-daily-limit', operator, write, json({ limit: '1kb' }), async (req, res) => {
    const { dailyLimit } = req.body ?? {};
    if (!Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 2147483647) {
      return res.status(400).json({ message: 'Introdu un număr întreg pozitiv pentru limita zilnică.' });
    }
    await database.query('UPDATE laundry_attendance_policy SET daily_reservation_limit = $1', [dailyLimit]);
    res.sendStatus(204);
  });

  router.get('/reservation-usage-quotas', operator, async (_req, res) => {
    const { rows: [quotas] } = await database.query(`
      SELECT washer_quota_minutes AS "washerMinutes", dryer_quota_minutes AS "dryerMinutes"
      FROM laundry_attendance_policy`);
    res.json(quotas);
  });

  router.put('/reservation-usage-quotas', operator, write, json({ limit: '1kb' }), async (req, res) => {
    const { washerMinutes, dryerMinutes } = req.body ?? {};
    if (![washerMinutes, dryerMinutes].every(minutes => Number.isInteger(minutes) && minutes > 0 && minutes <= 2147483647)) {
      return res.status(400).json({ message: 'Introdu un număr întreg pozitiv de minute pentru fiecare cotă.' });
    }
    await transaction(database, async client => {
      const { rows: [before] } = await client.query(`
        SELECT washer_quota_minutes, dryer_quota_minutes FROM laundry_attendance_policy FOR UPDATE`);
      const changes = [];
      if (before.washer_quota_minutes !== washerMinutes) changes.push(`spălare: ${washerMinutes} min`);
      if (before.dryer_quota_minutes !== dryerMinutes) changes.push(`uscare: ${dryerMinutes} min`);
      if (!changes.length) return;
      await client.query(`
        UPDATE laundry_attendance_policy SET washer_quota_minutes = $1, dryer_quota_minutes = $2`,
      [washerMinutes, dryerMinutes]);
      await notifyLaundryPolicy(client, `Administratorul a modificat cota pe 7 zile (${changes.join(', ')}).`,
        req.app.locals.testAccounts);
    });
    res.sendStatus(204);
  });

  router.get('/laundry-schedule', operator, async (_req, res) => {
    res.json(await readLaundrySchedule(database));
  });

  router.put('/laundry-schedule', operator, write, json({ limit: '2kb' }), async (req, res) => {
    const { weekly, washerMinutes, dryerMinutes } = req.body ?? {};
    if (!Array.isArray(weekly) || weekly.length !== 7 || !weekly.every(validHours) ||
        ![washerMinutes, dryerMinutes].every(minutes => Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440)) {
      return res.status(400).json({ message: 'Verifică programul și duratele maxime.' });
    }
    const conflict = await saveLaundrySchedule(database, { weekly, washerMinutes, dryerMinutes },
      req.app.locals.testAccounts);
    if (conflict) return res.status(409).json({ message: conflict });
    res.sendStatus(204);
  });

  const saveException = async (req, res) => {
    const { day } = req.params;
    const hours = req.method === 'DELETE' ? undefined : req.body?.closed === true ? null : req.body;
    if (!validDay(day) || (req.method === 'PUT' && !validHours(hours))) {
      return res.status(400).json({ message: 'Verifică data și intervalul excepției.' });
    }
    const conflict = await saveLaundryException(database, day, hours, req.app.locals.testAccounts);
    if (conflict) return res.status(409).json({ message: conflict });
    res.sendStatus(204);
  };
  router.put('/laundry-schedule/exceptions/:day', operator, write, json({ limit: '1kb' }), saveException);
  router.delete('/laundry-schedule/exceptions/:day', operator, write, saveException);

  router.put('/reservation-attendance-policy', operator, write, json({ limit: '1kb' }), async (req, res) => {
    const { strikeWindowDays, suspensionHours } = req.body ?? {};
    if (!Number.isInteger(strikeWindowDays) || strikeWindowDays < 1 || strikeWindowDays > maxStrikeWindowDays ||
        !Number.isInteger(suspensionHours) || suspensionHours < 1 || suspensionHours > maxSuspensionHours) {
      return res.status(400).json({
        message: `Introdu perioadele în numere întregi, până la ${maxStrikeWindowDays} de zile și ${maxSuspensionHours} de ore.`,
      });
    }
    await database.query(`
      UPDATE laundry_attendance_policy SET strike_window_days = $1, suspension_hours = $2`,
    [strikeWindowDays, suspensionHours]);
    res.sendStatus(204);
  });

  router.post('/reservations/:id/strike-correction', operator, write, json({ limit: '4kb' }), async (req, res) => {
    const { id } = req.params;
    if (!validReservationId(id)) return res.sendStatus(404);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (!reason || reason.length > 500) return res.status(400).json({ message: 'Introdu un motiv de cel mult 500 de caractere.' });
    const corrected = await transaction(database, client => correctStrike(client, id, res.locals.account.id, reason));
    res.sendStatus(corrected ? 204 : 404);
  });

  router.get('/reservations', operator, async (req, res) => {
    const { machineId, day, status, reservationId } = req.query;
    const page = readPage(req.query.page);
    if (!page ||
        (reservationId !== undefined && !validReservationId(reservationId)) ||
        (machineId !== undefined && (typeof machineId !== 'string' ||
          !/^[1-9]\d{0,9}$/.test(machineId) || Number(machineId) > 2147483647)) ||
        (day !== undefined && !validDay(day)) ||
        (status !== undefined && !['active', 'cancelled'].includes(status))) {
      return res.status(400).json({ message: 'Filtrele sau pagina nu sunt valide.' });
    }
    const { rows } = await database.query(`
      SELECT reservation.id, machine.name AS equipment, machine.location,
        reservation.starts_at, reservation.use_ends_at, reservation.ends_at, reservation.cancelled_at,
        reservation.cancellation_reason, strike.issued_at AS strike_at, strike.corrected_at, strike.correction_reason,
        strike_resident.email AS strike_resident_email
      FROM laundry_reservations reservation
      JOIN laundry_machines machine ON machine.id = reservation.machine_id
      LEFT JOIN laundry_strikes strike ON strike.reservation_id = reservation.id
      LEFT JOIN users strike_resident ON strike_resident.id = strike.user_id
      WHERE ($1::integer IS NULL OR reservation.machine_id = $1)
        AND ($2::date IS NULL OR (
          reservation.starts_at >= ($2::date::timestamp AT TIME ZONE $4)
          AND reservation.starts_at < (($2::date + 1)::timestamp AT TIME ZONE $4)
        ))
        AND ($3::text IS NULL OR (reservation.cancelled_at IS NOT NULL) = ($3 = 'cancelled'))
        AND ($7::bigint IS NULL OR reservation.id = $7)
      ORDER BY reservation.starts_at DESC, reservation.id DESC
      LIMIT $5 OFFSET $6`, [machineId, day, status, residenceZone, pageSize + 1, (page - 1) * pageSize, reservationId]);
    res.json({ ...pageResult(rows, page), items: rows.slice(0, pageSize) });
  });

  router.get('/statistics', operator, async (req, res) => {
    const { from, to } = req.query;
    if ((from !== undefined || to !== undefined) && (!validDay(from) || !validDay(to) || from > to)) {
      return res.status(400).json({ message: 'Perioada selectată nu este validă.' });
    }
    res.json(await readStatistics(database, from, to));
  });

  router.get('/database/:table', authorize, async (req, res) => {
    const query = tables.get(req.params.table);
    if (!query) return res.status(404).json({ message: 'Tabelul nu este disponibil.' });
    const page = readPage(req.query.page);
    if (!page) return res.status(400).json({ message: 'Pagina nu este validă.' });
    const { rows, fields } = await database.query(query, [pageSize + 1, (page - 1) * pageSize]);
    const pageRows = rows.slice(0, pageSize);
    if (req.params.table === 'accounts') {
      const { testAccounts } = req.app.locals;
      return res.json({
        ...pageResult(rows, page),
        columns: [{ name: 'id', type: 'bigint' }, { name: 'email', type: 'text' }, { name: 'role', type: 'text' }],
        rows: pageRows.map(account => ({ id: account.id, email: account.email, role: accountRole(account, testAccounts) })),
      });
    }
    res.json({
      ...pageResult(rows, page),
      columns: fields.map(({ name, dataTypeID }) => ({ name, type: columnTypes[dataTypeID] })),
      rows: pageRows,
    });
  });

  return router;
}
