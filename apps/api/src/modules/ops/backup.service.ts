import { Injectable, Logger } from '@nestjs/common';
import { BackupRunDto, ErrorCode } from '@nextwave/shared';
import { BackupRun } from '@prisma/client';
import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuditService } from '../../audit/audit.service';
import { AppError } from '../../common/errors/app-error';
import { AppConfig } from '../../config/config.module';
import { PrismaService } from '../../database/prisma.service';
import { StorageService } from '../../storage/storage.service';

/** Dumps kept in the backup bucket; older ones are deleted after each successful backup. */
export const BACKUPS_KEPT = 14;
/** Amber on Admin › System when the last passing restore test is older than this. */
export const RESTORE_STALE_DAYS = 30;
/** A run still "running" after this long is treated as crashed (the next run may start). */
const RUN_TIMEOUT_MS = 2 * 3_600_000;
const STDERR_MAX = 2000;

type PgTool = 'pg_dump' | 'pg_restore' | 'psql';

export function toBackupDto(r: BackupRun): BackupRunDto {
  return {
    id: r.id,
    kind: r.kind,
    status: r.status as BackupRunDto['status'],
    sizeBytes: r.sizeBytes === null ? null : Number(r.sizeBytes),
    startedAt: r.startedAt.toISOString(),
    finishedAt: r.finishedAt?.toISOString() ?? null,
    note: r.note,
  };
}

/**
 * Nightly logical backups (pg_dump custom format) to the backup bucket, and restore tests that
 * load the newest dump into a scratch database and check it is usable. Runs in the worker; the
 * PostgreSQL client tools come from the worker image (or, in development, from the compose
 * Postgres container via PG_TOOLS_DOCKER). Commands are spawned with argument arrays (no shell)
 * and the password travels only in the PGPASSWORD environment variable.
 */
@Injectable()
export class BackupService {
  private readonly logger = new Logger(BackupService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly config: AppConfig,
    private readonly audit: AuditService,
  ) {}

