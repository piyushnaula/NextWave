import { ErpColumn, Policy } from '@nextwave/shared';
import Papa from 'papaparse';

export interface CsvRecord {
  enrollmentId: string | null;
  name: string;
  email: string;
  section: string;
  date: Date;
  subject: string;
  status: 'NOT_MARKED' | 'PRESENT' | 'REVIEW' | 'ABSENT' | 'EXCUSED';
  decidedBy: string;
  reasonCodes: string[];
  joinAt: Date | null;
  leaveAt: Date | null;
  totalMinutes: number | null;
  presenceCheck: string;
  note: string | null;
}

/**
 * ERP status words. REVIEW (and NOT_MARKED, which only exists while open) export as absent:
 * "they stay Review and count as absent until changed" (ReviewAttendance copy).
 */
export function statusWord(status: CsvRecord['status'], words: Policy['erp']['statusWords']): string {
  const full = status === 'PRESENT' ? 'PRESENT' : status === 'EXCUSED' ? 'EXCUSED' : 'ABSENT';
  return words === 'SHORT' ? full[0]! : full;
}

const pad = (n: number) => String(n).padStart(2, '0');
const IST_OFFSET_MS = 330 * 60_000;

/** Campus time (IST) regardless of the server timezone. */
export function formatDate(d: Date, fmt: Policy['erp']['dateFormat']): string {
  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const m = pad(ist.getUTCMonth() + 1);
  const day = pad(ist.getUTCDate());
  return fmt === 'DD/MM/YYYY' ? `${day}/${m}/${y}` : `${y}-${m}-${day}`;
}

function time(d: Date | null): string {
  if (!d) return '';
  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  return `${pad(ist.getUTCHours())}:${pad(ist.getUTCMinutes())}`;
}

/** Stops spreadsheet formula injection: a cell starting with = + - @ is prefixed with a quote. */
export function safeCell(v: string | number): string | number {
  return typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}

/** Build the CSV in the column order the admin configured (Policies › ERP export). */
export function buildErpCsv(records: CsvRecord[], erp: Policy['erp'], forceColumns: ErpColumn[] = []): string {
  const cols = [...erp.columns];
  for (const c of forceColumns) if (!cols.includes(c)) cols.splice(Math.min(4, cols.length), 0, c);
  const value = (r: CsvRecord, c: ErpColumn): string | number => {
    switch (c) {
      case 'enrollment_id':
        return r.enrollmentId ?? '';
      case 'name':
        return r.name;
      case 'email':
        return r.email;
      case 'section':
        return r.section;
      case 'date':
        return formatDate(r.date, erp.dateFormat);
      case 'subject':
        return r.subject;
      case 'status':
        return statusWord(r.status, erp.statusWords);
      case 'decided_by':
        return r.decidedBy;
      case 'reason':
        return r.reasonCodes.join(';');
      case 'join_time':
        return time(r.joinAt);
      case 'leave_time':
        return time(r.leaveAt);
      case 'total_minutes':
        return r.totalMinutes == null ? '' : Math.round(r.totalMinutes);
      case 'presence_check':
        return r.presenceCheck === 'NOT_ASKED' ? '' : r.presenceCheck.toLowerCase();
      case 'note':
        return r.note ?? '';
    }
  };
  return Papa.unparse({ fields: cols, data: records.map((r) => cols.map((c) => safeCell(value(r, c)))) });
}
