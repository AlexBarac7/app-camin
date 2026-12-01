import { randomUUID } from 'node:crypto';
import { json, Router } from 'express';
import { transaction } from '../../db.js';
import { localOrigins, requireSession } from '../auth/auth.routes.js';
import { photoByteLimit, resizeReportPhoto } from './report-photos.js';

export class PhotoUploadError extends Error {
  constructor(status) { super('Photo upload could not be processed.'); this.status = status; }
}

export async function readStagedOriginal(storage, id) {
  let object;
  try { object = await storage.get(id); }
  catch (error) { throw new PhotoUploadError(error.$metadata?.httpStatusCode === 404 ? 409 : 503); }
  if (!object.Body) throw new PhotoUploadError(409);
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of object.Body) {
      size += chunk.length;
      if (size > photoByteLimit) throw new PhotoUploadError(413);
      chunks.push(chunk);
    }
  } catch (error) {
    object.Body.destroy?.();
    if (error instanceof PhotoUploadError) throw error;
    throw new PhotoUploadError(503);
  }
  return Buffer.concat(chunks, size);
}

export function validGrantIds(ids, limit) {
  return Array.isArray(ids) && ids.length <= limit &&
    ids.every(id => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) &&
    new Set(ids.map(id => id.toLowerCase())).size === ids.length;
}

export async function lockPhotoGrants(client, ids, authorId, purpose) {
  await client.query('SELECT id FROM photo_upload_grants WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [ids]);
  const { rows } = await client.query(`
    SELECT id, author_id, purpose, report_id, announcement_photo_id,
      expires_at > clock_timestamp() AS active
    FROM photo_upload_grants WHERE id = ANY($1::uuid[]) ORDER BY id`, [ids]);
  if (rows.length !== ids.length || rows.some(row => String(row.author_id) !== String(authorId) || row.purpose !== purpose)) {
    throw new PhotoUploadError(404);
  }
  if (rows.some(row => !row.active || row.report_id || row.announcement_photo_id)) throw new PhotoUploadError(409);
}

export async function prepareGrantPhoto(database, staging, photos, id, authorId, purpose) {
  const { rows: [grant] } = await database.query(`
    SELECT expires_at > clock_timestamp() AS active, report_id, announcement_photo_id
    FROM photo_upload_grants WHERE id = $1 AND author_id = $2 AND purpose = $3`, [id, authorId, purpose]);
  if (!grant) throw new PhotoUploadError(404);
  if (!grant.active || grant.report_id || grant.announcement_photo_id) throw new PhotoUploadError(409);
  if (!staging || !photos) throw new PhotoUploadError(503);
  const original = await readStagedOriginal(staging, id);
  let image;
  try { image = await resizeReportPhoto(original); } catch { throw new PhotoUploadError(422); }
  const key = `${purpose === 'report' ? 'reports' : 'announcements'}/${id.toLowerCase()}/${randomUUID()}.jpg`;
  try { await photos.put(key, image); } catch { throw new PhotoUploadError(503); }
  return key;
}

export async function issuePhotoGrant(database, storage, authorId, purpose) {
  return transaction(database, async client => {
    await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [authorId]);
    const { rows: [{ count }] } = await client.query(
      'SELECT count(*) AS count FROM photo_upload_grants WHERE author_id = $1', [authorId]);
    if (Number(count) >= 8) return null;
    const id = randomUUID();
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [id]);
    const { rows: [grant] } = await client.query(`
      INSERT INTO photo_upload_grants (id, author_id, purpose, created_at, expires_at, cleanup_after)
      SELECT $1, $2, $3, now, now + interval '15 minutes', now + interval '135 minutes'
      FROM (SELECT clock_timestamp() AS now) AS clock RETURNING expires_at`, [id, authorId, purpose]);
    const uploadUrl = await storage.signUpload(id);
    return { id, uploadUrl, expiresAt: grant.expires_at };
  });
}

export function photoUploadRoutes(database, origins = localOrigins, storage) {
  const router = Router();
  router.post('/', requireSession(database), (req, res, next) => {
    if (!origins.includes(req.get('origin'))) return res.sendStatus(403);
    next();
  }, json({ limit: '1kb' }), async (req, res) => {
    const { purpose } = req.body ?? {};
    if (!['report', 'announcement'].includes(purpose)) return res.sendStatus(400);
    const role = res.locals.account.role;
    if ((purpose === 'report' && role !== 'resident') ||
        (purpose === 'announcement' && role !== 'administrator')) return res.sendStatus(403);
    if (!storage) return res.sendStatus(503);
    try {
      const grant = await issuePhotoGrant(database, storage, res.locals.account.id, purpose);
      if (!grant) return res.sendStatus(429);
      return res.status(201).json(grant);
    } catch {
      return res.sendStatus(503);
    }
  });
  router.use((error, _req, res, next) => {
    if (error.type === 'entity.parse.failed' || error.type === 'entity.too.large') return res.sendStatus(error.status);
    next(error);
  });
  return router;
}
