// Chat load: many students sending in their section chats over Socket.IO.
// Target (05-implementation-plan): 120 messages/s overall, send → ack p95 < 300 ms.
// The per-user chat limit is 30/min, so each VU sends every PACE_S (≥ 2 s); 120 msg/s needs
// about 240+ VUs at a 2 s pace.
//
//   k6 run -e PASSWORD=… -e VUS=60 -e DURATION_S=60 load-tests/chat.js
import http from 'k6/http';
import { check } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import { API, auth, loginAll, students, uuid } from './lib/common.js';
import { withSocket } from './lib/socketio.js';

const VUS = Number(__ENV.VUS || 60);
const DURATION_S = Number(__ENV.DURATION_S || 60);
const PACE_S = Math.max(2, Number(__ENV.PACE_S || 2.5));
const ackMs = new Trend('chat_ack_ms', true);
const sent = new Counter('chat_sent');
const received = new Counter('chat_received');

export const options = {
  setupTimeout: '10m',
  scenarios: {
    chat: {
      executor: 'per-vu-iterations',
      vus: VUS,
      iterations: 1,
      maxDuration: `${DURATION_S + 60}s`,
    },
  },
  thresholds: {
    chat_ack_ms: ['p(95)<300'],
    'checks{check:message stored}': ['rate>0.99'],
  },
};

export function setup() {
  const people = loginAll(students.slice(0, VUS).map((s) => s.email));
  // Each student's section chat.
  return people
    .map((p) => {
      const list = http.get(`${API}/conversations?type=sections`, auth(p.token)).json();
      const conv = Array.isArray(list) ? list.find((c) => c.type === 'SECTION') : null;
      return conv ? { ...p, conversationId: conv.id } : null;
    })
    .filter(Boolean);
}

export default function (people) {
  const me = people[(__VU - 1) % people.length];
  withSocket(
    me.token,
    DURATION_S,
    (io) => {
      io.on('chat:new', () => received.add(1));
      io.socket.setInterval(() => {
        sent.add(1);
        io.emit(
          'chat:send',
          {
            clientMsgId: uuid(),
            conversationId: me.conversationId,
            body: `load test ${Date.now()}`,
          },
          (res, ms) => {
            ackMs.add(ms);
            check(res, { 'message stored': (r) => r && r.ok === true });
          },
        );
      }, PACE_S * 1000);
    },
    { name: 'chat-socket' },
  );
}
