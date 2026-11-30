import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';

export function createStagingStore({ url, bucket, secretKey }, fetcher = fetch, s3) {
  const origin = url ? new URL(url) : null;
  if ((origin && (origin.protocol !== 'https:' || origin.origin !== url)) || !/^[a-z0-9][a-z0-9._-]*$/i.test(bucket)) {
    throw new Error('Invalid staging storage configuration.');
  }
  return {
    async list(cursor) {
      const result = await s3.send(new ListObjectsV2Command({ Bucket: bucket, MaxKeys: 100, ContinuationToken: cursor }),
        { abortSignal: AbortSignal.timeout(5000) });
      return { keys: (result.Contents ?? []).map(object => object.Key), next: result.NextContinuationToken };
    },
    async metadata(key) {
      try {
        const result = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }),
          { abortSignal: AbortSignal.timeout(5000) });
        return { modifiedAt: result.LastModified, size: result.ContentLength };
      } catch (error) {
        if (error.$metadata?.httpStatusCode === 404) return null;
        throw error;
      }
    },
    async remove(key) {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: AbortSignal.timeout(5000) });
    },
    async get(key) {
      return s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: AbortSignal.timeout(5000) });
    },
    async signUpload(id) {
      if (!origin || !secretKey) throw new Error('Storage signing unavailable.');
      const upload = new URL(`/storage/v1/object/upload/sign/${encodeURIComponent(bucket)}/${encodeURIComponent(id)}`, origin);
      const response = await fetcher(upload.href, {
        method: 'POST', headers: { apikey: secretKey, 'Content-Type': 'application/json' },
        body: '{}',
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error('Storage signing failed.');
      const body = await response.json();
      const token = typeof body.url === 'string'
        ? new URL('/storage/v1' + body.url, origin).searchParams.get('token') : null;
      if (typeof token !== 'string' || !token) throw new Error('Storage signing failed.');
      upload.searchParams.set('token', token);
      return upload.href;
    },
  };
}
