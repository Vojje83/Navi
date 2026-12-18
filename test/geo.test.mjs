import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Path, angleDiff, haversine, decodePolyline } from '../src/js/geo.js';

test('haversine: Stockholm C – Uppsala C är ca 64 km fågelvägen', () => {
  const d = haversine(59.33027, 18.05812, 59.85801, 17.64674);
  assert.ok(d > 62000 && d < 66000, String(d));
});

test('angleDiff tar kortaste vägen runt 0/360', () => {
  assert.equal(angleDiff(350, 10), 20);
  assert.equal(angleDiff(0, 180), 180);
});

test('Path.locate projicerar en punkt på rätt sträcka och avstånd', () => {
  const path = new Path([[59.0, 18.0], [59.01, 18.0], [59.02, 18.0]]); // rakt norrut, ca 2,2 km
  const loc = path.locate(59.01, 18.0003, null); // ca 17 m öster om mittpunkten
  assert.ok(Math.abs(loc.s - path.length / 2) < 5);
  assert.ok(loc.dist > 10 && loc.dist < 25);
});

test('decodePolyline avkodar Googles dokumentationsexempel (precision 5)', () => {
  const pts = decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 5);
  assert.equal(pts.length, 3);
  assert.ok(Math.abs(pts[0][0] - 38.5) < 1e-6 && Math.abs(pts[0][1] + 120.2) < 1e-6);
  assert.ok(Math.abs(pts[2][0] - 43.252) < 1e-6 && Math.abs(pts[2][1] + 126.453) < 1e-6);
});
