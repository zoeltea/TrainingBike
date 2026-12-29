import ws from 'k6/ws';
import http from 'k6/http';
import { check } from 'k6';

const BASE = __ENV.API_URL || 'http://127.0.0.1:8080';
const WS_BASE = __ENV.WS_URL || 'ws://127.0.0.1:8080/ws/ride';
const TIERS = ['pacer-10', 'pacer-15', 'pacer-20', 'pacer-25', 'pacer-30', 'pacer-35', 'pacer-40'];

export const options = {
  vus: Number(__ENV.VUS || 100),
  duration: __ENV.DURATION || '20s',
  thresholds: {
    ws_connecting: ['p(95)<200'],
  },
};

export function setup() {
  const res = http.post(
    `${BASE}/api/v1/auth/register`,
    JSON.stringify({
      email: `k6_${Date.now()}@tb.local`,
      password: 'PasswordK6Testing!',
      displayName: 'K6Rider',
    }),
    { headers: { 'Content-Type': 'application/json' } },
  );
  // Register per-VU inside default for unique UIDs when needed
  return { ok: res.status === 201 };
}

export default function () {
  const email = `k6_vu_${__VU}_${Date.now()}@tb.local`;
  const reg = http.post(
    `${BASE}/api/v1/auth/register`,
    JSON.stringify({ email, password: 'PasswordK6Testing!', displayName: `Rider${__VU}` }),
    { headers: { 'Content-Type': 'application/json' } },
  );
  if (reg.status !== 201) return;
  const token = JSON.parse(reg.body).tokens.accessToken;
  const tier = TIERS[__VU % TIERS.length];
  const room = `peloton:${tier}`;
  const url = `${WS_BASE}?token=${token}&room=${room}`;

  const res = ws.connect(url, {}, function (socket) {
    let sawWelcome = false;
    let sawBatch = false;

    socket.on('open', () => {
      socket.send(
        JSON.stringify({
          t: 'join',
          room,
          name: `Rider${__VU}`,
          jersey: '#f05423',
          bike: '#111317',
          weightKg: 70,
          src: 'virtual_simulator',
        }),
      );
      socket.setInterval(() => {
        socket.send(
          JSON.stringify({
            t: 'tel',
            d: 1200 + Math.random() * 20,
            v: 33.5,
            w: 185,
            wkg: 2.64,
            rpm: 88,
            g: 0.4,
            lane: 1.0,
            draft: 0.36,
            ts: Date.now(),
          }),
        );
      }, 1000);
      socket.setTimeout(() => socket.close(), 5000);
    });

    socket.on('message', (msg) => {
      const env = JSON.parse(msg);
      if (env.t === 'welcome') sawWelcome = true;
      if (env.t === 'batch' && env.bots && env.bots.length === 8) sawBatch = true;
    });

    socket.on('close', () => {
      check({ sawWelcome, sawBatch }, {
        'got welcome': (v) => v.sawWelcome,
        'got 8 peloton bots': (v) => v.sawBatch,
      });
    });
  });

  check(res, { 'ws status 101': (r) => r && r.status === 101 });
}
