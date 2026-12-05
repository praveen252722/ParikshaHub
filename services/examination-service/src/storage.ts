import { Client } from 'minio';
import { env } from './env.js';

let client: Client | null = null;
let publicClient: Client | null = null;

function minio(): Client {
  if (client === null) {
    client = new Client({
      endPoint: env.MINIO_ENDPOINT,
      port: env.MINIO_PORT,
      useSSL: false,
      accessKey: env.MINIO_ACCESS_KEY,
      secretKey: env.MINIO_SECRET_KEY,
    });
  }
  return client;
}

/** Presigned URLs must name a host the browser can resolve (see compose). */
function publicMinio(): Client {
  if (publicClient === null) {
    publicClient = new Client({
      endPoint: env.MINIO_PUBLIC_ENDPOINT,
      port: env.MINIO_PUBLIC_PORT,
      useSSL: false,
      accessKey: env.MINIO_ACCESS_KEY,
      secretKey: env.MINIO_SECRET_KEY,
    });
  }
  return publicClient;
}

export async function putObject(
  key: string,
  body: Buffer,
  contentType: string,
): Promise<void> {
  await minio().putObject(env.MINIO_BUCKET, key, body, body.length, {
    'Content-Type': contentType,
  });
}

export async function getObjectBuffer(key: string): Promise<Buffer | null> {
  try {
    const stream = await minio().getObject(env.MINIO_BUCKET, key);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string));
    }
    return Buffer.concat(chunks);
  } catch {
    return null;
  }
}

export async function presignedDownload(key: string): Promise<string> {
  return publicMinio().presignedGetObject(env.MINIO_BUCKET, key, 600);
}
