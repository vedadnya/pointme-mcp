const DAY = 86_400_000;
const MAX_SEARCHES = 120;
const CABINS = ['economy', 'premium_economy', 'business', 'first'];

function airports(codes) {
  if (!Array.isArray(codes) || codes.length === 0) {
    throw new RangeError('Provide at least one origin and one destination.');
  }
  const unique = new Set();
  for (const code of codes) {
    if (typeof code !== 'string' || !/^[A-Za-z]{3}$/.test(code.trim())) {
      throw new RangeError('Use three-letter IATA airport codes.');
    }
    unique.add(code.trim().toUpperCase());
  }
  return unique;
}

/** Plan a one-way search locally, nearest dates first. No requests are sent. */
export function plan(input) {
  const { origins, destinations, date, flexDays = 0, passengers = 1, cabin = 'economy' } = input ?? {};
  const from = airports(origins);
  const to = airports(destinations);
  if (!Number.isInteger(flexDays) || flexDays < 0 || flexDays > 7) {
    throw new RangeError('flexDays must be an integer from 0 to 7.');
  }
  if (!Number.isInteger(passengers) || passengers < 1 || passengers > 9) {
    throw new RangeError('passengers must be an integer from 1 to 9.');
  }
  if (!CABINS.includes(cabin)) {
    throw new RangeError('Choose economy, premium_economy, business or first.');
  }
  const start = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? Date.parse(date + 'T00:00:00Z') : NaN;
  if (!Number.isFinite(start) || new Date(start).toISOString().slice(0, 10) !== date) {
    throw new RangeError('Use a valid calendar date in YYYY-MM-DD format.');
  }

  const offsets = [0];
  for (let days = 1; days <= flexDays; days++) offsets.push(-days, days);
  const searches = [];
  for (const offset of offsets) {
    const day = new Date(start + offset * DAY).toISOString().split('T')[0];
    if (day.length !== 10) throw new RangeError('The date range must use four-digit years.');
    for (const origin of from) {
      for (const destination of to) {
        if (origin === destination) continue;
        if (searches.length === MAX_SEARCHES) {
          throw new RangeError(`Choose fewer dates or airports. Maximum ${MAX_SEARCHES} searches per plan.`);
        }
        searches.push({ origin, destination, date: day, passengers, cabin });
      }
    }
  }
  if (!searches.length) throw new RangeError('Choose different origin and destination airports.');
  return searches;
}
