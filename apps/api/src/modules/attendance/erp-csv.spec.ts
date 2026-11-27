import { DEFAULT_POLICY } from '@nextwave/shared';
import { buildErpCsv, CsvRecord, formatDate, statusWord } from './erp-csv';

const rec = (over: Partial<CsvRecord> = {}): CsvRecord => ({
  enrollmentId: '230111547',
  name: 'Piyush Naula',
  email: 'piyushnaula.230111547@gehu.ac.in',
  section: 'B.Tech · 2023 · B',
  date: new Date('2026-10-21T03:32:00Z'), // 09:02 IST
  subject: 'DBMS',
  status: 'PRESENT',
  decidedBy: 'SYSTEM',
  reasonCodes: [],
  joinAt: null,
  leaveAt: null,
  totalMinutes: null,
  presenceCheck: 'NOT_ASKED',
  note: null,
  ...over,
});

describe('ERP CSV', () => {
  it('uses the default 12 columns in order', () => {
    const csv = buildErpCsv([rec()], DEFAULT_POLICY.erp);
    expect(csv.split('\r\n')[0]).toBe('enrollment_id,name,email,section,status,decided_by,reason,join_time,leave_time,total_minutes,presence_check,note');
  });

  it('maps statuses to ERP words; REVIEW exports as ABSENT', () => {
    expect(statusWord('PRESENT', 'FULL')).toBe('PRESENT');
    expect(statusWord('REVIEW', 'FULL')).toBe('ABSENT');
    expect(statusWord('EXCUSED', 'SHORT')).toBe('E');
    expect(statusWord('ABSENT', 'SHORT')).toBe('A');
  });

  it('formats dates in campus time', () => {
    expect(formatDate(new Date('2026-10-20T20:00:00Z'), 'YYYY-MM-DD')).toBe('2026-10-21');
    expect(formatDate(new Date('2026-10-21T03:32:00Z'), 'DD/MM/YYYY')).toBe('21/10/2026');
  });

  it('can force date/subject columns for multi-session exports', () => {
    const header = buildErpCsv([rec()], DEFAULT_POLICY.erp, ['date', 'subject']).split('\r\n')[0];
    expect(header).toContain('date');
    expect(header).toContain('subject');
  });

  it('quotes commas and neutralises formula injection', () => {
    const csv = buildErpCsv([rec({ note: '=HYPERLINK("x")', name: 'Naula, Piyush' })], DEFAULT_POLICY.erp);
    expect(csv).toContain('"Naula, Piyush"');
    expect(csv).toContain("'=HYPERLINK");
  });

  it('writes reason codes and teacher notes', () => {
    const csv = buildErpCsv([rec({ status: 'ABSENT', decidedBy: 'TEACHER', reasonCodes: ['SHARED_DEVICE'], note: 'Shared phone confirmed' })], DEFAULT_POLICY.erp);
    expect(csv.split('\r\n')[1]).toBe('230111547,Piyush Naula,piyushnaula.230111547@gehu.ac.in,B.Tech · 2023 · B,ABSENT,TEACHER,SHARED_DEVICE,,,,,Shared phone confirmed');
  });
});
