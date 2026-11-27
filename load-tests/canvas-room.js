// Canvas room: one live meeting, a class drawing at once (target 60 people), update → ack
// p95 < 150 ms (02-architecture NFR). Each student draws its own rectangles; the server checks
// ownership, sequences and broadcasts every change to the room.
//
//   k6 run -e PASSWORD=… -e VUS=60 -e DURATION_S=60 load-tests/canvas-room.js
//
// setup(): the teacher starts a section meeting; students of that section get a join token
// (adds them to the meeting); each VU joins the board over Socket.IO and draws.
import http from 'k6/http';
import { check } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import { API, auth, login, loginAll, students, uuid } from './lib/common.js';
import { withSocket } from './lib/socketio.js';

const VUS = Number(__ENV.VUS || 60);
const DURATION_S = Number(__ENV.DURATION_S || 60);
const PACE_MS = Number(__ENV.PACE_MS || 1000);
const TEACHER = __ENV.TEACHER || 'meera.joshi@gehu.ac.in';
const ackMs = new Trend('canvas_ack_ms', true);
const broadcasts = new Counter('canvas_broadcasts_received');

export const options = {
  setupTimeout: '10m',
  scenarios: {
    draw: {
      executor: 'per-vu-iterations',
      vus: VUS,
      iterations: 1,
      maxDuration: `${DURATION_S + 60}s`,
    },
  },
  thresholds: {
    canvas_ack_ms: ['p(95)<150'],
    'checks{check:update accepted}': ['rate>0.99'],
  },
};

export function setup() {
  const t = login(TEACHER);
  const teaching = http.get(`${API}/attendance/teaching`, auth(t)).json();
  // The teacher's section with the most students in the file.
  const counts = {};
  for (const s of students) counts[s.sectionId] = (counts[s.sectionId] || 0) + 1;
  const section = (teaching.sections || []).sort(
    (a, b) => (counts[b.id] || 0) - (counts[a.id] || 0),
  )[0];
  const m = http.post(
    `${API}/meetings`,
    JSON.stringify({
      title: 'Load test · canvas',
      access: 'SECTION',
      unitId: section.id,
      subjectId: section.subjects?.[0]?.id,
    }),
    auth(t),
  );
  check(m, { 'meeting created': (r) => r.status === 201 });
  const meetingId = m.json('id');
  http.post(`${API}/meetings/${meetingId}/join-token`, null, auth(t)); // host start → LIVE
  const people = loginAll(
    students
      .filter((s) => s.sectionId === section.id)
      .slice(0, VUS)
      .map((s) => s.email),
  );
  for (const p of people) http.post(`${API}/meetings/${meetingId}/join-token`, null, auth(p.token));
  return { meetingId, people, teacherToken: t };
}

export default function (data) {
  const me = data.people[(__VU - 1) % data.people.length];
  let version = 0;
  const id = `k6-${__VU}-${uuid().slice(0, 8)}`;
  withSocket(
    me.token,
    DURATION_S,
    (io) => {
      io.on('canvas:update', () => broadcasts.add(1));
      io.emit('canvas:join', { meetingId: data.meetingId }, (res) => {
        if (!check(res, { 'board joined': (r) => r && r.ok === true })) return;
        io.socket.setInterval(() => {
          version++;
          const el = {
            id,
            type: 'rectangle',
            version,
            versionNonce: Math.floor(Math.random() * 1e9),
            isDeleted: false,
            x: (__VU % 20) * 60 + version,
            y: Math.floor(__VU / 20) * 60,
            width: 50,
            height: 40,
            customData: { authorId: me.userId },
          };
          io.emit('canvas:update', { meetingId: data.meetingId, elements: [el] }, (r, ms) => {
            ackMs.add(ms);
            const ok = check(r, {
              'update accepted': (x) => x && x.ok === true && x.data.accepted.length === 1,
            });
            if (!ok && version <= 1 && __VU <= 2)
              console.warn(`update not accepted: ${JSON.stringify(r).slice(0, 300)}`);
          });
        }, PACE_MS);
      });
    },
    { name: 'canvas-socket' },
  );
}

export function teardown(data) {
  http.post(`${API}/meetings/${data.meetingId}/end`, null, auth(data.teacherToken));
}
