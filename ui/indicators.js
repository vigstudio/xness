// Chỉ báo kỹ thuật thuần (không DOM) để test bằng node.
// Nến: { t, o, h, l, c } tăng dần theo thời gian. Mảng kết quả cùng độ dài, null = chưa đủ dữ liệu.
// Không nhìn trước: swing tại i chỉ được dùng sau khi đã có k nến bên phải.

export function sma(xs, n) {
  const out = Array(xs.length).fill(null);
  let s = 0;
  for (let i = 0; i < xs.length; i++) {
    s += xs[i];
    if (i >= n) s -= xs[i - n];
    if (i >= n - 1) out[i] = s / n;
  }
  return out;
}

export function ema(xs, n) {
  const out = Array(xs.length).fill(null);
  if (xs.length < n) return out;
  let e = xs.slice(0, n).reduce((a, b) => a + b) / n;
  out[n - 1] = e;
  for (let i = n, k = 2 / (n + 1); i < xs.length; i++) out[i] = e = xs[i] * k + e * (1 - k);
  return out;
}

export function bollinger(xs, n = 20, k = 2) {
  const mid = sma(xs, n), up = [], lo = [];
  mid.forEach((m, i) => {
    if (m == null) { up[i] = lo[i] = null; return; }
    let v = 0;
    for (let j = i - n + 1; j <= i; j++) v += (xs[j] - m) ** 2;
    const sd = Math.sqrt(v / n);
    up[i] = m + k * sd; lo[i] = m - k * sd;
  });
  return { mid, up, lo };
}

/** Wilder RSI. */
export function rsi(xs, n = 14) {
  const out = Array(xs.length).fill(null);
  if (xs.length <= n) return out;
  let g = 0, l = 0;
  for (let i = 1; i <= n; i++) { const d = xs[i] - xs[i - 1]; if (d > 0) g += d; else l -= d; }
  g /= n; l /= n;
  const val = () => (l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l));
  out[n] = val();
  for (let i = n + 1; i < xs.length; i++) {
    const d = xs[i] - xs[i - 1];
    g = (g * (n - 1) + Math.max(d, 0)) / n;
    l = (l * (n - 1) + Math.max(-d, 0)) / n;
    out[i] = val();
  }
  return out;
}

/** Wilder ATR. */
export function atr(cs, n = 14) {
  const out = Array(cs.length).fill(null);
  let a = 0;
  cs.forEach((x, i) => {
    const tr = i ? Math.max(x.h - x.l, Math.abs(x.h - cs[i - 1].c), Math.abs(x.l - cs[i - 1].c)) : x.h - x.l;
    if (i < n) { a += tr; if (i === n - 1) out[i] = a /= n; } else out[i] = a = (a * (n - 1) + tr) / n;
  });
  return out;
}

// ---------- Smart Money Concepts ----------

/** Đỉnh/đáy swing (fractal k nến mỗi bên). */
export function swings(cs, k = 3) {
  const out = [];
  for (let i = k; i < cs.length - k; i++) {
    let hi = true, lo = true;
    for (let j = 1; j <= k; j++) {
      hi &&= cs[i].h > cs[i - j].h && cs[i].h >= cs[i + j].h;
      lo &&= cs[i].l < cs[i - j].l && cs[i].l <= cs[i + j].l;
    }
    if (hi) out.push({ i, type: "high", price: cs[i].h });
    if (lo) out.push({ i, type: "low", price: cs[i].l });
  }
  return out;
}

/**
 * BOS / CHoCH: giá đóng cửa phá swing gần nhất.
 * Phá cùng chiều xu hướng = BOS; đảo chiều = CHoCH. Trả { events, trend } (trend 1 tăng, -1 giảm, 0 chưa rõ).
 */
export function structure(cs, sw, k = 3) {
  const events = [];
  let trend = 0, hi = null, lo = null, si = 0;
  for (let i = 0; i < cs.length; i++) {
    while (si < sw.length && sw[si].i + k <= i) { const s = sw[si++]; if (s.type === "high") hi = s; else lo = s; }
    if (hi && cs[i].c > hi.price) {
      events.push({ i, from: hi.i, price: hi.price, dir: "bull", kind: trend < 0 ? "CHoCH" : "BOS" });
      trend = 1; hi = null;
    } else if (lo && cs[i].c < lo.price) {
      events.push({ i, from: lo.i, price: lo.price, dir: "bear", kind: trend > 0 ? "CHoCH" : "BOS" });
      trend = -1; lo = null;
    }
  }
  return { events, trend };
}

/**
 * Order block: nến ngược chiều cuối cùng tại điểm xuất phát của cú phá cấu trúc.
 * `end` = nến đóng cửa xuyên qua vùng (OB mất hiệu lực), null = còn hiệu lực.
 */
