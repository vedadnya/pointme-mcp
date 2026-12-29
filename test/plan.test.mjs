import assert from 'node:assert/strict';
import test from 'node:test';
import { plan } from '../src/plan.mjs';

const trip = { origins: ['SFO'], destinations: ['HND'], date: '2028-03-01' };

test('defaults and airport normalization', () => {
  assert.deepEqual(plan({ ...trip, origins: [' sfo ', 'SFO'], destinations: ['hnd', 'sfo'] }), [
    { origin: 'SFO', destination: 'HND', date: trip.date, passengers: 1, cabin: 'economy' },
  ]);
});

test('each date covers all distinct pairs in input order, starting with the center date', () => {
  const result = plan({
    ...trip, origins: ['SFO', 'OAK'], destinations: ['OAK', 'HND', 'hnd'],
    passengers: 9, cabin: 'business', flexDays: 2,
  });
  const dates = ['2028-03-01', '2028-02-29', '2028-03-02', '2028-02-28', '2028-03-03'];
  assert.deepEqual(result, dates.flatMap(date =>
    [['SFO', 'OAK'], ['SFO', 'HND'], ['OAK', 'HND']].map(([origin, destination]) =>
      ({ origin, destination, date, passengers: 9, cabin: 'business' }))));
});

test('calendar dates cross year and daylight-saving boundaries', () => {
  for (const [date, before, after] of [
    ['2027-01-01', '2026-12-31', '2027-01-02'],
    ['2027-03-14', '2027-03-13', '2027-03-15'],
    ['2027-11-07', '2027-11-06', '2027-11-08'],
  ]) {
    assert.deepEqual(plan({ ...trip, date, flexDays: 1 }).map(s => s.date), [date, before, after]);
  }
});

test('invalid options throw RangeError without reflecting input', () => {
  const invalid = [
    { origins: [] }, { origins: ['ÅBC'] }, { destinations: 'HND' }, { destinations: [null] },
    { destinations: ['sfo'] }, { cabin: 'private-value' }, { cabin: null },
    { flexDays: -1 }, { flexDays: 8 }, { flexDays: 1.5 }, { passengers: '1' },
    { passengers: 0 }, { passengers: 10 }, { date: '2027-02-29' }, { date: '2028-2-29' },
    { date: '2027-13-01' }, { date: '2028-02-29T00:00:00Z' }, { date: '9999-12-31', flexDays: 1 },
  ];
  assert.throws(() => plan(null), RangeError);
  for (const options of invalid) {
    assert.throws(() => plan({ ...trip, ...options }),
      err => err instanceof RangeError && !err.message.includes('private-value'));
  }
});

test('limits the full plan after deduplication and excluding identical airports', () => {
  const options = {
    ...trip, flexDays: 7, cabin: 'premium_economy',
    destinations: ['HND', 'NRT', 'KIX', 'NGO', 'FUK', 'CTS', 'OKA', 'ITM', 'HND', 'SFO'],
  };
  assert.equal(plan(options).length, 120);
  assert.throws(() => plan({ ...options, destinations: [...options.destinations, 'KOJ'] }), /120/);
});
