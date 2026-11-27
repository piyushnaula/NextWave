// Minimal Socket.IO v4 client over k6 WebSocket (engine.io protocol 4), enough for emit-with-ack.
//   0{...}         server open           → we send 40{auth}   (connect to "/" with the token)
//   40{sid}        connected             44{...} = refused
//   2 / 3          ping / pong
//   42N[ev,data]   emit with ack id N    43N[res] = ack
//   42[ev,data]    server event
import ws from 'k6/ws';
import { WS } from './common.js';

/**
 * Opens a socket and calls `onReady(io)` once authenticated. `io.emit(ev, data)` returns a
 * promise-like via callback: io.emit(ev, data, (res, ms) => …). `io.on(ev, fn)` for events.
 * Runs until `seconds` elapse, then closes.
 */
export function withSocket(token, seconds, onReady, tags = {}) {
  const url = `${WS}/socket.io/?EIO=4&transport=websocket`;
  return ws.connect(url, { tags }, (socket) => {
    let nextId = 0;
    const pending = {};
    const handlers = {};
    const io = {
      emit(ev, data, cb) {
        const id = nextId++;
        pending[id] = { cb, at: Date.now() };
        socket.send(`42${id}${JSON.stringify([ev, data])}`);
      },
      on(ev, fn) {
        handlers[ev] = fn;
      },
      socket,
    };
    socket.on('message', (m) => {
      if (m === '2') return socket.send('3');
      if (m.startsWith('0')) return socket.send(`40${JSON.stringify({ token })}`);
      if (m.startsWith('40')) return onReady(io);
      if (m.startsWith('44')) {
        console.error(`socket refused: ${m}`);
        return socket.close();
      }
      if (m.startsWith('43')) {
        const match = /^43(\d+)(.*)$/.exec(m);
        const p = match && pending[match[1]];
        if (p) {
          delete pending[match[1]];
          if (p.cb) p.cb(JSON.parse(match[2])[0], Date.now() - p.at);
        }
        return;
      }
      if (m.startsWith('42')) {
        const [ev, data] = JSON.parse(m.slice(2));
        if (handlers[ev]) handlers[ev](data);
      }
    });
    socket.setTimeout(() => socket.close(), seconds * 1000);
  });
}
