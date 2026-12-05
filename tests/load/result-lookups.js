import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

/**
 * Public result lookup load test.
 *
 *   k6 run tests/load/result-lookups.js
 *   BASE_URL=http://localhost:4003 \
 *   APPLICATION_NUMBER=PSB-2026-DEMO0001 DOB=1999-04-12 \
 *   k6 run tests/load/result-lookups.js
 *
 * The brief targets ~2M lookups/hour (~556 rps). The ramping profile below
 * pushes past that to find the knee rather than merely proving the happy path.
 * Lookups are served from the evaluation service's Redis cache; if scoring is
 * stopped the cache still answers reads, which is the point of the exercise.
 */

const BASE_URL = __ENV.BASE_URL || 'http://127.0.0.1:4003';
const APPLICATION_NUMBER = __ENV.APPLICATION_NUMBER || 'PSB-2026-DEMO0001';
const DOB = __ENV.DOB || '1999-04-12';

const lookupLatency = new Trend('lookup_latency_ms', true);
const lookupFound = new Rate('lookup_found');
const lookupFailed = new Rate('lookup_failed');

export const options = {
  scenarios: {
    ramp_to_target: {
      executor: 'ramping-arrival-rate',
      startRate: 50,
      timeUnit: '1s',
      preAllocatedVUs: 100,
      maxVUs: 800,
      stages: [
        { duration: '30s', target: 200 },
        { duration: '60s', target: 600 },
        { duration: '60s', target: 800 },
        { duration: '30s', target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    lookup_failed: ['rate<0.01'],
    'http_req_duration{expected_response:true}': ['p(95)<250', 'p(99)<500'],
  },
};

export default function () {
  const url =
    `${BASE_URL}/results/lookup?applicationNumber=${encodeURIComponent(APPLICATION_NUMBER)}` +
    `&dob=${encodeURIComponent(DOB)}`;
  const response = http.get(url, { tags: { name: 'result-lookup' } });
  lookupLatency.add(response.timings.duration);

  const ok = check(response, {
    'status is 200 or a uniform 404': (res) => res.status === 200 || res.status === 404,
    'no cache-bypass or 5xx': (res) => res.status < 500,
  });
  lookupFailed.add(!ok);

  if (response.status === 200) {
    const body = response.json();
    lookupFound.add(body && body.result !== null && body.result !== undefined);
    check(body, {
      'result payload does not expose answer sheet keys': (value) =>
        JSON.stringify(value).indexOf('imageKey') === -1,
    });
  } else {
    lookupFound.add(false);
  }

  sleep(0.1 + Math.random() * 0.2);
}
