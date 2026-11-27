import type { Response } from 'express';
import Papa from 'papaparse';
import { safeCell } from '../modules/attendance/erp-csv';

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
