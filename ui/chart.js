// Chart nến canvas + overlay chỉ báo. Canvas vì vẽ lại mỗi lần rê chuột với hàng trăm nến.
// Màu chuỗi theo thứ tự categorical cố định; chữ dùng màu chữ, không dùng màu chuỗi.

export function ticks(lo, hi, n = 4) {
  if (lo === hi) { lo -= 1; hi += 1; }
  const raw = (hi - lo) / n, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((k) => k >= raw);
  const out = [];
  for (let v = Math.floor(lo / step) * step; v < hi + step - 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}

const PAL = { light: ["#2a78d6", "#eb6834", "#1baf7a", "#eda100"], dark: ["#3987e5", "#d95926", "#199e70", "#c98500"] };
export const palette = () => PAL[matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"];
/** [khóa trong analyze, nhãn, màu thứ mấy] */
export const SERIES = [["ema20", "EMA 20", 0], ["ema50", "EMA 50", 1], ["ema200", "EMA 200", 2], ["bb", "Bollinger 20, 2", 3]];

const AX = 72, TB = 20, RSI_H = 90, GAP = 12;

/**
 * cs: nến; A: I.analyze(cs); on: bật/tắt lớp; view: { n, off, py } (số nến, lùi từ phải, dịch giá theo tỉ lệ khung);
 * trades: lệnh backtest { at, exitAt, entry, sl, tp, dir, r }; pend: các vùng bot chờ [{ i, top, bottom, dir, fib, label }];
 * marks: [{ price, label, kind: pos|sl|tp|order|draft, fit? (kéo thang giá để thấy) }]; hover: {x,y}|null; fmt: { price, time }.
 * Trả hình học để app tra nến dưới chuột.
 */
export function drawChart(cv, cs, A, on, view, marks, hover, fmt, trades = [], pend_ = [], boxes = []) {
  const dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  const g = cv.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const css = getComputedStyle(document.documentElement), v = (k) => css.getPropertyValue(k).trim();
  const K = { up: v("--up"), down: v("--down"), grid: v("--line"), axis: v("--axis"), muted: v("--muted"), ink: v("--ink"), panel: v("--panel"), accent: v("--accent"), warn: v("--warn") };
  const P = palette();
  g.font = "11px system-ui, sans-serif";

  const n = Math.max(1, Math.min(view.n, cs.length));
  // off < 0 = khoảng trống bên phải nến cuối (tối đa 80% khung).
  view.off = Math.max(-Math.floor(n * 0.8), Math.min(view.off, cs.length - n));
  const end = cs.length - view.off, s0 = end - n, E = Math.min(end, cs.length);
  const PW = W - AX, cw = PW / n, X = (i) => (i - s0 + 0.5) * cw;
  const mainH = on.rsi ? H - TB - RSI_H - GAP : H - TB;
  let lo = Infinity, hi = -Infinity;
  for (let i = s0; i < E; i++) { lo = Math.min(lo, cs[i].l); hi = Math.max(hi, cs[i].h); }
  for (const m of marks) if (m.fit) { lo = Math.min(lo, m.price); hi = Math.max(hi, m.price); }
  for (const p of pend_) { lo = Math.min(lo, p.bottom, p.fib ?? lo); hi = Math.max(hi, p.top, p.fib ?? hi); }
  for (const b of boxes) if (!b.path) { lo = Math.min(lo, b.bottom); hi = Math.max(hi, b.top); }
  const pad = (hi - lo) * 0.06 || hi * 0.001; lo -= pad; hi += pad;
  // ys = giãn thang giá (kéo trục giá), py = dời dọc (kéo chart); như TradingView.
  const mid = (lo + hi) / 2, half = ((hi - lo) / 2) * (view.ys ?? 1); lo = mid - half; hi = mid + half;
  const sh = (view.py ?? 0) * (hi - lo); lo += sh; hi += sh;
  const Y = (p) => 4 + ((hi - p) / (hi - lo)) * (mainH - 8);
  const crisp = (y) => Math.round(y) + 0.5;

  const line = (x1, y1, x2, y2, color, w = 1, dash = []) => {
    g.strokeStyle = color; g.lineWidth = w; g.setLineDash(dash);
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); g.setLineDash([]);
  };
  const text = (s, x, y, color = K.muted, align = "left", base = "middle") => {
    g.fillStyle = color; g.textAlign = align; g.textBaseline = base; g.fillText(s, x, y);
  };
  const tag = (p, bg, fg = "#fff", y = Y(p)) => {
    if (y < 0 || y > mainH) return;
    g.fillStyle = bg; g.fillRect(PW + 1, y - 8, AX - 2, 16);
    text(fmt.price(p), PW + 6, y, fg);
  };
  const series = (arr, color, w = 2, dash = [], sy = Y) => {
    g.strokeStyle = color; g.lineWidth = w; g.setLineDash(dash); g.lineJoin = "round"; g.beginPath();
    let pen = false;
    for (let i = Math.max(0, s0 - 1); i < Math.min(arr.length, end + 1); i++) {
      if (arr[i] == null) { pen = false; continue; }
      pen ? g.lineTo(X(i), sy(arr[i])) : g.moveTo(X(i), sy(arr[i]));
      pen = true;
    }
    g.stroke(); g.setLineDash([]);
  };
  const zone = (i1, i2, top, bottom, color, alpha, label) => {
    const x1 = X(i1) - cw / 2, x2 = i2 == null ? PW : X(i2) + cw / 2;
    if (x2 < 0 || x1 > PW) return;
    g.globalAlpha = alpha; g.fillStyle = color; g.fillRect(x1, Y(top), x2 - x1, Math.max(1, Y(bottom) - Y(top))); g.globalAlpha = 1;
    text(label, Math.max(x1, 0) + 3, Y(top) + 1, K.muted, "left", "top");
  };

  // Lưới + trục giá
  for (const p of ticks(lo, hi, 6)) if (p >= lo && p <= hi) { line(0, crisp(Y(p)), PW, crisp(Y(p)), K.grid); text(fmt.price(p), PW + 6, Y(p)); }
  line(crisp(PW), 0, crisp(PW), H - TB, K.axis);

  g.save(); g.beginPath(); g.rect(0, 0, PW, mainH); g.clip();
  if (on.sr) for (const lv of A.levels) {
    line(0, crisp(Y(lv.price)), PW, crisp(Y(lv.price)), K.muted, 1, [6, 4]);
    text(`S/R ×${lv.touches}`, 4, Y(lv.price) - 7);
  }
  if (on.smc) {
    const dc = (d) => (d === "bull" ? K.up : K.down);
    // ponytail: chỉ vẽ FVG chưa lấp cho đỡ rối; FVG đã lấp xem ở bảng nếu cần.
    for (const z of A.fvgs) if (z.end == null) zone(z.i, z.end, z.top, z.bottom, dc(z.dir), 0.1, "FVG");
    for (const z of A.obs) if (z.end == null || z.end >= s0) zone(z.i, z.end, z.top, z.bottom, dc(z.dir), z.end == null ? 0.2 : 0.07, "OB");
    for (const q of A.liquidity) {
      const x2 = X(q.swept ?? E - 1);
      if (x2 < 0) continue;
      line(X(q.i1), crisp(Y(q.price)), x2, crisp(Y(q.price)), K.muted, 1, [2, 3]);
      text(q.type + (q.swept != null ? " ✓" : ""), X(q.i1), Y(q.price) + (q.type === "EQH" ? -7 : 7));
    }
    for (const e of A.events) {
      if (X(e.i) < 0) continue;
      line(X(e.from), crisp(Y(e.price)), X(e.i), crisp(Y(e.price)), dc(e.dir), 1.5, [5, 3]);
      text(e.kind, (X(e.from) + X(e.i)) / 2, Y(e.price) + (e.dir === "bull" ? -7 : 7), K.ink, "center");
    }
  }
  if (on.bb) { series(A.bb.up, P[3], 1.5); series(A.bb.lo, P[3], 1.5); series(A.bb.mid, P[3], 1, [4, 3]); }
  if (on.ema) { series(A.ema20, P[0]); series(A.ema50, P[1]); series(A.ema200, P[2]); }

  // Nến (bid)
  // Lệnh của bot: vùng xanh = entry→TP, đỏ = entry→SL, kéo tới nến thoát.
  for (const tr of trades) {
    const x1 = X(tr.at) - cw / 2, x2 = X(tr.exitAt ?? E - 1) + cw / 2;
    if (x2 < 0 || x1 > PW) continue;
    for (const [p, col] of [[tr.tp, K.up], [tr.sl, K.down]]) {
      g.globalAlpha = 0.15; g.fillStyle = col; g.fillRect(x1, Math.min(Y(p), Y(tr.entry)), x2 - x1, Math.abs(Y(p) - Y(tr.entry))); g.globalAlpha = 1;
    }
    line(x1, crisp(Y(tr.entry)), x2, crisp(Y(tr.entry)), K.ink, 1);
    const lbl = tr.r == null ? "đang mở" : `${tr.r > 0 ? "+" : ""}${tr.r.toFixed(1)}R`;
    text(`${tr.tag ?? ""}${tr.dir === "bull" ? "Mua" : "Bán"} ${lbl}`, x1 + 2, Y(tr.dir === "bull" ? tr.tp : tr.sl) - 7, K.ink);
  }

  for (const pend of pend_) { // vùng bot đang chờ: dải OB + mức Fibo giá phải hồi tới
    const col = pend.dir === "bull" ? K.up : K.down, x1 = Math.max(0, X(pend.i) - cw / 2);
    g.globalAlpha = 0.18; g.fillStyle = col; g.fillRect(x1, Y(pend.top), PW - x1, Math.max(2, Y(pend.bottom) - Y(pend.top))); g.globalAlpha = 1;
    line(x1, crisp(Y(pend.top)), PW, crisp(Y(pend.top)), col, 1.5); line(x1, crisp(Y(pend.bottom)), PW, crisp(Y(pend.bottom)), col, 1.5);
    text(pend.label, Math.min(x1 + 4, PW - 150), Y(pend.top) - 7, K.ink);
    if (pend.fib != null) { line(x1, crisp(Y(pend.fib)), PW, crisp(Y(pend.fib)), K.warn, 1.5, [6, 3]); text("Fibo 61.8 %", Math.min(x1 + 4, PW - 150), Y(pend.fib) + (pend.dir === "bull" ? -7 : 7), K.ink); }
  }

  // Hộp tự do (vd kế hoạch tương lai): i1/i2 là chỉ số nến, được lẻ và vượt nến cuối; color = khóa màu K hoặc mã màu.
  for (const b of boxes) {
    if (b.path) { // đường gấp khúc [[i, giá], …], vd zigzag sóng
      g.strokeStyle = K[b.color] ?? b.color; g.lineWidth = b.w ?? 1.5; g.setLineDash(b.dash ?? []); g.beginPath();
      b.path.forEach(([i, p], k) => (k ? g.lineTo(X(i), Y(p)) : g.moveTo(X(i), Y(p)))); g.stroke(); g.setLineDash([]);
      for (const [i, p, t, below] of b.path) if (t) text(t, X(i), Y(p) + (below ? 9 : -9), K.ink, "center");
      continue;
    }
    const x1 = X(b.i1) - cw / 2, x2 = X(b.i2) + cw / 2, y1 = Y(b.top), y2 = Y(b.bottom), col = K[b.color] ?? b.color;
    if (x2 < 0 || x1 > PW) continue;
    if (b.alpha) { g.globalAlpha = b.alpha; g.fillStyle = col; g.fillRect(x1, y1, x2 - x1, Math.max(1, y2 - y1)); g.globalAlpha = 1; }
    if (b.edge) for (const y of new Set([y1, y2])) line(x1, crisp(y), x2, crisp(y), col, 1.5, b.dash ?? []);
    if (b.label) { g.font = "600 11px system-ui, sans-serif"; text(b.label, Math.max(x1, 0) + 4, b.below ? y2 + 9 : y1 - 9, K.ink); g.font = "11px system-ui, sans-serif"; }
  }

  const bw = Math.max(1, cw * 0.7);
  for (let i = s0; i < E; i++) {
    const x = cs[i], col = x.c >= x.o ? K.up : K.down, cx = Math.round(X(i)) + 0.5;
    line(cx, Y(x.h), cx, Y(x.l), col);
    if (cw >= 3) { g.fillStyle = col; g.fillRect(X(i) - bw / 2, Y(Math.max(x.o, x.c)), bw, Math.max(1, Math.abs(Y(x.o) - Y(x.c)))); }
  }
  if (on.pa) for (const p of A.patterns) {
    if (p.i < s0 || p.i >= E || p.name === "inside") continue;
    const bull = p.dir === "bull", x = X(p.i), y = bull ? Y(cs[p.i].l) + 6 : Y(cs[p.i].h) - 6, s = Math.max(4, Math.min(6, cw / 2));
    g.fillStyle = bull ? K.up : K.down; g.beginPath();
    g.moveTo(x, y); g.lineTo(x - s, y + (bull ? s * 1.4 : -s * 1.4)); g.lineTo(x + s, y + (bull ? s * 1.4 : -s * 1.4)); g.fill();
    if (cw >= 8) text(p.name === "pin" ? "Pin" : "Eng", x, y + (bull ? 16 : -16), K.muted, "center");
  }
  const MK = { pos: K.accent, order: K.warn, sl: K.down, tp: K.up, draft: K.ink };
  for (const m of marks) {
    line(0, crisp(Y(m.price)), PW, crisp(Y(m.price)), MK[m.kind], m.kind === "draft" ? 1.5 : 1, m.kind === "pos" ? [] : [6, 3]);
    text(m.label, PW - 6, Y(m.price) - 7, K.ink, "right");
  }
  g.restore();
  for (const m of marks) tag(m.price, MK[m.kind], m.kind === "draft" ? K.panel : "#fff");
  const last = cs[cs.length - 1];
  line(0, crisp(Y(last.c)), PW, crisp(Y(last.c)), last.c >= last.o ? K.up : K.down, 1, [2, 2]);
  tag(last.c, last.c >= last.o ? K.up : K.down);
  if (fmt.cd) { const y = Y(last.c) + 16; if (y > 8 && y < mainH) { g.fillStyle = K.ink; g.fillRect(PW + 1, y - 8, AX - 2, 16); text(fmt.cd, PW + 6, y, K.panel); } } // đếm ngược đóng nến

  // RSI
  if (on.rsi) {
    const top = mainH + GAP, R = (x) => top + ((100 - x) / 100) * RSI_H;
    line(0, crisp(top), PW, crisp(top), K.grid); line(0, crisp(top + RSI_H), PW, crisp(top + RSI_H), K.grid);
    for (const l of [30, 70]) { line(0, crisp(R(l)), PW, crisp(R(l)), K.muted, 1, [4, 3]); text(String(l), PW + 6, R(l)); }
    g.save(); g.beginPath(); g.rect(0, top, PW, RSI_H); g.clip();
    series(A.rsi, P[0], 1.5, [], R);
    g.restore();
    text("RSI 14", 4, top + 9);
  }

  // Trục thời gian
  const every = Math.max(1, Math.ceil(90 / cw));
  for (let i = s0; i < E; i++) if ((i - s0) % every === 0) text(fmt.time(cs[i].t), X(i), H - TB / 2, K.muted, "center");

  // Crosshair
  const idx = (x) => Math.max(s0, Math.min(E - 1, s0 + Math.floor(x / cw)));
  if (hover && hover.x < PW) {
    const i = idx(hover.x);
    line(crisp(X(i)), 0, crisp(X(i)), H - TB, K.muted, 1, [3, 3]);
    if (hover.y < mainH) {
      const p = hi - ((hover.y - 4) / (mainH - 8)) * (hi - lo);
      line(0, crisp(hover.y), PW, crisp(hover.y), K.muted, 1, [3, 3]);
      tag(p, K.ink, K.panel, hover.y);
    }
  }
  return { idx, PW, MH: mainH, priceAt: (y) => (y >= 0 && y <= mainH ? hi - ((y - 4) / (mainH - 8)) * (hi - lo) : null) };
}