export function orderBlocks(cs, events) {
  return events.map((e) => {
    const bull = e.dir === "bull";
    let m = e.from;
    for (let j = e.from; j < e.i; j++) if (bull ? cs[j].l < cs[m].l : cs[j].h > cs[m].h) m = j;
    let ob = m;
    for (let j = m; j >= Math.max(0, m - 5); j--) if (bull ? cs[j].c < cs[j].o : cs[j].c > cs[j].o) { ob = j; break; }
    const z = { i: ob, top: cs[ob].h, bottom: cs[ob].l, dir: e.dir, end: null };
    for (let j = e.i + 1; j < cs.length; j++) if (bull ? cs[j].c < z.bottom : cs[j].c > z.top) { z.end = j; break; }
    return z;
  });
}

/** Fair value gap 3 nến; `end` = nến lấp kín khoảng trống. */
export function fvgs(cs, minSize = 0) {
  const out = [];
  for (let i = 2; i < cs.length; i++) {
    const a = cs[i - 2], c = cs[i];
    const z = c.l > a.h ? { i: i - 1, bottom: a.h, top: c.l, dir: "bull" }
      : c.h < a.l ? { i: i - 1, bottom: c.h, top: a.l, dir: "bear" } : null;
    if (!z || z.top - z.bottom < minSize) continue;
    z.end = null;
    for (let j = i + 1; j < cs.length; j++) if (z.dir === "bull" ? cs[j].l <= z.bottom : cs[j].h >= z.top) { z.end = j; break; }
    out.push(z);
  }
  return out;
}

/** Thanh khoản: 2 đỉnh (EQH) / 2 đáy (EQL) liên tiếp gần bằng nhau; `swept` = nến quét qua. */
export function liquidity(cs, sw, tol) {
  const out = [];
  for (const type of ["high", "low"]) {
    const s = sw.filter((x) => x.type === type);
    for (let n = 1; n < s.length; n++) {
      const [a, b] = [s[n - 1], s[n]];
      if (Math.abs(a.price - b.price) > tol) continue;
      const price = type === "high" ? Math.max(a.price, b.price) : Math.min(a.price, b.price);
      let swept = null;
      for (let j = b.i + 1; j < cs.length; j++) if (type === "high" ? cs[j].h > price : cs[j].l < price) { swept = j; break; }
      out.push({ type: type === "high" ? "EQH" : "EQL", i1: a.i, i2: b.i, price, swept });
    }
  }
  return out;
}

// ---------- Price Action ----------

/** Mô hình nến: pin bar, engulfing, inside bar. */
export function patterns(cs) {
  const out = [];
  for (let i = 1; i < cs.length; i++) {
    const x = cs[i], p = cs[i - 1], range = x.h - x.l, body = Math.abs(x.c - x.o);
    const upper = x.h - Math.max(x.o, x.c), lower = Math.min(x.o, x.c) - x.l;
    if (range > 0 && lower >= 2 * body && lower >= 0.6 * range && upper <= 0.25 * range) out.push({ i, name: "pin", dir: "bull" });
    else if (range > 0 && upper >= 2 * body && upper >= 0.6 * range && lower <= 0.25 * range) out.push({ i, name: "pin", dir: "bear" });
    const pb = Math.abs(p.c - p.o);
    if (p.c < p.o && x.c > x.o && x.o <= p.c && x.c >= p.o && body > pb) out.push({ i, name: "engulf", dir: "bull" });
    if (p.c > p.o && x.c < x.o && x.o >= p.c && x.c <= p.o && body > pb) out.push({ i, name: "engulf", dir: "bear" });
    if (x.h < p.h && x.l > p.l) out.push({ i, name: "inside", dir: x.c >= x.o ? "bull" : "bear" });
  }
  return out;
}

/** Hỗ trợ/kháng cự: gom các swing cách nhau ≤ tol, giữ vùng chạm ≥ 2 lần, mạnh nhất trước. */
export function levels(sw, tol, max = 6) {
  const groups = [];
  for (const s of [...sw].sort((a, b) => a.price - b.price)) {
    const g = groups.at(-1);
    if (g && s.price - g.prices.at(-1) <= tol) { g.prices.push(s.price); g.last = Math.max(g.last, s.i); }
    else groups.push({ prices: [s.price], last: s.i });
  }
  return groups.filter((g) => g.prices.length >= 2)
    .map((g) => ({ price: g.prices.reduce((a, b) => a + b) / g.prices.length, touches: g.prices.length, last: g.last }))
    .sort((a, b) => b.touches - a.touches || b.last - a.last)
    .slice(0, max);
}

/** Tính tất cả một lần cho chart và bảng phân tích. */
export function analyze(cs, k = 3) {
  const close = cs.map((x) => x.c);
  const a = atr(cs), lastAtr = a.findLast((v) => v != null) ?? 0;
  const sw = swings(cs, k), st = structure(cs, sw, k);
  return {
    ema20: ema(close, 20), ema50: ema(close, 50), ema200: ema(close, 200), bb: bollinger(close), rsi: rsi(close),
    atr: lastAtr, swings: sw, events: st.events, trend: st.trend, obs: orderBlocks(cs, st.events),
    fvgs: fvgs(cs, lastAtr * 0.1), liquidity: liquidity(cs, sw, lastAtr * 0.1), levels: levels(sw, lastAtr * 0.5),
    patterns: patterns(cs),
  };
}

