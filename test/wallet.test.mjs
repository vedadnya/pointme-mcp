import assert from 'node:assert/strict';
import test from 'node:test';
import { SearchError } from '../src/client.mjs';
import { summarizeWallet } from '../src/wallet.mjs';

const source = { id: 'private-account', balance: 100, url: 'https://example.invalid', email: 'private@example.invalid' };
const program = {
  currency: { name: 'Example Air', rewardType: 'AIRLINE', id: 'private-currency' },
  totalBalance: 10.1,
  manualBalances: [source], syncedBalances: [source, source], parsedBalances: [],
};
const wallet = {
  programs: [
    program,
    { ...program, currency: { name: 'Café & Co. Rewards®', rewardType: 'CREDIT_CARD' },
      totalBalance: -0.29, manualBalances: [], syncedBalances: [], parsedBalances: [source] },
    { ...program, currency: { name: 'Hotel 123', rewardType: 'HOTEL' },
      totalBalance: 0, manualBalances: [], syncedBalances: [source] },
  ],
  totalBalance: 9.81, partnerPrograms: [source], lastUpdatedAt: 'private-timestamp',
};

function reject(value) {
  assert.throws(() => summarizeWallet(value), err => err instanceof SearchError &&
    err.message === 'Invalid or inconsistent point.me wallet. No balances returned.');
}

test('wallet reconciles signed program balances and counts nested rows separately without exposing them', () => {
  const result = summarizeWallet(wallet);
  assert.deepEqual(result, {
    coverage: 'wallet', totalPoints: 9.81, programCount: 3, recordCount: 5,
    counts: { manual: 1, synced: 3, parsed: 1 },
    programs: [
      { program: 'Example Air', kind: 'AIRLINE', points: 10.1 },
      { program: 'Café & Co. Rewards®', kind: 'CREDIT_CARD', points: -0.29 },
      { program: 'Hotel 123', kind: 'HOTEL', points: 0 },
    ],
    notice: result.notice,
  });
  assert.match(result.notice, /cannot be spent as a single pool/);
  assert.doesNotMatch(JSON.stringify(result), /https|private|@|updatedAt/i);
});

test('wallet permits zero rows, repeated labels and decimal points without binary addition drift', () => {
  const empty = summarizeWallet({ programs: [], totalBalance: 0 });
  assert.equal(empty.recordCount, 0);
  assert.equal(empty.programCount, 0);
  const rows = [0.1, 0.2].map(totalBalance => ({ ...program, totalBalance }));
  const summary = summarizeWallet({ programs: rows, totalBalance: 0.3 });
  assert.equal(summary.totalPoints, 0.3);
  assert.equal(summary.programCount, 2);
  assert.equal(summary.recordCount, 6);
  reject({ programs: rows, totalBalance: 0.31 });
});

test('wallet rejects malformed rows, missing balance sources, oversized lists and invalid totals', () => {
  for (const value of [null, true, [], {}, { programs: [], totalBalance: 1 },
    { ...wallet, programs: {} }, { ...wallet, programs: Array(1001).fill({ ...program, totalBalance: 0 }), totalBalance: 0 },
    { ...wallet, totalBalance: 9.82 }, { ...wallet, totalBalance: '9.81' }]) reject(value);
  for (const row of [null, [], { ...program, currency: null }, { ...program, parsedBalances: null },
    { ...program, manualBalances: {} }, { ...program, syncedBalances: [source, null] },
    { ...program, syncedBalances: [123] }, { ...program, manualBalances: [[]] },
    { ...program, parsedBalances: Array(10000).fill(source) }, { ...program, parsedBalances: new Array(2) }]) {
    reject({ programs: [row], totalBalance: program.totalBalance });
  }
  for (const totalBalance of [null, '10', Infinity, -Infinity, NaN, 10.001, Number.MAX_SAFE_INTEGER]) {
    reject({ programs: [{ ...program, totalBalance }], totalBalance });
    reject({ programs: [{ ...program, totalBalance }], totalBalance: 10 });
  }
});

test('wallet rejects personal data, control characters and unexpected program labels or reward types', () => {
  for (const name of [null, '', '   ', '123', 'private@example.invalid', 'https://private.example',
    'private.example', 'private\nExample', 'private\t', 'private\u202e', 'private\u0000',
    '+1 (555) 555-0123 Private', 'Private 123456789', 'x'.repeat(129)]) {
    reject({ programs: [{ ...program, currency: { ...program.currency, name } }], totalBalance: program.totalBalance });
  }
  for (const rewardType of [undefined, null, 'OTHER', 'CREDIT_CARD\n', 'private@example.invalid']) {
    reject({ programs: [{ ...program, currency: { ...program.currency, rewardType } }], totalBalance: program.totalBalance });
  }
});
