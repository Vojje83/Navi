import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NmeaParser, checksumOk, toDegrees } from '../src/js/nmea.js';

// Bygger en NMEA-rad med korrekt checksumma.
const sentence = (body) => {
  let c = 0;
  for (const ch of body) c ^= ch.charCodeAt(0);
  return `$${body}*${c.toString(16).toUpperCase().padStart(2, '0')}`;
};

test('checksumma godkänns och fel avvisas', () => {
  const ok = sentence('GPGGA,123519,5920.000,N,01804.000,E,1,08,0.9,10.0,M,,,,');
  assert.equal(checksumOk(ok), true);
  assert.equal(checksumOk(ok.replace(',08,', ',09,')), false);
  assert.equal(checksumOk('$GPGGA,utan,checksumma'), false);
});

test('grader och minuter blir decimalgrader', () => {
  assert.ok(Math.abs(toDegrees('5920.000', 'N') - 59.333333) < 1e-5);
  assert.ok(Math.abs(toDegrees('01804.000', 'E') - 18.066667) < 1e-5);
  assert.ok(toDegrees('3345.5', 'S') < 0);
});

test('RMC ger position, fart (knop -> m/s) och kurs; GGA ger satelliter och noggrannhet', () => {
  const p = new NmeaParser();
  assert.equal(p.feed(sentence('GPGGA,123519,5920.000,N,01804.000,E,1,08,0.9,10.0,M,,,,')), null);
  const fix = p.feed(sentence('GPRMC,123519,A,5920.000,N,01804.000,E,022.4,084.4,230394,003.1,W'));
  assert.equal(fix.type, 'fix');
  assert.ok(Math.abs(fix.lat - 59.333333) < 1e-5);
  assert.ok(Math.abs(fix.lon - 18.066667) < 1e-5);
  assert.ok(Math.abs(fix.speed - 22.4 * 0.514444) < 1e-6);
  assert.equal(fix.course, 84.4);
  assert.equal(fix.sats, 8);
  assert.ok(Math.abs(fix.accuracy - 4.5) < 1e-9);
});

test('RMC med status V ger "nofix"; GNSS-prefix och tom kurs hanteras', () => {
  const p = new NmeaParser();
  assert.equal(p.feed(sentence('GNRMC,123519,V,,,,,,,230394,,')).type, 'nofix');
  const fix = p.feed(sentence('GNRMC,123519,A,5920.000,N,01804.000,E,000.0,,230394,,'));
  assert.equal(fix.type, 'fix');
  assert.equal(fix.course, null);
  assert.equal(fix.speed, 0);
});
