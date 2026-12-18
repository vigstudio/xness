// node ui/indicators.test.js
import assert from "node:assert/strict";
import * as I from "./indicators.js";

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} ≉ ${b}`);
const C = (o, h, l, c) => ({ o, h, l, c });

// SMA / EMA / BB
assert.deepEqual(I.sma([1, 2, 3, 4], 2), [null, 1.5, 2.5, 3.5]);
const e = I.ema([1, 2, 3, 4, 5], 3);
assert.equal(e[1], null); near(e[2], 2); near(e[3], 3); near(e[4], 4);
const bb = I.bollinger([2, 4, 4, 4, 5, 5, 7, 9], 8, 2);
near(bb.mid[7], 5); near(bb.up[7], 9); near(bb.lo[7], 1);

// RSI: toàn tăng = 100, toàn giảm = 0, đi ngang = 50
assert.equal(I.rsi([...Array(20).keys()], 14).at(-1), 100);
assert.equal(I.rsi([...Array(20).keys()].map((x) => -x), 14).at(-1), 0);
assert.equal(I.rsi(Array(20).fill(1), 14).at(-1), 50);
assert.equal(I.rsi([1, 2], 14).at(-1), null);

// Swing + cấu trúc: lên đỉnh 10, xuống đáy 5, phá đáy (BOS giảm), rồi phá đỉnh (CHoCH tăng)
const cs = [6, 7, 8, 10, 8, 7, 6, 5, 6, 7, 6, 5.5, 4, 3, 4, 6, 8, 9, 11, 12].map((x, i, a) => {
  const p = a[i - 1] ?? x;
  return C(p, Math.max(p, x) + 0.1, Math.min(p, x) - 0.1, x);
});
const sw = I.swings(cs, 2);
assert.ok(sw.some((s) => s.type === "high" && s.i === 3));
assert.ok(sw.some((s) => s.type === "low" && s.i === 7));
const st = I.structure(cs, sw, 2);
assert.deepEqual(st.events.map((x) => x.kind + x.dir), ["BOSbear", "CHoCHbull"]);
assert.equal(st.trend, 1);
const obs = I.orderBlocks(cs, st.events);
assert.equal(obs.length, 2);
assert.ok(obs[1].dir === "bull" && cs[obs[1].i].c < cs[obs[1].i].o, "OB tăng = nến giảm cuối");

// FVG
const g = I.fvgs([C(1, 2, 0.5, 1.8), C(1.8, 4, 1.8, 3.9), C(3.9, 5, 3, 4.5), C(4.5, 4.6, 1.9, 2)]);
assert.equal(g.length, 1); assert.equal(g[0].dir, "bull"); assert.equal(g[0].bottom, 2); assert.equal(g[0].top, 3); assert.equal(g[0].end, 3);

// Thanh khoản EQH
const lq = I.liquidity([...cs, C(12, 13, 11, 12)], [{ i: 1, type: "high", price: 10 }, { i: 5, type: "high", price: 10.02 }], 0.05);
assert.equal(lq[0].type, "EQH"); near(lq[0].price, 10.02);

// Price Action
const pa = I.patterns([C(10, 10.5, 9, 9.2), C(9.1, 10.8, 9, 10.6), C(10.5, 10.6, 8, 10.4), C(10.4, 10.5, 9.5, 10)]);
assert.ok(pa.some((p) => p.i === 1 && p.name === "engulf" && p.dir === "bull"));
assert.ok(pa.some((p) => p.i === 2 && p.name === "pin" && p.dir === "bull"));
assert.ok(pa.some((p) => p.i === 3 && p.name === "inside"));
const lv = I.levels([{ i: 1, price: 10 }, { i: 4, price: 10.05 }, { i: 9, price: 20 }, { i: 7, price: 10.02 }], 0.1);
assert.equal(lv.length, 1); assert.equal(lv[0].touches, 3);

// Đặt lệnh
assert.equal(I.volumeError(0.01, 0.01, 100, 0.01), null);
assert.equal(I.volumeError(0.07, 0.01, 100, 0.01), null);
assert.match(I.volumeError(0.015, 0.01, 100, 0.01), /bước/);
assert.match(I.volumeError(0.001, 0.01, 100, 0.01), /tối thiểu/);
assert.match(I.volumeError(0, 0.01, 100, 0.01), />/);
assert.equal(I.levelsError("buy", 10, 9, 12), null);
assert.match(I.levelsError("buy", 10, 11, 12), /SL/);
assert.match(I.levelsError("sell", 10, 11, 12), /TP/);
const s = I.suggestSLTP("buy", 10, [{ type: "low", price: 9, i: 1 }], 1);
near(s.sl, 8.8); near(s.tp, 12.4);

assert.equal(I.pendingError("buy", "limit", 9, 10, 10.1), null);
assert.match(I.pendingError("buy", "limit", 11, 10, 10.1), /thấp hơn Ask/);
assert.equal(I.pendingError("buy", "stop", 11, 10, 10.1), null);
assert.equal(I.pendingError("sell", "limit", 11, 10, 10.1), null);
assert.match(I.pendingError("sell", "stop", 11, 10, 10.1), /thấp hơn Bid/);
assert.match(I.pendingError("sell", "stop", NaN, 10, 10.1), /Nhập giá/);

const a = I.analyze(cs, 2);
assert.equal(a.rsi.length, cs.length);
const b = I.bias(cs, a);
assert.equal(b.factors[0].dir, 1, "sau CHoCH tăng");
assert.equal(b.score, b.factors.reduce((s, f) => s + f.dir, 0));
// Tín hiệu không nhìn trước: chạy trên mọi đoạn đầu phải ra đúng các tín hiệu cũ.
let seed = 7, px = 100;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const walk = Array.from({ length: 600 }, (_, i) => {
  const o = px; px += (rnd() - 0.5) * 2 + Math.sin(i / 25) * 0.4;
  return { t: i, o, h: Math.max(o, px) + rnd() * 0.8, l: Math.min(o, px) - rnd() * 0.8, c: px, ask: px + 0.02 };
});
for (const pa of [true, false]) {
  const full = I.signals(walk, { pa }).list;
  assert.ok(full.length > 3, `có tín hiệu (pa=${pa})`);
  for (const L of [150, 300, 450]) assert.deepEqual(I.signals(walk.slice(0, L), { pa }).list, full.filter((s) => s.i < L), `nhìn trước ở L=${L}`);
  for (const s of full) assert.ok(s.dir === "bull" ? s.sl < s.entry && s.entry < s.tp : s.sl > s.entry && s.entry > s.tp);
  const st = I.signals(walk, { pa, struct: true }).list;
  for (const L of [150, 300, 450]) assert.deepEqual(I.signals(walk.slice(0, L), { pa, struct: true }).list, st.filter((s) => s.i < L), `TP cấu trúc nhìn trước ở L=${L}`);
  for (const s of st) assert.ok(s.rr >= 1 && Math.abs((s.tp - s.entry) / (s.entry - s.sl) - s.rr) < 1e-9);
  const fo = { pa, struct: true, fibMin: 0.618, ext: 0.618, slSwing: true, buf: 0.5 }, fb = I.signals(walk, fo).list;
  for (const L of [150, 300, 450]) assert.deepEqual(I.signals(walk.slice(0, L), fo).list, fb.filter((s) => s.i < L), `Fibo nhìn trước ở L=${L}`);
  assert.ok(fb.length <= st.length && fb.every((s) => s.rr >= 1));
  const go = { pa, k: 2, slSwing: true, struct: true, fibMin: 0.618, ext: 1, minRR: 2 }, gb = I.signals(walk, go).list; // preset "g" của bot
  for (const L of [150, 300, 450]) assert.deepEqual(I.signals(walk.slice(0, L), go).list, gb.filter((s) => s.i < L), `SMC swing nhìn trước ở L=${L}`);
  assert.ok(gb.every((s) => s.rr >= 2));
  const g2 = { ...go, keep: 2 }, kb = I.signals(walk, g2).list; // giữ 2 vùng: vẫn không nhìn trước
  for (const L of [150, 300, 450]) assert.deepEqual(I.signals(walk.slice(0, L), g2).list, kb.filter((s) => s.i < L), `keep 2 nhìn trước ở L=${L}`);
  assert.ok(kb.every((s) => s.rr >= 2) && I.signals(walk, g2).zones.length <= 2);
  const N = { k: 3, pa: true, keep: 3, rr: 0.5, slSwing: true }, nb = I.signals(walk, N).list; // chế độ "Nhiều lệnh"
  for (const L of [150, 300, 450]) assert.deepEqual(I.signals(walk.slice(0, L), N).list, nb.filter((s) => s.i < L), `Nhiều lệnh nhìn trước ở L=${L}`);
  assert.ok(nb.every((s) => Math.abs(s.tp - s.entry) < Math.abs(s.entry - s.sl)) && I.signals(walk, N).zones.length <= 3);
}

// Phiên Á: vùng 00–07 UTC = 99–101; 08:00 đóng 101.5 → mua, SL 100 (giữa vùng); nến phá sau trong ngày bị bỏ; ngày sau vào bán.
const H = 36e5, ab = [[0, 100, 101, 99, 100], [3, 100, 100.5, 99.5, 100], [8, 100, 101.6, 100, 101.5], [9, 101.5, 103, 101, 102.8],
  [24, 100, 100.4, 99.6, 100], [31, 100, 100, 98, 99]].map(([h, o, hi, l, c]) => ({ t: h * H, o, h: hi, l, c, ask: c + 0.1 }));
assert.deepEqual(I.asiaBO(ab).list.map((s) => [s.i, s.dir, s.entry, s.sl, s.tp]), [[2, "bull", 101.6, 100, 101.6 + 1.6], [5, "bear", 99, 100, 98]]);
assert.deepEqual(I.asiaBO(ab).list.map((s) => s.lim), [101.25, 99.3]); // giữa biên và giá đóng nến phá
assert.deepEqual(I.asiaBO(ab.slice(0, 4)).list, I.asiaBO(ab).list.slice(0, 1), "Phiên Á nhìn trước");
assert.deepEqual(I.asiaBO(ab, { once: false }).list.map((s) => s.i), [2, 3, 5], "không giới hạn: nến 09h vẫn đóng ngoài vùng → tín hiệu nữa");
// Kế hoạch: ngày 2 lúc 05h đang tạo vùng 99.6–100.4; 08h chờ, mua ≥100.4 SL 100 TP 100.8; ngày 1 đã vào; 17h hết giờ.
const pl = I.asiaPlan(ab.slice(0, 5), 29 * H);
assert.deepEqual([pl.a, pl.b, pl.hi, pl.lo, pl.state], [4, 5, 100.4, 99.6, "range"]);
near(pl.buy.tp, 100.8); near(pl.sell.tp, 99.2); assert.equal(pl.buy.sl, 100);
assert.equal(I.asiaPlan(ab.slice(0, 5), 32 * H).state, "wait");
assert.equal(I.asiaPlan(ab.slice(0, 5), 41 * H).state, "over");
assert.deepEqual([I.asiaPlan(ab, 32 * H).state, I.asiaPlan(ab, 32 * H).sig.i], ["done", 5]);
assert.equal(I.asiaPlan(ab, 50 * H), null, "ngày chưa có nến");
assert.equal(I.asiaPlan(ab, 32 * H, { ok: (s) => s.dir === "bull" }).sig, undefined, "lọc bỏ tín hiệu Bán");
// Zigzag dev 2: 10→14 (đỉnh 3), nhiễu 13.5 bị bỏ, →9 (đáy 7), →12 (đỉnh 9 đang chạy).
// Fibo đo trên sóng đã chốt 14→9 (giảm); giá 11.5 đang hồi 50 %. Trước nến 8 nhánh 14→9 dài hơn 10→14 nên là sóng chính.
const zz = [10, 12, 13, 14, 13.5, 13.8, 11, 9, 11, 12, 11.5].map((x) => C(x, x, x, x));
assert.deepEqual(I.waves(zz, 2).map((w) => [w.i, w.type, w.price, !!w.live]), [[0, "low", 10, false], [3, "high", 14, false], [7, "low", 9, false], [9, "high", 12, true]]);
const f1 = I.fibo(zz, 2);
assert.deepEqual([f1.up, f1.i, f1.j, f1.levels[0].price, f1.levels[6].price], [false, 3, 7, 9, 14]); near(f1.levels[4].price, 9 + 0.618 * 5); near(f1.at, 0.5);
assert.deepEqual(I.fibo(zz.concat(C(15, 15, 15, 15)), 2).from, 9, "nhánh đang chạy vượt gốc → thành sóng chính");
const f2 = I.fibo(zz.slice(0, 8), 2);
assert.deepEqual([f2.up, f2.from, f2.to], [false, 14, 9]);
assert.equal(I.fibo(zz.slice(0, 1).concat(C(11, 11, 11, 11)), 2), null, "chưa đủ sóng");
for (const L of [200, 400]) assert.deepEqual(I.waves(walk.slice(0, L), 3).filter((w) => !w.live).slice(0, -1), I.waves(walk, 3).filter((w) => !w.live && w.i < L).slice(0, I.waves(walk.slice(0, L), 3).filter((w) => !w.live).length - 1), "zigzag đã chốt không đổi");
assert.ok(Math.abs(I.tfView(walk).score) <= 4);

// Gộp nến realtime: thay nến đang chạy, nối nến mới, bỏ nến cũ hơn, cắt độ dài.
const mb = I.mergeBars([{ t: 1, c: 1 }, { t: 2, c: 2 }], [{ t: 0, c: 9 }, { t: 2, c: 3 }, { t: 3, c: 4 }], 2);
assert.deepEqual(mb.map((x) => [x.t, x.c]), [[2, 3], [3, 4]]);
assert.deepEqual(I.mergeBars([], [{ t: 5 }]), [{ t: 5 }]);

// Backtest: chạm TP, chạm SL, cùng nến chạm cả hai = SL, lệnh chồng bị bỏ, lệnh chưa đóng.
const B = [C(10, 10, 10, 10), C(10, 12.5, 9.5, 12), C(12, 12, 8, 9), C(9, 13, 7, 10), C(10, 10.2, 9.8, 10), C(10, 10.1, 9.9, 10)];
const sig = (i, dir, entry, sl, tp) => ({ i, dir, entry, sl, tp, rr: 2 });
const bt = I.backtest(B, [sig(0, "bull", 10, 9, 12), sig(1, "bull", 12, 11, 14), sig(2, "bear", 9, 10, 7), sig(4, "bull", 10, 9, 12)]);
assert.deepEqual(bt.trades.map((x) => [x.at, x.exitAt, x.r]), [[0, 1, 2], [2, 3, -1], [4, null, null]]);
assert.equal(bt.n, 2); assert.equal(bt.totalR, 1); assert.equal(bt.maxDD, 1); assert.equal(bt.winRate, 0.5);
// Paper: chỉ ghi tín hiệu sau `since`, đóng lệnh khi nến mới tới, chạy lại không đổi.
const P = B.map((x, i) => ({ ...x, t: i }));
const L = [sig(0, "bull", 10, 9, 12), sig(2, "bear", 9, 10, 7), sig(4, "bull", 10, 9, 12)].map((x) => ({ ...x, t: x.i }));
let pt = I.paperStep([], P.slice(0, 3), L.slice(0, 2), 1);
assert.deepEqual(pt.map((x) => [x.t, x.r, x.exitT]), [[2, null, null]], "bỏ tín hiệu cũ trước since");
pt = I.paperStep(pt, P, L, 1);
assert.deepEqual(pt.map((x) => [x.t, x.r, x.exitT]), [[2, -1, 3], [4, null, null]]);
assert.deepEqual(I.paperStep(pt, P, L, 1), pt, "chạy lại không ghi trùng");
assert.equal(I.summary(pt).totalR, -1);
assert.deepEqual(["EURUSDm", "XAUUSDm", "BTCUSDm", "US30m", "USOILm", "AAPLm", "USDJPYc", "GBPUSD", "ETHUSDz", "XNGUSDm", "DE30"].map(I.symbolGroup),
  ["fx", "metal", "crypto", "index", "energy", "stock", "fx", "fx", "crypto", "energy", "index"]);
// Sizing BTCUSD $10: SL 100$ → 0.01 lot rủi ro 1$ (10 %); SL 500$ → min lot rủi ro 50 % → chặn.
const z = (o) => I.sizing({ contract: 1, min: 0.01, step: 0.01, max: 200, riskPct: 10, maxPct: 30, ...o });
assert.deepEqual([z({ balance: 10, entry: 60000, sl: 59900 })].map((s) => [s.lot, s.risk, s.err]), [[0.01, 1, null]]);
assert.ok(z({ balance: 10, entry: 60000, sl: 59500 }).err?.includes("50.0"));
assert.equal(z({ balance: 100, entry: 60000, sl: 60100 }).lot, 0.1);
assert.equal(z({ balance: 10, entry: 100, sl: 99, riskPct: 7 }).lot, 0.7);
// Mặc định bot (5 %/5 %): vốn 15.32, SL 166$ → 0.01 lot rủi ro 10.8 % → bỏ; SL 70$ → 4.6 % → vào.
assert.ok(z({ balance: 15.32, entry: 60000, sl: 59834, riskPct: 5, maxPct: 5 }).err && !z({ balance: 15.32, entry: 60000, sl: 59930, riskPct: 5, maxPct: 5 }).err);
// Lãi tối thiểu: SL 100$, R:R 2 → 0.01 lot lãi 2$; muốn ≥ 5$ → 0.03 lot.
assert.equal(z({ balance: 10, entry: 60000, sl: 59900, minWin: 5, rr: 2, maxPct: 100 }).lot, 0.03);
const sim = I.simulate([{ entry: 100, sl: 99, r: 2, exitT: 1 }, { entry: 100, sl: 99, r: -1, exitT: 2 }, { entry: 100, sl: 90, r: 2, exitT: 3 }],
  { balance: 10, contract: 1, min: 0.01, step: 0.01, riskPct: 10, maxPct: 30 });
assert.ok(Math.abs(sim.end - 12.8) < 1e-9 && sim.skip === 0 && sim.curve.length === 3);
// Bot: chỉ tín hiệu ở nến đóng cuối, chưa xử lý, và tôn trọng giới hạn.
const sg = { i: 9, t: 90 }, ad = (o) => I.autoDecide({ list: [{ i: 3, t: 30 }, sg], n: 10, lastT: 0, busy: false, done: 0, maxDay: 5, ...o });
assert.deepEqual(ad({}), { s: sg, err: null });
assert.deepEqual(ad({ n: 11 }), {}, "tín hiệu cũ");
assert.deepEqual(ad({ lastT: 90 }), {}, "đã xử lý");
assert.ok(ad({ busy: true }).err && ad({ done: 5 }).err);
// sweepUS: đỉnh ngày 1.1 (00h), 6 nến 11:30–11:55, 12:00 quét lên 1.1005, 12:05 đóng dưới đáy 6 nến (1.098) → Bán
const M = 3e5, sx = [{ t: 0, h: 1.1, l: 1.09, c: 1.095 }, ...[0, 1, 2, 3, 4, 5].map((n) => ({ t: 138 * M + n * M, h: 1.099, l: 1.098, c: 1.0985 })),
  { t: 144 * M, h: 1.1005, l: 1.0985, c: 1.0995 }, { t: 145 * M, h: 1.0996, l: 1.0975, c: 1.0978 }];
const us = I.sweepUS(sx).list;
assert.deepEqual(us.map((s) => [s.i, s.dir, s.sl.toFixed(5), s.lim.toFixed(5), s.tp.toFixed(5)]), [[8, "bear", "1.10060", "1.09915", "1.09625"]]);
assert.deepEqual(I.sweepUS(sx.slice(0, -1)).list, [], "không nhìn trước");
assert.deepEqual(I.sweepUS(sx, { mb: 0 }).list, [], "quá mb nến sau cú quét");
// limitStep: Mua Limit 10 SL 9 TP 12; nến 1 chưa chạm, nến 2 khớp, nến 3 chạm TP; chạy lại không đổi; hết giờ chưa khớp = hủy.
const lp = { dir: "bull", lim: 10, sl: 9, tp: 12, rr: 2, seen: 0, end: 99 }, lb = [1, 2, 3].map((t, k) => ({ t, h: [11, 10.5, 12.1][k], l: [10.2, 9.9, 10][k], c: 10.3 }));
assert.deepEqual([I.limitStep(lp, lb).fill, lp.r, I.limitStep(lp, lb).r], [2, 2, 2]);
assert.equal(I.limitStep({ dir: "bull", lim: 10, sl: 9, tp: 12, rr: 2, seen: 0, end: 2 }, lb.slice(0, 1).concat({ t: 2, h: 11, l: 9.5, c: 10 })).r, 0, "hết giờ trước khi khớp");
assert.equal(I.limitStep({ dir: "bear", lim: 10, sl: 11, tp: 8, rr: 2, seen: 0, end: 99 }, [{ t: 1, h: 10.2, l: 9.8, c: 10 }, { t: 2, h: 11.2, l: 7.5, c: 10 }]).r, -1, "cùng nến chạm cả hai = SL");
console.log("indicators ok");
