import { SearchError } from './client.mjs';

const money = value => Math.round(value * 100) / 100;
const match = name => name.trim().toLowerCase();
const cash = value => Number.isFinite(value) && value >= 0 && value <= 10_000_000;
const text = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 96 && !/[\u0000-\u001f]/.test(value);

function minutes(value) {
  const m = /^(\d{1,3}):([0-5]\d)$/.exec(value);
  return m ? Number(m[1]) * 60 + Number(m[2]) : undefined;
}

// Construct new records from the verified subset of the provider's response.
// Unknown fees, round-trip-only offers and non-USD prices must not look free.
export function normalize(routes) {
  const offers = [];
  let omitted = 0;
  for (const [index, route] of routes.entries()) {
    if (!Array.isArray(route?.fares)) throw new SearchError('Unexpected route format.');
    const flight = minutes(route.times?.flight);
    const stops = route.num_stops;
    const layover = stops === 0 ? 0 : minutes(route.times?.layover);
    const durationMinutes = flight > 0 && layover !== undefined ? flight + layover : undefined;
    for (const fare of route.fares) {
      const p = fare?.payment;
      if (fare?.is_roundtrip_only_miles !== false || !text(fare.program) ||
          !Number.isSafeInteger(fare.miles) || fare.miles <= 0 || fare.miles > 100_000_000 ||
          !Number.isInteger(stops) || stops < 0 || stops > 5 ||
          p?.currency !== 'USD' || !cash(p.taxes) || !cash(p.fees)) {
        omitted++;
        continue;
      }
      offers.push({ label: 'Route ' + (index + 1), program: fare.program.trim(), miles: fare.miles,
        cashUSD: money(p.taxes + p.fees), stops, durationMinutes });
    }
  }
  if (routes.length && !offers.length) {
    throw new SearchError('Routes returned but no supported one-way USD fares could be verified.');
  }
  return { offers, omitted };
}

// Miles and cash are per passenger. Round transfers only after totaling the party.
export function rank(offers, {
  passengers = 1, programs, funding, maxStops, maxCashUSD, maxPoints,
  sortBy = 'points', limit = 10, centsPerPoint,
} = {}) {
  if (sortBy === 'value' && !centsPerPoint) throw new RangeError('Supply centsPerPoint to compare total value.');
  const allowed = programs && new Set(programs.map(match));
  const rows = [];
  for (const offer of offers) {
    if (allowed && !allowed.has(match(offer.program))) continue;
    if (maxStops != null && !(offer.stops <= maxStops)) continue;
    if (sortBy === 'duration' && !offer.durationMinutes) continue;
    const totalCashUSD = money(offer.cashUSD * passengers);
    if (maxCashUSD != null && totalCashUSD > maxCashUSD) continue;
    const milesNeeded = offer.miles * passengers;
    const options = funding ? funding.filter(rule => match(rule.program) === match(offer.program)) : [null];
    for (const rule of options) {
      const increment = rule?.increment ?? 1;
      const pointsNeeded = rule
        ? Math.ceil((milesNeeded * rule.fromPoints) / (rule.toMiles * increment)) * increment
        : milesNeeded;
      if (maxPoints != null && pointsNeeded > maxPoints) continue;
      if (rule?.balance != null && pointsNeeded > rule.balance) continue;
      rows.push({
        ...offer, totalMiles: milesNeeded, totalCashUSD, pointsNeeded,
        pointsCurrency: rule?.bank ?? offer.program,
        ...(centsPerPoint && { estimatedTotalUSD: money(totalCashUSD + pointsNeeded * centsPerPoint / 100) }),
      });
    }
  }
  const key = { points: 'pointsNeeded', cash: 'totalCashUSD', duration: 'durationMinutes', value: 'estimatedTotalUSD' }[sortBy];
  rows.sort((a, b) => a[key] - b[key] || a.pointsNeeded - b.pointsNeeded ||
    a.totalCashUSD - b.totalCashUSD || (a.durationMinutes ?? Infinity) - (b.durationMinutes ?? Infinity));
  return {
    passengers, sortBy, matched: rows.length,
    basis: 'miles and cashUSD are per passenger. pointsNeeded, totalMiles and totalCashUSD cover the whole party.',
    funding: funding ? 'Supplied transfers and balances only. Confirm rates before transferring.' : 'Airline miles only. No bank transfers assumed.',
    ...(centsPerPoint && { centsPerPoint }),
    results: rows.slice(0, limit),
  };
}
