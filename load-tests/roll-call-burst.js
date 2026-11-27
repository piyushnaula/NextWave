// Roll-call burst (M11, replaces the GPS submit burst): at the start of a period every teacher
// saves a roll call at about the same moment. Each save is one transaction with a mark for every
// student of the section (~60 rows), an audit row and the absent notices.
// Target: 200 saves in ~1 minute (a whole lecture block), p95 save < 500 ms, no errors.
//
//   k6 run -e PASSWORD=… -e SAVES=200 load-tests/roll-call-burst.js
//
// setup(): the teachers log in and load the roster of each class they teach. The scenario then
// fires SAVES roll calls, cycling over those classes, ramping to the peak arrival rate.
import http from 'k6/http';
import { check } from 'k6';
import exec from 'k6/execution';
import { Trend } from 'k6/metrics';
import { API, auth, login } from './lib/common.js';

const SAVES = Number(__ENV.SAVES || 200);
const PEAK = Number(__ENV.PEAK_RPS || Math.max(2, Math.ceil(SAVES / 40)));
const ABSENT_PCT = Number(__ENV.ABSENT_PCT || 10);
const TEACHERS = (__ENV.TEACHERS || 'meera.joshi@gehu.ac.in,arjun.rawat@gehu.ac.in').split(',');
const saveMs = new Trend('roll_call_save_ms', true);

export const options = {
  setupTimeout: '5m',
  scenarios: {
    burst: {
      executor: 'ramping-arrival-rate',
      startRate: 1,
      timeUnit: '1s',
      preAllocatedVUs: Math.min(SAVES, 50),
      maxVUs: Math.min(SAVES, 200),
      // The ramps deliver PEAK × 10 (up, 20 s) + PEAK × 5 (down, 10 s); the hold makes up the rest.
      stages: [
        { target: PEAK, duration: '20s' },
        { target: PEAK, duration: `${Math.max(10, Math.ceil(SAVES / PEAK) - 15)}s` },
        { target: 0, duration: '10s' },
      ],
    },
  },
  thresholds: {
    roll_call_save_ms: ['p(95)<500'],
    'checks{check:roll call saved}': ['rate>0.99'],
    'http_req_failed{name:roll-call}': ['rate<0.01'],
  },
};

export function setup() {
  const classes = [];
  for (const email of TEACHERS) {
    const token = login(email);
    if (!token) continue;
    const teaching = http.get(`${API}/attendance/teaching`, auth(token)).json();
    for (const s of teaching.sections || [])
      for (const sub of s.subjects || []) {
        const roster = http.get(
          `${API}/attendance/roll-calls/roster?sectionId=${s.id}&subjectId=${sub.id}`,
          auth(token),
        );
        if (!check(roster, { 'roster loaded': (r) => r.status === 200 })) continue;
        const ids = (roster.json('students') || []).map((x) => x.id);
        if (ids.length) classes.push({ token, sectionId: s.id, subjectId: sub.id, ids });
      }
  }
  console.log(`${classes.length} classes from ${TEACHERS.length} teachers; firing ${SAVES} roll calls…`);
  return { classes };
}

export default function (data) {
  const i = exec.scenario.iterationInTest;
  if (i >= SAVES || !data.classes.length) return;
  const c = data.classes[i % data.classes.length];
  // Everyone Present except a deterministic ~ABSENT_PCT %, as a teacher would tap them.
  const marks = c.ids.map((studentId, k) => ({
    studentId,
    status: (k * 7 + i) % 100 < ABSENT_PCT ? 'ABSENT' : 'PRESENT',
  }));
  const r = http.post(
    `${API}/attendance/roll-calls`,
    JSON.stringify({ sectionId: c.sectionId, subjectId: c.subjectId, marks }),
    { ...auth(c.token), tags: { name: 'roll-call' } },
  );
  saveMs.add(r.timings.duration);
  const ok = check(r, { 'roll call saved': (x) => x.status === 201 });
  if (!ok && i < 3) console.warn(`roll call ${r.status}: ${r.body}`);
}
