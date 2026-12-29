import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE = __ENV.API_URL || 'http://127.0.0.1:8080';

export const options = {
  stages: [
    { duration: __ENV.RAMP_UP || '10s', target: Number(__ENV.TARGET_VUS || 150) },
    { duration: __ENV.HOLD || '20s', target: Number(__ENV.TARGET_VUS || 150) },
    { duration: __ENV.RAMP_DOWN || '10s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.005'],
    'http_req_duration{endpoint:health}': ['p(95)<20'],
    'http_req_duration{endpoint:pelotons}': ['p(95)<50'],
    'http_req_duration{endpoint:sync_pull}': ['p(95)<120'],
    'http_req_duration{endpoint:segments}': ['p(95)<60'],
  },
};

export function setup() {
  const email = `k6_shared_${Date.now()}@tb.local`;
  const password = 'K6LoadTestPassword!';
  const reg = http.post(
    `${BASE}/api/v1/auth/register`,
    JSON.stringify({ email, password, displayName: 'K6 Sync Rider' }),
    { headers: { 'Content-Type': 'application/json' } },
  );
  const body = JSON.parse(reg.body);
  return { email, password, accessToken: body?.tokens?.accessToken || '' };
}

export default function (data) {
  const h = http.get(`${BASE}/api/v1/healthz`, { tags: { endpoint: 'health' } });
  check(h, { 'health 200': (r) => r.status === 200 });

  const p = http.get(`${BASE}/api/v1/pelotons`, { tags: { endpoint: 'pelotons' } });
  check(p, {
    'pelotons 200': (r) => r.status === 200,
    '7 tiers present': (r) => JSON.parse(r.body).pelotons.length === 7,
  });

  if (data.accessToken) {
    const authHeaders = {
      headers: {
        Authorization: `Bearer ${data.accessToken}`,
        'Content-Type': 'application/json',
      },
      tags: { endpoint: 'sync_pull' },
    };
    const pull = http.get(`${BASE}/api/v1/sync/pull?sinceMs=0`, authHeaders);
    check(pull, { 'sync pull 200': (r) => r.status === 200 });

    if (__ITER % 5 === 0) {
      const push = http.post(
        `${BASE}/api/v1/sync/push`,
        JSON.stringify({
          savedLocations: [
            {
              id: `k6-loc-${__VU}`,
              name: `Point ${__VU}`,
              region: 'utara',
              lat: -6.85,
              lon: 107.6,
              createdAt: Date.now(),
            },
          ],
        }),
        {
          headers: authHeaders.headers,
          tags: { endpoint: 'sync_push' },
        },
      );
      check(push, {
        'sync push 200': (r) => r.status === 200,
        'confirmed location': (r) => (JSON.parse(r.body).confirmed?.savedLocations?.length || 0) >= 1,
      });
    }
  }

  const s = http.get(`${BASE}/api/v1/segments/seg-ledeng-lembang/leaderboard`, {
    tags: { endpoint: 'segments' },
  });
  check(s, { 'leaderboard 200': (r) => r.status === 200 });

  sleep(0.15);
}