/**
 * Các yếu tố thiên hướng ở nến cuối: dir 1 tăng, -1 giảm, 0 trung tính.
 * ponytail: đếm phiếu không trọng số; chỉ tham khảo, không phải tín hiệu vào lệnh.
 */
export function bias(cs, A) {
  const i = cs.length - 1, c = cs[i].c, out = [];
  const add = (name, dir, note) => out.push({ name, dir, note });
  const ev = A.events.at(-1);
  add("Cấu trúc thị trường", A.trend, ev ? `${ev.kind} ${ev.dir === "bull" ? "tăng" : "giảm"} gần nhất` : "Chưa có BOS/CHoCH");
  if (A.ema200[i] != null) add("Giá so với EMA 200", Math.sign(c - A.ema200[i]), c >= A.ema200[i] ? "Giá trên EMA 200" : "Giá dưới EMA 200");
  if (A.ema50[i] != null) add("EMA 20 so với EMA 50", Math.sign(A.ema20[i] - A.ema50[i]), A.ema20[i] >= A.ema50[i] ? "EMA 20 trên EMA 50" : "EMA 20 dưới EMA 50");
  const hi = A.swings.findLast((s) => s.type === "high"), lo = A.swings.findLast((s) => s.type === "low");
  if (hi && lo && hi.price > lo.price) {
    const r = (c - lo.price) / (hi.price - lo.price);
    add("Premium / Discount", r > 0.5 ? -1 : 1, `Giá ở ${Math.round(r * 100)}% biên swing — ${r > 0.5 ? "premium, ưu tiên bán" : "discount, ưu tiên mua"}`);
  }
  const r = A.rsi[i];
  if (r != null) add("RSI 14", r > 70 ? -1 : r < 30 ? 1 : 0, `${r.toFixed(1)}${r > 70 ? " — quá mua" : r < 30 ? " — quá bán" : ""}`);
  const p = A.patterns.findLast((x) => x.i >= i - 2 && x.name !== "inside");
  if (p) add("Mô hình nến (3 nến cuối)", p.dir === "bull" ? 1 : -1, p.name === "pin" ? "Pin bar" : "Engulfing");
  const ob = A.obs.findLast((z) => z.end == null && c >= z.bottom && c <= z.top);
  if (ob) add("Giá trong Order Block", ob.dir === "bull" ? 1 : -1, "OB còn hiệu lực");
  return { factors: out, score: out.reduce((s, f) => s + f.dir, 0) };
}

// ---------- Chiến lược + backtest ----------

/**
 * SMC + PA, không nhìn trước (chỉ dùng nến ≤ i):
 * 1. BOS/CHoCH (swing xác nhận sau k nến) → Order Block của cú phá thành vùng chờ.
 * 2. Giá quay lại chạm OB, đóng cửa chưa xuyên OB, có nến xác nhận (pin/engulf, hoặc nến cùng chiều nếu pa=false) → vào lệnh ở giá đóng cửa.
 * 3. SL sau OB/râu nến ± 0.2 ATR, TP = rr × rủi ro. Vùng hết hạn sau ttl nến, bị thay bằng cú phá mới, hoặc mất khi đóng xuyên OB.
 * Mua vào ở Ask (x.ask), bán ở Bid. Trả { list, setup } — setup = vùng đang chờ ở nến cuối.
 * `struct` = true: TP theo cấu trúc = đỉnh (mua) / đáy (bán) cao/thấp nhất từ OB tới nến trước — thanh khoản của nhịp phá;
 * bỏ tín hiệu nếu TP đó cho R:R < minRR. Khi đó `rr` của tín hiệu = R:R thực.
 */
