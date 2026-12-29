import assert from 'node:assert/strict';
import test from 'node:test';
import { normalize, rank } from '../src/awards.mjs';

const best = { label: 'A', program: 'Sky Club', miles: 42500, cashUSD: 313.30, stops: 1, durationMinutes: 1355 };
const cheap = { label: 'B', program: 'Wings', miles: 44000, cashUSD: 13, stops: 1, durationMinutes: 1295 };
const fare = { miles: 42500, program: 'Sky Club', payment: { currency: 'USD', taxes: 301.1, fees: 12.2 },
  is_roundtrip_only_miles: false, unknown: 'not for the model' };
const route = { num_stops: 1, times: { flight: '19:50', layover: '2:45' }, fares: [fare] };

test('uses one-way USD only and adds flight, layover and fees without leaking provider fields', () => {
  const fares = [fare, { ...fare, payment: { ...fare.payment, currency: 'CAD' } },
    { ...fare, payment: { currency: 'USD', taxes: 1 } }, { ...fare, is_roundtrip_only_miles: true },
    { ...fare, miles: 0 }, { ...fare, payment: { ...fare.payment, fees: -10 } }, null];
  assert.deepEqual(normalize([{ ...route, fares }]), { offers: [{ ...best, label: 'Route 1' }], omitted: 6 });
  assert.throws(() => normalize([{ ...route, fares: [{}] }]), /no supported/);
  assert.deepEqual(normalize([]), { offers: [], omitted: 0 });
});

test('point price, cash charges and user valuation lead to different rankings', () => {
  const rows = [best, cheap];
  assert.equal(rank(rows).results[0].label, 'A');
  for (const sortBy of ['cash', 'value', 'duration']) {
    assert.equal(rank(rows, { sortBy, centsPerPoint: 1.5 }).results[0].label, 'B');
  }
  assert.throws(() => rank(rows, { sortBy: 'value' }), /centsPerPoint/);
  assert.equal(rank(rows, { maxStops: 0 }).matched, 0);
  assert.equal(rank(rows, { passengers: 2, maxCashUSD: 25 }).matched, 0);
  assert.equal(rank(rows, { programs: ['wings'], passengers: 2, maxCashUSD: 26 }).matched, 1);
  assert.equal(rank(rows, { maxPoints: 42500 }).matched, 1);
  assert.equal(rank([{ ...cheap, stops: undefined }], { maxStops: 1 }).matched, 0);
});

test('rounds total transfers to whole increments and checks bank balance', () => {
  const rule = { bank: 'Example', program: 'Wings', fromPoints: 1000, toMiles: 1250, increment: 1000 };
  const options = { passengers: 2, funding: [rule], centsPerPoint: 1.5 };
  const [row] = rank([cheap, best], options).results;
  assert.equal(row.totalMiles, 88000);
  assert.equal(row.totalCashUSD, 26);
  assert.equal(row.pointsNeeded, 71000);
  assert.equal(row.estimatedTotalUSD, 1091);
  assert.equal(rank([cheap, best], { ...options, funding: [{ ...rule, balance: 70999 }] }).matched, 0);
});
