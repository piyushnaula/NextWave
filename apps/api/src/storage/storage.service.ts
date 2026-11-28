import {
  CopyObjectCommand,
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Global, Injectable, Logger, Module, OnModuleInit } from '@nestjs/common';
import { createReadStream, createWriteStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { AppConfig } from '../config/config.module';

/**
 * S3-compatible object storage. The bucket is private: browsers upload with a presigned PUT
 * (bounded content-type) and read with short-lived presigned GETs that force a download
 * disposition for non-media files, so an uploaded HTML file can never run as a page.
 */
@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  private readonly s3: S3Client;
  /** Signs URLs with the host the browser will use (may differ from the internal endpoint). */
  private readonly publicS3: S3Client;
  readonly bucket: string;

  constructor(private readonly config: AppConfig) {
    const e = config.env;
    const base = {
      region: e.S3_REGION,
      forcePathStyle: e.S3_FORCE_PATH_STYLE,
      credentials: { accessKeyId: e.S3_ACCESS_KEY, secretAccessKey: e.S3_SECRET_KEY },
      // Newer SDKs sign a default CRC32 into presigned PUTs (computed over an empty body), so the
      // browser's real upload fails with BadDigest. Only add checksums when an API requires them.
      requestChecksumCalculation: 'WHEN_REQUIRED' as const,
      responseChecksumValidation: 'WHEN_REQUIRED' as const,
    };
    this.s3 = new S3Client({ ...base, endpoint: e.S3_ENDPOINT });
    this.publicS3 = new S3Client({ ...base, endpoint: e.S3_PUBLIC_ENDPOINT });
    this.bucket = e.S3_BUCKET;
  }

  async onModuleInit() {
    try {
      await this.s3.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch {
      try {
        await this.s3.send(new CreateBucketCommand({ Bucket: this.bucket }));
        this.logger.log(`created bucket ${this.bucket}`);
      } catch (err) {
        // Do not crash the API when storage is down; uploads will fail with a clear error and /health/ready reports it.
        this.logger.warn(`object storage unavailable: ${(err as Error).message}`);
      }
    }
  }

  async presignPut(key: string, contentType: string, expiresInS = 300): Promise<string> {
    return getSignedUrl(this.publicS3, new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: contentType }), {
      expiresIn: expiresInS,
    });
  }

  /**
   * `contentType` is forced onto the response. The presigned PUT cannot bind the uploader's
   * Content-Type (the AWS presigner leaves that header unsigned), so without this the store would
   * serve whatever type the uploader chose, e.g. text/html for a file that passed the PNG check.
   */
  async presignGet(key: string, opts: { fileName?: string; inline?: boolean; expiresInS?: number; contentType?: string } = {}): Promise<string> {
    const disposition = opts.inline
      ? 'inline'
      : `attachment; filename="${(opts.fileName ?? 'file').replace(/[^\w.\- ]/g, '_')}"`;
    return getSignedUrl(
      this.publicS3,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ResponseContentDisposition: disposition,
        ...(opts.contentType ? { ResponseContentType: opts.contentType } : {}),
      }),
      { expiresIn: opts.expiresInS ?? 300 },
    );
  }

  /** Server-side move inside the bucket (copy, then delete the source). */
  async move(fromKey: string, toKey: string) {
    await this.s3.send(new CopyObjectCommand({ Bucket: this.bucket, Key: toKey, CopySource: `${this.bucket}/${fromKey.split('/').map(encodeURIComponent).join('/')}` }));
    await this.delete(fromKey);
  }

  async put(key: string, body: Buffer | string, contentType: string) {
    await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType }));
  }

  async getBuffer(key: string, range?: string): Promise<Buffer> {
    const res = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key, Range: range }));
    const bytes = await res.Body!.transformToByteArray();
    return Buffer.from(bytes);
  }

  async head(key: string): Promise<{ size: number; contentType?: string } | null> {
    try {
      const res = await this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { size: Number(res.ContentLength ?? 0), contentType: res.ContentType };
    } catch {
      return null;
    }
  }

  async delete(key: string) {
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  // ── large files in another bucket (database backups) ──

  async ensureBucket(bucket: string) {
    try {
      await this.s3.send(new HeadBucketCommand({ Bucket: bucket }));
    } catch {
      await this.s3.send(new CreateBucketCommand({ Bucket: bucket }));
    }
  }

  /** Streams a local file up (no full read into memory); returns its size. */
  async putFile(bucket: string, key: string, path: string, contentType: string): Promise<number> {
    const { size } = await stat(path);
    await this.s3.send(
      new PutObjectCommand({ Bucket: bucket, Key: key, Body: createReadStream(path), ContentLength: size, ContentType: contentType }),
    );
    return size;
  }

  async getToFile(bucket: string, key: string, path: string) {
    const res = await this.s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    await pipeline(res.Body as Readable, createWriteStream(path));
  }

  async deleteFrom(bucket: string, key: string) {
    await this.s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  }

  async ping(): Promise<boolean> {
    try {
      await this.s3.send(new HeadBucketCommand({ Bucket: this.bucket }));
      return true;
    } catch {
      return false;
    }
  }
}

@Global()
@Module({ providers: [StorageService], exports: [StorageService] })
export class StorageModule {}