export function signals(cs, { k = 3, rr = 2, pa = true, ttl = 50, struct = false, minRR = 1, buf = 0.2, slSwing = false, fibMin = 0, ext = 0, keep = 1 } = {}) {
  const sw = swings(cs, k), ev = structure(cs, sw, k).events, ob = orderBlocks(cs, ev), a = atr(cs);
  const pat = new Map(patterns(cs).filter((p) => p.name !== "inside").map((p) => [p.i + p.dir, p.name]));
  const list = [];
  let Z = [], e = 0; // `keep` vùng chờ mới nhất: 1 cú phá nhỏ không xóa vùng trước khi giá kịp hồi về
  for (let i = 0; i < cs.length; i++) {
    for (; e < ev.length && ev[e].i === i; e++) { Z.push({ ...ob[e], end: undefined, kind: ev[e].kind, from: i }); if (Z.length > keep) Z.shift(); }
    const x = cs[i], sp = (x.ask ?? x.c) - x.c;
    let hit = null;
    Z = Z.filter((z) => {
      if (i === z.from) return true;
      const bull = z.dir === "bull";
      if (i - z.from > ttl || (bull ? x.c < z.bottom : x.c > z.top)) return false;
      if (hit) return true; // mỗi nến tối đa 1 lệnh
      const conf = pa ? pat.get(i + z.dir) : (bull ? x.c > x.o : x.c < x.o) && "close";
      if (!(bull ? x.l <= z.top : x.h >= z.bottom) || !conf || a[i] == null) return true;
      const entry = bull ? x.c + sp : x.c;
      const seg = cs.slice(z.i, i), hi = Math.max(...seg.map((c) => c.h)), lo = Math.min(...seg.map((c) => c.l)), leg = hi - lo;
      if (fibMin && !((bull ? hi - x.c : x.c - lo) >= fibMin * leg)) return true; // chưa về vùng discount/premium Fibo
      let base = bull ? Math.min(z.bottom, x.l) : Math.max(z.top, x.h);
      if (slSwing) { // chống quét: SL sau swing gần nhất phía ngoài (nơi đặt stop của đám đông)
        const s = sw.findLast((s) => s.i + k <= i && (bull ? s.type === "low" && s.price < base : s.type === "high" && s.price > base));
        if (s) base = s.price;
      }
      const sl = bull ? base - buf * a[i] : base + sp + buf * a[i];
      let tp = entry + (entry - sl) * rr, r = rr;
      if (struct) {
        tp = bull ? hi + ext * leg : lo - ext * leg + sp; // ext = Fibo mở rộng của nhịp phá; bán thoát ở Ask
        r = (tp - entry) / (entry - sl);
        if (!(r >= minRR)) return true; // TP quá gần: giữ vùng, chờ nến khác
      }
      hit = { i, t: x.t, dir: z.dir, entry, sl, tp, rr: r, why: `Retest OB sau ${z.kind} + ${{ pin: "Pin bar", engulf: "Engulfing", close: "nến xác nhận" }[conf]}${struct ? `, TP ${bull ? "đỉnh" : "đáy"} cấu trúc (R:R 1:${r.toFixed(1)})` : ""}` };
      return false;
    });
    if (hit) list.push(hit);
  }
  return { list, setup: Z.length ? { ...Z.at(-1), atr: a.at(-1) } : null, zones: Z };
}

/**
 * Phá vỡ vùng phiên Á: vùng = đỉnh/đáy nến bắt đầu trong [0, from) giờ UTC; từ `from` tới `until` giờ, nến đầu tiên đóng ngoài vùng
 * → vào theo chiều phá, SL = giữa vùng, TP = rr × rủi ro. Mỗi ngày tối đa 1 tín hiệu. Không nhìn trước.
 * Backtest 30/11 (295 cấu hình, 5 mã): EURUSD M15 rr 1 — 0.7 lệnh/ngày, thắng 65 %, lãi cả 3 giai đoạn của 103 ngày.
 */
// lim: giá Limit chờ hồi = biên + k·(giá đóng − biên). Backtest 69 ngày: k 0.5 + giữ TP market → +23R (market +20R, trượt 1 pip +14R), lỡ 5 ngày.
// once false: mọi nến đóng ngoài vùng trong giờ là tín hiệu (bot bỏ qua khi đang có vị thế/Limit). Backtest + lọc H4 19/08–30/11: 63 lệnh, +19R, sụt 67 % (1/ngày: 34 lệnh, +14R, sụt 57 %).
export function asiaBO(cs, { rr = 1, from = 7, until = 12, k = 0.5, once = true } = {}) {
  const list = [];
  let day, hi, lo, done;
  for (let i = 0; i < cs.length; i++) {
    const x = cs[i], d = new Date(x.t), h = d.getUTCHours();
    if (d.getUTCDate() !== day) { day = d.getUTCDate(); hi = -Infinity; lo = Infinity; done = false; }
    if (h < from) { hi = Math.max(hi, x.h); lo = Math.min(lo, x.l); continue; }
    if ((once && done) || h >= until || !isFinite(hi) || (x.c <= hi && x.c >= lo)) continue;
    done = true;
    const bull = x.c > hi, entry = bull ? x.ask ?? x.c : x.c, sl = (hi + lo) / 2, r = Math.abs(entry - sl);
    list.push({ i, t: x.t, dir: bull ? "bull" : "bear", entry, sl, tp: bull ? entry + r * rr : entry - r * rr, rr, lim: (bull ? hi : lo) + k * (x.c - (bull ? hi : lo)), why: `Phá vùng phiên Á ${lo}–${hi}` });
  }
  return { list, setup: null, zones: [] };
}

/**
 * Quét thanh khoản phiên Mỹ (cs = nến M5 đã đóng): mức = đỉnh/đáy ngày từ 00h tới `from` giờ UTC. Trong [from, until) giá vượt mức (râu)
 * rồi trong ≤ mb nến có nến ĐÓNG phá đáy/đỉnh của lb nến trước cú quét (đổi cấu trúc) → tín hiệu ngược chiều cú quét. Mỗi ngày tối đa 1.
 * Limit = giữa giá đóng và đỉnh/đáy quét, SL ngoài đỉnh/đáy quét 1 pip, TP = rr·R.
 * Backtest EURUSD 20/08–27/11/2026: 15 lệnh, thắng 53 %, +0.6R/lệnh — ít mẫu, đổi lb 6→3/12 là hết lãi. Bot chỉ ghi giấy.
 * ponytail: pip 1e-4 và minR 3 pip cho EURUSD; mã khác cần tham số pip.
 */
