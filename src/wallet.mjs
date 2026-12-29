import { SearchError } from './client.mjs';

const maxPrograms = 1000;
const maxRecords = 10000;
const rewardTypes = new Set(['CREDIT_CARD', 'AIRLINE', 'HOTEL']);
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const invalid = () => new SearchError('Invalid or inconsistent point.me wallet. No balances returned.');

function hundredths(points) {
  if (!Number.isFinite(points)) throw invalid();
  const units = Math.round(points * 100);
  if (!Number.isSafeInteger(units) || units / 100 !== points) throw invalid();
  return units;
}

function programName(name) {
  // Only display labels belong in the response. Reject control characters, addresses,
  // URLs and strings resembling account or phone numbers before returning any rows.
  if (typeof name !== 'string' || name.length > 128 || !/\p{L}/u.test(name) ||
      !/^[\p{L}\p{M}\p{Nd}\p{Zs}®™&+.,'’()/-]+$/u.test(name) ||
      /(?:[\p{L}\p{Nd}-]+\.)+[\p{L}]{2,}|(?:\p{Nd}[\p{Zs}().-]*){7}/u.test(name)) throw invalid();
  return name.trim();
}

export function summarizeWallet(wallet) {
  if (!isRecord(wallet) || !Array.isArray(wallet.programs) || wallet.programs.length > maxPrograms) throw invalid();
  const expected = hundredths(wallet.totalBalance);
  const counts = { manual: 0, synced: 0, parsed: 0 };
  const programs = [];
  let sum = 0;
  let recordCount = 0;
  for (const row of wallet.programs) {
    if (!isRecord(row) || !isRecord(row.currency)) throw invalid();
    const program = programName(row.currency.name);
    const kind = row.currency.rewardType;
    if (!rewardTypes.has(kind)) throw invalid();
    sum += hundredths(row.totalBalance);
    if (!Number.isSafeInteger(sum)) throw invalid();

    // The nested lists explain how each balance was sourced. Adding their point
    // values to totalBalance would double count them.
    for (const source of Object.keys(counts)) {
      const records = row[source + 'Balances'];
      if (!Array.isArray(records) || records.length > maxRecords - recordCount) throw invalid();
      for (const record of records) if (!isRecord(record)) throw invalid();
      counts[source] += records.length;
      recordCount += records.length;
    }
    programs.push({ program, kind, points: row.totalBalance });
  }
  if (sum !== expected) throw invalid();
  return {
    coverage: 'wallet', totalPoints: wallet.totalBalance, programCount: programs.length,
    recordCount, counts, programs,
    notice: 'The wallet total combines different reward currencies. It cannot be spent as a single pool. Record counts describe balance sources, not unique programs.',
  };
}
