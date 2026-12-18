// Chạy: node ui/stats.test.js
import assert from "node:assert/strict";
import { stats, dayKey } from "./stats.js";

const t = (h) => new Date(2026, 10, 10, h).toISOString(); // 10/11/2026, giờ máy
const deals = [
  { type: "balance", create_time: t(1), profit: { amount: "1000" } },
  { type: "open", instrument: "EURUSD", create_time: t(2), commission: "-1" },
  { type: "close", instrument: "EURUSD", create_time: t(3), profit: { amount: "50" }, commission: "-1" },
  { type: "close", instrument: "XAUUSD", create_time: t(4), profit: { amount: "-20" } },
  { type: "swap_fee", create_time: t(5), profit: { amount: "-2" } },
  { type: "balance", create_time: t(6), profit: { amount: "-100" } },
  { type: "close", instrument: "EURUSD", create_time: new Date(2026, 10, 12, 9).toISOString(), profit: { amount: "10" } },
];

const s = stats(deals);
assert.equal(s.net, -1 + 49 - 20 - 2 + 10);
assert.deepEqual([s.trades, s.wins, s.losses], [3, 2, 1]);
assert.equal(s.profitFactor, 59 / 20);
assert.deepEqual([s.best, s.worst, s.avgWin, s.avgLoss], [49, -20, 29.5, -20]);
assert.deepEqual([s.deposit, s.withdraw, s.swap, s.commission], [1000, 100, -2, -2]);
assert.deepEqual(s.days.get("2026-11-10"), { net: 26, trades: 2, wins: 1 });
assert.deepEqual(s.byInstrument.get("EURUSD"), { net: 58, trades: 2, wins: 2 });
assert.equal(s.curve.length, 5);
assert.equal(s.curve.at(-1)[1], s.net);
assert.equal(stats(deals, new Date(2026, 10, 11).getTime()).trades, 1);
assert.equal(stats([]).winRate, null);
assert.equal(dayKey(new Date(2026, 0, 5, 23, 59)), "2026-01-05");
console.log("stats ok");