export function sweepUS(cs, { from = 12, until = 16, mb = 12, lb = 6, rr = 2, minR = 3e-4 } = {}) {
  const list = [];
  let day, hi, lo, S;
  for (let j = 0; j < cs.length; j++) {
    const x = cs[j], d = Math.floor(x.t / 864e5), h = (x.t % 864e5) / 36e5;
    if (d !== day) { day = d; hi = -Infinity; lo = Infinity; S = {}; }
    if (h < from) { hi = Math.max(hi, x.h); lo = Math.min(lo, x.l); continue; }
    if (h >= until || S.done || !isFinite(hi) || j < lb) continue;
    for (const up of [true, false]) {
      const k = up ? "up" : "dn", s = S[k];
      if ((up ? x.h > hi : x.l < lo) && (!s || (up ? x.h > s.ext : x.l < s.ext))) {
        const pre = cs.slice(j - lb, j);
        S[k] = { ext: up ? x.h : x.l, at: j, mss: up ? Math.min(...pre.map((y) => y.l)) : Math.max(...pre.map((y) => y.h)) };
        continue;
      }
      if (!s || j - s.at > mb || !(up ? x.c < s.mss : x.c > s.mss)) continue;
      const sl = up ? s.ext + 1e-4 : s.ext - 1e-4, lim = x.c + 0.5 * (s.ext - x.c), r = Math.abs(lim - sl);
      S.done = true;
      if (r >= minR) list.push({ i: j, t: x.t, dir: up ? "bear" : "bull", sl, lim, tp: lim + (up ? -rr : rr) * r, rr });
      break;
    }
  }
  return { list };
}

/**
 * Lệnh giấy Limit (p = {dir, lim, sl, tp, rr, seen, end}): đi tiếp các nến đã đóng sau p.seen, sửa p tại chỗ.
 * Chưa khớp tới p.end → hủy (r 0). Mua khớp khi ask chạm lim; cùng nến chạm SL và TP tính SL; nến khớp chỉ xét SL (không biết thứ tự).
 */
export function limitStep(p, cs) {
  for (const x of cs) {
    if (x.t <= p.seen || p.r != null) continue;
    p.seen = x.t;
    const sp = (x.ask ?? x.c) - x.c, b = p.dir === "bull";
    if (!p.fill) {
      if (x.t >= p.end) { p.r = 0; continue; }
      if (!(b ? x.l + sp <= p.lim : x.h >= p.lim)) continue;
      p.fill = x.t;
      if (b ? x.l <= p.sl : x.h + sp >= p.sl) p.r = -1;
      continue;
    }
    if (b ? x.l <= p.sl : x.h + sp >= p.sl) p.r = -1;
    else if (b ? x.h >= p.tp : x.l + sp <= p.tp) p.r = p.rr;
  }
  return p;
}

/**
 * Kế hoạch phiên Á của ngày UTC chứa `now` (cs = nến đã đóng): vùng hi/lo, mức Mua/Bán dự kiến, trạng thái.
 * state: range (đang tạo vùng) | wait (chờ phá) | done (đã có tín hiệu `sig`) | over (hết giờ). Không có nến hôm nay → null.
 * ponytail: entry dự kiến = biên vùng; lệnh thật vào ở giá đóng nến phá (xa hơn), TP dời theo.
 */
// ok(s): lọc tín hiệu (vd cùng chiều H4) — sig = tín hiệu đầu tiên trong ngày qua được lọc.
export function asiaPlan(cs, now, { rr = 1, from = 7, until = 12, ok = Boolean } = {}) {
  const d0 = Math.floor(now / 864e5) * 864e5, a = cs.findIndex((x) => x.t >= d0);
  if (a < 0) return null;
  let hi = -Infinity, lo = Infinity, b = a;
  for (; b < cs.length && cs[b].t < d0 + from * 36e5; b++) { hi = Math.max(hi, cs[b].h); lo = Math.min(lo, cs[b].l); }
  if (!isFinite(hi)) return null;
  const s = asiaBO(cs.slice(a), { rr, from, until, once: false }).list.find((x) => ok({ ...x, i: x.i + a })), sig = s && { ...s, i: s.i + a }, mid = (hi + lo) / 2, r = (hi - lo) / 2, h = (now - d0) / 36e5;
  return { a, b, hi, lo, mid, d0, from, until, sig, state: sig ? "done" : h < from ? "range" : h < until ? "wait" : "over",
    buy: { entry: hi, sl: mid, tp: hi + r * rr }, sell: { entry: lo, sl: mid, tp: lo - r * rr } };
}

