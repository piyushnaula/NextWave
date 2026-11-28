import { ErrorCode } from '@nextwave/shared';
import type { Response } from 'express';
import Papa from 'papaparse';
import { safeCell } from '../modules/attendance/erp-csv';
import { AppError } from './errors/app-error';

export interface CsvFile {
  filename: string;
  csv: string;
}

/** CSV with formula-injection-safe cells (`=`, `+`, `-`, `@` prefixed with a quote). */
export function toCsv(fields: string[], rows: (string | number | null | undefined)[][]): string {
  return Papa.unparse({ fields, data: rows.map((r) => r.map((v) => safeCell(v ?? ''))) });
}

/** Sends a CSV download; the BOM lets Excel open UTF-8 names ("·", "—") correctly. */
export function sendCsv(res: Response, file: CsvFile) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${file.filename.replace(/[^\w.-]+/g, '_')}"`,
  );
  res.send(`﻿${file.csv}`);
}

/**
 * Decodes a `{ at, id }` keyset cursor sent by the client. A malformed one is a 400, not a 500,
 * and only plain values are accepted (never an object that Prisma would read as an operator).
 */
export function decodeKeysetCursor(raw: string): { at: Date; id: string } {
  try {
    const v = JSON.parse(Buffer.from(raw, 'base64url').toString()) as { at?: unknown; id?: unknown };
    const at = typeof v.at === 'string' ? new Date(v.at) : null;
    if (at && !Number.isNaN(at.getTime()) && typeof v.id === 'string' && /^[0-9a-f-]{36}$/i.test(v.id)) return { at, id: v.id };
  } catch {
    // fall through
  }
  throw AppError.badRequest(ErrorCode.VALIDATION, 'This page link is not valid. Start the list again.');
}

