import { parseUniversityEmail } from './email';

describe('parseUniversityEmail', () => {
  it('reads the enrollment ID from a student address', () => {
    expect(parseUniversityEmail(' PiyushNaula.230111547@GEHU.ac.in ')).toEqual({
      email: 'piyushnaula.230111547@gehu.ac.in',
      kind: 'STUDENT',
      enrollmentId: '230111547',
      domainOk: true,
    });
  });

  it('classifies staff addresses without an ID', () => {
    const r = parseUniversityEmail('meera.joshi@gehu.ac.in');
    expect(r.kind).toBe('STAFF');
    expect(r.enrollmentId).toBeNull();
  });

  it('rejects other domains, including look-alikes', () => {
    expect(parseUniversityEmail('rahul.negi1999@gmail.com').domainOk).toBe(false);
    expect(parseUniversityEmail('x.123456@gehu.ac.in.evil.com').domainOk).toBe(false);
    expect(parseUniversityEmail('a@b@gehu.ac.in').domainOk).toBe(false);
  });

  it('marks right-domain but unknown format as INVALID', () => {
    const r = parseUniversityEmail('name2.x@gehu.ac.in');
    expect(r).toMatchObject({ kind: 'INVALID', domainOk: true });
  });

  it('honours a custom pattern from policy', () => {
    const r = parseUniversityEmail('neha-bhatt.230111523@gehu.ac.in', {
      studentPattern: '^([a-z-]+)\\.(\\d{6,12})@gehu\\.ac\\.in$',
    });
    expect(r.enrollmentId).toBe('230111523');
  });
});