/**
 * Zigzag: đỉnh/đáy sóng xen kẽ. Chỉ chốt 1 đỉnh khi giá rơi ≥ `dev` từ đỉnh đó (đáy ngược lại) → lọc nhiễu, khác fractal k nến.
 * dev mặc định = 3 × ATR14 trung bình 100 nến cuối. Điểm cuối = cực trị của nhịp đang chạy (`live`, có thể còn dịch).
 */
/** Gộp nến mới (cùng khung, t tăng dần) vào cs tại chỗ: thay nến trùng t, nối nến mới, giữ tối đa `max` nến. */
export function mergeBars(cs, nw, max = 1000) {
  for (const x of nw) {
    const i = cs.findLastIndex((y) => y.t <= x.t);
    if (i >= 0 && cs[i].t === x.t) cs[i] = x; else if (i === cs.length - 1) cs.push(x);
  }
  if (cs.length > max) cs.splice(0, cs.length - max);
  return cs;
}

export function waves(cs, dev) {
  if (cs.length < 2) return [];
  if (dev == null) { const a = atr(cs).slice(-100).filter((x) => x != null); dev = 3 * (a.reduce((s, x) => s + x, 0) / a.length || cs[0].h - cs[0].l); }
  const out = [], P = (i, type) => out.push({ i, type, price: type === "high" ? cs[i].h : cs[i].l });
  let dir = 0, hi = 0, lo = 0;
  for (let i = 1; i < cs.length; i++) {
    const x = cs[i];
    if (dir >= 0 && x.h > cs[hi].h) hi = i;
    if (dir <= 0 && x.l < cs[lo].l) lo = i;
    if (dir >= 0 && hi < i && cs[hi].h - x.l >= dev) { P(hi, "high"); dir = -1; lo = i; }
    else if (dir <= 0 && lo < i && x.h - cs[lo].l >= dev) { P(lo, "low"); dir = 1; hi = i; }
  }
  if (dir) out.push({ ...(dir > 0 ? { i: hi, type: "high", price: cs[hi].h } : { i: lo, type: "low", price: cs[lo].l }), live: true });
  return out;
}

/**
 * Fibo hồi của sóng zigzag gần nhất (đáy→đỉnh = sóng tăng: 0 % ở đỉnh, đo xuống; ngược lại đo lên).
 * `at` = giá cuối đã hồi bao nhiêu (0 = ở đỉnh/đáy mới, 1 = về hết gốc sóng, >1 = phá gốc). Chỉ để vẽ/nhận định, bot không dùng.
 */
export function fibo(cs, dev, ks = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]) {
  // Sóng chính = sóng đã chốt gần nhất (đỉnh/đáy thật); nhánh đang chạy chỉ là nhịp hồi đo trên nó.
  // Khi nhánh đang chạy dài hơn sóng chính (đã phá gốc), nó thành sóng chính.
  const w = waves(cs, dev), len = (p, q) => Math.abs(q.price - p.price);
  let [a, b] = [w.at(-3), w.at(-2)];
  if (!a || len(w.at(-2), w.at(-1)) > len(a, b)) [a, b] = [w.at(-2), w.at(-1)];
  if (!a) return null;
  const up = b.type === "high", d = b.price - a.price;
  return { up, i: a.i, j: b.i, from: a.price, to: b.price, at: (b.price - cs.at(-1).c) / d, waves: w,
    levels: ks.map((k) => ({ k, price: b.price - k * d })) };
}

/** Nhận định 1 khung: cấu trúc, EMA 20/50, giá/EMA 200, RSI, vị trí fibo. score = tổng hướng (−4..4). */
export function tfView(cs) {
  const A = analyze(cs), i = cs.length - 1, c = cs[i].c, f = fibo(cs), r = A.rsi[i], s = Math.sign;
  const dirs = [A.trend, A.ema50[i] == null ? 0 : s(A.ema20[i] - A.ema50[i]), A.ema200[i] == null ? 0 : s(c - A.ema200[i]), f ? (f.up ? 1 : -1) : 0];
  return { trend: A.trend, ema: dirs[1], e200: dirs[2], rsi: r, fib: f, score: dirs.reduce((a, x) => a + x, 0) };
}

/**
 * Mô phỏng tuần tự, mỗi lúc 1 lệnh. Mua thoát ở Bid (h/l), bán thoát ở Ask (h/l + spread nến).
 * ponytail: cùng 1 nến chạm cả SL và TP thì tính SL (bi quan); bỏ qua trượt giá, hoa hồng, swap.
 */
export function backtest(cs, list) {
  const trades = [];
  let busy = -1;
  for (const s of list) {
    if (s.i <= busy) continue;
    const e = exitOf(s, cs, s.i + 1);
    trades.push({ ...s, at: s.i, exitAt: e?.j ?? null, exitT: e ? cs[e.j].t : null, r: e?.r ?? null });
    busy = e?.j ?? Infinity;
  }
  return { trades, ...summary(trades) };
}

