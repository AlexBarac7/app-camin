import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Worker } from 'node:worker_threads';
import sharp from 'sharp';
import { pipeline } from 'node:stream/promises';

export const photoByteLimit = 10 * 1024 * 1024;

export async function sendReportPhoto(res, photos, key) {
  try {
    if (photos.open) {
      const body = await photos.open(key);
      if (!body) return res.sendStatus(503);
      res.set('X-Content-Type-Options', 'nosniff').type('image/jpeg');
      await pipeline(body, res);
      return;
    }
    const image = await photos.get(key);
    if (!image) return res.sendStatus(503);
    res.set('X-Content-Type-Options', 'nosniff').type('image/jpeg').send(image);
  } catch {
    if (res.headersSent) res.destroy();
    else res.sendStatus(503);
  }
}
const imageOptions = { limitInputPixels: 32_000_000, failOn: 'warning' };
const formats = new Set(['jpeg', 'png', 'webp', 'heif']);
let heicProcessing = Promise.resolve();

function decodeHeic(bytes) {
  const decoded = heicProcessing.then(() => new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./report-photo-heic.js', import.meta.url), { workerData: bytes, execArgv: [] });
    worker.once('message', image => resolve(Buffer.from(image)));
    worker.once('error', reject);
    worker.once('exit', () => reject(new Error('HEIC decoder did not return an image.')));
  }));
  heicProcessing = decoded.catch(() => {});
  return decoded;
}

export async function resizeReportPhoto(bytes) {
  const metadata = await sharp(bytes, imageOptions).metadata();
  if (!formats.has(metadata.format) || (metadata.pages ?? 1) !== 1 ||
      !metadata.width || !metadata.height || metadata.width * metadata.height > imageOptions.limitInputPixels) {
    throw new Error('Unsupported report photo.');
  }
  const input = metadata.format === 'heif' && metadata.compression === 'hevc'
    ? await decodeHeic(bytes)
    : bytes;
  return sharp(input, imageOptions).rotate()
    .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' }).jpeg({ quality: 82 }).toBuffer();
}

export function createReportPhotoStore({ endpoint, bucket, region, accessKeyId, secretAccessKey }) {
  const client = new S3Client({
    endpoint, region, credentials: { accessKeyId, secretAccessKey }, forcePathStyle: true, maxAttempts: 1,
  });
  const options = () => ({ abortSignal: AbortSignal.timeout(5000) });
  return {
    async list(cursor) {
      const result = await client.send(new ListObjectsV2Command({ Bucket: bucket, MaxKeys: 100, ContinuationToken: cursor }), options());
      return { keys: (result.Contents ?? []).map(object => object.Key), next: result.NextContinuationToken };
    },
    async metadata(key) {
      try {
        const result = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }), options());
        return { modifiedAt: result.LastModified };
      } catch (error) {
        if (error.$metadata?.httpStatusCode === 404) return null;
        throw error;
      }
    },
    async put(key, bytes) {
      await client.send(new PutObjectCommand({
        Bucket: bucket, Key: key, Body: bytes, ContentType: 'image/jpeg',
      }), options());
    },
    async get(key) {
      const { Body } = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }), options());
      return Buffer.from(await Body.transformToByteArray());
    },
    async open(key) {
      const { Body } = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }), options());
      return Body;
    },
    async remove(key) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), options());
    },
  };
}