  private db() {
    const u = new URL(this.config.env.DATABASE_URL);
    return {
      user: decodeURIComponent(u.username),
      password: decodeURIComponent(u.password),
      host: u.hostname,
      port: u.port || '5432',
      database: u.pathname.replace(/^\//, ''),
    };
  }

  /** Runs a PostgreSQL client tool; stdin/stdout can be files. Resolves with stdout when it is not redirected. */
  private run(
    tool: PgTool,
    args: string[],
    io: { stdinFile?: string; stdoutFile?: string } = {},
  ): Promise<string> {
    const d = this.db();
    const container = this.config.env.PG_TOOLS_DOCKER;
    // Inside the container Postgres listens on its own localhost:5432, whatever the host mapping is.
    const conn = container
      ? ['-h', '127.0.0.1', '-p', '5432', '-U', d.user]
      : ['-h', d.host, '-p', d.port, '-U', d.user];
    const [cmd, argv] = container
      ? ['docker', ['exec', '-i', '-e', 'PGPASSWORD', container, tool, ...conn, ...args]]
      : [tool, [...conn, ...args]];
    return new Promise((resolve, reject) => {
      const child = spawn(cmd, argv, {
        env: { ...process.env, PGPASSWORD: d.password },
        stdio: [io.stdinFile ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      });
      let out = '';
      let err = '';
      if (io.stdinFile) {
        // If the tool exits early (bad dump, wrong database) the write fails with EPIPE. That must
        // fail this job with the tool's own message (below), not crash the whole worker.
        const input = createReadStream(io.stdinFile);
        child.stdin!.on('error', () => input.destroy());
        input.on('error', (e) => reject(new Error(`could not read ${io.stdinFile}: ${e.message}`)));
        input.pipe(child.stdin!);
      }
      // The dump file must be fully flushed before it is uploaded, not just the process exited.
      const written = io.stdoutFile
        ? new Promise<void>((ok, fail) =>
            child
              .stdout!.pipe(createWriteStream(io.stdoutFile!))
              .on('finish', ok)
              .on('error', fail),
          )
        : Promise.resolve();
      if (!io.stdoutFile)
        child.stdout!.on('data', (b: Buffer) => (out = (out + b.toString()).slice(-STDERR_MAX)));
      child.stderr!.on('data', (b: Buffer) => (err = (err + b.toString()).slice(-STDERR_MAX)));
      child.on('error', (e) =>
        reject(
          new Error(
            `${tool} could not start (${e.message}). Install the PostgreSQL client in the worker image.`,
          ),
        ),
      );
      child.on('close', (code) => {
        if (code !== 0)
          return reject(
            new Error(`${tool} exited with ${code}: ${err.trim().split('\n').slice(-3).join(' ')}`),
          );
        written.then(() => resolve(out), reject);
      });
    });
  }

  private async startRun(kind: BackupRun['kind']): Promise<BackupRun> {
    const running = await this.prisma.backupRun.findFirst({
      where: { kind, status: 'running', startedAt: { gt: new Date(Date.now() - RUN_TIMEOUT_MS) } },
    });
    if (running)
      throw AppError.conflict(
        ErrorCode.CONFLICT,
        kind === 'BACKUP' ? 'A backup is already running.' : 'A restore test is already running.',
      );
    await this.prisma.backupRun.updateMany({
      where: { kind, status: 'running' },
      data: {
        status: 'failed',
        note: 'Stopped without finishing (worker restart?).',
        finishedAt: new Date(),
      },
    });
    return this.prisma.backupRun.create({
      data: { kind, status: 'running', startedAt: new Date() },
    });
  }

  private async fail(run: BackupRun, e: unknown) {
    const note = (e as Error).message.slice(0, 300);
    this.logger.error(`${run.kind} failed: ${note}`);
    await this.prisma.backupRun.update({
      where: { id: run.id },
      data: { status: 'failed', note, finishedAt: new Date() },
    });
  }

  async backup(actorId: string | null = null): Promise<BackupRunDto> {
    const run = await this.startRun('BACKUP');
    const stamp = run.startedAt
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d+Z$/, 'Z');
    const key = `db/${stamp.slice(0, 4)}/${stamp.slice(4, 6)}/nextwave-${stamp}.dump`;
    const file = join(tmpdir(), `nextwave-${run.id}.dump`);
    const bucket = this.config.env.BACKUP_S3_BUCKET;
    try {
      // Custom format: compressed, and pg_restore can restore selectively.
      await this.run(
        'pg_dump',
        ['-d', this.db().database, '-Fc', '--no-owner', '--no-privileges'],
        { stdoutFile: file },
      );
      await this.storage.ensureBucket(bucket);
      const size = await this.storage.putFile(bucket, key, file, 'application/octet-stream');
      if (size < 1024) throw new Error(`dump is only ${size} bytes`);
      const done = await this.prisma.backupRun.update({
        where: { id: run.id },
        data: {
          status: 'ok',
          sizeBytes: BigInt(size),
          location: `s3://${bucket}/${key}`,
          finishedAt: new Date(),
        },
      });
      await this.audit.log({
        actorId,
        action: 'backup.run',
        entityType: 'backup',
        entityId: run.id,
        summary: `database backup ${Math.round(size / 1048576)} MB`,
      });
      await this.prune(bucket);
      return toBackupDto(done);
    } catch (e) {
      await this.fail(run, e);
      throw e;
    } finally {
      await unlink(file).catch(() => undefined);
    }
  }

  /** Keeps the newest BACKUPS_KEPT dumps; older objects are deleted and their rows marked pruned. */
  private async prune(bucket: string) {
    const old = await this.prisma.backupRun.findMany({
      where: { kind: 'BACKUP', status: 'ok' },
      orderBy: { startedAt: 'desc' },
      skip: BACKUPS_KEPT,
    });
    for (const r of old) {
      const key = r.location?.replace(`s3://${bucket}/`, '');
      if (key && key !== r.location)
        await this.storage
          .deleteFrom(bucket, key)
          .catch((e: Error) => this.logger.warn(`prune ${key}: ${e.message}`));
      await this.prisma.backupRun.update({ where: { id: r.id }, data: { status: 'pruned' } });
    }
  }

  /**
   * Restores the newest dump into a scratch database and checks the core tables came back.
   * The scratch database is always dropped afterwards; the live database is never touched.
   */
  async restoreTest(actorId: string | null = null): Promise<BackupRunDto> {
    // Named after the live database so a dev and a test database never share a scratch copy.
    const scratch = `${this.db().database}_restore_check`.replace(/\W/g, '_');
    const latest = await this.prisma.backupRun.findFirst({
      where: { kind: 'BACKUP', status: 'ok' },
      orderBy: { startedAt: 'desc' },
    });
    const run = await this.startRun('RESTORE_TEST');
    const file = join(tmpdir(), `nextwave-restore-${run.id}.dump`);
    const bucket = this.config.env.BACKUP_S3_BUCKET;
    try {
      if (!latest?.location) throw new Error('There is no backup to test yet.');
      await this.storage.getToFile(bucket, latest.location.replace(`s3://${bucket}/`, ''), file);
      await this.prisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${scratch}"`);
      await this.prisma.$executeRawUnsafe(`CREATE DATABASE "${scratch}"`);
      await this.run(
        'pg_restore',
        ['-d', scratch, '--no-owner', '--no-privileges', '--exit-on-error'],
        { stdinFile: file },
      );
      const out = await this.run('psql', [
        '-d',
        scratch,
        '-tA',
        '-F',
        ',',
        '-c',
        'SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM attendance_records), (SELECT count(*) FROM messages), (SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL)',
      ]);
      const [users, records, messages, migrations] = out.trim().split(',').map(Number);
      if (!users || !migrations)
        throw new Error(`restored database looks empty (users ${users}, migrations ${migrations})`);
      const backupDay = latest.startedAt.toISOString().slice(0, 10);
      const done = await this.prisma.backupRun.update({
        where: { id: run.id },
        data: {
          status: 'ok',
          sizeBytes: latest.sizeBytes,
          location: latest.location,
          finishedAt: new Date(),
          note: `backup of ${backupDay}: ${users} users, ${records} attendance records, ${messages} messages, ${migrations} migrations`,
        },
      });
      await this.audit.log({
        actorId,
        action: 'backup.restore_test',
        entityType: 'backup',
        entityId: run.id,
        summary: `restore test passed (backup of ${backupDay})`,
      });
      return toBackupDto(done);
    } catch (e) {
      await this.fail(run, e);
      await this.audit.log({
        actorId,
        action: 'backup.restore_test',
        entityType: 'backup',
        entityId: run.id,
        summary: 'restore test failed',
        note: (e as Error).message.slice(0, 300),
      });
      throw e;
    } finally {
      await unlink(file).catch(() => undefined);
      await this.prisma
        .$executeRawUnsafe(`DROP DATABASE IF EXISTS "${scratch}"`)
        .catch(() => undefined);
    }
  }
}
