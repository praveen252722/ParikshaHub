import { randomUUID } from 'node:crypto';
import { Client } from 'minio';
import { AppError } from '@parikshahub/service-kit';
import { env } from './env.js';

let publicClient: Client | null = null;
let internalClient: Client | null = null;
const MAX_PHOTO_BYTES = 2 * 1024 * 1024;

function internalMinio(): Client {
  if (internalClient === null) {
    internalClient = new Client({
      endPoint: env.MINIO_ENDPOINT,
      port: env.MINIO_PORT,
      useSSL: false,
      accessKey: env.MINIO_ACCESS_KEY,
      secretKey: env.MINIO_SECRET_KEY,
    });
  }
  return internalClient;
}

/** Presigned URLs are signed for the public host/port so a browser on the host
 * can reach MinIO. Signing against the compose-internal name would produce a
 * URL the browser cannot resolve. */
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

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export interface PresignedUpload {
  key: string;
  uploadUrl: string;
  expiresInSeconds: number;
}

export async function presignPhotoUpload(
  candidateId: string,
  contentType: string,
): Promise<PresignedUpload> {
  const extension = EXTENSIONS[contentType];
  if (extension === undefined) {
    throw new Error(`Unsupported photo content type: ${contentType}`);
  }
  const key = `photos/${candidateId}/${randomUUID()}.${extension}`;
  const expiresInSeconds = 900;
  const uploadUrl = await publicMinio().presignedPutObject(
    env.MINIO_BUCKET,
    key,
    expiresInSeconds,
  );
  return { key, uploadUrl, expiresInSeconds };
}

function assertPhotoOwnership(candidateId: string, key: string): void {
  if (!key.startsWith(`photos/${candidateId}/`)) {
    throw new AppError(400, 'INVALID_PHOTO_KEY', 'Photo does not belong to this candidate');
  }
}

/**
 * A presigned PUT cannot enforce a size limit by itself, so the association
 * endpoint validates the stored object before the application references it.
 */
export async function validatePhotoObject(candidateId: string, key: string): Promise<void> {
  assertPhotoOwnership(candidateId, key);
  try {
    const stat = await internalMinio().statObject(env.MINIO_BUCKET, key);
    if (stat.size > MAX_PHOTO_BYTES) {
      throw new AppError(
        400,
        'PHOTO_TOO_LARGE',
        'Photograph must be 2 MB or smaller. Upload a smaller image.',
      );
    }
    const contentType = stat.metaData?.['content-type'] ?? stat.metaData?.['Content-Type'];
    if (contentType !== undefined && EXTENSIONS[contentType] === undefined) {
      throw new AppError(
        400,
        'INVALID_PHOTO_TYPE',
        'Photograph must be a JPEG, PNG or WebP image.',
      );
    }
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw new AppError(
      400,
      'PHOTO_NOT_FOUND',
      'The photograph could not be found in storage. Upload it again before saving.',
    );
  }
}

export async function presignPhotoDownload(
  candidateId: string,
  key: string,
): Promise<{ key: string; url: string; expiresInSeconds: number }> {
  assertPhotoOwnership(candidateId, key);
  const expiresInSeconds = 900;
  const url = await publicMinio().presignedGetObject(
    env.MINIO_BUCKET,
    key,
    expiresInSeconds,
  );
  return { key, url, expiresInSeconds };
}
