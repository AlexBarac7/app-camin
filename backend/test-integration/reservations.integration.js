import assert from 'node:assert/strict';
import { once } from 'node:events';
import sharp from 'sharp';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { loadDatabaseConfig } from '../src/config.js';
import { createDatabase } from '../src/db.js';
import { runMigrations } from '../src/migrations.js';
import { newToken, tokenHash } from '../src/modules/auth/credentials.js';
import { dispatchPushDeliveries } from '../src/modules/notifications/push.js';

function databaseWithClock(db, getClock) {
  const withTestClock = (query, args = []) => {
    const clock = getClock();
    if (!clock || !/clock_timestamp\(\) AS now|statement_timestamp\(\)/.test(query)) return [query, args];
    const parameter = '$' + (args.length + 1) + '::timestamptz';
    return [query.replaceAll('clock_timestamp() AS now', parameter + ' AS now')
      .replaceAll('statement_timestamp()', parameter), [...args, clock]];
  };
  return {
    ...db,
    query: (query, args) => db.query(...withTestClock(query, args)),
    async connect() {
      const client = await db.connect();
      return { query: (query, args) => client.query(...withTestClock(query, args)),
        release: discard => client.release(discard) };
    },
  };
}

test('authenticated laundry reservations on disposable PostgreSQL', async t => {
  assert.equal(process.env.PGDATABASE, 'app_camin_reservations_test');
  const db = createDatabase(loadDatabaseConfig());
  t.after(async () => {
    try { await db.query('UPDATE laundry_attendance_policy SET daily_reservation_limit = DEFAULT'); }
    finally { await db.close(); }
  });
  await runMigrations(db, fileURLToPath(new URL('../migrations/', import.meta.url)), 'apply');
  // These independent workflow scenarios share accounts and a booking day.
  await db.query('UPDATE laundry_attendance_policy SET daily_reservation_limit = 20');
  const objects = new Map();
  let storageUnavailable = false;
  const photos = {
    async put(key, bytes) {
      if (storageUnavailable) throw new Error('fixture storage unavailable');
      objects.set(key, bytes);
    },
    async get(key) { return objects.get(key); },
    async remove(key) { objects.delete(key); },
  };
  let restorationClock;
  const clockedDatabase = databaseWithClock(db, () => restorationClock);
  const server = createApp(clockedDatabase, undefined, 'fixture-public-key', photos).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const { rows: users } = await db.query(
    "INSERT INTO users (email, password_hash) VALUES ('first@example.test', 'fixture'), ('second@example.test', 'fixture') RETURNING id");
  const cookies = [];
  for (const user of users) {
    const token = newToken();
    await db.query('INSERT INTO sessions (user_id, token_hash) VALUES ($1, $2)', [user.id, tokenHash(token)]);
    cookies.push('camin_session=' + token);
  }
  const { rows: [unknownDryer] } = await db.query(`
    INSERT INTO laundry_machines (name, location, room, type, label, technical_status)
    VALUES ('Test dryer', 'Test location', '2', 'dryer', 'TEST', 'unspecified') RETURNING id`);
  const { rows: [fixture] } = await db.query(`
    SELECT (SELECT id FROM laundry_machines WHERE technical_status = 'working' AND type = 'washer' LIMIT 1) AS machine,
           (SELECT id FROM laundry_machines WHERE technical_status = 'working' AND type = 'dryer'
            AND room = 'uscatorie' LIMIT 1) AS dryer,
           (SELECT id FROM laundry_machines WHERE technical_status = 'broken' LIMIT 1) AS broken,
           $1::integer AS unspecified,
           to_char(day, 'YYYY-MM-DD') AS day,
           ((day + time '10:00') AT TIME ZONE 'Europe/Bucharest') AS start
    FROM (SELECT (now() AT TIME ZONE 'Europe/Bucharest')::date + offset_day AS day
          FROM generate_series(1, 3) offset_day) days
    WHERE extract(isodow FROM day) <= 5 ORDER BY day LIMIT 1`, [unknownDryer.id]);
  const path = '/api/laundry-machines/' + fixture.machine;
  const at = minutes => new Date(+fixture.start + minutes * 60_000).toISOString();
  const request = (path, method = 'GET', resident = 0, body) => fetch(
    'http://127.0.0.1:' + server.address().port + path, {
      method,
      headers: { origin: 'http://localhost:5173', 'content-type': 'application/json',
        ...(cookies[resident] && { cookie: cookies[resident] }) },
      body: JSON.stringify(body),
    });
  const book = (resident, from, to, machine = fixture.machine) => request(
    '/api/laundry-machines/' + machine + '/reservations', 'POST', resident,
    { startsAt: at(from), endsAt: at(to) });
  const calendar = resident => request(path + '/calendar?day=' + fixture.day, 'GET', resident);
  assert.equal((await calendar(2)).status, 401);
  assert.equal((await book(0, 0, 60, fixture.broken)).status, 409);
  assert.equal((await book(0, 0, 60, fixture.unspecified)).status, 409);
  await db.query('DELETE FROM laundry_machines WHERE id = $1', [unknownDryer.id]);

  const results = await Promise.all([book(0, 0, 60), book(1, 0, 60)]);
  assert.deepEqual(results.map(response => response.status).sort(), [201, 409]);
  const winner = results.findIndex(response => response.status === 201);
  const other = 1 - winner;
  const { id } = await results[winner].json();
  assert.equal((await results[other].json()).message, 'Intervalul tocmai a fost rezervat. Alege altul.');
  assert.deepEqual((await (await calendar(other)).json()).reservations, [{ startsAt: at(0), endsAt: at(60) }]);
  assert.equal((await (await calendar(winner)).json()).reservations[0].useEndsAt, at(50));
  const inventory = await (await request('/api/laundry-machines?availability=1')).json();
  const machine = inventory.find(machine => machine.id === fixture.machine);
  assert.equal(machine.status, 'available');
  assert.deepEqual(machine.nextReservation, { startsAt: at(0), endsAt: at(60) });
  assert.equal((await book(other, 55, 80)).status, 409);
  assert.equal((await book(other, 60, 90)).status, 201);

  const cancel = resident => request(path + '/reservations/' + id, 'DELETE', resident);
  assert.equal((await cancel(other)).status, 404);
  assert.equal((await cancel(winner)).status, 204);
  assert.equal((await cancel(winner)).status, 204);
  const replacement = await book(other, 0, 60);
  assert.equal(replacement.status, 201);
  const { id: replacementId } = await replacement.json();
  const historical = await db.query('SELECT cancelled_at FROM laundry_reservations WHERE id = $1', [id]);
  assert.ok(historical.rows[0].cancelled_at);
  await db.query(`UPDATE laundry_reservations SET starts_at = now() - interval '5 minutes',
    use_ends_at = now() + interval '30 minutes', ends_at = now() + interval '40 minutes' WHERE id = $1`, [replacementId]);
  assert.equal((await request(path + '/reservations/' + replacementId, 'DELETE', other)).status, 409);

  const adminReservations = '/api/admin/reservations';
  const adminTables = '/api/admin/database';
  for (const endpoint of [adminReservations, adminTables + '/equipment']) {
    assert.equal((await request(endpoint, 'GET', 2)).status, 401);
    assert.equal((await request(endpoint, 'GET', 1)).status, 403);
  }
  const accountsEndpoint = adminTables + '/accounts';
  assert.equal((await request(accountsEndpoint, 'GET', 2)).status, 401);
  assert.equal((await request(accountsEndpoint, 'GET', 1)).status, 403);
  await db.query('UPDATE users SET can_manage_equipment = true WHERE id = $1', [users[1].id]);
  assert.equal((await request(accountsEndpoint, 'GET', 1)).status, 403);
  await db.query('UPDATE users SET can_view_service_status = true WHERE id = $1', [users[0].id]);
  const get = async endpoint => {
    const response = await request(endpoint);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return response.json();
  };
  const accounts = await get(accountsEndpoint);
  assert.deepEqual(accounts.columns.map(column => column.name), ['id', 'email', 'role']);
  assert.deepEqual(accounts.rows, [
    { id: users[0].id, email: 'first@example.test', role: 'admin' },
    { id: users[1].id, email: 'second@example.test', role: 'administrator' },
  ]);
  await db.query('UPDATE users SET can_manage_equipment = false WHERE id = $1', [users[1].id]);
  assert.equal((await get(accountsEndpoint)).rows[1].role, 'resident');
  const filtered = await get(adminReservations + '?machineId=' + fixture.machine + '&day=' + fixture.day + '&status=cancelled');
  assert.deepEqual(filtered.items.map(row => row.id), [id]);
  assert.equal(filtered.items[0].use_ends_at, at(50));
  assert.ok(filtered.items[0].cancelled_at);
  const active = await get(adminReservations + '?machineId=' + fixture.machine + '&day=' + fixture.day + '&status=active');
  assert.equal(active.items.length, 1);
  assert.equal(active.items[0].starts_at, at(60));
  assert.equal((await request(adminReservations + '?day=2026-02-30')).status, 400);
  assert.equal((await request(adminReservations + '?status=unknown')).status, 400);
  const first = await get(adminTables + '/equipment?page=1');
  const second = await get(adminTables + '/equipment?page=2');
  assert.equal(first.rows.length, 25);
  assert.equal(first.hasNext, true);
  assert.equal(second.rows.length, 5);
  assert.equal(second.hasNext, false);
  assert.equal(new Set([...first.rows, ...second.rows].map(row => row.id)).size, 30);
  assert.ok(first.columns.some(column => column.name === 'technical_status'));
  const reservations = await get(adminTables + '/reservations');
  assert.deepEqual(new Set(reservations.rows.map(row => row.id)), new Set([id, replacementId, active.items[0].id]));
  const migrations = await get(adminTables + '/migrations');
  const filenames = migrations.rows.map(row => row.filename);
  const base = filenames.indexOf('005_laundry_reservations.sql');
  assert.ok(base >= 0);
  assert.equal(filenames[base + 1], '006_equipment_faults.sql');
  for (const table of ['users', 'sessions', 'invitations', 'schema_migrations']) {
    assert.equal((await request(adminTables + '/' + table)).status, 404);
  }
  assert.equal((await request(adminTables + '/equipment?page=0')).status, 400);
  assert.equal((await request(adminTables + '/equipment', 'POST', 0, {})).status, 404);
  await db.query('UPDATE users SET can_view_service_status = false WHERE id = $1', [users[0].id]);
  assert.equal((await request(adminReservations)).status, 403);

  for (const [machineId, threshold] of [[fixture.machine, 405], [fixture.dryer, 345]]) {
    assert.equal((await book(0, threshold - 5, 600, machineId)).status, 400);
    const closing = await book(0, threshold, 600, machineId);
    assert.equal(closing.status, 201);
    const entry = await closing.json();
    assert.equal(entry.useEndsAt, at(600));
    assert.equal(entry.endsAt, at(600));
  }

  const offsetTimestamp = minutes => new Date(+new Date(at(minutes)) + 16 * 3600_000)
    .toISOString().replace('Z', '+16:00');
  const normalized = await request(path + '/reservations', 'POST', 0, {
    startsAt: offsetTimestamp(120), endsAt: offsetTimestamp(150),
  });
  assert.equal(normalized.status, 201);
  const entry = await normalized.json();
  assert.equal(entry.startsAt, at(120));
  assert.equal(entry.endsAt, at(150));

  const readMachine = async () => (await get('/api/laundry-machines?availability=1'))
    .find(machine => machine.id === fixture.machine);
  const occupied = await readMachine();
  assert.equal(occupied.status, 'occupied');
  assert.ok(occupied.observedAt < occupied.nextStatusAt);
  const { rows: [handover] } = await db.query(`
    UPDATE laundry_reservations
    SET starts_at = now() - interval '20 minutes', use_ends_at = now() - interval '5 minutes',
        ends_at = now() + interval '5 minutes'
    WHERE id = $1 RETURNING ends_at`, [replacementId]);
  const duringHandover = await readMachine();
  assert.equal(duringHandover.status, 'handover');
  assert.equal(duringHandover.nextStatusAt, handover.ends_at.toISOString());
  await db.query(`
    UPDATE laundry_reservations
    SET starts_at = now() - interval '30 minutes', use_ends_at = now() - interval '15 minutes',
        ends_at = now() - interval '5 minutes'
    WHERE id = $1`, [replacementId]);
  const available = await readMachine();
  assert.equal(available.status, 'available');
  assert.equal(available.nextStatusAt, at(60));
  const change = action => request(path + '/condition', 'POST', 0, { action });
  assert.equal((await change('stop')).status, 403);
  await db.query('UPDATE users SET can_manage_equipment = true WHERE id = $1', [users[0].id]);
  const subscription = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/fixture',
    keys: { p256dh: Buffer.alloc(65, 4).toString('base64url'), auth: Buffer.alloc(16).toString('base64url') },
  };
  const pushSubscription = '/api/notifications/push-subscription';
  assert.equal((await request(pushSubscription, 'PUT', 1, subscription)).status, 204);
  assert.equal((await request(pushSubscription, 'PUT', 0, subscription)).status, 409);
  assert.equal((await request(pushSubscription, 'DELETE', 0, subscription)).status, 204);
  const notices = async resident => {
    const response = await request('/api/notifications', 'GET', resident);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return (await response.json()).items;
  };
  assert.equal((await request('/api/notifications', 'GET', 2)).status, 401);
  assert.equal((await change('inspect')).status, 409);
  for (const selected of [fixture.machine, fixture.dryer]) {
    const endpoint = '/api/laundry-machines/' + selected + '/condition';
    const operate = action => request(endpoint, 'POST', 0, { action });
    const { rows: [cycle] } = await db.query(`
      INSERT INTO laundry_reservations (machine_id,user_id,starts_at,use_ends_at,ends_at)
      VALUES ($1,$2,now()-interval '4 minutes',now()+interval '6 minutes',now()+interval '16 minutes')
      RETURNING id`, [selected, users[0].id]);
    const state = async () => (await get('/api/laundry-machines?availability=1')).find(item => item.id === selected);
    assert.equal((await operate('inspect')).status, 204);
    assert.equal((await state()).status, 'occupied');
    const inspection = {
      action: 'notify-inspection',
      inspectionStartedAt: (await state()).inspectionStartedAt,
      message: 'Mesaj editat pentru verificare.',
    };
    assert.equal((await request(endpoint, 'POST', 1, inspection)).status, 403);
    const sendInspection = () => request(endpoint, 'POST', 0, inspection);
    assert.deepEqual((await Promise.all([sendInspection(), sendInspection()])).map(response => response.status), [204, 204]);
    const inspectionNotices = (await notices(0)).filter(item => item.machineId === selected && item.kind === 'inspection');
    assert.deepEqual(inspectionNotices.map(item => item.message), [inspection.message]);
    assert.equal((await book(1, 250, 280, selected)).status, 409);
    await db.query(`UPDATE laundry_reservations SET starts_at=now()-interval '40 minutes',
      use_ends_at=now()-interval '20 minutes', ends_at=now()-interval '10 minutes' WHERE id=$1`, [cycle.id]);
    const { rows: [next] } = await db.query(`
      INSERT INTO laundry_reservations (machine_id,user_id,starts_at,use_ends_at,ends_at)
      VALUES ($1,$2,now()-interval '2 minutes',now()+interval '8 minutes',now()+interval '18 minutes')
      RETURNING id`, [selected, users[1].id]);
    assert.equal((await state()).status, 'inspection');
    if (selected === fixture.dryer) {
      assert.equal((await operate('stop')).status, 204);
      const readCancellation = async () => (await db.query(
        'SELECT cancelled_at,cancellation_reason FROM laundry_reservations WHERE id=$1', [next.id])).rows[0];
      const first = await readCancellation();
      assert.ok(first.cancelled_at);
      assert.equal(first.cancellation_reason, 'Echipament defect');
      const shutdown = (await notices(1)).filter(item => item.machineId === selected && item.kind === 'shutdown');
      assert.equal(shutdown.length, 1);
      assert.match(shutdown[0].message, /Rezervarea ta a fost anulată/);
      const operatorNotices = (await notices(0)).filter(item => item.machineId === selected && item.kind === 'shutdown');
      assert.equal(operatorNotices.length, 1);
      assert.match(operatorNotices[0].message, /Rezervarea ta a fost anulată/);
      assert.equal((await db.query('SELECT 1 FROM push_deliveries WHERE notification_id = $1', [shutdown[0].id])).rowCount, 1);
      assert.equal((await operate('stop')).status, 204);
      assert.deepEqual(await readCancellation(), first);
    }
    assert.equal((await operate('restore')).status, 204);
    assert.equal((await state()).status, selected === fixture.machine ? 'occupied' : 'available');
    if (selected === fixture.dryer) {
      const restored = (await notices(1)).find(item => item.machineId === selected && item.kind === 'restored');
      assert.match(restored.message, /^Uscătorul .+ funcționează din nou\. Alege un alt interval din calendar\.$/);
    }
  }

  // Force the second write to fail after the cancellation update.
  await db.query(`CREATE FUNCTION reject_fault() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'fixture'; END $$;
    CREATE TRIGGER reject_fault BEFORE UPDATE ON laundry_machines
    FOR EACH ROW EXECUTE FUNCTION reject_fault()`);
  const beforeRollback = await notices(0);
  assert.equal((await change('stop')).status, 500);
  assert.equal((await readMachine()).status, 'occupied');
  assert.ok((await (await calendar(other)).json()).reservations.length);
  assert.deepEqual(await notices(0), beforeRollback);
  await db.query('DROP TRIGGER reject_fault ON laundry_machines');
  const [raced, stopped] = await Promise.all([book(1, 200, 250), change('stop')]);
  assert.ok([201, 409].includes(raced.status));
  assert.equal(stopped.status, 204);
  assert.equal((await change('stop')).status, 204);
  assert.equal((await readMachine()).status, 'broken');
  const mine = await (await calendar(other)).json();
  assert.ok(mine.cancellations.some(row => row.startsAt === at(60)));
  assert.ok(!(await (await calendar(winner)).json()).cancellations.some(row => row.startsAt === at(60)));
  assert.equal(mine.reservations.length, 0);
  assert.equal((await change('restore')).status, 204);
  assert.equal((await readMachine()).status, 'available');
  assert.deepEqual((await (await calendar(other)).json()).cancellations, []);
  const offerFor = async resident => (await notices(resident))
    .find(item => item.offer?.startsAt === at(60) && item.offer.status === 'pending').offer;
  const answer = (offer, resident, action) => request(
    '/api/notifications/offers/' + offer.id, 'POST', resident, { action });
  const firstOffer = await offerFor(other);
  const restorationNotice = (await notices(other)).find(item => item.offer?.id === firstOffer.id);
  assert.match(restorationNotice.message, /^Mașina de spălat .+ funcționează din nou\. Îți păstrăm intervalul timp de cinci minute\. Dacă vrei să-l folosești, apasă „Continuă rezervarea”\.$/);
  assert.equal((await answer(firstOffer, winner, 'accept')).status, 404);
  assert.equal((await book(winner, 60, 90)).status, 409);
  assert.deepEqual((await (await calendar(winner)).json()).holds.find(hold => hold.startsAt === at(60)),
    { startsAt: at(60), endsAt: at(90) });
  assert.equal((await change('stop')).status, 204);
  assert.equal((await answer(firstOffer, other, 'accept')).status, 409);
  assert.deepEqual((await (await calendar(other)).json()).cancellations, []);
  assert.equal((await change('restore')).status, 204);
  const secondOffer = await offerFor(other);
  assert.notEqual(secondOffer.id, firstOffer.id);
  assert.equal((await answer(secondOffer, other, 'decline')).status, 204);
  assert.equal((await book(1, 60, 90)).status, 201);

  const { rows: [spare] } = await db.query(`
    SELECT id FROM laundry_machines WHERE technical_status = 'working' AND type = 'washer'
      AND id <> $1 AND room IS NOT NULL ORDER BY id LIMIT 1`, [fixture.machine]);
  const operateSpare = action => request('/api/laundry-machines/' + spare.id + '/condition', 'POST', 0, { action });
  assert.equal((await operateSpare('stop')).status, 204);
  assert.equal((await operateSpare('restore')).status, 204);
  assert.ok(!(await notices(0)).some(item => item.machineId === spare.id));
  assert.equal((await book(0, 60, 75, spare.id)).status, 201);
  assert.equal((await book(1, 100, 130, spare.id)).status, 201);
  restorationClock = at(-90);
  await db.query(`INSERT INTO laundry_reservations (machine_id,user_id,starts_at,use_ends_at,ends_at)
    VALUES ($1,$2,$3::timestamptz-interval '5 minutes',$3::timestamptz+interval '70 minutes',
      $3::timestamptz+interval '80 minutes')`, [spare.id, users[0].id, restorationClock]);
  assert.equal((await operateSpare('stop')).status, 204);
  assert.ok((await notices(0)).some(item => item.machineId === spare.id && item.message.includes('recupera hainele')));
  assert.equal((await operateSpare('restore')).status, 204);
  const offersForSpare = async resident => (await notices(resident))
    .filter(item => item.machineId === spare.id && item.offer?.status === 'pending').map(item => item.offer);
  const future = (await offersForSpare(0)).find(offer => offer.startsAt === at(60));
  const ongoing = (await offersForSpare(0)).find(offer => offer.id !== future.id);
  const [accepted, replayed, blocked] = await Promise.all([
    answer(future, 0, 'accept'), answer(future, 0, 'accept'), book(1, 60, 75, spare.id),
  ]);
  assert.deepEqual([accepted.status, replayed.status].sort(), [200, 201]);
  const [acceptedData, replayedData] = await Promise.all([accepted.json(), replayed.json()]);
  assert.deepEqual(acceptedData, replayedData);
  const resumedResponse = await answer(ongoing, 0, 'accept');
  restorationClock = null;
  assert.equal(resumedResponse.status, 201);
  const resumedData = await resumedResponse.json();
  const { rows: [resumed] } = await db.query(`
    SELECT starts_at, use_ends_at, ends_at, (SELECT count(*)::integer FROM laundry_reservations
      WHERE machine_id = $2 AND cancelled_at IS NULL) AS active_count
    FROM laundry_reservations WHERE id = $1`, [resumedData.id, spare.id]);
  assert.ok(resumed.starts_at >= new Date(ongoing.startsAt));
  assert.equal(resumed.ends_at.toISOString(), ongoing.endsAt);
  assert.equal(resumed.ends_at - resumed.use_ends_at, 600_000);
  assert.equal(resumed.active_count, 2);
  assert.equal(blocked.status, 409);
  const [expires] = await offersForSpare(1);
  await db.query("UPDATE laundry_restoration_offers SET expires_at = now() - interval '1 second' WHERE id = $1", [expires.id]);
  assert.equal((await answer(expires, 1, 'accept')).status, 409);
  assert.equal((await book(0, 100, 130, spare.id)).status, 201);
  const { id: expiredNotice } = (await notices(1)).find(item => item.offer?.id === expires.id);
  await db.query("UPDATE push_deliveries SET next_attempt_at = now() - interval '1 minute' WHERE notification_id = $1",
    [expiredNotice]);
  const sent = [];
  const pushUnreadCounts = [];
  const expectedPushCount = (await notices(1)).filter(notice => !notice.readAt).length;
  await dispatchPushDeliveries(db, async (_subscription, payload) => {
    const { id, unreadCount } = JSON.parse(payload);
    sent.push(id);
    pushUnreadCounts.push(unreadCount);
    throw Object.assign(new Error('fixture'), { statusCode: 503 });
  });
  assert.ok(sent.length > 0);
  assert.ok(pushUnreadCounts.every(count => count === expectedPushCount));
  assert.ok(!sent.includes(expiredNotice));
  assert.equal((await db.query('SELECT 1 FROM push_deliveries WHERE notification_id = $1', [expiredNotice])).rowCount, 0);
  const retried = await db.query('SELECT 1 FROM push_deliveries WHERE attempts = 1 AND next_attempt_at > now()');
  assert.equal(retried.rowCount, sent.length);
  const removedDevice = await request(pushSubscription, 'DELETE', 1, subscription);
  assert.equal(removedDevice.status, 204);
  assert.equal(removedDevice.headers.get('x-push-subscription-removed'), 'true');
  const alreadyRemoved = await request(pushSubscription, 'DELETE', 1, subscription);
  assert.equal(alreadyRemoved.status, 204);
  assert.equal(alreadyRemoved.headers.get('x-push-subscription-removed'), 'false');
  assert.equal((await db.query('SELECT 1 FROM push_deliveries')).rowCount, 0);

  assert.equal((await book(1, 160, 190, spare.id)).status, 201);
  assert.equal((await operateSpare('stop')).status, 204);
  assert.equal((await operateSpare('restore')).status, 204);
  const atRisk = (await offersForSpare(1)).find(offer => offer.startsAt === at(160));
  const [newShutdown, attemptedAcceptance] = await Promise.all([
    operateSpare('stop'), answer(atRisk, 1, 'accept'),
  ]);
  assert.equal(newShutdown.status, 204);
  assert.ok([201, 409].includes(attemptedAcceptance.status));
  const remaining = await db.query(
    'SELECT id FROM laundry_reservations WHERE machine_id = $1 AND cancelled_at IS NULL', [spare.id]);
  assert.equal(remaining.rowCount, 0);

  const unreadCount = async resident => {
    const response = await request('/api/notifications/unread-count', 'GET', resident);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return (await response.json()).unreadCount;
  };
  const markRead = (id, resident) => request('/api/notifications/' + id + '/read', 'PUT', resident);
  const inbox = await notices(0);
  assert.ok(inbox.length >= 2);
  assert.ok(inbox.every(item => item.readAt === null));
  assert.equal(await unreadCount(0), inbox.length);
  assert.equal((await request('/api/notifications/unread-count', 'GET', 2)).status, 401);
  assert.equal((await markRead(inbox[0].id, 1)).status, 404);
  const response = await markRead(inbox[0].id, 0);
  assert.equal(response.status, 200);
  const { readAt } = await response.json();
  assert.ok(readAt);
  assert.deepEqual(await (await markRead(inbox[0].id, 0)).json(), { readAt });
  assert.equal(await unreadCount(0), inbox.length - 1);
  assert.equal((await notices(0)).find(item => item.id === inbox[0].id).readAt, readAt);
  assert.equal((await notices(0)).find(item => item.id === inbox[1].id).readAt, null);
  for (const item of inbox.slice(1)) assert.equal((await markRead(item.id, 0)).status, 200);
  assert.equal(await unreadCount(0), 0);
  assert.equal((await notices(0)).length, inbox.length);
  await db.query('UPDATE users SET can_manage_equipment = false WHERE id = $1', [users[0].id]);
  assert.equal((await change('stop')).status, 403);

  const roomTwoDryers = (await (await request('/api/laundry-machines?availability=1')).json())
    .filter(machine => machine.room === '2' && machine.type === 'dryer');
  assert.deepEqual(roomTwoDryers.map(machine => [machine.label, machine.technicalStatus, machine.status]), [
    ['1A', 'working', 'available'], ['2A', 'working', 'available'],
  ]);
  for (const [index, dryer] of roomTwoDryers.entries()) {
    const start = index * 60;
    assert.equal((await book(0, start, start + 60, dryer.id)).status, 201);
  }

  await t.test('laundry reports, targeted notices and temporary verification', async () => {
    const reports = '/api/laundry-reports';
    const dryer = roomTwoDryers[0];
    const draft = { machineId: dryer.id, description: 'Tamburul nu se rotește.' };
    const action = (id, name, resident, body = name === 'take' ? { priority: 'normal' } : {}) =>
      request(reports + '/' + id + '/' + name, 'POST', resident, body);
    const list = async (resident, operator = false) =>
      (await (await request(reports + (operator ? '/operator' : ''), 'GET', resident)).json()).items;
    const reportMachine = async () => (await (await request('/api/laundry-machines?availability=1')).json())
      .find(machine => machine.id === dryer.id);

    assert.equal((await request(reports, 'POST', 2, draft)).status, 401);
    assert.equal((await request(reports + '/operator', 'GET', 1)).status, 403);
    assert.equal((await request(reports, 'POST', 1, { ...draft, description: ' ' })).status, 400);
    await db.query('UPDATE users SET can_manage_equipment = true WHERE id = $1', [users[0].id]);
    await db.query(`INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
      VALUES ($1, 'https://fcm.googleapis.com/fcm/send/report-operator', $3, $4),
             ($2, 'https://fcm.googleapis.com/fcm/send/report-resident', $3, $4)`,
    [users[0].id, users[1].id, subscription.keys.p256dh, subscription.keys.auth]);
    const created = await request(reports, 'POST', 1, draft);
    assert.equal(created.status, 201);
    const { id } = await created.json();
    assert.equal((await list(1))[0].status, 'new');
    assert.deepEqual(await list(0), []);
    assert.equal((await reportMachine()).technicalStatus, 'working');
    assert.equal((await action(id, 'take', 1)).status, 403);
    assert.equal((await action(id, 'verify', 1)).status, 409);
    const taken = await Promise.all([action(id, 'take', 0), action(id, 'take', 0)]);
    assert.deepEqual(taken.map(response => response.status), [204, 204]);
    const getRevision = async () => (await list(0, true)).find(report => report.id === id).machineRevision;
    const beforeShutdown = await getRevision();
    assert.equal((await request('/api/laundry-machines/' + dryer.id + '/condition', 'POST', 0, { action: 'stop' })).status, 204);
    assert.equal((await action(id, 'resolve', 0, { machineRevision: beforeShutdown })).status, 409);
    const machineRevision = await getRevision();
    const resolved = await Promise.all([
      action(id, 'resolve', 0, { machineRevision }), action(id, 'resolve', 0, { machineRevision }),
    ]);
    assert.deepEqual(resolved.map(response => response.status), [204, 204]);
    assert.equal((await list(1))[0].status, 'resolved');
    assert.equal((await reportMachine()).technicalStatus, 'working');
    assert.equal((await book(1, 80, 140, dryer.id)).status, 201);
    assert.equal((await action(id, 'verify', 0)).status, 404);
    assert.equal((await action(id, 'verify', 1)).status, 204);
    assert.equal((await action(id, 'verify', 1)).status, 204);
    const verified = (await list(1))[0];
    assert.equal(verified.status, 'verified');
    assert.equal(Date.parse((await reportMachine()).repairVerifiedUntil) - Date.parse(verified.verifiedAt), 48 * 60 * 60 * 1000);

    const deliveries = await db.query(`
      SELECT notice.kind, notice.user_id, count(delivery.subscription_id)::integer AS deliveries
      FROM laundry_notifications notice LEFT JOIN push_deliveries delivery ON delivery.notification_id = notice.id
      WHERE notice.report_id = $1 GROUP BY notice.id ORDER BY notice.id`, [id]);
    assert.deepEqual(deliveries.rows, [
      { kind: 'report-new', user_id: users[0].id, deliveries: 1 },
      { kind: 'report-taken', user_id: users[1].id, deliveries: 0 },
      { kind: 'report-resolved', user_id: users[1].id, deliveries: 1 },
    ]);
    await db.query("UPDATE laundry_machines SET repair_verified_until = now() - interval '1 second' WHERE id = $1", [dryer.id]);
    assert.equal((await reportMachine()).repairVerifiedUntil, undefined);
    await db.query("UPDATE laundry_machines SET repair_verified_until = now() + interval '1 hour' WHERE id = $1", [dryer.id]);
    const another = await request(reports, 'POST', 1, draft);
    assert.equal(another.status, 201);
    assert.equal((await reportMachine()).repairVerifiedUntil, undefined);
    assert.equal((await action(id, 'verify', 1)).status, 204);
    assert.equal((await reportMachine()).repairVerifiedUntil, undefined);
    assert.equal((await reportMachine()).technicalStatus, 'working');

    const { rows: [unconfirmed] } = await db.query(`
      INSERT INTO laundry_machines (name, location, room, type, label, technical_status)
      VALUES ('Test dryer', 'Test location', '2', 'dryer', 'TEST', 'unspecified') RETURNING id`);
    const extra = { ...draft, machineId: unconfirmed.id };
    const report = await (await request(reports, 'POST', 1, extra)).json();
    assert.equal((await action(report.id, 'take', 0)).status, 204);
    const operatorView = (await list(0, true)).find(item => item.id === report.id);
    assert.equal(operatorView.technicalStatus, 'unspecified');
    assert.equal((await action(report.id, 'resolve', 0, { machineRevision: operatorView.machineRevision })).status, 204);
    assert.equal((await book(1, 140, 200, unconfirmed.id)).status, 201);
    assert.equal((await request(reports, 'POST', 1, extra)).status, 201);
    assert.equal((await action(report.id, 'verify', 1)).status, 204);
    const { rows: [equipment] } = await db.query(
      'SELECT technical_status, repair_verified_until FROM laundry_machines WHERE id = $1', [unconfirmed.id]);
    assert.deepEqual(equipment, { technical_status: 'working', repair_verified_until: null });
  });

  await t.test('Live-queue releases cancelled and shortened blocks without displacing bookings', async t => {
    const { advanceWaitingQueues } = await import('../src/modules/laundry/live-queue.js');
    let clock = at(240);
    const fixedTime = (query, args = []) => {
      if (!/clock_timestamp\(\) AS now|statement_timestamp\(\)/.test(query)) return [query, args];
      const parameter = '$' + (args.length + 1) + '::timestamptz';
      return [query.replaceAll('clock_timestamp() AS now', parameter + ' AS now')
        .replaceAll('statement_timestamp()', parameter), [...args, clock]];
    };
    const database = {
      ...db,
      query: (query, args) => db.query(...fixedTime(query, args)),
      async connect() {
        const client = await db.connect();
        return { query: (query, args) => client.query(...fixedTime(query, args)),
          release: discard => client.release(discard) };
      },
    };
    const liveServer = createApp(database, undefined, 'fixture-public-key').listen(0, '127.0.0.1');
    await once(liveServer, 'listening');
    t.after(() => { liveServer.closeAllConnections(); liveServer.close(); });
    const { rows: [machine] } = await db.query(`
      INSERT INTO laundry_machines (name, location, room, type, label, technical_status)
      VALUES ('Queue washer', 'Test location', '1', 'washer', 'QUEUE', 'working') RETURNING id`);
    const endpoint = '/api/laundry-machines/' + machine.id;
    const queueCookies = [...cookies];
    const send = (resident, url, method = 'GET', body, signal) =>
      fetch('http://127.0.0.1:' + liveServer.address().port + url, {
        signal, method, headers: { origin: 'http://localhost:5173', 'content-type': 'application/json',
          ...(queueCookies[resident] && { cookie: queueCookies[resident] }) }, body: JSON.stringify(body),
      });
    const { rows: [resident] } = await db.query(`
      INSERT INTO users (email, password_hash) VALUES ('queue@example.test', 'fixture') RETURNING id`);
    const token = newToken();
    await db.query('INSERT INTO sessions (user_id, token_hash) VALUES ($1, $2)', [resident.id, tokenHash(token)]);
    await db.query(`
      INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ($1, $2, $3, $4)`,
    [resident.id, 'https://fcm.googleapis.com/fcm/send/queue-fixture', subscription.keys.p256dh, subscription.keys.auth]);
    const short = 3;
    queueCookies[short] = 'camin_session=' + token;
    const add = async (who, starts, useEnds, ends) => (await db.query(`
      INSERT INTO laundry_reservations (machine_id, user_id, starts_at, use_ends_at, ends_at)
      VALUES ($1, $2, $3, $4, $5) RETURNING id`, [machine.id, users[who].id, at(starts), at(useEnds), at(ends)])).rows[0].id;
    const inbox = async who => (await (await send(who, '/api/notifications')).json()).items
      .filter(notice => notice.machineId === machine.id);
    const join = (who, durationMinutes) => send(who, endpoint + '/queue', 'POST', { durationMinutes });
    const answer = (who, offer, action = 'accept') => send(who, endpoint + '/queue/offers/' + offer.id, 'POST', { action });
    const ongoing = await add(0, 210, 290, 300);
    const cancelled = await add(0, 300, 350, 360);
    await add(0, 360, 390, 400);
    await add(0, 400, 590, 600);
    assert.equal((await join(2, 45)).status, 401);
    assert.equal((await join(1, 90)).status, 201);
    assert.equal((await join(short, 45)).status, 201);
    assert.equal((await join(short, 45)).status, 409);

    const watch = async who => {
      const abort = new AbortController();
      const response = await send(who, endpoint + '/queue/events', 'GET', undefined,
        AbortSignal.any([abort.signal, AbortSignal.timeout(8000)]));
      t.after(() => abort.abort());
      assert.match(response.headers.get('content-type'), /^text\/event-stream/);
      const reader = response.body.getReader();
      let buffer = '';
      return async () => {
        while (!buffer.includes('\n\n')) {
          const packet = await reader.read();
          assert.equal(packet.done, false);
          buffer += new TextDecoder().decode(packet.value);
        }
        const end = buffer.indexOf('\n\n');
        const event = buffer.slice('data: '.length, end);
        buffer = buffer.slice(end + 2);
        return JSON.parse(event);
      };
    };
    const first = await watch(1);
    const second = await watch(short);
    assert.deepEqual((await first()).entry, { position: 1, durationMinutes: 90 });
    assert.deepEqual((await second()).entry, { position: 2, durationMinutes: 45 });

    assert.equal((await send(0, endpoint + '/reservations/' + cancelled, 'DELETE')).status, 204);
    const offer = (await second()).offer;
    assert.equal(offer.immediate, false);
    assert.equal(offer.startsAt, at(300));
    assert.equal(offer.endsAt, at(355));
    assert.equal((await first()).offer, null);
    assert.equal((await answer(1, offer)).status, 404);
    assert.equal((await send(1, endpoint + '/reservations', 'POST', { startsAt: at(300), endsAt: at(355) })).status, 409);
    const accepted = await Promise.all([answer(short, offer), answer(short, offer)]);
    assert.deepEqual(accepted.map(response => response.status).sort(), [200, 201]);
    const acceptedReservation = (await accepted[0].json()).id;
    assert.equal((await accepted[1].json()).id, acceptedReservation);
    const turns = (await inbox(short)).filter(notice => notice.kind === 'queue-turn');
    assert.equal(turns.length, 1);
    assert.equal((await db.query('SELECT 1 FROM push_deliveries WHERE notification_id = $1', [turns[0].id])).rowCount, 1);

    assert.equal((await join(short, 30)).status, 201);
    assert.equal((await send(0, endpoint + '/reservations/' + ongoing + '/finish', 'POST')).status, 204);
    const [shortened] = (await db.query(`
      SELECT use_ends_at, ends_at, original_ends_at FROM laundry_reservations WHERE id = $1`, [ongoing])).rows;
    assert.equal(shortened.use_ends_at.toISOString(), at(240));
    assert.equal(shortened.ends_at.toISOString(), at(250));
    assert.equal(shortened.original_ends_at.toISOString(), at(300));
    const earlyOffer = (await inbox(short)).find(notice => notice.offer?.status === 'pending').offer;
    assert.equal(earlyOffer.startsAt, at(250));
    assert.equal(earlyOffer.endsAt, at(290));
    assert.equal((await send(1, endpoint + '/reservations/' + ongoing + '/finish', 'POST')).status, 404);
    clock = at(245);
    await Promise.all([advanceWaitingQueues(database), advanceWaitingQueues(database)]);
    assert.equal((await answer(short, earlyOffer)).status, 409);
    assert.equal((await inbox(short)).find(notice => notice.offer?.id === earlyOffer.id).offer.status, 'expired');
    assert.equal((await inbox(1)).filter(notice => notice.kind === 'queue-turn').length, 0);

    const { rows: [operator] } = await db.query('SELECT can_manage_equipment FROM users WHERE id = $1', [users[0].id]);
    await db.query('UPDATE users SET can_manage_equipment = true WHERE id = $1', [users[0].id]);
    t.after(() => db.query('UPDATE users SET can_manage_equipment = $2 WHERE id = $1',
      [users[0].id, operator.can_manage_equipment]));
    clock = at(310);
    const condition = body => send(0, endpoint + '/condition', 'POST', body);
    assert.equal((await condition({ action: 'inspect' })).status, 204);
    const { rows: [state] } = await db.query('SELECT inspection_started_at FROM laundry_machines WHERE id = $1', [machine.id]);
    assert.equal((await condition({ action: 'notify-inspection', message: 'Verificare după ciclu.',
      inspectionStartedAt: state.inspection_started_at.toISOString() })).status, 204);
    assert.equal((await inbox(1)).filter(notice => notice.kind === 'inspection').length, 1);
    assert.equal((await join(short, 15)).status, 409);
    assert.equal((await condition({ action: 'restore' })).status, 204);
    assert.equal((await condition({ action: 'inspect' })).status, 204);
    assert.equal((await condition({ action: 'stop' })).status, 204);
    assert.equal((await inbox(1)).filter(notice => notice.kind === 'shutdown').length, 1);
    const { rows: [ended] } = await db.query(`
      SELECT end_reason FROM laundry_queue_entries WHERE machine_id = $1 AND user_id = $2`, [machine.id, users[1].id]);
    assert.equal(ended.end_reason, 'Echipament defect');
    assert.equal((await condition({ action: 'restore' })).status, 204);
    const shortRestoration = (await inbox(0)).find(notice =>
      notice.kind === 'restored' && notice.offer?.startsAt === at(360));
    assert.equal(shortRestoration.offer.endsAt, at(400));
    assert.equal((await send(0, '/api/notifications/offers/' + shortRestoration.offer.id,
      'POST', { action: 'accept' })).status, 201);
    assert.equal((await join(1, 180)).status, 201);

    const dryer = '/api/laundry-machines/' + fixture.dryer;
    assert.equal((await send(1, dryer + '/queue', 'POST', { durationMinutes: 10 })).status, 409);
    assert.equal((await send(short, dryer + '/queue', 'POST', { durationMinutes: 10 })).status, 201);
    const dryerNotice = (await (await send(short, '/api/notifications')).json()).items
      .find(notice => notice.machineId === fixture.dryer && notice.kind === 'queue-turn');
    assert.equal(dryerNotice.offer.immediate, true);
    const start = await send(short, dryer + '/queue/offers/' + dryerNotice.offer.id, 'POST', { action: 'accept' });
    assert.equal(start.status, 201);
    const { rows: [cycle] } = await db.query('SELECT starts_at, use_ends_at FROM laundry_reservations WHERE id = $1',
      [(await start.json()).id]);
    assert.equal(cycle.starts_at.toISOString(), at(310));
    assert.equal(cycle.use_ends_at.toISOString(), at(320));

    clock = at(600);
    await advanceWaitingQueues(database);
    assert.equal((await join(short, 10)).status, 409);
    const result = await db.query(`
      SELECT end_reason FROM laundry_queue_entries WHERE machine_id = $1 AND user_id = $2 ORDER BY id DESC LIMIT 1`,
    [machine.id, users[1].id]);
    assert.equal(result.rows[0].end_reason, 'Închis');
  });

  await t.test('room and common-space reports with priority and protected photos', async () => {
    const reports = '/api/laundry-reports';
    const room = { category: 'plumbing', locationType: 'room', location: 'Test room', floor: '2', description: 'Test leak.' };
    const list = async (resident, operator = false) =>
      (await (await request(reports + (operator ? '/operator' : ''), 'GET', resident)).json()).items;
    const action = (id, name, resident, body = {}) => request(reports + '/' + id + '/' + name, 'POST', resident, body);
    const { rows: [otherResident] } = await db.query(
      "INSERT INTO users (email, password_hash) VALUES ('other@example.test', 'fixture') RETURNING id");
    const token = newToken();
    await db.query('INSERT INTO sessions (user_id, token_hash) VALUES ($1, $2)', [otherResident.id, tokenHash(token)]);
    cookies[3] = 'camin_session=' + token;
    const { rows: [initial] } = await db.query('SELECT count(*) FROM laundry_reservations');
    assert.equal((await request(reports, 'POST', 1, { ...room, category: 'unknown' })).status, 400);
    assert.equal((await request(reports, 'POST', 1, { ...room, location: ' ' })).status, 400);
    const common = await request(reports, 'POST', 1, { ...room, locationType: 'shared', location: 'Test kitchen' });
    assert.equal(common.status, 201);

    const png = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: '#456789' } })
      .withExif({ IFD0: { ImageDescription: 'Synthetic test metadata' } }).png().toBuffer();
    const attach = (bytes, contentType = 'image/png', filename = 'sample.png', fields = room) => {
      const form = new FormData();
      for (const [key, value] of Object.entries(fields)) form.set(key, value);
      form.set('photo', new Blob([bytes], { type: contentType }), filename);
      return fetch('http://127.0.0.1:' + server.address().port + reports, {
        method: 'POST', headers: { origin: 'http://localhost:5173', cookie: cookies[1] }, body: form,
      });
    };
    assert.equal((await attach('not a photo')).status, 422);
    assert.equal((await attach(Buffer.alloc(10 * 1024 * 1024 + 1))).status, 413);
    storageUnavailable = true;
    assert.equal((await attach(png)).status, 503);
    storageUnavailable = false;
    const created = await attach(png);
    assert.equal(created.status, 201);
    const { id } = await created.json();
    const item = (await list(1)).find(report => report.id === id);
    assert.equal(item.category, 'plumbing');
    assert.equal(item.floor, '2');
    assert.equal(item.priority, null);
    assert.equal(item.hasPhoto, true);
    assert.equal(item.machineId, null);
    const photo = reports + '/' + id + '/photo';
    assert.equal((await request(photo, 'GET', 2)).status, 401);
    assert.equal((await request(photo, 'GET', 3)).status, 404);
    assert.equal((await request(photo, 'GET', 0)).status, 200);
    assert.equal((await action(id, 'take', 1, { priority: 'urgent' })).status, 403);
    assert.equal((await action(id, 'take', 0)).status, 400);
    assert.equal((await action(id, 'take', 0, { priority: 'urgent' })).status, 204);
    assert.equal((await action(id, 'take', 0, { priority: 'low' })).status, 204);
    assert.equal((await list(0, true)).find(report => report.id === id).priority, 'urgent');
    assert.equal((await action(id, 'resolve', 0)).status, 204);
    assert.equal((await action(id, 'verify', 1)).status, 204);
    assert.equal((await list(1)).find(report => report.id === id).status, 'verified');
    const image = await request(photo, 'GET', 1);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), 'image/jpeg');
    assert.equal(image.headers.get('cache-control'), 'no-store');
    const stored = await sharp(Buffer.from(await image.arrayBuffer())).metadata();
    assert.equal(stored.format, 'jpeg');
    assert.equal(stored.width, 1600);
    assert.equal(stored.height, 800);
    assert.equal(stored.exif, undefined);
    assert.equal(objects.size, 1);
    assert.equal((await notices(0)).filter(notice => notice.reportId === id && notice.kind === 'report-new').length, 1);
    assert.equal((await notices(1)).filter(notice => notice.reportId === id && notice.kind === 'report-resolved').length, 1);
    assert.equal((await db.query('SELECT count(*) FROM laundry_reservations')).rows[0].count, initial.count);
    await db.query('UPDATE users SET can_manage_equipment = false WHERE id = $1', [users[0].id]);
    assert.equal((await request(photo, 'GET', 0)).status, 404);
  });

  await t.test('reservations remind, confirm, expire once and suspend until corrected', async t => {
    const { advanceWaitingQueues } = await import('../src/modules/laundry/live-queue.js');
    let clock = at(240);
    let clockAfterAccountLock;
    let afterHoldCleanup;
    const timed = (sql, args = []) => {
      if (!/clock_timestamp\(\) AS now|statement_timestamp\(\)/.test(sql)) return [sql, args];
      const value = '$' + (args.length + 1) + '::timestamptz';
      return [sql.replaceAll('clock_timestamp() AS now', value + ' AS now')
        .replaceAll('statement_timestamp()', value), [...args, clock]];
    };
    const database = {
      ...db,
      query: (sql, args) => db.query(...timed(sql, args)),
      async connect() {
        const client = await db.connect();
        return {
          async query(sql, args) {
            const result = await client.query(...timed(sql, args));
            if (afterHoldCleanup && sql.includes('WITH suspended AS')) {
              const suspend = afterHoldCleanup;
              afterHoldCleanup = undefined;
              await suspend();
            }
            if (clockAfterAccountLock && /SELECT id FROM users WHERE id = \$1 FOR (?:NO KEY )?UPDATE/.test(sql)) {
              clock = clockAfterAccountLock;
              clockAfterAccountLock = undefined;
            }
            return result;
          },
          release: discard => client.release(discard),
        };
      },
    };
    const attendanceServer = createApp(database).listen(0, '127.0.0.1');
    await once(attendanceServer, 'listening');
    t.after(() => { attendanceServer.closeAllConnections(); attendanceServer.close(); });
    await db.query('UPDATE users SET can_manage_equipment = true WHERE id = $1', [users[0].id]);
    const { rows: [resident] } = await db.query(
      "INSERT INTO users (email, password_hash) VALUES ('attendance@example.test', 'fixture') RETURNING id, email");
    const token = newToken();
    await db.query('INSERT INTO sessions (user_id, token_hash) VALUES ($1, $2)', [resident.id, tokenHash(token)]);
    const { rows: [noticeAdmin] } = await db.query(`
      INSERT INTO users (email, password_hash, can_view_service_status)
      VALUES ('strike-admin@example.test', 'fixture', true) RETURNING id`);
    const adminToken = newToken();
    await db.query('INSERT INTO sessions (user_id, token_hash) VALUES ($1, $2)', [noticeAdmin.id, tokenHash(adminToken)]);
    await db.query(`
      INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
      VALUES ($1, 'https://fcm.googleapis.com/fcm/send/strike-admin', 'fixture', 'fixture'),
             ($2, 'https://fcm.googleapis.com/fcm/send/strike-operator', 'fixture', 'fixture')`,
    [noticeAdmin.id, users[0].id]);
    const attendanceCookies = [cookies[0], 'camin_session=' + token, 'camin_session=' + adminToken];
    const { rows: [equipment] } = await db.query(`
      INSERT INTO laundry_machines (name, location, room, type, label, technical_status)
      VALUES ('Attendance washer', 'Test location', '1', 'washer', 'ATTENDANCE', 'working') RETURNING id`);
    const endpoint = '/api/laundry-machines/' + equipment.id;
    const send = (url, method = 'GET', resident = 1, body) => fetch(
      'http://127.0.0.1:' + attendanceServer.address().port + url, {
        method, headers: { origin: 'http://localhost:5173', 'content-type': 'application/json', cookie: attendanceCookies[resident] },
        body: JSON.stringify(body),
      });
    async function create(start, minutes = 20, machineId = equipment.id) {
      const { rows: [row] } = await db.query(`
        INSERT INTO laundry_reservations (machine_id, user_id, starts_at, use_ends_at, ends_at, attendance_tracked)
        VALUES ($1, $2, $3, $4, $5, true) RETURNING id`,
      [machineId, resident.id, at(start), at(start + minutes), at(start + minutes + 10)]);
      return row.id;
    }
    const noticesFor = async id => (await (await send('/api/notifications')).json()).items
      .filter(item => item.reservation?.id === id).reverse();
    const confirm = (id, resident = 1) => send(endpoint + '/reservations/' + id + '/confirm', 'POST', resident);
    const calendar = resident => send(endpoint + '/calendar?day=' + fixture.day, 'GET', resident).then(response => response.json());
    const inbox = account => send('/api/notifications', 'GET', account).then(response => response.json());
    const tick = () => advanceWaitingQueues(database);

    const subscription = 'https://fcm.googleapis.com/fcm/send/attendance-test';
    await db.query(`
      INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ($1, $2, 'fixture', 'fixture')`,
    [resident.id, subscription]);
    const pushes = [];
    const dispatch = async () => {
      const { rows: [{ count }] } = await db.query(`
        SELECT count(*)::integer FROM push_deliveries WHERE next_attempt_at <= $1`, [clock]);
      for (let batch = 0; batch < Math.ceil(count / 8); batch++) {
        await dispatchPushDeliveries(database, async (target, payload, options) => {
          if (target.endpoint === subscription) pushes.push({ ...JSON.parse(payload), ttl: options.TTL });
        });
      }
    };

    const attended = await create(250);
    await Promise.all([tick(), tick()]);
    assert.deepEqual((await noticesFor(attended)).map(item => item.kind), ['reservation-reminder']);
    await dispatch();
    assert.equal(pushes.length, 1);
    assert.equal(pushes[0].ttl, 600);
    assert.equal(pushes[0].path, '/spalatorie/1?echipament=' + equipment.id + '&zi=' + fixture.day + '#rezervare-' + attended);
    assert.equal((await confirm(attended)).status, 409);
    assert.equal((await confirm(attended, 0)).status, 404);
    clock = at(250);
    await Promise.all([tick(), tick()]);
    const alerts = await noticesFor(attended);
    assert.deepEqual(alerts.map(item => item.kind), ['reservation-reminder', 'reservation-start']);
    assert.equal(alerts[1].message, 'Rezervarea ta a început. Confirmă începerea în 10 minute.');
    await dispatch();
    assert.equal(pushes.length, 2);
    assert.equal(pushes[1].message, alerts[1].message);
    assert.equal(pushes[1].ttl, 600);
    assert.equal((await calendar(1)).reservations.find(item => item.id === attended).confirmBy, at(260));
    assert.equal((await calendar(0)).reservations.find(item => item.startsAt === at(250)).confirmBy, undefined);
    clock = new Date(Date.parse(at(260)) - 1).toISOString();
    assert.equal((await confirm(attended)).status, 204);

    const missed = [await create(300), await create(340), await create(380, 10)];
    assert.deepEqual((await inbox(1)).strikeProgress, { active: 0, remaining: 3, suspendedUntil: null });
    const short = await create(285, 5);
    const { rows: [otherMachine] } = await db.query(`
      INSERT INTO laundry_machines (name, location, room, type, label, technical_status)
      VALUES ('Suspension washer', 'Test location', '1', 'washer', 'SUSPENSION', 'working') RETURNING id`);
    const otherEndpoint = '/api/laundry-machines/' + otherMachine.id;
    const ongoing = await create(385, 20, otherMachine.id);
    const future = await create(400);
    const suspensionEnd = 390 + 48 * 60;
    const justBeforeExpiry = await create(suspensionEnd - 5);
    const atExpiry = await create(suspensionEnd, 20, otherMachine.id);
    const beyondSuspension = await create(390 + 3 * 1440, 20, otherMachine.id);
    for (const [index, offset] of [310, 350, 390].entries()) {
      if (index === 2) {
        clock = at(385);
        assert.equal((await send(otherEndpoint + '/reservations/' + ongoing + '/confirm', 'POST')).status, 204);
      }
      clock = at(offset);
      const [, , confirmation] = await Promise.all([tick(), tick(), confirm(missed[index])]);
      assert.equal(confirmation.status, 409);
      // A tick may skip the equipment while the confirmation request holds its lock.
      await tick();
      const expected = ['Mai ai 2 strike-uri până la suspendare.', 'Mai ai 1 strike până la suspendare.', 'Suspendarea a început.'];
      assert.equal((await noticesFor(missed[index])).find(item => item.kind === 'strike-received').strikeProgressMessage,
        expected[index]);
      if (index < 2) {
        assert.deepEqual((await inbox(1)).strikeProgress, { active: index + 1, remaining: 2 - index, suspendedUntil: null });
      }
    }
    const residentView = await calendar(1);
    assert.equal(residentView.suspension.until, new Date(Date.parse(at(390)) + 48 * 3_600_000).toISOString());
    assert.deepEqual((await inbox(1)).strikeProgress, { active: 0, remaining: 0, suspendedUntil: residentView.suspension.until });
    assert.equal(residentView.cancellations.filter(item => item.reason === 'Neprezentare').length, 3);
    assert.ok(residentView.cancellations.some(item => item.id === future && item.reason === 'Suspendare pentru neprezentare'));
    assert.equal((await calendar(0)).cancellations.length, 0);
    assert.ok(!(await calendar(0)).reservations.some(item => item.startsAt === at(400)));
    const { rows: affectedReservations } = await db.query(`
      SELECT id, cancelled_at, cancellation_reason FROM laundry_reservations
      WHERE id = ANY($1::bigint[]) ORDER BY id`, [[future, justBeforeExpiry, atExpiry, beyondSuspension]]);
    assert.deepEqual(affectedReservations.map(row => [row.id, row.cancelled_at?.toISOString() ?? null, row.cancellation_reason]), [
      [future, at(390), 'Suspendare pentru neprezentare'],
      [justBeforeExpiry, at(390), 'Suspendare pentru neprezentare'],
      [atExpiry, null, null],
      [beyondSuspension, null, null],
    ]);
    assert.ok(!(await noticesFor(future)).some(item => Date.parse(item.createdAt) >= Date.parse(at(390))));
    assert.equal((await send(otherEndpoint + '/reservations/' + ongoing + '/finish', 'POST')).status, 204);
    assert.equal((await send(endpoint + '/reservations', 'POST', 1, { startsAt: at(450), endsAt: at(480) })).status, 403);

    clock = at(430);
    await tick();
    const { rows: strikes } = await db.query(`
      SELECT reservation_id FROM laundry_strikes WHERE user_id = $1 ORDER BY reservation_id`, [resident.id]);
    assert.deepEqual(strikes.map(row => row.reservation_id), missed);
    assert.equal((await db.query('SELECT cancelled_at FROM laundry_reservations WHERE id = $1', [short])).rows[0].cancelled_at, null);

    const notice = async (kind, machineId = equipment.id) => (await db.query(`
      INSERT INTO laundry_notifications (user_id, machine_id, kind, message, created_at)
      VALUES ($1, $2, $3, 'Test offer', $4) RETURNING id`, [resident.id, machineId, kind, clock])).rows[0].id;
    const { rows: [entry] } = await db.query(`
      INSERT INTO laundry_queue_entries (machine_id, user_id, day, duration_minutes)
      VALUES ($1, $2, $3, 20) RETURNING id`, [equipment.id, resident.id, fixture.day]);
    const { rows: [queueOffer] } = await db.query(`
      INSERT INTO laundry_queue_offers (entry_id, machine_id, notification_id, starts_at, ends_at, expires_at, immediate)
      VALUES ($1, $2, $3, $4, $5, $6, false) RETURNING id`,
    [entry.id, equipment.id, await notice('queue-turn'), at(450), at(480), at(435)]);
    const { rows: [restorationOffer] } = await db.query(`
      INSERT INTO laundry_restoration_offers
        (notification_id, original_reservation_id, machine_id, starts_at, use_ends_at, ends_at, expires_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [await notice('restored'), missed[0], equipment.id, at(480), at(500), at(510), at(435)]);
    const queueAnswer = await send(endpoint + '/queue/offers/' + queueOffer.id, 'POST', 1, { action: 'accept' });
    assert.equal(queueAnswer.status, 403);
    assert.equal((await queueAnswer.json()).suspension.until, residentView.suspension.until);
    const restorationAnswer = await send('/api/notifications/offers/' + restorationOffer.id, 'POST', 1, { action: 'accept' });
    assert.equal(restorationAnswer.status, 403);
    assert.equal((await restorationAnswer.json()).suspension.until, residentView.suspension.until);
    assert.deepEqual((await calendar(0)).holds, []);
    await tick();
    const { rows: holds } = await db.query(`
      SELECT status FROM laundry_queue_offers WHERE id = $1
      UNION ALL
      SELECT status FROM laundry_restoration_offers WHERE id = $2`, [queueOffer.id, restorationOffer.id]);
    assert.deepEqual(holds.map(row => row.status), ['withdrawn', 'withdrawn']);

    const rules = '/api/admin/reservation-attendance-policy';
    assert.equal((await send(rules, 'PUT', 0, { strikeWindowDays: 2147483647, suspensionHours: 48 })).status, 400);
    assert.deepEqual(await (await send(rules, 'GET', 0)).json(), { strikeWindowDays: 7, suspensionHours: 48 });

    const strikeAlerts = async account => (await (await send('/api/notifications', 'GET', account)).json()).items
      .filter(item => item.kind === 'strike-issued' && missed.includes(item.reservation?.id));
    for (const account of [0, 2]) {
      const alerts = await strikeAlerts(account);
      assert.deepEqual(alerts.map(item => item.reservation.id).sort(), [...missed].sort());
      assert.ok(alerts.every(item => item.message === 'S-a acordat un strike.'));
      assert.ok(alerts.every(item => item.residentEmail === resident.email));
    }
    assert.deepEqual(await strikeAlerts(1), []);
    const residentStrikes = async account => (await (await send('/api/notifications', 'GET', account)).json()).items
      .filter(item => item.kind === 'strike-received');
    const personalAlerts = await residentStrikes(1);
    assert.deepEqual(personalAlerts.map(item => item.reservation.id), [...missed].reverse());
    for (const item of personalAlerts) {
      const index = missed.indexOf(item.reservation.id);
      assert.equal(item.reservation.startsAt, at([300, 340, 380][index]));
      assert.equal(item.machineId, equipment.id);
      assert.equal(item.room, '1');
      assert.equal(item.message, 'Neprezentare la rezervare.');
      assert.equal(item.readAt, null);
      assert.equal(Object.hasOwn(item, 'residentEmail'), false);
    }
    for (const account of [0, 2]) {
      assert.ok(!(await residentStrikes(account)).some(item => missed.includes(item.reservation.id)));
    }
    const { rows: [deliveryCount] } = await db.query(`
      SELECT count(*)::integer AS count FROM push_deliveries delivery
      JOIN laundry_notifications notice ON notice.id = delivery.notification_id
      WHERE notice.kind = 'strike-issued'`);
    assert.equal(deliveryCount.count, 0);
    const { rowCount: residentDeliveries } = await db.query(`
      SELECT 1 FROM push_deliveries delivery
      JOIN laundry_notifications notice ON notice.id = delivery.notification_id
      WHERE notice.kind = 'strike-received'`);
    assert.equal(residentDeliveries, 0);

    // Put the target beyond the first page of the unfiltered history.
    await db.query(`
      INSERT INTO laundry_reservations (machine_id, user_id, starts_at, use_ends_at, ends_at)
      SELECT $1, $2, $3::timestamptz + n * interval '1 day',
        $3::timestamptz + n * interval '1 day' + interval '20 minutes',
        $3::timestamptz + n * interval '1 day' + interval '30 minutes'
      FROM generate_series(1, 26) AS offsets(n)`, [equipment.id, resident.id, at(450)]);
    const history = '/api/admin/reservations';
    const firstPage = await (await send(history, 'GET', 0)).json();
    assert.ok(!firstPage.items.some(item => item.id === missed[0]));
    const target = history + '?reservationId=' + missed[0];
    assert.equal((await send(target)).status, 403);
    assert.equal((await send(history + '?reservationId=invalid', 'GET', 0)).status, 400);
    for (const account of [0, 2]) {
      const result = await (await send(target, 'GET', account)).json();
      assert.deepEqual(result.items.map(item => item.id), [missed[0]]);
      assert.ok(result.items[0].strike_at);
      assert.equal(result.items[0].strike_resident_email, resident.email);
      assert.equal(result.hasNext, false);
    }

    const correction = '/api/admin/reservations/' + missed[0] + '/strike-correction';
    assert.equal((await send(correction, 'POST', 1, { reason: 'Test' })).status, 403);
    assert.equal((await send(correction, 'POST', 0, { reason: '' })).status, 400);
    assert.equal((await send(correction, 'POST', 0, { reason: 'Corecție de test' })).status, 204);
    assert.equal((await calendar(1)).suspension, null);
    assert.ok((await calendar(1)).cancellations.some(item => item.id === future));
    assert.equal((await send(correction, 'POST', 2, { reason: 'Repetare corecție' })).status, 204);
    const correctionAlerts = (await noticesFor(missed[0])).filter(item => item.kind === 'strike-corrected');
    assert.deepEqual(correctionAlerts.map(item => item.strikeProgressMessage), ['Mai ai 3 strike-uri până la suspendare.']);
    assert.ok(!(await inbox(0)).items.some(item => item.kind === 'strike-corrected' && item.reservation?.id === missed[0]));
    assert.deepEqual((await inbox(1)).strikeProgress, { active: 0, remaining: 3, suspendedUntil: null });
    assert.equal((await noticesFor(missed[0])).find(item => item.kind === 'strike-received').strikeProgressMessage,
      'Mai ai 2 strike-uri până la suspendare.');
    assert.equal((await db.query(`
      SELECT 1 FROM push_deliveries delivery JOIN laundry_notifications notice ON notice.id = delivery.notification_id
      WHERE notice.kind = 'strike-corrected'`)).rowCount, 0);

    const { rows: [newQueueOffer] } = await db.query(`
      INSERT INTO laundry_queue_offers (entry_id, machine_id, notification_id, starts_at, ends_at, expires_at, immediate)
      VALUES ($1, $2, $3, $4, $5, $6, false) RETURNING id`,
    [entry.id, equipment.id, await notice('queue-turn'), at(450), at(480), at(435)]);
    const { rows: [newRestorationOffer] } = await db.query(`
      INSERT INTO laundry_restoration_offers
        (notification_id, original_reservation_id, machine_id, starts_at, use_ends_at, ends_at, expires_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [await notice('restored'), missed[0], equipment.id, at(480), at(500), at(510), at(435)]);
    for (const offerPath of [
      endpoint + '/queue/offers/' + newQueueOffer.id, '/api/notifications/offers/' + newRestorationOffer.id,
    ]) {
      clock = at(434);
      clockAfterAccountLock = at(435);
      assert.equal((await send(offerPath, 'POST', 1, { action: 'accept' })).status, 409);
      assert.equal(clockAfterAccountLock, undefined);
    }

    const afterCorrection = await send(endpoint + '/reservations', 'POST', 1, { startsAt: at(510), endsAt: at(540) });
    assert.equal(afterCorrection.status, 201);
    const afterCorrectionId = (await afterCorrection.json()).id;

    const changeCondition = action => send(endpoint + '/condition', 'POST', 0, { action });
    const inspectionOutcome = async id => (await db.query(`
      SELECT reservation.attendance_excused_at, reservation.cancelled_at, strike.issued_at AS strike_at
      FROM laundry_reservations reservation
      LEFT JOIN laundry_strikes strike ON strike.reservation_id = reservation.id
      WHERE reservation.id = $1`, [id])).rows[0];

    const firstCycle = await create(450, 10);
    const blocked = await create(470);
    clock = at(450);
    assert.equal((await confirm(firstCycle)).status, 204);
    assert.equal((await changeCondition('inspect')).status, 204);
    clock = at(475);
    assert.equal((await confirm(blocked)).status, 409);
    await tick();
    clock = new Date(Date.parse(at(480)) + 1).toISOString();
    assert.equal((await changeCondition('restore')).status, 204);
    await Promise.all([tick(), tick()]);
    const excused = await inspectionOutcome(blocked);
    assert.equal(excused.strike_at, null, 'inspection prevented confirmation until the deadline');
    assert.equal(excused.cancelled_at, null);
    assert.ok(excused.attendance_excused_at);
    const operatorInbox = await (await send('/api/notifications', 'GET', 0)).json();
    assert.ok(!operatorInbox.items.some(item => item.kind === 'strike-issued' && item.reservation?.id === blocked));
    assert.ok(!(await residentStrikes(1)).some(item => item.reservation.id === blocked));

    const secondCycle = await create(540, 10);
    const restoredInTime = await create(560);
    clock = at(510);
    assert.equal((await confirm(afterCorrectionId)).status, 204);
    clock = at(540);
    assert.equal((await confirm(secondCycle)).status, 204);
    assert.equal((await changeCondition('inspect')).status, 204);
    clock = at(565);
    assert.equal((await confirm(restoredInTime)).status, 409);
    assert.equal((await changeCondition('restore')).status, 204);
    assert.equal((await confirm(restoredInTime)).status, 204);
    clock = at(570);
    await tick();
    assert.deepEqual(await inspectionOutcome(restoredInTime), {
      attendance_excused_at: null, cancelled_at: null, strike_at: null,
    });

    const newerMiss = await create(590);
    clock = at(600);
    await tick();
    assert.deepEqual((await inbox(1)).strikeProgress, { active: 1, remaining: 2, suspendedUntil: null });
    clock = at(600 + 7 * 1440);
    assert.deepEqual((await inbox(1)).strikeProgress, { active: 0, remaining: 3, suspendedUntil: null });
    clock = at(600);
    assert.equal((await send('/api/admin/reservations/' + newerMiss + '/strike-correction', 'POST', 0, { reason: 'Corecție individuală' })).status, 204);
    assert.deepEqual((await inbox(1)).strikeProgress, { active: 0, remaining: 3, suspendedUntil: null });

    for (const kind of ['queue-turn', 'restored']) {
      await t.test(kind + ' stays blocked if another resident booked during suspension', async () => {
        clock = at(434);
        const { rows: [raceMachine] } = await db.query(`
          INSERT INTO laundry_machines (name, location, room, type, label, technical_status)
          VALUES ('Offer conflict dryer', 'Test location', '1', 'dryer', $1, 'working') RETURNING id`, [kind]);
        const raceEndpoint = '/api/laundry-machines/' + raceMachine.id;
        const offerNotice = await notice(kind, raceMachine.id);
        let offerPath;
        if (kind === 'queue-turn') {
          const { rows: [raceEntry] } = await db.query(`
            INSERT INTO laundry_queue_entries (machine_id, user_id, day, duration_minutes)
            VALUES ($1, $2, $3, 20) RETURNING id`, [raceMachine.id, resident.id, fixture.day]);
          const { rows: [offer] } = await db.query(`
            INSERT INTO laundry_queue_offers (entry_id, machine_id, notification_id, starts_at, ends_at, expires_at, immediate)
            VALUES ($1, $2, $3, $4, $5, $6, false) RETURNING id`,
          [raceEntry.id, raceMachine.id, offerNotice, at(450), at(480), at(435)]);
          offerPath = raceEndpoint + '/queue/offers/' + offer.id;
        } else {
          const original = await create(450, 20, raceMachine.id);
          await db.query(`UPDATE laundry_reservations SET cancelled_at = $2, cancellation_reason = 'Echipament defect'
            WHERE id = $1`, [original, at(430)]);
          const { rows: [offer] } = await db.query(`
            INSERT INTO laundry_restoration_offers
              (notification_id, original_reservation_id, machine_id, starts_at, use_ends_at, ends_at, expires_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
          [offerNotice, original, raceMachine.id, at(450), at(470), at(480), at(435)]);
          offerPath = '/api/notifications/offers/' + offer.id;
        }
        let suspensionId;
        afterHoldCleanup = async () => {
          const { rows: [suspension] } = await db.query(`
            INSERT INTO laundry_suspensions (user_id, starts_at, ends_at) VALUES ($1, $2, $3) RETURNING id`,
          [resident.id, clock, at(1000)]);
          suspensionId = suspension.id;
        };
        const winner = await send(raceEndpoint + '/reservations', 'POST', 2, { startsAt: at(450), endsAt: at(480) });
        assert.equal(winner.status, 201);
        assert.ok(suspensionId);
        await db.query('UPDATE laundry_suspensions SET lifted_at = $2 WHERE id = $1', [suspensionId, clock]);
        const answer = await send(offerPath, 'POST', 1, { action: 'accept' });
        assert.equal(answer.status, 409);
        const { rows: holds } = await db.query(`
          SELECT status FROM laundry_queue_offers WHERE notification_id = $1
          UNION ALL
          SELECT status FROM laundry_restoration_offers WHERE notification_id = $1`, [offerNotice]);
        assert.deepEqual(holds.map(row => row.status), ['withdrawn']);
        const { rows: survivors } = await db.query(`
          SELECT id FROM laundry_reservations WHERE machine_id = $1 AND cancelled_at IS NULL`, [raceMachine.id]);
        assert.deepEqual(survivors.map(row => row.id), [(await winner.json()).id]);
        // Free the resident's interval so the next offer type exercises the same equipment-level race.
        assert.equal((await send(raceEndpoint + '/reservations/' + survivors[0].id, 'DELETE', 2)).status, 204);
      });
    }

    await db.query('UPDATE users SET can_manage_equipment = false WHERE id = $1', [users[0].id]);
    const formerOperatorAlerts = await strikeAlerts(0);
    assert.equal(formerOperatorAlerts.length, missed.length);
    assert.ok(formerOperatorAlerts.every(item => !Object.hasOwn(item, 'residentEmail')));
    assert.equal((await send(target, 'GET', 0)).status, 403);

    await t.test('the end-of-use reminder uses the handover boundary and sends once', async () => {
      const { rows: [reminderMachine] } = await db.query(`
        INSERT INTO laundry_machines (name, location, room, type, label, technical_status)
        VALUES ('Reminder dryer', 'Test location', '1', 'dryer', 'REMINDER', 'working') RETURNING id`);
      const reservationPath = '/api/laundry-machines/' + reminderMachine.id + '/reservations';
      const endNotices = async id => (await noticesFor(id)).filter(item => item.kind === 'reservation-end-reminder');
      const endPushes = id => pushes.filter(item => item.path?.endsWith('#rezervare-' + id));
      const add = (start, minutes) => create(start, minutes, reminderMachine.id);
      const start = id => send(reservationPath + '/' + id + '/confirm', 'POST');
      const regular = await add(490, 30);
      clock = at(490);
      assert.equal((await start(regular)).status, 204);
      clock = new Date(Date.parse(at(505)) - 1).toISOString();
      await tick();
      assert.deepEqual(await endNotices(regular), []);
      clock = at(505);
      await Promise.all([tick(), tick()]);
      await tick();
      const reminder = await endNotices(regular);
      assert.deepEqual(reminder.map(item => item.createdAt), [at(505)]);
      assert.equal(reminder[0].message,
        'Mai ai cel mult 15 minute până la finalul utilizării. Pregătește-te să eliberezi echipamentul.');
      assert.ok(!(await inbox(0)).items.some(item => item.id === reminder[0].id));
      await dispatch();
      await dispatch();
      assert.deepEqual(endPushes(regular).map(item => [item.id, item.ttl, item.message]),
        [[reminder[0].id, 900, reminder[0].message]]);

      const cancelled = await add(560, 20);
      assert.equal((await send(reservationPath + '/' + cancelled, 'DELETE')).status, 204);
      const early = await add(530, 30);
      clock = at(530);
      assert.equal((await start(early)).status, 204);
      clock = at(540);
      assert.equal((await send(reservationPath + '/' + early + '/finish', 'POST')).status, 204);
      clock = at(545);
      await tick();
      assert.deepEqual(await endNotices(early), []);
      const late = await add(550, 20);
      await db.query('UPDATE laundry_reservations SET created_at = $2 WHERE id = $1', [late, at(556)]);
      clock = at(556);
      assert.equal((await start(late)).status, 204);
      await tick();
      const short = await create(570, 5, otherMachine.id);
      clock = at(570);
      await tick();
      for (const id of [cancelled, late, short]) assert.deepEqual(await endNotices(id), []);

      const closingResponse = await send(reservationPath, 'POST', 1, { startsAt: at(580), endsAt: at(600) });
      assert.equal(closingResponse.status, 201);
      const { id: closing, useEndsAt } = await closingResponse.json();
      assert.equal(useEndsAt, at(600));
      clock = at(580);
      assert.equal((await start(closing)).status, 204);
      clock = new Date(Date.parse(at(585)) - 1).toISOString();
      await tick();
      assert.deepEqual(await endNotices(closing), []);
      clock = at(585);
      await tick();
      assert.deepEqual((await endNotices(closing)).map(item => item.createdAt), [at(585)]);
      clock = at(600);
      await dispatch();
      assert.deepEqual(endPushes(closing), []);
    });

    await t.test('the end-of-use reminder falls back to email only without a push subscription', async () => {
      const { dispatchNotificationEmails } = await import('../src/modules/notifications/notification-email.js');
      const emails = [];
      await db.query(`
        UPDATE laundry_notification_emails delivery SET next_attempt_at = NULL
        FROM laundry_notifications notice
        WHERE delivery.notification_id = notice.id AND notice.kind <> 'reservation-end-reminder'`);
      const dispatchEmail = (sender = async (to, message) => emails.push({ to, message })) =>
        dispatchNotificationEmails(database, (to, message, delivery) =>
          delivery.kind === 'reservation-end-reminder' ? sender(to, message) : undefined);

      const { rows: [emailMachine] } = await db.query(`
        INSERT INTO laundry_machines (name, location, room, type, label, technical_status)
        VALUES ('Email washer', 'Test location', '1', 'washer', 'EMAIL', 'working') RETURNING id`);
      const reservationPath = '/api/laundry-machines/' + emailMachine.id + '/reservations/';
      const dueReminder = async (offset, minutes = 30) => {
        const id = await create(offset, minutes, emailMachine.id);
        clock = at(offset);
        assert.equal((await send(reservationPath + id + '/confirm', 'POST')).status, 204);
        clock = at(offset + minutes - 15);
        await Promise.all([tick(), tick()]);
        await tick();
        return id;
      };

      await dueReminder(50);
      await dispatchEmail();
      assert.deepEqual(emails, [], 'a registered push device rules out email');
      await db.query('DELETE FROM push_subscriptions WHERE user_id = $1', [resident.id]);
      await tick();
      await dispatchEmail();
      assert.deepEqual(emails, [], 'removing a subscription does not change the selected channel');

      const regular = await dueReminder(100);
      const notices = (await noticesFor(regular)).filter(item => item.kind === 'reservation-end-reminder');
      assert.equal(notices.length, 1);
      assert.equal((await db.query('SELECT count(*) FROM push_deliveries WHERE notification_id = $1',
        [notices[0].id])).rows[0].count, '0');
      await Promise.all([dispatchEmail(), dispatchEmail()]);
      await tick();
      await dispatchEmail();
      assert.deepEqual(emails, [{ to: resident.email, message: notices[0].message }]);

      const cancelled = await dueReminder(150);
      await db.query('UPDATE laundry_reservations SET cancelled_at = $2 WHERE id = $1', [cancelled, clock]);
      await dispatchEmail();
      const finished = await dueReminder(200);
      assert.equal((await send(reservationPath + finished + '/finish', 'POST')).status, 204);
      await dispatchEmail();
      await dueReminder(250);
      clock = at(280);
      await dispatchEmail();
      assert.equal(emails.length, 1);

      await dueReminder(300);
      let attempts = 0;
      await dispatchEmail(async () => {
        attempts++;
        throw Object.assign(new Error('temporary SMTP rejection'), { responseCode: 451 });
      });
      await dispatchEmail();
      assert.equal(attempts, 1);
      assert.equal(emails.length, 1);
      clock = at(316);
      await dispatchEmail();
      await dispatchEmail();
      assert.equal(emails.length, 2);

      await dueReminder(350);
      await dispatchEmail(async () => {
        attempts++;
        throw new Error('SMTP result unknown');
      });
      clock = at(366);
      await dispatchEmail();
      assert.equal(attempts, 2);
      assert.equal(emails.length, 2);
    });
  });
});

test('Administrator announcements reach resident accounts and track explicit confirmation', async t => {
  assert.equal(process.env.PGDATABASE, 'app_camin_reservations_test');
  const db = createDatabase(loadDatabaseConfig());
  t.after(() => db.close());
  await runMigrations(db, fileURLToPath(new URL('../migrations/', import.meta.url)), 'apply');
  const objects = new Map();
  let unavailable = false;
  const photos = {
    async put(key, bytes) {
      objects.set(key, bytes);
      if (unavailable && objects.size === 2) throw new Error('fixture storage unavailable');
    },
    async get(key) { return objects.get(key); },
    async remove(key) { objects.delete(key); },
  };
  const server = createApp(db, undefined, 'fixture-public-key', photos, { testAccounts: true }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const { rows: users } = await db.query(`
    INSERT INTO users (email, password_hash, can_view_service_status, can_manage_equipment) VALUES
      ('announcement-author@example.test', 'fixture', false, true),
      ('admin@example.test', 'fixture', false, true),
      ('announcement-first@example.test', 'fixture', false, false),
      ('announcement-second@example.test', 'fixture', false, false)
    RETURNING id, email`);
  const [author, admin, first, second] = users;
  const cookies = new Map();
  for (const user of users) {
    const token = newToken();
    await db.query('INSERT INTO sessions (user_id, token_hash) VALUES ($1, $2)', [user.id, tokenHash(token)]);
    cookies.set(user, 'camin_session=' + token);
  }
  const inbox = '/api/notifications';
  const announcements = inbox + '/announcements';
  const request = (path, user, method = 'GET', body) => fetch(
    'http://127.0.0.1:' + server.address().port + path, {
      method, headers: { origin: 'http://localhost:5173',
        ...(user && { cookie: cookies.get(user) }),
        ...(body && !(body instanceof FormData) && { 'content-type': 'application/json' }) },
      body: body instanceof FormData ? body : JSON.stringify(body),
    });
  const message = 'Apa va fi oprită joi.';
  const requestId = 'f5c977ae-cb2a-461b-8ca4-a458c55337e2';
  const publish = (user, body = { message, requestId }) => request(announcements, user, 'POST', body);
  assert.equal((await publish(null)).status, 401);
  assert.equal((await publish(admin)).status, 403);
  assert.equal((await publish(first)).status, 403);
  assert.equal((await publish(author, { message: '  ', requestId })).status, 400);

  const image = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'red' } }).png().toBuffer();
  const form = () => {
    const body = new FormData();
    body.set('message', message);
    body.set('requestId', requestId);
    body.append('photos', new Blob([image], { type: 'image/png' }), 'first.png');
    body.append('photos', new Blob([image], { type: 'image/png' }), 'second.png');
    return body;
  };
  unavailable = true;
  assert.equal((await publish(author, form())).status, 503);
  assert.equal(objects.size, 0);
  assert.deepEqual(await (await request(announcements, author)).json(), []);
  unavailable = false;
  await db.query(`
    INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
    VALUES ($1, 'https://fcm.googleapis.com/fcm/send/announcement-fixture', 'fixture', 'fixture')`, [first.id]);

  const results = await Promise.all([publish(author, form()), publish(author, form())]);
  assert.deepEqual(results.map(response => response.status).sort(), [200, 201]);
  const [{ id }, retry] = await Promise.all(results.map(response => response.json()));
  assert.equal(retry.id, id);
  assert.equal(objects.size, 2);
  const findNotices = async user => (await (await request(inbox, user)).json()).items
    .filter(item => item.kind === 'announcement');
  const [firstNotice] = await findNotices(first);
  const secondNotices = await findNotices(second);
  assert.equal(secondNotices.length, 1);
  const emailJobs = await db.query(`
    SELECT notification_id FROM laundry_notification_emails
    WHERE notification_id = ANY($1::bigint[]) ORDER BY notification_id`,
  [[firstNotice.id, secondNotices[0].id]]);
  assert.deepEqual(emailJobs.rows.map(job => job.notification_id), [secondNotices[0].id]);
  assert.equal(firstNotice.message, message);
  assert.equal(firstNotice.announcement.id, id);
  assert.equal(firstNotice.announcement.confirmedAt, null);
  assert.equal(firstNotice.announcement.photoIds.length, 2);
  assert.deepEqual(await findNotices(author), []);
  assert.deepEqual(await findNotices(admin), []);
  assert.equal((await request(announcements, first)).status, 403);
  assert.equal((await request(announcements + '/' + id, first)).status, 404);
  const photo = announcements + '/' + id + '/photos/' + firstNotice.announcement.photoIds[0];
  assert.equal((await request(photo, null)).status, 401);
  assert.equal((await request(photo, admin)).status, 404);
  const attachment = await request(photo, second);
  assert.equal(attachment.status, 200);
  assert.equal(attachment.headers.get('content-type'), 'image/jpeg');
  assert.equal((await request(photo, author)).status, 200);

  const pushed = [];
  await dispatchPushDeliveries(db, async (subscription, payload) => {
    if (subscription.endpoint.endsWith('/announcement-fixture')) pushed.push(JSON.parse(payload));
  });
  assert.deepEqual(pushed, [{ id: firstNotice.id, unreadCount: 1, title: 'Notificare de la Administrator' }]);

  const summary = async () => (await (await request(announcements + '/' + id, author)).json()).recipients;
  const receipt = inbox + '/' + firstNotice.id + '/confirm';
  assert.equal((await request(receipt, second, 'PUT')).status, 404);
  assert.equal((await request(inbox + '/' + firstNotice.id + '/read', first, 'PUT')).status, 200);
  assert.equal((await summary()).find(row => row.email === first.email).confirmedAt, null);
  const confirmation = await request(receipt, first, 'PUT');
  assert.equal(confirmation.status, 200);
  const { confirmedAt } = await confirmation.json();
  assert.ok(confirmedAt);
  assert.deepEqual(await (await request(receipt, first, 'PUT')).json(), { confirmedAt });
  assert.equal((await findNotices(first))[0].announcement.confirmedAt, confirmedAt);
  assert.equal((await summary()).find(row => row.email === first.email).confirmedAt, confirmedAt);
  assert.equal((await summary()).find(row => row.email === second.email).confirmedAt, null);

  const textOnly = await publish(author, { message, requestId: '3dffab18-dc2f-47d4-a982-cc633d06be56' });
  assert.equal(textOnly.status, 201);
  assert.equal((await findNotices(first))[0].announcement.photoIds.length, 0);
});

test('daily and simultaneous laundry Reservation limits', async t => {
  assert.equal(process.env.PGDATABASE, 'app_camin_reservations_test');
  const db = createDatabase(loadDatabaseConfig());
  t.after(() => db.close());
  await runMigrations(db, fileURLToPath(new URL('../migrations/', import.meta.url)), 'apply');
  const { rows: [{ day, start }] } = await db.query(`
    SELECT day::text, (day + time '10:00') AT TIME ZONE 'Europe/Bucharest' AS start
    FROM (SELECT (now() AT TIME ZONE 'Europe/Bucharest')::date + n AS day FROM generate_series(1, 4) AS n) days
    WHERE extract(isodow FROM day) <= 5 ORDER BY day LIMIT 1`);
  const at = minutes => new Date(+start + minutes * 60_000).toISOString();
  let clock = at(-60);
  const timed = (query, args = []) => {
    if (!/clock_timestamp\(\) AS now|statement_timestamp\(\)/.test(query)) return [query, args];
    const value = '$' + (args.length + 1) + '::timestamptz';
    return [query.replaceAll('clock_timestamp() AS now', value + ' AS now')
      .replaceAll('statement_timestamp()', value), [...args, clock]];
  };
  const database = {
    ...db,
    query: (query, args) => db.query(...timed(query, args)),
    async connect() {
      const client = await db.connect();
      return { query: (query, args) => client.query(...timed(query, args)), release: discard => client.release(discard) };
    },
  };
  const server = createApp(database).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const { rows: [washer, otherWasher, dryer, otherDryer] } = await db.query(`
    INSERT INTO laundry_machines (name, location, room, type, label, technical_status)
    VALUES ('Limit washer A', 'Test location', '1', 'washer', 'LIMIT-A', 'working'),
           ('Limit washer B', 'Test location', '1', 'washer', 'LIMIT-B', 'working'),
           ('Limit dryer A', 'Test location', '1', 'dryer', 'LIMIT-C', 'working'),
           ('Limit dryer B', 'Test location', '1', 'dryer', 'LIMIT-D', 'working') RETURNING id`);
  async function account(label, operator = false) {
    const { rows: [user] } = await db.query(`
      INSERT INTO users (email, password_hash, can_manage_equipment)
      VALUES ($1, 'fixture', $2) RETURNING id`, [`limit-${label}@example.test`, operator]);
    return session(user);
  }
  async function session(user) {
    const token = newToken();
    await db.query('INSERT INTO sessions (user_id, token_hash) VALUES ($1, $2)', [user.id, tokenHash(token)]);
    return { ...user, cookie: 'camin_session=' + token };
  }
  const send = (user, url, method = 'GET', body) => fetch('http://127.0.0.1:' + server.address().port + url, {
    method, headers: { origin: 'http://localhost:5173', 'content-type': 'application/json',
      ...(user && { cookie: user.cookie }) }, body: JSON.stringify(body),
  });
  const path = (machine, suffix = '') => '/api/laundry-machines/' + machine.id + suffix;
  const book = (user, machine, from, to, dayOffset = 0) => send(user, path(machine, '/reservations'), 'POST', {
    startsAt: at(from + dayOffset), endsAt: at(to + dayOffset),
  });
  const status = async (response, expected) => {
    const result = await response;
    const body = await result.json().catch(() => ({}));
    assert.equal(result.status, expected, JSON.stringify(body));
    return body;
  };
  const operator = await account('operator', true);
  const policy = '/api/admin/reservation-daily-limit';

  await t.test('blocks overlap within a type and allows washer and dryer together', async () => {
    const user = await account('types');
    await status(book(user, washer, 0, 40), 201);
    assert.match((await status(book(user, otherWasher, 15, 45), 409)).message, /mașină de spălat/);
    await status(book(user, dryer, 0, 40), 201);
    assert.match((await status(book(user, otherDryer, 15, 45), 409)).message, /uscător/);
  });

  await t.test('limits both types together, frees cancellations and counts each local day separately', async () => {
    const user = await account('daily');
    const first = await status(book(user, washer, 50, 80), 201);
    await status(book(user, otherWasher, 80, 110), 201);
    assert.match((await status(book(user, dryer, 80, 110), 409)).message, /2 rezervări/);
    await status(send(user, path(washer, '/reservations/' + first.id), 'DELETE'), 204);
    await status(book(user, dryer, 80, 110), 201);
    clock = at(50);
    await status(book(user, washer, 50, 80, 7 * 1440), 201);
    clock = at(-60);
  });

  await t.test('serializes competing Reservations on different equipment', async () => {
    const user = await account('race');
    await status(book(user, washer, 120, 150), 201);
    const results = await Promise.all([book(user, otherWasher, 150, 180), book(user, otherDryer, 150, 180)]);
    assert.deepEqual(results.map(response => response.status).sort(), [201, 409]);
    const overlap = await account('overlap-race');
    const simultaneous = await Promise.all([book(overlap, washer, 185, 215), book(overlap, otherWasher, 185, 215)]);
    assert.deepEqual(simultaneous.map(response => response.status).sort(), [201, 409]);
  });

  await t.test('counts a no-show and checks Live-queue claims against the current limit', async () => {
    const user = await account('queue');
    await db.query(`INSERT INTO laundry_reservations
      (machine_id, user_id, starts_at, use_ends_at, ends_at, cancelled_at, cancellation_reason)
      VALUES ($1, $2, $3, $4, $5, $4, 'Neprezentare')`, [washer.id, user.id, at(-45), at(-35), at(-25)]);
    const queued = await db.query(`INSERT INTO laundry_queue_entries (machine_id, user_id, day, duration_minutes)
      VALUES ($1, $2, $3, 20) RETURNING id`, [otherDryer.id, user.id, day]);
    const notice = await db.query(`INSERT INTO laundry_notifications (user_id, machine_id, kind, message, created_at)
      VALUES ($1, $2, 'queue-turn', 'Fixture', $3) RETURNING id`, [user.id, otherDryer.id, clock]);
    const offer = await db.query(`INSERT INTO laundry_queue_offers
      (entry_id, machine_id, notification_id, starts_at, ends_at, expires_at, immediate)
      VALUES ($1, $2, $3, $4, $5, $6, false) RETURNING id`,
    [queued.rows[0].id, otherDryer.id, notice.rows[0].id, at(225), at(255), at(-55)]);
    const booking = await status(book(user, washer, 225, 255), 201);
    const url = path(otherDryer, '/queue/offers/' + offer.rows[0].id);
    await status(send(user, url, 'POST', { action: 'accept' }), 409);
    await status(send(user, path(washer, '/reservations/' + booking.id), 'DELETE'), 204);
    await status(send(user, url, 'POST', { action: 'accept' }), 201);
  });

  async function restoration(user, originalStart, offerStart, useEnd, machine = washer) {
    const original = await db.query(`INSERT INTO laundry_reservations
      (machine_id, user_id, starts_at, use_ends_at, ends_at, cancelled_at, cancellation_reason)
      VALUES ($1, $2, $3, $4, $5, $6, 'Echipament defect') RETURNING id`,
    [machine.id, user.id, at(originalStart), at(useEnd), at(useEnd + 10), at(300)]);
    const notice = await db.query(`INSERT INTO laundry_notifications (user_id, machine_id, kind, message, created_at)
      VALUES ($1, $2, 'restored', 'Fixture', $3) RETURNING id`, [user.id, machine.id, clock]);
    const offer = await db.query(`INSERT INTO laundry_restoration_offers
      (notification_id, original_reservation_id, machine_id, starts_at, use_ends_at, ends_at, expires_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [notice.rows[0].id, original.rows[0].id, machine.id, at(offerStart), at(useEnd), at(useEnd + 10), at(310)]);
    return '/api/notifications/offers/' + offer.rows[0].id;
  }

  await t.test('counts a restoration once, even after the original started', async () => {
    clock = at(305);
    const user = await account('restoration');
    const offer = await restoration(user, 270, 305, 370);
    await status(send(user, offer, 'POST', { action: 'accept' }), 201);
    await status(book(user, dryer, 315, 350), 201);
    await status(book(user, otherWasher, 380, 410), 409);
  });

  await t.test('resuming a booking cancelled before start requires a free daily slot', async () => {
    const user = await account('restoration-refilled');
    const offer = await restoration(user, 410, 410, 440);
    const booking = await status(book(user, otherWasher, 380, 410), 201);
    await status(book(user, dryer, 380, 410), 201);
    assert.match((await status(send(user, offer, 'POST', { action: 'accept' }), 409)).message, /2 rezervări/);
    await status(send(user, path(otherWasher, '/reservations/' + booking.id), 'DELETE'), 204);
    await status(send(user, offer, 'POST', { action: 'accept' }), 201);
  });

  await t.test('only operators configure the validated limit', async t => {
    const resident = await account('settings');
    const { rows: [existingAdmin] } = await db.query('SELECT id FROM users WHERE can_view_service_status');
    const admin = existingAdmin ?? await account('admin');
    if (!existingAdmin) await db.query('UPDATE users SET can_view_service_status = true WHERE id = $1', [admin.id]);
    await status(send(null, policy), 401);
    await status(send(resident, policy, 'PUT', { dailyLimit: 3 }), 403);
    assert.deepEqual(await status(send(await session(admin), policy), 200), { dailyLimit: 2 });
    await status(send(operator, policy, 'PUT', { dailyLimit: 0 }), 400);
    await status(send(operator, policy, 'PUT', { dailyLimit: 3 }), 204);
    t.after(() => send(operator, policy, 'PUT', { dailyLimit: 2 }));
    for (const from of [425, 455, 485]) await status(book(resident, otherWasher, from, from + 30), 201);
    await status(book(resident, otherWasher, 515, 545), 409);
    await status(send(operator, policy, 'PUT', { dailyLimit: 1 }), 204);
    const { reservations } = await status(send(resident, path(otherWasher, '/calendar?day=' + day)), 200);
    assert.equal(reservations.filter(booking => booking.id).length, 3);
  });

  await t.test('a 19:40–20:00 booking still blocks another washer for the same resident', async () => {
    clock = at(579);
    const resident = await account('closing');
    const booking = await status(book(resident, washer, 580, 600), 201);
    assert.equal(booking.useEndsAt, at(600));
    assert.match((await status(book(resident, otherWasher, 580, 600), 409)).message, /mașină de spălat/);
    await status(book(resident, dryer, 580, 600), 201);
  });

  await t.test('rolling seven-day usage quotas', async t => {
    const endpoint = '/api/admin/reservation-usage-quotas';
    const configure = (washerMinutes, dryerMinutes = 90) =>
      status(send(operator, endpoint, 'PUT', { washerMinutes, dryerMinutes }), 204);
    const requestBooking = (user, machine, from, useMinutes) => book(user, machine, from, from + useMinutes + 10);
    const dayMinutes = 1440;
    const weekMinutes = 7 * dayMinutes;

    async function fixture(label) {
      clock = at(-60);
      const user = await account('quota-' + label);
      const { rows: [first, second, drying] } = await db.query(`
        INSERT INTO laundry_machines (name, location, room, type, label, technical_status)
        VALUES ('Quota washer', 'Test location', '1', 'washer', $1, 'working'),
               ('Quota washer', 'Test location', '2', 'washer', $1, 'working'),
               ('Quota dryer', 'Test location', 'uscatorie', 'dryer', $1, 'working') RETURNING id`, [label]);
      return { user, first, second, drying };
    }

    async function past(user, machine, from, to, reason = null) {
      await db.query(`INSERT INTO laundry_reservations
        (user_id, machine_id, starts_at, use_ends_at, ends_at, confirmed_at, cancelled_at, cancellation_reason)
        VALUES ($1, $2, $3, $4, $5, CASE WHEN $6::text IS NULL THEN $3::timestamptz END,
          CASE WHEN $6::text IS NOT NULL THEN $4::timestamptz END, $6)`,
      [user.id, machine.id, at(from), at(to), at(to + 10), reason]);
    }

    await t.test('provides the approved defaults and restricts changes to operators', async () => {
      const resident = await account('quota-settings');
      assert.deepEqual(await status(send(operator, endpoint), 200), { washerMinutes: 1800, dryerMinutes: 2400 });
      await status(send(resident, endpoint), 403);
      await status(send(resident, endpoint, 'PUT', { washerMinutes: 30, dryerMinutes: 60 }), 403);
      await status(send(operator, endpoint, 'PUT', { washerMinutes: 0, dryerMinutes: 60 }), 400);
      await configure(30, 60);
      assert.deepEqual(await status(send(operator, endpoint), 200), { washerMinutes: 30, dryerMinutes: 60 });
    });

    await t.test('shares washer usage across rooms, separates dryers and permits exactly the quota', async () => {
      const { user, first, second, drying } = await fixture('types');
      await configure(45, 60);
      await past(user, first, -dayMinutes, -dayMinutes + 20);
      assert.match((await status(requestBooking(user, second, 0, 30), 409)).message, /cota/i);
      await status(requestBooking(user, second, 0, 25), 201);
      await status(requestBooking(user, drying, 0, 60), 201);
    });

    await t.test('clips usage across the 168-hour boundary', async () => {
      const { user, first } = await fixture('boundary');
      await configure(35);
      await past(user, first, -weekMinutes + 10, -weekMinutes + 45);
      // A window ending at minute 10 includes all 35 past minutes and five new ones.
      await status(requestBooking(user, first, 5, 25), 409);
      // Starting at minute 30 lets earlier usage leave as the new minutes enter.
      await status(requestBooking(user, first, 30, 20), 201);
    });

    await t.test('rejects an earlier booking when a later booking would exceed the quota', async () => {
      const { user, first, second } = await fixture('future');
      await configure(40);
      await status(requestBooking(user, first, 60, 30), 201);
      await status(requestBooking(user, second, 0, 20), 409);
    });

    await t.test('cancellation before start releases the reserved quota', async () => {
      const { user, first, second } = await fixture('cancel');
      await configure(30);
      const reservation = await status(requestBooking(user, first, 0, 30), 201);
      await status(requestBooking(user, second, 60, 30), 409);
      await status(send(user, path(first, '/reservations/' + reservation.id), 'DELETE'), 204);
      await status(requestBooking(user, second, 60, 30), 201);
    });

    await t.test('early finish releases only the unused minutes', async () => {
      const { user, first, second } = await fixture('finish');
      await configure(60);
      const reservation = await status(requestBooking(user, first, 0, 60), 201);
      clock = at(0);
      await status(send(user, path(first, '/reservations/' + reservation.id + '/confirm'), 'POST'), 204);
      clock = at(40);
      await status(send(user, path(first, '/reservations/' + reservation.id + '/finish'), 'POST'), 204);
      await status(requestBooking(user, second, 80, 25), 409);
      await status(requestBooking(user, second, 80, 20), 201);
    });

    await t.test('a no-show consumes zero usage minutes', async () => {
      const { user, first, second } = await fixture('no-show');
      await configure(30);
      await past(user, first, -dayMinutes, -dayMinutes + 10, 'Neprezentare');
      await status(requestBooking(user, second, 0, 30), 201);
    });

    await t.test('concurrent bookings cannot both consume the same minutes', async () => {
      const { user, first, second } = await fixture('race');
      await configure(30);
      const responses = await Promise.all([
        requestBooking(user, first, 0, 20), requestBooking(user, second, 30, 20),
      ]);
      assert.deepEqual(responses.map(response => response.status).sort(), [201, 409]);
      assert.match((await responses.find(response => response.status === 409).json()).message, /cota/i);
    });

    await t.test('Live-queue acceptance checks the current quota', async () => {
      const { user, first, second } = await fixture('queue');
      await configure(30);
      await past(user, first, -dayMinutes, -dayMinutes + 20);
      const { rows: [{ id: entry }] } = await db.query(`INSERT INTO laundry_queue_entries
        (machine_id, user_id, day, duration_minutes) VALUES ($1, $2, $3, 20) RETURNING id`, [second.id, user.id, day]);
      const { rows: [{ id: notice }] } = await db.query(`INSERT INTO laundry_notifications
        (user_id, machine_id, kind, message, created_at) VALUES ($1, $2, 'queue-turn', 'Fixture', $3) RETURNING id`,
      [user.id, second.id, clock]);
      const { rows: [{ id }] } = await db.query(`INSERT INTO laundry_queue_offers
        (entry_id, machine_id, notification_id, starts_at, ends_at, expires_at, immediate)
        VALUES ($1, $2, $3, $4, $5, $6, false) RETURNING id`, [entry, second.id, notice, at(0), at(30), at(-55)]);
      const accept = () => send(user, path(second, '/queue/offers/' + id), 'POST', { action: 'accept' });
      assert.match((await status(accept(), 409)).message, /cota/i);
      await configure(40);
      await status(accept(), 201);
    });

    await t.test('restoration checks the previously used minutes and the replacement interval', async () => {
      const { user, first } = await fixture('restoration');
      clock = at(305);
      const offer = await restoration(user, 270, 305, 370, first);
      await configure(94);
      assert.match((await status(send(user, offer, 'POST', { action: 'accept' }), 409)).message, /cota/i);
      await configure(95);
      await status(send(user, offer, 'POST', { action: 'accept' }), 201);
    });

    await t.test('counts closing time and preserves saved Reservations when a quota is lowered', async () => {
      const { user, first } = await fixture('closing');
      await configure(180);
      await status(book(user, first, 405, 600), 409);
      await configure(195);
      const reservation = await status(book(user, first, 405, 600), 201);
      await configure(180);
      const { reservations } = await status(send(user, path(first, '/calendar?day=' + day)), 200);
      assert.ok(reservations.some(item => item.id === reservation.id));
    });

    const preview = (user, machine, from) => send(user, path(machine,
      '/quota-availability?' + new URLSearchParams({ startsAt: at(from) })));

    await t.test('quota preview requires a resident session and validates the start', async () => {
      const { user, first } = await fixture('preview-validation');
      await status(preview(null, first, 0), 401);
      await status(send(user, path(first, '/quota-availability?startsAt=invalid')), 400);
      await status(preview(user, first, 1), 400);
      await status(preview(user, first, -65), 400);
      await status(preview(user, { id: 2147483647 }, 0), 404);
    });

    await t.test('quota preview uses the current resident and the selected equipment type', async () => {
      const { user, first, second, drying } = await fixture('preview-types');
      const other = await account('quota-preview-other');
      await configure(30, 60);
      await past(user, first, -dayMinutes, -dayMinutes + 20);
      const calendar = await status(send(user, path(second, '/calendar?day=' + day)), 200);
      assert.equal(calendar.usageQuotaMinutes, 30);
      assert.deepEqual(await status(preview(user, second, 0), 200), { quotaMinutes: 30, availableMinutes: 10 });
      assert.deepEqual(await status(preview(other, second, 0), 200), { quotaMinutes: 30, availableMinutes: 30 });
      assert.deepEqual(await status(preview(user, drying, 0), 200), { quotaMinutes: 60, availableMinutes: 60 });
    });

    await t.test('quota preview changes across a window boundary and matches the booking verdict', async () => {
      const { user, first } = await fixture('preview-boundary');
      await configure(35);
      await past(user, first, -weekMinutes + 10, -weekMinutes + 45);
      assert.deepEqual(await status(preview(user, first, 5), 200), { quotaMinutes: 35, availableMinutes: 0 });
      assert.deepEqual(await status(preview(user, first, 30), 200), { quotaMinutes: 35, availableMinutes: 35 });
      await status(requestBooking(user, first, 5, 5), 409);
      await status(requestBooking(user, first, 30, 40), 409);
      await status(requestBooking(user, first, 30, 35), 201);
    });

    await t.test('quota preview releases minutes after cancellation and early finish', async () => {
      const { user, first, second } = await fixture('preview-release');
      await configure(30);
      const reservation = await status(requestBooking(user, first, 0, 20), 201);
      assert.equal((await status(preview(user, second, 60), 200)).availableMinutes, 10);
      await status(send(user, path(first, '/reservations/' + reservation.id), 'DELETE'), 204);
      assert.equal((await status(preview(user, second, 60), 200)).availableMinutes, 30);
      const replacement = await status(requestBooking(user, first, 0, 20), 201);
      clock = at(0);
      await status(send(user, path(first, '/reservations/' + replacement.id + '/confirm'), 'POST'), 204);
      clock = at(5);
      await status(send(user, path(first, '/reservations/' + replacement.id + '/finish'), 'POST'), 204);
      assert.equal((await status(preview(user, second, 60), 200)).availableMinutes, 25);
    });

    await t.test('quota preview accounts for the closing exception and the booking grid', async () => {
      const { user, first } = await fixture('preview-closing');
      await configure(195);
      assert.deepEqual(await status(preview(user, first, 405), 200), { quotaMinutes: 195, availableMinutes: 195 });
      await configure(194);
      assert.deepEqual(await status(preview(user, first, 405), 200), { quotaMinutes: 194, availableMinutes: 180 });
    });
  });
});

test('operator statistics on disposable PostgreSQL', async t => {
  assert.equal(process.env.PGDATABASE, 'app_camin_reservations_test');
  const db = createDatabase(loadDatabaseConfig());
  t.after(() => db.close());
  await runMigrations(db, fileURLToPath(new URL('../migrations/', import.meta.url)), 'apply');
  let scheduleClock;
  const server = createApp(databaseWithClock(db, () => scheduleClock)).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const endpoint = 'http://127.0.0.1:' + server.address().port + '/api/admin/statistics';

  async function account(label, admin = false, operator = false) {
    const email = 'stats-' + label + '@example.test';
    const token = newToken();
    const { rows: [existingAdmin] } = admin
      ? await db.query('SELECT id FROM users WHERE can_view_service_status')
      : { rows: [] };
    const { id } = existingAdmin ?? (await db.query(`
      INSERT INTO users (email, password_hash, can_view_service_status, can_manage_equipment)
      VALUES ($1, 'fixture', $2, $3) RETURNING id`, [email, admin, operator])).rows[0];
    await db.query('INSERT INTO sessions (user_id, token_hash) VALUES ($1, $2)', [id, tokenHash(token)]);
    return { id, email, cookie: 'camin_session=' + token };
  }

  const admin = await account('admin', true);
  const operator = await account('operator', false, true);
  const first = await account('first');
  const second = await account('second');
  const get = (query = '', account = operator) =>
    fetch(endpoint + query, { headers: account ? { cookie: account.cookie } : {} });
  const period = '?from=2025-05-12&to=2025-05-12';

  await t.test('requires a current Admin or Administrator session', async () => {
    assert.equal((await get(period, null)).status, 401);
    assert.equal((await get(period, first)).status, 403);
    for (const account of [admin, operator]) {
      const response = await get(period, account);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
    }
  });

  await t.test('validates dates and defaults to seven local calendar days', async () => {
    for (const query of ['?from=2025-05-12', '?from=2025-02-30&to=2025-05-12',
      '?from=2025-05-13&to=2025-05-12', period + '&from=2025-05-12']) {
      assert.equal((await get(query)).status, 400);
    }
    const { rows: [expected] } = await db.query(`
      SELECT (day - 6)::text AS "from", day::text AS "to"
      FROM (SELECT (now() AT TIME ZONE 'Europe/Bucharest')::date AS day) AS local_date`);
    const response = await get();
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).period, expected);
    assert.deepEqual(await (await get(period)).json(), {
      period: { from: '2025-05-12', to: '2025-05-12' },
      hourlyUsage: [], ranking: [], maintenance: { resolvedCount: 0, averageMinutes: null },
    });
  });

  const { rows: [machines] } = await db.query(`
    SELECT min(id) FILTER (WHERE room = '1' AND type = 'washer') AS washer,
           min(id) FILTER (WHERE room = '2' AND type = 'dryer') AS room_dryer,
           min(id) FILTER (WHERE room = 'uscatorie') AS dryer
    FROM laundry_machines`);
  const at = (time, day = '12') => '2025-05-' + day + 'T' + time + ':00+03:00';
  async function reserve(user, machine, start, confirmed, useEnd, { cancelled, finished, reason } = {}) {
    await db.query(`
      INSERT INTO laundry_reservations
        (user_id, machine_id, starts_at, confirmed_at, use_ends_at, ends_at,
         cancelled_at, finished_at, original_ends_at, cancellation_reason)
      VALUES ($1, $2, $3, $4, $5, $5::timestamptz + interval '10 minutes',
        $6, $7, $8, $9)`,
    [user.id, machine, start, confirmed, useEnd, cancelled, finished && useEnd, finished, reason]);
  }

  await t.test('splits confirmed minutes by local hour and ranks residents by those minutes', async () => {
    await reserve(first, machines.washer, at('10:45'), at('10:50'), at('11:20'), { finished: at('12:00') });
    await reserve(first, machines.dryer, at('11:15'), at('11:15'), at('12:15'), { cancelled: at('11:45') });
    await reserve(second, machines.room_dryer, at('23:45', '11'), at('23:50', '11'), at('00:15'));
    await reserve(second, machines.washer, at('13:00'), null, at('14:00'),
      { cancelled: at('13:10'), reason: 'Neprezentare' });
    await reserve(second, machines.washer, at('14:00'), null, at('15:00'));
    await reserve(second, machines.washer, at('15:00'), null, at('16:00'), { cancelled: at('14:55') });

    const response = await get(period);
    assert.equal(response.status, 200);
    const { hourlyUsage, ranking } = await response.json();
    assert.deepEqual(hourlyUsage, [
      { room: '1', hour: 10, minutes: 10 },
      { room: '1', hour: 11, minutes: 20 },
      { room: '2', hour: 0, minutes: 15 },
      { room: 'uscatorie', hour: 11, minutes: 30 },
    ]);
    assert.deepEqual(ranking, [
      { email: first.email, washerMinutes: 30, dryerMinutes: 30, totalMinutes: 60 },
      { email: second.email, washerMinutes: 0, dryerMinutes: 15, totalMinutes: 15 },
    ]);
  });

  await t.test('averages all maintenance locations by the date of resolution', async () => {
    await db.query(`
      INSERT INTO laundry_reports (resident_id, machine_id, category, location_type, report_location,
        description, created_at, taken_at, resolved_at, resolved_revision, verified_at)
      VALUES
        ($1, $2, 'laundry-equipment', NULL, NULL, 'Equipment fixture', $3, $3, $4, 0, $5),
        ($1, NULL, 'plumbing', 'room', 'Fixture room', 'Room fixture', $6, $6, $7, NULL, NULL),
        ($1, NULL, 'cleaning', 'shared', 'Fixture hall', 'Hall fixture', $8, $8, $9, NULL, NULL),
        ($1, NULL, 'cleaning', 'shared', 'Fixture hall', 'Open fixture', $8, NULL, NULL, NULL, NULL),
        ($1, NULL, 'cleaning', 'shared', 'Fixture hall', 'Later resolution', $8, $8, $5, NULL, NULL)`,
    [first.id, machines.washer, at('22:00', '11'), at('00:00'), at('00:00', '13'),
      at('09:00'), at('10:00'), at('10:00'), at('13:00')]);
    const response = await get(period);
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).maintenance, { resolvedCount: 3, averageMinutes: 120 });
  });

  await t.test('operator exceptions change the booking calendar and protect existing reservations', async () => {
    const base = endpoint.replace('/statistics', '/laundry-schedule');
    const send = (url, account, method = 'GET', body) => fetch(url, {
      method,
      headers: { cookie: account.cookie, origin: 'http://localhost:5173', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal((await send(base, first)).status, 403);
    assert.equal((await send(base, operator)).status, 200);
    const { rows: [{ day }] } = await db.query(`
      SELECT to_char(today + (12 - extract(isodow FROM today)::integer) % 7 + 1, 'YYYY-MM-DD') AS day
      FROM (SELECT (statement_timestamp() AT TIME ZONE 'Europe/Bucharest')::date AS today) AS local`);
    const exception = base + '/exceptions/' + day;
    const calendar = endpoint.replace('/admin/statistics', '/laundry-machines/' + machines.washer + '/calendar?day=' + day);
    const read = async () => (await send(calendar, first)).json();
    await db.query(`INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
      VALUES ($1, 'https://fcm.googleapis.com/fcm/send/schedule-test', 'fixture', 'fixture')`, [first.id]);
    const notices = async account => (await db.query(`
      SELECT notice.message, delivery.subscription_id IS NOT NULL AS pushed
      FROM laundry_notifications notice LEFT JOIN push_deliveries delivery ON delivery.notification_id = notice.id
      WHERE notice.user_id = $1 AND kind = 'laundry-policy' ORDER BY notice.id`, [account.id])).rows;
    assert.equal((await read()).open, false);
    assert.equal((await send(exception, operator, 'PUT', { opens: '10:00', closes: '14:00' })).status, 204);
    assert.equal((await send(exception, operator, 'PUT', { opens: '10:00', closes: '14:00' })).status, 204);
    assert.equal((await notices(first)).length, 1);
    assert.match((await notices(first))[0].message, /10:00.*14:00/);
    assert.equal((await notices(first))[0].pushed, true);
    assert.equal((await notices(second))[0].pushed, false);
    assert.deepEqual(await notices(operator), []);
    const saturday = await read();
    assert.equal(saturday.open, true);
    assert.equal(saturday.maximumCycleMinutes, 180);
    const atHour = time => day + 'T' + time + ':00';
    const { rows: [{ id }] } = await db.query(`
      INSERT INTO laundry_reservations (user_id, machine_id, starts_at, use_ends_at, ends_at)
      VALUES ($1, $2, $3::timestamp AT TIME ZONE 'Europe/Bucharest',
        $4::timestamp AT TIME ZONE 'Europe/Bucharest', $5::timestamp AT TIME ZONE 'Europe/Bucharest')
      RETURNING id`, [first.id, machines.washer, atHour('10:00'), atHour('11:00'), atHour('11:10')]);
    assert.equal((await send(exception, operator, 'DELETE')).status, 409);
    assert.equal((await notices(first)).length, 1);
    assert.equal((await read()).open, true);
    await db.query('UPDATE laundry_reservations SET cancelled_at = now() WHERE id = $1', [id]);
    assert.equal((await send(exception, operator, 'DELETE')).status, 204);
    assert.equal((await read()).open, false);
    const quotas = endpoint.replace('/statistics', '/reservation-usage-quotas');
    const quota = await (await send(quotas, operator)).json();
    quota.washerMinutes -= 1;
    assert.equal((await send(quotas, operator, 'PUT', quota)).status, 204);
    assert.equal((await send(quotas, operator, 'PUT', quota)).status, 204);
    assert.equal((await notices(first)).length, 3);
    assert.match((await notices(first))[2].message, /modificat cota.*spălare/);
    assert.equal((await notices(first))[2].pushed, true);
  });

  await t.test('duration changes drive the closing rule and a conflicting booking cannot race a closure', async () => {
    const adminPath = endpoint.replace('/statistics', '/laundry-schedule');
    const send = (url, account, method = 'GET', body) => fetch(url, {
      method,
      headers: { cookie: account.cookie, origin: 'http://localhost:5173', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const { rows: [{ id }] } = await db.query(`
      INSERT INTO laundry_machines (name, location, room, type, label, technical_status)
      VALUES ('Schedule fixture washer', 'Fixture', '1', 'washer', 'SCHEDULE', 'working') RETURNING id`);
    scheduleClock = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    const { rows: [{ day, start, end, tooEarly }] } = await db.query(`
      SELECT to_char(candidate, 'YYYY-MM-DD') AS day,
        (candidate + time '19:25') AT TIME ZONE 'Europe/Bucharest' AS start,
        (candidate + time '23:00') AT TIME ZONE 'Europe/Bucharest' AS "end",
        (candidate + time '19:20') AT TIME ZONE 'Europe/Bucharest' AS "tooEarly"
      FROM (SELECT ($1::timestamptz AT TIME ZONE 'Europe/Bucharest')::date + 1 AS candidate) dates`, [scheduleClock]);
    const policy = await (await send(adminPath, operator)).json();
    assert.equal((await send(adminPath, operator, 'PUT', { ...policy, washerMinutes: 200 })).status, 204);
    assert.equal((await send(endpoint.replace('/statistics', '/reservation-usage-quotas'), operator, 'PUT',
      { washerMinutes: 1800, dryerMinutes: 2400 })).status, 204);
    const exceptionEndpoint = adminPath + '/exceptions/' + day;
    assert.equal((await send(exceptionEndpoint, operator, 'PUT', { opens: '19:00', closes: '23:00' })).status, 204);
    const machine = endpoint.replace('/admin/statistics', '/laundry-machines/' + id);
    const preview = await send(machine + '/quota-availability?startsAt=' + encodeURIComponent(start.toISOString()), first);
    assert.equal((await preview.json()).availableMinutes, 215);
    assert.equal((await send(machine + '/reservations', first, 'POST', { startsAt: tooEarly, endsAt: end })).status, 400);
    const [closure, booking] = await Promise.all([
      send(exceptionEndpoint, operator, 'PUT', { closed: true }),
      send(machine + '/reservations', first, 'POST', { startsAt: start, endsAt: end }),
    ]);
    assert.ok([[204, 400], [409, 201]].some(([closed, booked]) =>
      closure.status === closed && booking.status === booked));
  });

  await t.test('weekly schedule changes notify residents once, with the changed days and hours', async () => {
    const url = endpoint.replace('/statistics', '/laundry-schedule');
    const original = await (await fetch(url, { headers: { cookie: operator.cookie } })).json();
    const save = policy => fetch(url, {
      method: 'PUT', body: JSON.stringify(policy),
      headers: { cookie: operator.cookie, origin: 'http://localhost:5173', 'content-type': 'application/json' },
    });
    const notices = async account => (await db.query(`
      SELECT notice.message, delivery.subscription_id IS NOT NULL AS pushed
      FROM laundry_notifications notice LEFT JOIN push_deliveries delivery ON delivery.notification_id = notice.id
      WHERE notice.user_id = $1 AND kind = 'laundry-policy' AND message LIKE 'Programul săptămânal%'
      ORDER BY notice.id`, [account.id])).rows;

    const weekly = [...original.weekly];
    weekly[1] = { ...weekly[1], opens: '07:00' };
    weekly[5] = { opens: '10:00', closes: '14:00' };
    const revised = { ...original, weekly };
    assert.equal((await save(revised)).status, 204);
    assert.equal((await save(revised)).status, 204);
    assert.equal((await save({ ...revised, washerMinutes: revised.washerMinutes + 5 })).status, 204);
    const subscribed = await notices(first);
    assert.equal(subscribed.length, 1);
    assert.match(subscribed[0].message, /Marți: 07:00–20:00.*Sâmbătă: 10:00–14:00/);
    assert.equal(subscribed[0].pushed, true);
    assert.deepEqual(await notices(second), [{ message: subscribed[0].message, pushed: false }]);
    assert.deepEqual(await notices(operator), []);
  });

  await t.test('fallback sends active reservation and queue alerts once and skips stale alerts', async () => {
    const { notifyQueueTurn, notifyReservation } = await import('../src/modules/notifications/laundry-notifications.js');
    const { dispatchNotificationEmails } = await import('../src/modules/notifications/notification-email.js');
    await db.query('UPDATE laundry_notification_emails SET next_attempt_at = NULL');
    const { rows: [machine] } = await db.query('SELECT * FROM laundry_machines WHERE id = $1', [machines.washer]);
    const atMinutes = offset => new Date(+scheduleClock + offset * 60_000);
    const createReservation = async (start, message) => {
      const { rows: [reservation] } = await db.query(`
        INSERT INTO laundry_reservations (machine_id, user_id, starts_at, use_ends_at, ends_at)
        VALUES ($1, $2, $3, $4, $5) RETURNING id, user_id`,
      [machine.id, second.id, atMinutes(start), atMinutes(start + 30), atMinutes(start + 40)]);
      await notifyReservation(db, machine, reservation, 'reservation-reminder', message, scheduleClock);
      return reservation.id;
    };
    await createReservation(5, 'Rezervarea ta începe în curând.');
    const cancelled = await createReservation(75, 'Rezervare anulată în test.');
    await db.query('UPDATE laundry_reservations SET cancelled_at = $2 WHERE id = $1', [cancelled, scheduleClock]);

    const queueOffer = async expired => {
      const { rows: [{ id }] } = await db.query(`
        INSERT INTO laundry_queue_entries (machine_id, user_id, day, duration_minutes, ended_at, end_reason)
        VALUES ($1, $2, ($3::timestamptz AT TIME ZONE 'Europe/Bucharest')::date, 30, $4, $5) RETURNING id`,
      [machine.id, second.id, scheduleClock, expired ? scheduleClock : null, expired ? 'Ofertă expirată' : null]);
      const noticeId = await notifyQueueTurn(db, machine, second.id, true, scheduleClock);
      await db.query(`
        INSERT INTO laundry_queue_offers (entry_id, machine_id, notification_id, starts_at, ends_at, expires_at, immediate)
        VALUES ($1, $2, $3, $4, $5, $6, true)`,
      [id, machine.id, noticeId, atMinutes(-5), atMinutes(40), atMinutes(expired ? -1 : 5)]);
      return noticeId;
    };
    await queueOffer(true);
    const activeOffer = await queueOffer(false);

    const emails = [];
    const deliveryDb = databaseWithClock(db, () => scheduleClock);
    const dispatch = () => dispatchNotificationEmails(deliveryDb, async (to, message, delivery) =>
      emails.push({ to, kind: delivery.kind, id: delivery.notification_id, message }));
    await Promise.all([dispatch(), dispatch()]);
    await dispatch();
    assert.deepEqual(emails.map(email => email.kind).sort(), ['queue-turn', 'reservation-reminder']);
    assert.ok(emails.every(email => email.to === second.email));
    const queueEmail = emails.find(email => email.kind === 'queue-turn');
    assert.equal(queueEmail.id, activeOffer);
    assert.match(queueEmail.message, /^E rândul tău\./);
  });

  await t.test('operators configure laundry rules without changing existing reservation deadlines or offers', async t => {
    const base = new URL(endpoint).origin;
    const policy = '/api/admin/reservation-timing-policy';
    const equipment = '/api/laundry-machines/' + machines.washer;
    const day = '2025-05-19';
    const time = minute => new Date(Date.parse(day + 'T08:00:00+03:00') + minute * 60_000).toISOString();
    const call = (path, user, method = 'GET', body) => fetch(base + path, {
      method, headers: { origin: 'http://localhost:5173', 'content-type': 'application/json',
        ...(user && { cookie: user.cookie }) }, body: JSON.stringify(body),
    });
    const book = async (user, start, end) => {
      const response = await call(equipment + '/reservations', user, 'POST', { startsAt: time(start), endsAt: time(end) });
      assert.equal(response.status, 201);
      return response.json();
    };
    const queue = async user => {
      const response = await call(equipment + '/queue', user, 'POST', { durationMinutes: 30 });
      assert.equal(response.status, 201);
      const { rows: [offer] } = await db.query(`
        SELECT offer.id, offer.expires_at, offer.ends_at FROM laundry_queue_offers offer
        JOIN laundry_queue_entries entry ON entry.id = offer.entry_id
        WHERE entry.user_id = $1 AND offer.status = 'pending'`, [user.id]);
      return offer;
    };
    const defaults = { confirmationMinutes: 10, strikeThreshold: 3, handoverMinutes: 10, queueOfferMinutes: 5 };
    const settings = { confirmationMinutes: 15, strikeThreshold: 1, handoverMinutes: 20, queueOfferMinutes: 12 };
    assert.equal((await call(policy, null)).status, 401);
    assert.equal((await call(policy, first)).status, 403);
    assert.equal((await call(policy, first, 'PUT', settings)).status, 403);
    const initial = await call(policy, operator);
    assert.equal(initial.status, 200);
    assert.deepEqual(await initial.json(), defaults);
    t.after(async () => {
      await call(policy, operator, 'PUT', defaults);
      scheduleClock = undefined;
    });
    for (const invalid of [{ confirmationMinutes: 0 }, { strikeThreshold: 21 }, { handoverMinutes: 12 }, { queueOfferMinutes: 31 }]) {
      assert.equal((await call(policy, operator, 'PUT', { ...settings, ...invalid })).status, 400);
    }
    const resident = await account('new-rules');
    const oldQueueResident = await account('old-offer');
    const newQueueResident = await account('new-offer');
    const residentWithStrike = await account('existing-strike');
    scheduleClock = new Date(time(0));
    const { rows: [missed] } = await db.query(`
      INSERT INTO laundry_reservations (machine_id, user_id, starts_at, use_ends_at, ends_at, cancelled_at, cancellation_reason)
      VALUES ($1, $2, $3, $4, $5, $6, 'Neprezentare') RETURNING id`,
    [machines.washer, residentWithStrike.id, time(-60), time(-25), time(-15), time(-50)]);
    await db.query('INSERT INTO laundry_strikes (reservation_id, user_id, issued_at) VALUES ($1, $2, $3)',
      [missed.id, residentWithStrike.id, time(-50)]);
    const previous = await book(resident, 120, 180);
    const oldOffer = await queue(oldQueueResident);
    assert.equal(oldOffer.expires_at.toISOString(), time(5));
    assert.equal((await call(policy, operator, 'PUT', settings)).status, 204);
    assert.deepEqual(await (await call(policy, admin)).json(), settings);
    assert.equal((await db.query('SELECT 1 FROM laundry_suspensions WHERE user_id = $1', [residentWithStrike.id])).rowCount, 0);
    assert.equal((await call(equipment + '/queue/offers/' + oldOffer.id, oldQueueResident, 'POST', { action: 'accept' })).status, 201);
    const { rows: [accepted] } = await db.query(`
      SELECT ends_at - use_ends_at = interval '10 minutes' AS old_handover
      FROM laundry_reservations WHERE user_id = $1`, [oldQueueResident.id]);
    assert.equal(accepted.old_handover, true);
    const current = await book(resident, 240, 300);
    const calendar = await (await call(equipment + '/calendar?day=' + day, resident)).json();
    assert.equal(calendar.handoverMinutes, 20);
    const oldEntry = calendar.reservations.find(row => row.id === previous.id);
    const newEntry = calendar.reservations.find(row => row.id === current.id);
    assert.deepEqual([oldEntry.useEndsAt, oldEntry.confirmBy], [time(170), time(130)]);
    assert.deepEqual([newEntry.useEndsAt, newEntry.confirmBy], [time(280), time(255)]);
    scheduleClock = new Date(time(45));
    const newOffer = await queue(newQueueResident);
    assert.equal(newOffer.expires_at.toISOString(), time(57));
    assert.equal(newOffer.ends_at.toISOString(), time(107));
    assert.equal((await call(equipment + '/queue/offers/' + newOffer.id, newQueueResident, 'POST', { action: 'decline' })).status, 204);
    scheduleClock = new Date(time(129));
    assert.equal((await call(equipment + '/reservations/' + previous.id + '/confirm', resident, 'POST')).status, 204);
    const { advanceWaitingQueues } = await import('../src/modules/laundry/live-queue.js');
    const tick = () => advanceWaitingQueues(databaseWithClock(db, () => scheduleClock));
    scheduleClock = new Date(time(240));
    await tick();
    const { rows: [notice] } = await db.query(`
      SELECT id, message FROM laundry_notifications WHERE reservation_id = $1 AND kind = 'reservation-start'`, [current.id]);
    assert.match(notice.message, /15 minute/);
    const { notificationDeliveryJoins, notificationDeliveryTiming } =
      await import('../src/modules/notifications/notification-delivery.js');
    const { rows: [delivery] } = await db.query(`
      SELECT ${notificationDeliveryTiming} FROM laundry_notifications notice
      ${notificationDeliveryJoins} WHERE notice.id = $1`, [notice.id]);
    assert.equal(delivery.expires_at.toISOString(), time(255));
    scheduleClock = new Date(time(254));
    await tick();
    assert.equal((await db.query('SELECT 1 FROM laundry_strikes WHERE reservation_id = $1', [current.id])).rowCount, 0);
    scheduleClock = new Date(time(255));
    await tick();
    const { rows: [strike] } = await db.query('SELECT suspension_id FROM laundry_strikes WHERE reservation_id = $1', [current.id]);
    assert.ok(strike.suspension_id);

    const next = await book(residentWithStrike, 360, 420);
    scheduleClock = new Date(time(375));
    await tick();
    const { rows: [trigger] } = await db.query('SELECT suspension_id FROM laundry_strikes WHERE reservation_id = $1', [next.id]);
    assert.ok(trigger.suspension_id);
  });

  await t.test('reservation timing changes notify residents once and only list changed values', async () => {
    const subscribed = await account('timings-push');
    const unsubscribed = await account('timings-email');
    await db.query(`
      INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
      VALUES ($1, 'https://fcm.googleapis.com/fcm/send/timings-test', 'fixture', 'fixture')`, [subscribed.id]);
    const url = endpoint.replace('/statistics', '/reservation-timing-policy');
    const headers = { cookie: operator.cookie, origin: 'http://localhost:5173', 'content-type': 'application/json' };
    const save = settings => fetch(url, { method: 'PUT', headers, body: JSON.stringify(settings) });
    const notices = async resident => (await db.query(`
      SELECT notice.message,
        EXISTS (SELECT 1 FROM push_deliveries WHERE notification_id = notice.id) AS pushed,
        EXISTS (SELECT 1 FROM laundry_notification_emails WHERE notification_id = notice.id) AS emailed
      FROM laundry_notifications notice
      WHERE notice.user_id = $1 AND notice.kind = 'laundry-policy' AND notice.message LIKE 'Regulile de rezervare s-au schimbat%'
      ORDER BY notice.id`, [resident.id])).rows;

    const initial = await (await fetch(url, { headers })).json();
    assert.equal((await save(initial)).status, 204);
    assert.deepEqual(await notices(subscribed), []);

    const revised = { ...initial, confirmationMinutes: 15, strikeThreshold: 4, handoverMinutes: 20, queueOfferMinutes: 12 };
    const responses = await Promise.all([save(revised), save(revised)]);
    assert.deepEqual(responses.map(response => response.status), [204, 204]);
    const messages = await notices(subscribed);
    assert.equal(messages.length, 1);
    const [{ message }] = messages;
    assert.match(message, /confirmarea începerii: 15 min.*prag de suspendare: 4 strike-uri.*pauza de predare: 20 min.*oferta Live-queue: 12 min/);
    assert.match(message, /Rezervările și ofertele deja emise își păstrează termenele/);
    assert.deepEqual(messages, [{ message, pushed: true, emailed: false }]);
    assert.deepEqual(await notices(unsubscribed), [{ message, pushed: false, emailed: true }]);
    assert.deepEqual(await notices(operator), []);
    assert.deepEqual(await notices(admin), []);

    assert.equal((await save({ ...revised, queueOfferMinutes: 7 })).status, 204);
    const latest = await notices(subscribed);
    assert.equal(latest.length, 2);
    assert.equal(latest[1].message, 'Regulile de rezervare s-au schimbat (oferta Live-queue: 7 min). ' +
      'Rezervările și ofertele deja emise își păstrează termenele.');
  });

  await t.test('an expired last Push subscription queues current alerts for email once', async () => {
    const { notifyReservation } = await import('../src/modules/notifications/laundry-notifications.js');
    await db.query("UPDATE push_deliveries SET next_attempt_at = 'infinity'");
    const single = await account('fallback-expired-device');
    const multiple = await account('fallback-other-device');
    const now = new Date();
    let deliveryClock = now;
    const deliveryDb = databaseWithClock(db, () => deliveryClock);
    const deadEndpoint = suffix => 'https://fcm.googleapis.com/fcm/send/fallback-dead-' + suffix;
    const liveEndpoint = 'https://fcm.googleapis.com/fcm/send/fallback-live';
    await db.query(`
      INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
      VALUES ($1, $2, 'fixture', 'fixture'), ($3, $4, 'fixture', 'fixture'), ($3, $5, 'fixture', 'fixture')`,
    [single.id, deadEndpoint('single'), multiple.id, deadEndpoint('multiple'), liveEndpoint]);
    const { rows: [machine] } = await db.query('SELECT * FROM laundry_machines WHERE id = $1', [machines.washer]);
    const reminder = async (resident, startsIn) => {
      const { rows: [reservation] } = await db.query(`
        INSERT INTO laundry_reservations (machine_id, user_id, starts_at, use_ends_at, ends_at)
        VALUES ($1, $2, $3, $4, $5) RETURNING id, user_id`,
      [machine.id, resident.id, new Date(+now + startsIn), new Date(+now + startsIn + 30 * 60_000),
        new Date(+now + startsIn + 40 * 60_000)]);
      return notifyReservation(db, machine, reservation, 'reservation-reminder', 'Test reminder.', now);
    };
    const expiredDuringPush = await reminder(single, 2000);
    const first = await reminder(single, 5 * 60_000);
    const second = await reminder(single, 6 * 60_000);
    const otherDevice = await reminder(multiple, 7 * 60_000);
    const notices = [expiredDuringPush, first, second, otherDevice];
    await db.query('UPDATE push_deliveries SET next_attempt_at = $2 WHERE notification_id = ANY($1)', [notices, now]);
    const fallbackJobs = () => db.query(`
      SELECT notification_id FROM laundry_notification_emails WHERE notification_id = ANY($1) ORDER BY notification_id`,
    [notices]).then(result => result.rows.map(row => row.notification_id));
    assert.deepEqual(await fallbackJobs(), []);

    await dispatchPushDeliveries(deliveryDb, async target => {
      deliveryClock = new Date(+now + 3000);
      if (target.endpoint !== liveEndpoint) {
        throw Object.assign(new Error('Fixture expired subscription'), { statusCode: target.endpoint === deadEndpoint('single') ? 410 : 404 });
      }
    });
    await dispatchPushDeliveries(deliveryDb, async () => assert.fail('No Push jobs should remain for these notices.'));
    assert.deepEqual(await fallbackJobs(), [first, second]);
    const { rows: subscriptions } = await db.query('SELECT endpoint FROM push_subscriptions WHERE user_id = ANY($1)',
      [[single.id, multiple.id]]);
    assert.deepEqual(subscriptions, [{ endpoint: liveEndpoint }]);
  });

  await t.test('an abandoned email lease is recovered and an unknown SMTP result is not retried', async () => {
    const { dispatchNotificationEmails } = await import('../src/modules/notifications/notification-email.js');
    await db.query('UPDATE laundry_notification_emails SET next_attempt_at = NULL');
    const resident = await account('fallback-abandoned-email');
    const now = new Date();
    let deliveryClock = now;
    const deliveryDb = databaseWithClock(db, () => deliveryClock);
    const { rows: [{ id }] } = await db.query(`
      INSERT INTO laundry_notifications (user_id, kind, message, created_at)
      VALUES ($1, 'laundry-policy', 'Test email.', $2) RETURNING id`, [resident.id, now]);
    await db.query('INSERT INTO laundry_notification_emails (notification_id, next_attempt_at) VALUES ($1, $2)', [id, now]);
    const attempts = [];
    const send = async (_to, _message, delivery) => {
      attempts.push(delivery.notification_id);
      throw new Error('Fixture unknown SMTP result');
    };
    let queries = 0;
    const interrupted = {
      ...deliveryDb,
      query(sql, parameters) {
        if (++queries === 2) throw new Error('Fixture worker stopped before SMTP');
        return deliveryDb.query(sql, parameters);
      },
    };
    await assert.rejects(dispatchNotificationEmails(interrupted, send), /stopped before SMTP/);
    await dispatchNotificationEmails(deliveryDb, send);
    assert.deepEqual(attempts, []);

    deliveryClock = new Date(+now + 120_000);
    await Promise.all([dispatchNotificationEmails(deliveryDb, send), dispatchNotificationEmails(deliveryDb, send)]);
    deliveryClock = new Date(+now + 240_000);
    await dispatchNotificationEmails(deliveryDb, send);
    assert.deepEqual(attempts, [id]);
    const { rows: [job] } = await db.query('SELECT attempts, next_attempt_at FROM laundry_notification_emails WHERE notification_id = $1', [id]);
    assert.deepEqual(job, { attempts: 1, next_attempt_at: null });
  });
});
