import { transaction } from '../../db.js';

const grantKey = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const stagingAge = 135 * 60 * 1000;
const processedKey = /^(?:reports|announcements)\/([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.jpg$/;

export async function reconcileProcessedObject(database, storage, key) {
  const match = typeof key === 'string' && processedKey.exec(key);
  if (!match) return;
  await transaction(database, async client => {
    await client.query('SELECT id FROM photo_upload_grants WHERE id = $1 FOR UPDATE', [match[1]]);
    const { rows: [grant] } = await client.query(
      'SELECT expires_at <= clock_timestamp() AS expired FROM photo_upload_grants WHERE id = $1', [match[1]]);
    if (grant && !grant.expired) return;
    const { rows: [state] } = await client.query(`
      SELECT EXISTS (SELECT 1 FROM laundry_reports WHERE photo_key = $1
        UNION ALL SELECT 1 FROM admin_announcement_photos WHERE photo_key = $1) AS referenced,
        clock_timestamp() AS now`, [key]);
    if (state.referenced) return;
    const metadata = await storage.metadata(key);
    const modified = metadata?.modifiedAt instanceof Date ? metadata.modifiedAt.getTime() : NaN;
    const now = new Date(state.now).getTime();
    if (!Number.isFinite(modified) || !Number.isFinite(now) || now - modified < 86400000) return;
    await storage.remove(key);
  });
}

export async function cleanupDueGrant(database, storage, id) {
  await transaction(database, async client => {
    const { rows: [grant] } = await client.query(`
      SELECT id FROM photo_upload_grants WHERE id = $1 AND cleanup_after <= clock_timestamp()
      FOR UPDATE SKIP LOCKED`, [id]);
    if (!grant) return;
    await storage.remove(id);
    await client.query('DELETE FROM photo_upload_grants WHERE id = $1', [id]);
  });
}

export async function reconcileStagingObject(database, storage, key) {
  if (typeof key !== 'string' || !grantKey.test(key)) return;
  await transaction(database, async client => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key]);
    const { rows: [state] } = await client.query(`
      SELECT EXISTS (SELECT 1 FROM photo_upload_grants WHERE id = $1) AS present,
        clock_timestamp() AS now`, [key]);
    if (state.present) return;
    const metadata = await storage.metadata(key);
    const modified = metadata?.modifiedAt instanceof Date ? metadata.modifiedAt.getTime() : NaN;
    const now = new Date(state.now).getTime();
    if (!Number.isFinite(modified) || !Number.isFinite(now) || now - modified < stagingAge) return;
    await storage.remove(key);
  });
}

export function createPhotoCleanup(database, storage, processed) {
  let grantCursor = null;
  let stagingCursor;
  let processedCursor;
  return {
    async run() {
      let failed = false;
      const { rows } = await database.query(`
        SELECT id, cleanup_after::text AS cursor_time FROM photo_upload_grants
        WHERE cleanup_after <= clock_timestamp()
          AND ($1::timestamptz IS NULL OR (cleanup_after, id) > ($1::timestamptz, $2::uuid))
        ORDER BY cleanup_after, id LIMIT 100`, [grantCursor?.time ?? null, grantCursor?.id ?? null]);
      for (const grant of rows) {
        try { await cleanupDueGrant(database, storage, grant.id); } catch { failed = true; }
        grantCursor = { time: grant.cursor_time, id: grant.id };
      }
      if (rows.length < 100) grantCursor = null;
      const page = await storage.list(stagingCursor);
      for (const key of page.keys) {
        try { await reconcileStagingObject(database, storage, key); } catch { failed = true; }
      }
      stagingCursor = page.next;
      if (processed) {
        const processedPage = await processed.list(processedCursor);
        for (const key of processedPage.keys) {
          try { await reconcileProcessedObject(database, processed, key); } catch { failed = true; }
        }
        processedCursor = processedPage.next;
      }
      if (failed) throw new Error('Photo cleanup could not complete a pass.');
    },
  };
}

export function createCleanupTick(cleanup, onSuccess, clock = Date.now) {
  let nextRun = 0;
  let lastFailed = false;
  return async () => {
    if (clock() >= nextRun) {
      nextRun = clock() + 300000;
      try { await cleanup.run(); lastFailed = false; }
      catch (error) { lastFailed = true; throw error; }
    }
    if (!lastFailed) onSuccess();
  };
}

export function startPhotoCleanup(database, storage, processed, onSuccess = () => {}) {
  const tick = createCleanupTick(createPhotoCleanup(database, storage, processed), onSuccess);
  let current;
  const run = () => {
    if (current) return;
    current = tick().catch(() => console.error('Could not clean up photo uploads.'))
      .finally(() => { current = null; });
  };
  run();
  const timer = setInterval(run, 2000);
  timer.unref();
  return async () => { clearInterval(timer); await current; };
}