/** Nến đầu tiên (từ `from`) chạm SL/TP → { j, r }; chưa chạm → null. */
export function exitOf(s, cs, from) {
  const bull = s.dir === "bull";
  for (let j = Math.max(0, from); j < cs.length; j++) {
    const x = cs[j], sp = bull ? 0 : (x.ask ?? x.c) - x.c;
    const lo = x.l + sp, hi = x.h + sp;
    const sl = bull ? lo <= s.sl : hi >= s.sl, tp = bull ? hi >= s.tp : lo <= s.tp;
    if (sl || tp) return { j, r: sl ? -1 : s.rr };
  }
  return null;
}

/** Thống kê R trên các lệnh đã đóng (cần r, exitT), xếp theo lúc đóng. */
export function summary(trades) {
  const done = trades.filter((x) => x.r != null).sort((a, b) => a.exitT - b.exitT);
  let cum = 0, peak = 0, maxDD = 0;
  const curve = done.map((x) => { cum += x.r; peak = Math.max(peak, cum); maxDD = Math.max(maxDD, peak - cum); return [x.exitT, cum, x.r]; });
  const wins = done.filter((x) => x.r > 0).length;
  return { n: done.length, wins, winRate: done.length ? wins / done.length : null, totalR: cum, avgR: done.length ? cum / done.length : null, maxDD, curve };
}

/**
 * Paper trading (forward test) cho 1 cặp mã/khung: đóng lệnh mở khi nến mới chạm SL/TP,
 * ghi tín hiệu mới có t > since; mỗi lúc 1 lệnh như backtest. Gọi lặp lại với nến mới vẫn ra cùng kết quả.
 */
export function paperStep(trades, cs, list, since) {
  const out = trades.map((x) => {
    if (x.r != null) return x;
    const k = cs.findIndex((c) => c.t > x.t), e = k >= 0 && exitOf(x, cs, k);
    return e ? { ...x, r: e.r, exitT: cs[e.j].t } : x;
  });
  for (const s of list) {
    const p = out.at(-1);
    if (s.t <= since || (p && (p.r == null || s.t <= p.exitT))) continue;
    const e = exitOf(s, cs, s.i + 1);
    out.push({ t: s.t, dir: s.dir, entry: s.entry, sl: s.sl, tp: s.tp, rr: s.rr, why: s.why, r: e?.r ?? null, exitT: e ? cs[e.j].t : null });
  }
  return out;
}

// ---------- Hỗ trợ đặt lệnh ----------

const FIAT = "USD|EUR|GBP|JPY|AUD|NZD|CAD|CHF|SGD|HKD|NOK|SEK|DKK|PLN|CZK|HUF|TRY|ZAR|MXN|CNH|RUB|ILS|THB|INR|BRL|KRW|TWD|IDR|MYR|PHP|VND|SAR|AED|KWD|QAR|BHD|OMR|JOD|KES|NGN|CLP|COP|ARS|UAH|KZT|GEL|AZN|HRK|RON|ISK|LKR|PKR|BDT|EGP|MAD|TND|UZS|MNT";
export const GROUPS = [["fx", "Forex"], ["metal", "Vàng & kim loại"], ["crypto", "Crypto"], ["index", "Chỉ số"], ["energy", "Năng lượng"], ["stock", "Cổ phiếu & khác"]];
/** Nhóm mã theo tên (Exness thêm hậu tố m/c/z theo loại tài khoản). ponytail: đoán theo tên; API có danh mục thì dùng nó. */
export function symbolGroup(s) {
  const x = s.toUpperCase().replace(/[._-]?[MCZ]$|\.[A-Z]+$/, "");
  if (/^X(AU|AG|PT|PD)/.test(x)) return "metal";
  if (/^(US|UK)OIL|^X(NG|BR|TI)|^NGAS|^BRENT|^WTI/.test(x)) return "energy";
  if (/^(BTC|ETH|LTC|XRP|BCH|ADA|DOT|SOL|DOGE|LINK|XLM|UNI|AVAX|MATIC|BNB|TRX|SHIB|ATOM|XTZ|FIL|AAVE|EOS|TON|NEAR|ARB|OP|APT|SUI|PEPE|USDT)/.test(x)) return "crypto";
  if (/^(US30|US500|USTEC|US2000|DE30|DE40|UK100|JP225|HK50|AUS200|FR40|STOXX50|ES35|IN50|CN50|SG30|NL25|CH20|DXY)/.test(x)) return "index";
  if (new RegExp(`^(${FIAT})(${FIAT})$`).test(x)) return "fx";
  return "stock";
}

/** Mua: Limit dưới Ask, Stop trên Ask. Bán: Limit trên Bid, Stop dưới Bid. */
export function pendingError(side, type, price, bid, ask) {
  if (!(price > 0)) return "Nhập giá đặt lệnh";
  const buy = side === "buy", ref = buy ? ask : bid, above = buy === (type === "stop");
  if (above ? price <= ref : price >= ref) return `Giá ${type === "stop" ? "Stop" : "Limit"} ${buy ? "mua" : "bán"} phải ${above ? "cao" : "thấp"} hơn ${buy ? "Ask" : "Bid"} ${ref}`;
  return null;
}

const EPS = 1e-9;

/** Khối lượng theo spec: min ≤ v ≤ max và (v − min) chia hết cho step. */
export function volumeError(v, min, max, step) {
  if (!(v > 0)) return "Khối lượng phải > 0";
  if (min && v < min - EPS) return `Khối lượng tối thiểu ${min}`;
  if (max && v > max + EPS) return `Khối lượng tối đa ${max}`;
  if (step) { const q = (v - (min || 0)) / step; if (Math.abs(q - Math.round(q)) > 1e-6) return `Khối lượng phải theo bước ${step}`; }
  return null;
}

/** Mua: SL < giá < TP. Bán: ngược lại. */
export function levelsError(side, entry, sl, tp) {
  const buy = side === "buy";
  if (sl && (buy ? sl >= entry : sl <= entry)) return `SL phải ${buy ? "thấp" : "cao"} hơn giá vào`;
  if (tp && (buy ? tp <= entry : tp >= entry)) return `TP phải ${buy ? "cao" : "thấp"} hơn giá vào`;
  return null;
}

/**
 * SL sau swing gần nhất (cách 0.2 ATR), không có swing thì 1.5 ATR; TP theo R:R.
 * ponytail: gợi ý cơ học theo cấu trúc, không xét tin tức/phiên; người dùng tự quyết.
 */
export function suggestSLTP(side, entry, sw, atrVal, rr = 2) {
  const buy = side === "buy";
  const s = sw.filter((x) => (buy ? x.type === "low" && x.price < entry : x.type === "high" && x.price > entry)).at(-1);
  const sl = s ? s.price + (buy ? -1 : 1) * 0.2 * atrVal : entry + (buy ? -1 : 1) * 1.5 * atrVal;
  return { sl, tp: entry + (entry - sl) * rr };
}

/**
 * Lot theo % rủi ro số dư, làm tròn xuống theo step. Dưới min thì buộc dùng min;
 * khi đó rủi ro thật có thể vượt riskPct — vượt maxPct thì trả `err` (không nên vào).
 * `minWin` > 0 (cần `rr`): tăng lot để chạm TP lãi ít nhất minWin tiền.
 */
export function sizing({ balance, entry, sl, contract = 1, min = 0.01, max = Infinity, step = 0.01, riskPct, maxPct = riskPct, minWin = 0, rr = 0 }) {
  const per = Math.abs(entry - sl) * contract; // tiền mất mỗi 1 lot khi chạm SL
  if (!(per > 0) || !(balance > 0)) return { lot: 0, risk: 0, pct: 0, err: "Cần SL và số dư > 0" };
  let raw = Math.floor(balance * riskPct / 100 / per / step + 1e-9) * step;
  if (minWin > 0 && rr > 0) raw = Math.max(raw, Math.ceil(minWin / (per * rr) / step - 1e-9) * step);
  const lot = +Math.max(min, Math.min(max, raw)).toFixed(8), risk = lot * per, pct = (risk / balance) * 100;
  return { lot, risk, pct, err: pct > maxPct + 1e-9 ? `Lot tối thiểu ${min} rủi ro ${pct.toFixed(1)} % số dư > giới hạn ${maxPct} %` : null };
}

/**
 * Mô phỏng tiền thật: lãi kép theo sizing, bỏ lệnh khi min lot quá rủi ro. `x.size` (nếu có) ghi đè điều kiện mã.
 * curve: [[exitT, lãi lũy kế, lãi lệnh]]; rows: mỗi lệnh đã đóng kèm { lot, pnl } hoặc { err }.
 */
export function simulate(trades, { balance = 10, ...size }) {
  let bal = balance, peak = balance, dd = 0, skip = 0;
  const curve = [], rows = [];
  for (const x of trades.filter((x) => x.r != null).sort((a, b) => a.exitT - b.exitT)) {
    const s = sizing({ ...size, ...x.size, balance: bal, entry: x.entry, sl: x.sl, rr: x.rr });
    if (s.err) { skip++; rows.push({ x, err: s.err }); continue; }
    bal += x.r * s.risk; peak = Math.max(peak, bal); dd = Math.max(dd, (peak - bal) / peak);
    curve.push([x.exitT, bal - balance, x.r * s.risk]); rows.push({ x, lot: s.lot, pnl: x.r * s.risk });
  }
  return { end: bal, dd, skip, curve, rows };
}

/**
 * Bot tự động: chỉ hành động với tín hiệu nằm ở nến đã đóng cuối cùng (`n` = số nến đã đóng) và mới hơn `lastT`.
 * Trả {} khi không có gì; { s } khi nên vào; { s, err } khi có tín hiệu nhưng phải bỏ.
 */
export function autoDecide({ list, n, lastT, busy, done, maxDay }) {
  const s = list.at(-1);
  if (!s || s.i !== n - 1 || s.t <= lastT) return {};
  return { s, err: busy ? "đang có vị thế/lệnh chờ cùng mã" : done >= maxDay ? `đã đủ ${maxDay} lệnh hôm nay` : null };
}
