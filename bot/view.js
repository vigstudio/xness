// Trang chỉ xem: trạng thái bot, kế hoạch phiên Á hôm nay (mức vào/SL/TP dự kiến), chart + chỉ báo, nhật ký, lịch sử deal.
import { drawChart, palette } from "/ui/chart.js";
import * as I from "/ui/indicators.js";
import { stats, num } from "/ui/stats.js";

const $ = (s) => document.querySelector(s), nf = new Intl.NumberFormat("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const when = (t) => (t ? new Date(t).toLocaleString("vi-VN") : "—");
const hm = (t) => new Date(t).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
const esc = (s) => String(s ?? "—").replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const get = (u) => fetch(u, { cache: "no-store" }).then((r) => (r.ok ? r.json() : Promise.reject(Error(`${u}: HTTP ${r.status}`))));
const DIR = { buy: "Mua", sell: "Bán" }, TYPE = { open: "Mở lệnh", close: "Đóng lệnh", balance: "Nạp/Rút", swap_fee: "Phí swap" };
const table = (head, rows, nums = []) => rows.length ? `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${
  rows.map((r) => `<tr>${r.map((v, i) => `<td class="${nums.includes(i) ? "n" : "wrap"}">${v}</td>`).join("")}</tr>`).join("")}</tbody></table>` : `<p class="muted">Chưa có dữ liệu.</p>`;
const tone = (v, f = nf.format) => `<span class="${v > 0 ? "up" : v < 0 ? "down" : ""}">${v > 0 ? "+" : ""}${f(v)}</span>`;
const kv = (rows) => `<div class="kv">${rows.map(([k, v]) => `<span>${k}</span><span>${v}</span>`).join("")}</div>`;

// Lớp chart bật/tắt, nhớ trong trình duyệt.
// Tab: mỗi nhóm .tabs bật 1 khối #t-<tên>.
for (const g of document.querySelectorAll(".tabs")) g.onclick = (e) => { const t = e.target.dataset.t; if (!t) return;
  for (const b of g.children) { b.className = b === e.target ? "on" : ""; $(`#t-${b.dataset.t}`).hidden = b !== e.target; } draw(); };

const P = palette(), LAYERS = [["ema", "EMA 20/50/200", [P[0], P[1], P[2]]], ["bb", "Bollinger", [P[3]]], ["rsi", "RSI 14"], ["sr", "Hỗ trợ/kháng cự"], ["smc", "SMC (OB, FVG, BOS)"], ["pa", "Mô hình nến"], ["fib", "Sóng + Fibo"], ["sim", "Lệnh mô phỏng các ngày trước"]];
const on = { ema: true, rsi: true, sim: true, fib: true, ...JSON.parse(localStorage.getItem("layers") ?? "{}") };
$("#bar").innerHTML = LAYERS.map(([k, name, cols = []]) => `<label><input type="checkbox" data-k="${k}" ${on[k] ? "checked" : ""}>${cols.map((c) => `<i class="sw" style="background:${c}"></i>`).join("")}${name}</label>`).join("") + `<span id="hov"></span>`;
$("#bar").onchange = (e) => { on[e.target.dataset.k] = e.target.checked; localStorage.setItem("layers", JSON.stringify(on)); draw(); };

// Khung chart: khung bot = auto.tf (có kế hoạch, lệnh); khung khác chỉ để xem sóng/xu hướng.
const TFS = ["M1", "M5", "M15", "H1", "H4", "D1"], DUR = { M1: 6e4, M5: 3e5, M15: 9e5, H1: 36e5, H4: 144e5, D1: 864e5 }, big = {}; let tf = localStorage.getItem("tf") ?? "M5";
const bt = () => auto.tf ?? "M15", others = () => TFS.filter((k) => k !== bt());
let cs = [], A, trades = [], marks = [], dealList = [], auto = {}, boxes = [], plan = null, hover = null, digits = 5, geo, first = true;
const view = { n: 140, off: 0, py: 0 };
const px = (p) => p.toFixed(digits), pips = (d) => (Math.abs(d) * 10 ** (digits - 1)).toFixed(1);
function draw() {
  const C = tf === bt() ? cs : big[tf] ?? [], bot = tf === bt();
  if (C.length < 3) return;
  const AA = bot ? A : I.analyze(C), tr = !bot ? [] : on.sim ? trades : trades.filter((t) => plan && t.at >= plan.a).concat(bot ? paperTrades() : []);
  const left = C.at(-1).t + DUR[tf] - Date.now(), cd = left > 0 && left < DUR[tf] ? new Date(left).toISOString().slice(left >= 36e5 ? 11 : 14, 19) : "";
  geo = drawChart($("#cv"), C, AA, on, view, bot ? marks : [], hover, { cd, price: px, time: (t) => new Date(t).toLocaleString("vi-VN", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) }, tr, [], [...(on.fib ? fibBoxes(C) : []), ...(bot ? [...boxes, ...realPaths()] : [])]);
  const x = hover && hover.x < geo.PW ? C[geo.idx(hover.x)] : null;
  $("#hov").textContent = x ? `${when(x.t)} · O ${px(x.o)} H ${px(x.h)} L ${px(x.l)} C ${px(x.c)}` : "";
}
// Kéo chart tự do (ngang = thời gian, dọc = giá), nhấp đúp = về mặc định.
let drag = null;
const pos = (e) => { const b = $("#cv").getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
// Kéo trục giá (phải) = giãn dọc, kéo trục thời gian (dưới) = giãn ngang, như TradingView.
const zone = (p) => (!geo ? "" : p.x > geo.PW ? "y" : p.y > $("#cv").clientHeight - 20 ? "x" : "");
$("#cv").onpointerdown = (e) => { const p = pos(e); drag = { ...p, z: zone(p), off: view.off, py: view.py, ys: view.ys ?? 1, n: view.n }; $("#cv").setPointerCapture(e.pointerId); };
$("#cv").onpointerup = () => (drag = null);
$("#cv").onpointermove = (e) => {
  const p = pos(e), cv = $("#cv");
  if (drag && geo) {
    const dx = p.x - drag.x, dy = p.y - drag.y;
    if (drag.z === "y") view.ys = Math.max(0.05, Math.min(20, drag.ys * Math.exp(dy / 200)));
    else if (drag.z === "x") view.n = Math.max(20, Math.min(1000, Math.round(drag.n * Math.exp(-dx / 200))));
    else { view.off = drag.off + Math.round(dx / (geo.PW / view.n)); view.py = drag.py + dy / geo.MH; }
    hover = null; return draw();
  }
  const z = zone(p); cv.style.cursor = z === "y" ? "ns-resize" : z === "x" ? "ew-resize" : "";
  hover = z ? null : p; draw();
};
$("#cv").onpointerleave = () => { hover = null; draw(); };
$("#cv").ondblclick = () => { home(); draw(); };
const home = () => { view.n = 140; view.py = 0; view.ys = 1; const bar = DUR[bt()], end = plan ? plan.d0 + plan.until * 36e5 : 0, now = cs.at(-1)?.t ?? 0;
  view.off = -Math.max(30, tf === bt() && end > now ? Math.min(48, Math.ceil((end - now) / bar) + 4) : 0); }; // chừa chỗ bên phải ≥ 30 nến, đủ thấy hết giờ vào lệnh
$("#cv").onwheel = (e) => { e.preventDefault(); view.n = Math.max(30, Math.min(1000, Math.round(view.n * (e.deltaY > 0 ? 1.15 : 0.87)))); draw(); };
addEventListener("resize", draw);

/** Zigzag đỉnh/đáy sóng (lọc nhiễu 3×ATR) + Fibo hồi của sóng gần nhất, vùng vàng 50–61.8 %. Chỉ tham khảo, bot không dùng. */
function fibBoxes(C) {
  const f = I.fibo(C);
  if (!f) return [];
  const i2 = C.length + 6, L = (k) => f.levels.find((x) => x.k === k).price;
  const path = { path: f.waves.map((w) => [w.i, w.price, w.type === "high" ? (w.live ? "Đỉnh?" : "Đỉnh") : (w.live ? "Đáy?" : "Đáy"), w.type === "low"]), color: "accent", w: 1.5 };
  return [path, { i1: f.i, i2, top: Math.max(L(0.5), L(0.618)), bottom: Math.min(L(0.5), L(0.618)), color: "warn", alpha: 0.12 },
    ...f.levels.map(({ k, price }) => ({ i1: f.i, i2, top: price, bottom: price, color: k === 0.618 ? "warn" : "muted", edge: true, dash: k % 1 ? [3, 3] : [],
      label: `Fibo ${(k * 100).toFixed(1).replace(".0", "")} %${k === 0 ? (f.up ? " (đỉnh)" : " (đáy)") : k === 1 ? (f.up ? " (đáy)" : " (đỉnh)") : ""}` }))];
}

/** Lệnh thật đã đóng: đường nối điểm mở → điểm đóng, nhãn lãi/lỗ USD (gồm phí). Lệnh đang mở: lãi thả nổi nằm ở nhãn vị thế. */
const usd = (v) => `${v > 0 ? "+" : ""}${nf.format(v)} USD`;
// Lệnh giấy HF (auto.hf): vùng SL/TP như lệnh bot, nhãn "Giấy". r tính theo R (SL = TP nên ±1R).
function paperTrades() {
  const H = auto.hf, at = (t) => cs.findLastIndex((c) => c.t <= t), R = (o) => Math.abs(o.e - o.sl);
  if (!H) return [];
  return [...(H.o ? [{ ...H.o, x: null }] : []), ...(H.h ?? [])].map((o) => ({ at: at(o.t), exitAt: o.x == null ? null : at(o.x), entry: o.e, sl: o.sl, tp: o.tp, dir: o.buy ? "bull" : "bear", r: o.p == null ? null : o.p / R(o), tag: "Giấy " }))
    .filter((t) => t.at >= 0);
}

function realPaths() {
  const at = (t) => cs.findLastIndex((c) => c.t <= Date.parse(t)), by = {}, out = [];
  for (const d of dealList) if (d.instrument === auto.ins && d.position_id) (by[d.position_id] ??= []).push(d);
  for (const ds of Object.values(by)) {
    const o = ds.find((d) => d.type === "open"), cl = ds.filter((d) => d.type === "close").sort((x, y) => Date.parse(x.create_time) - Date.parse(y.create_time));
    const i1 = o && at(o.create_time), c = cl.at(-1), pl = cl.reduce((s, d) => s + num(d.profit?.amount) + num(d.commission), 0), sell = o?.direction === "sell";
    if (i1 >= 0 && c) out.push({ path: [[i1, num(o.price), `${DIR[o.direction]} ${o.volume}`, !sell], [at(c.create_time), num(c.price), usd(pl), sell]], color: pl >= 0 ? "up" : "down", w: 2, dash: [5, 3] });
  }
  return out;
}

/** Mô phỏng + kế hoạch giống bot: chỉ tín hiệu cùng chiều cấu trúc H4 (nến H4 đã đóng lúc nến M15 phá đóng), 1 lệnh cùng lúc.
 * ponytail: mô phỏng vào giá đóng nến phá (bot đặt Limit, có thể không khớp); chưa có nến H4 thì không lọc. */
const BOT = { rr: 3, until: 16 }; // giống server.mjs (rr gán cứng, SYMS.XAUUSD.until)
function sim() {
  const closed = cs.slice(0, -1), H = big.H4 ?? [], memo = {};
  const h4 = (T) => (memo[Math.floor(T / 144e5)] ??= (() => { const C = H.filter((x) => x.t + 144e5 <= T); return C.length > 60 ? I.structure(C, I.swings(C)).trend : null; })());
  const ok = (s) => { const v = h4(closed[s.i].t + DUR[bt()]); return v == null || v === (s.dir === "bull" ? 1 : -1); };
  trades = I.backtest(closed, I.asiaBO(closed, { once: false, ...BOT }).list.filter(ok)).trades;
  plan = I.asiaPlan(closed, Date.now(), { ok, ...BOT });
  if (plan) plan.h4 = h4(Date.now());
  boxes = plan ? planBoxes(plan, cs.at(-1).t - cs.at(-2).t) : [];
}

/** Bảng đa khung: mỗi khung cấu trúc / EMA / EMA200 / sóng / RSI + nhận định chung (khung lớn nặng hơn). */
const W = { M1: 0.5, M5: 1, M15: 1, H1: 2, H4: 3, D1: 3 };
function mtf() {
  const arrow = (d) => (d > 0 ? `<span class="up">▲ tăng</span>` : d < 0 ? `<span class="down">▼ giảm</span>` : `<span class="muted">— ngang</span>`);
  const rows = [], tot = { s: 0, w: 0 };
  for (const k of TFS) {
    const C = (k === bt() ? cs : big[k] ?? []).slice(0, -1);
    if (C.length < 60) { rows.push([k, "đang tải…", "", "", "", "", ""]); continue; }
    const v = I.tfView(C), f = v.fib;
    tot.s += (v.score / 4) * W[k]; tot.w += W[k];
    rows.push([`<b>${k}</b>`, arrow(v.trend), arrow(v.ema), arrow(v.e200),
      f ? `${arrow(f.up ? 1 : -1)} ${px(f.from)}→${px(f.to)}, hồi ${Math.round(f.at * 100)} %${f.at >= 0.5 && f.at <= 0.618 ? " <span class='warn'>(vùng vàng)</span>" : f.at > 1 ? " <span class='warn'>(phá gốc sóng)</span>" : ""}` : "—",
      v.rsi == null ? "—" : `${v.rsi.toFixed(0)}${v.rsi > 70 ? " quá mua" : v.rsi < 30 ? " quá bán" : ""}`, tone(v.score, String)]);
  }
  const g = tot.w ? tot.s / tot.w : 0, h4 = big.H4?.length > 60 ? I.tfView(big.H4.slice(0, -1)).trend : 0;
  const say = g > 0.35 ? `<b class="up">Nghiêng TĂNG</b>` : g < -0.35 ? `<b class="down">Nghiêng GIẢM</b>` : `<b>Lưỡng lự / đi ngang</b>`;
  $("#t-mtf").innerHTML = table(["Khung", "Cấu trúc", "EMA 20/50", "EMA 200", "Sóng", "RSI", "Điểm"], rows, [6]) +
    `<p style="margin:10px 0 0">Tổng thể: ${say}. ${h4 ? `Bot chỉ <b>${h4 > 0 ? "Mua" : "Bán"}</b> (theo H4).` : "H4 chưa rõ → bot không vào."}</p>
     <p class="note">Bot chỉ dùng cột Cấu trúc của H4, còn lại để tham khảo.</p>`;
}

/** Hộp vẽ kế hoạch: vùng phiên Á + 2 vùng TP dự kiến kéo tới hết giờ vào lệnh (nằm trong tương lai). */
function planBoxes(p, bar) {
  const at = (t) => p.a + (t - cs[p.a].t) / bar, end = at(p.d0 + p.until * 36e5) - 1, i1 = p.b, out = [];
  out.push({ i1: p.a, i2: p.b - 1, top: p.hi, bottom: p.lo, color: "accent", alpha: 0.1, edge: true, label: "Vùng phiên Á" });
  if (Date.now() >= p.d0 + p.until * 36e5) return out; // hết giờ vào lệnh
  const s = Math.max(i1, cs.length - 1), no = (d) => (p.h4 === -d ? " (bỏ qua)" : ""), al = (d) => (p.h4 === -d ? 0.05 : 0.14);
  out.push({ i1: s, i2: end, top: p.buy.tp, bottom: p.buy.entry, color: "up", alpha: al(1), edge: true, label: `Mua · TP ${px(p.buy.tp)}${no(1)}` });
  out.push({ i1: s, i2: end, top: p.sell.entry, bottom: p.sell.tp, color: "down", alpha: al(-1), edge: true, below: true, label: `Bán · TP ${px(p.sell.tp)}${no(-1)}` });
  out.push({ i1: s, i2: end, top: p.mid, bottom: p.mid, color: "warn", edge: true, dash: [6, 4], label: `SL ${px(p.mid)}` });
  return out;
}

function planCard(p, eq, risk, size, busy) {
  if (!p) return ["", `<p class="muted">Hôm nay chưa có nến (cuối tuần / thị trường nghỉ).</p>`];
  const open = hm(p.d0 + p.from * 36e5), close = hm(p.d0 + p.until * 36e5), h4 = p.h4 > 0 ? "Tăng → chỉ Mua" : p.h4 < 0 ? "Giảm → chỉ Bán" : "chưa rõ → không vào";
  const zone = `<div class="zone"><span>Vùng phiên Á</span><b>${px(p.lo)} – ${px(p.hi)}</b><small>${pips(p.hi - p.lo)} pip${p.state === "range" ? ", còn mở rộng" : ""}</small></div>`;
  const note = `<p class="note">H4: <b>${h4}</b>. Chỉ 1 lệnh cùng lúc. Limit chưa khớp tới ${close} thì hủy.${busy ? ` <span class="warn">Đang có lệnh mở.</span>` : ""}</p>`;
  const side = (k, name, q, cond, off) => {
    const z = I.sizing({ balance: eq, entry: q.entry, sl: q.sl, ...size, riskPct: risk.pct, maxPct: risk.max });
    return `<div class="side ${k}${off ? " off" : ""}"><h3>${name}${off ? " · bỏ qua (ngược H4)" : ""}</h3>${kv([["1. Chờ", cond], ["2. Đặt Limit", `giữa giá đóng và ${px(q.entry)}`], ["3. Giá không hồi", `hủy lúc ${close}`],
      ["SL", `${px(q.sl)} <small class="muted">giữa vùng</small>`], ["TP ≈", px(q.tp)], ["Lot ≈", z.err ? `<span class="err">${esc(z.err)}</span>` : z.lot],
      ["Thua / thắng ≈", z.err ? "—" : `<span class="down">−${nf.format(z.risk)}</span> / <span class="up">+${nf.format(z.risk * BOT.rr)}</span> $`]])}</div>`;
  };
  const head = { range: `Đang tạo vùng, tới ${open}`, wait: `Chờ giá phá vùng, tới ${close}`, done: "Đã có tín hiệu hôm nay", over: `Hết giờ · mai từ ${open}` }[p.state];
  if (p.sig) {
    const s = p.sig, e = I.exitOf(s, cs.slice(0, -1), s.i + 1), res = e ? (e.r > 0 ? `<span class="up">Chạm TP</span>` : `<span class="down">Chạm SL</span>`) : "Đang chạy";
    return [head, zone + `<div class="plan"><div class="side ${s.dir === "bull" ? "buy" : "sell"}"><h3>${s.dir === "bull" ? "▲ MUA" : "▼ BÁN"} lúc ${hm(s.t + DUR[bt()])}</h3>${kv([["Limit", px(s.lim)], ["SL", px(s.sl)], ["TP", px(s.tp)], ["Theo chart", res]])}</div></div>` + note];
  }
  if (p.state === "over") return [head, zone + `<p class="note">Hôm nay giá không phá vùng trước ${close} → không có lệnh.</p>`];
  return [head, zone + `<div class="plan">${side("buy", "▲ MUA", p.buy, `nến ${bt()} đóng trên ${px(p.hi)}`, p.h4 === -1)}${side("sell", "▼ BÁN", p.sell, `nến ${bt()} đóng dưới ${px(p.lo)}`, p.h4 === 1)}</div>` + note];
}

/** Tab Phiên Mỹ: lệnh giấy bot ghi (không vào thật). */
function usCard(list = []) {
  const done = list.filter((p) => p.fill && p.r != null), win = done.filter((p) => p.r > 0).length, R = done.reduce((s, p) => s + p.r, 0);
  const res = (p) => p.r == null ? (p.fill ? "Đang chạy" : "Chờ khớp") : p.r > 0 ? `<span class="up">+${p.rr}R</span>` : p.r < 0 ? `<span class="down">−1R</span>` : `<span class="muted">Không khớp</span>`;
  return `<p style="margin:0 0 6px"><b>Chỉ ghi, KHÔNG vào lệnh.</b> Theo dõi 1–2 tháng rồi mới quyết định bật.</p>
    <p class="note" style="margin:0 0 12px">19–23h: giá quét qua đỉnh/đáy trong ngày rồi quay đầu → đặt Limit ngược lại, SL sau râu quét, TP 2R.</p>
    <div class="zone"><span>Kết quả</span><b>${done.length} lệnh · thắng ${win} · ${tone(R, (v) => v.toFixed(1))} R</b></div>
    <div class="scroll" style="margin-top:10px">${table(["Ngày", "Lệnh", "SL / TP", "Kết quả"], list.map((p) => [new Date(p.t + 3e5).toLocaleString("vi-VN", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }),
      `<span class="${p.dir === "bull" ? "up" : "down"}">${p.dir === "bull" ? "Mua" : "Bán"}</span> ${px(p.lim)}`, `${px(p.sl)}<br>${px(p.tp)}`, res(p)]), [2])}</div>`;
}

let S; // /api/state gần nhất; SSE "snap" thay snapshot rồi vẽ lại, không tải lại
async function refresh() {
  try { const [s, c] = await Promise.all([get("/api/state"), get("/api/candles")]); render(s, c); } catch (e) { $("#status").innerHTML = `<span class="err">${esc(e)}</span>`; }
}
function render(s, c = cs) {
  S = s;
  try {
    const a = s.auto, snap = s.overview?.snapshot ?? {}, st = snap.account_state ?? {}, allPos = snap.positions ?? [], pos = allPos.filter((p) => p.instrument === a.ins), ords = snap.orders ?? [];
    const bal = num(st.balance), eq = num(st.equity);
    auto = a;
    $("#pill").textContent = a.on ? "● ĐANG CHẠY · tiền thật" : "■ TẮT";
    $("#pill").className = `pill ${a.on ? "up" : "down"}`;
    $("#sub").textContent = `${a.ins} ${a.tf} · phá vùng phiên Á`;
    $("#status").innerHTML = `Cập nhật ${when(a.checked)}` + (a.err ? ` · <span class="err">lỗi: ${esc(a.err)}</span>` : "");
    const gain = stats(dealList).net + eq - bal; // lãi lệnh đã đóng + thả nổi; không lấy equity − vốn đầu vì nạp/rút làm sai
    $("#tiles").innerHTML = [["Vốn hiện tại", `${nf.format(eq)} <small>USD</small>`], ["Lãi/lỗ từ lúc bật", `${tone(gain)} <small>${a.start ? tone((gain / a.start) * 100, (v) => v.toFixed(1)) + " %" : ""}</small>`],
      ["Lệnh đang mở", (allPos.length ? `${allPos.length} lệnh · ${tone(eq - bal)}` : "Không") + (ords.some((o) => o.order_type === "limit") ? " <small>+ Limit chờ</small>" : "")],
      ["Rủi ro / lệnh", `${s.risk.pct} % <small>≈ ${nf.format((eq * s.risk.pct) / 100)} $</small>`], ["Lệnh hôm nay", a.day?.n ?? 0]]
      .map(([k, v]) => `<div class="card"><dt>${k}</dt><dd>${v}</dd></div>`).join("");
    $("#t-us").innerHTML = usCard(a.paper);
    const H = a.hf; $("#t-hf").innerHTML = !H ? `<p class="muted">Chưa có dữ liệu.</p>` : `<p style="margin:0 0 6px"><b>Lệnh ảo, KHÔNG dùng tiền.</b> 0,01 lot XAU, vào theo màu nến M1, SL = TP = 2 ATR, tính cả spread.</p>
      ${[["Số dư ảo", `${H.bal.toFixed(1)} USC`], ["Lãi/lỗ", tone(H.bal - 1043.4)], ["Lệnh", `${H.n} · thắng ${H.n ? (H.w / H.n * 100).toFixed(0) : 0} %`], ["Lệnh/ngày", (H.n / Math.max(1, (Date.now() - H.start) / 864e5)).toFixed(0)], ["Spread đã trả", `${H.fee.toFixed(1)} USC`], ["Từ", when(H.start)]].map(([k, v]) => `<div class="zone"><span>${k}</span><b>${v}</b></div>`).join("")}`;
    $("#t-log").innerHTML = table(["Lúc", "Sự kiện"], a.log.map((x) => [when(x.t), `<span class="${x.k === "err" ? "err" : x.k === "ok" ? "up" : x.k === "paper" ? "muted" : ""}">${esc(x.text)}</span>`]));
    mtf(); dealTable();
    if (!c.length) return;
    cs = c; digits = a.d ?? 5; A = I.analyze(cs);
    sim();
    marks = [];
    const add = (price, kind, label) => price > 0 && marks.push({ price, kind, label, fit: true });
    // ponytail: thả nổi = chênh giá × lot × contract, đúng cho cặp báo giá USD (EURUSD); cặp khác cần quy đổi. Lệch nhẹ so với equity (đóng Mua theo bid).
    const fl = (p) => { const l = cs.at(-1), buy = p.direction === "buy", q = buy ? l.c : l.ask ?? l.c;
      return ((buy ? q - num(p.open_price) : num(p.open_price) - q) * num(p.volume) * (a.size?.contract ?? 1e5) + num(p.swap) + num(p.commission)); };
    for (const p of pos) { add(num(p.open_price), "pos", `${DIR[p.direction]} ${p.volume} #${p.position_id} · ${usd(p.pl ?? fl(p))}`); add(num(p.stop_loss_price), "sl", "SL thật"); add(num(p.take_profit_price), "tp", "TP thật"); }
    const g = a.hf?.o; if (g) { add(g.e, "draft", `Giấy ${g.buy ? "Mua" : "Bán"} 0.01 (ảo)`); add(g.sl, "sl", "SL giấy"); add(g.tp, "tp", "TP giấy"); }
    for (const o of ords) if (o.order_type === "limit" && o.instrument === a.ins) add(num(o.price), "order", `Limit ${DIR[o.direction]} ${o.volume} (chờ khớp)`);
    for (const o of ords) if (o.order_type === "sltp" && pos.some((p) => String(p.position_id) === String(o.position_id))) { add(num(o.stop_loss_price), "sl", "SL thật"); add(num(o.take_profit_price), "tp", "TP thật"); }
    const [head, html] = planCard(plan, eq, s.risk, a.size, pos.length > 0);
    $("#pstate").textContent = head; $("#plan").innerHTML = html;
    if (first) home();
    first = false;
    const bt = I.summary(trades);
    $("#cinfo").textContent = `Xanh dương = vùng phiên Á · xanh/đỏ = TP nếu Mua/Bán · vàng = SL. Mô phỏng 10 ngày qua: ${bt.n} lệnh, thắng ${Math.round((bt.winRate ?? 0) * 100)} %. Kéo chart = di chuyển · kéo trục giá/thời gian = giãn · lăn chuột = zoom · nhấp đúp = về mặc định.`;
    draw();
  } catch (e) { $("#status").innerHTML = `<span class="err">${esc(e)}</span>`; }
}
async function bigTF() {
  for (const k of others()) try { big[k] = await get(`/api/candles?tf=${k}`); } catch {}
  refresh(); // có H4 → tính lại mô phỏng/kế hoạch theo lọc H4
}
$("#tfs").innerHTML = TFS.map((k) => `<button data-tf="${k}" class="${k === tf ? "on" : ""}">${k}</button>`).join("");
$("#tfs").onclick = (e) => { const k = e.target.dataset.tf; if (!k) return; tf = k; localStorage.setItem("tf", k); home();
  for (const b of $("#tfs").children) b.className = b.dataset.tf === k ? "on" : ""; draw(); };
async function deals() {
  try {
    const d = await get("/api/deals"), fresh = !dealList.length; dealList = d.deals.filter((x) => x.type !== "balance"); draw(); // chỉ hiện lệnh, bỏ nạp/rút (vẫn lưu trong deals.json)
    if (fresh) refresh(); // ô Lãi/lỗ cần deal
    const s = stats(d.deals), by = new Map();
    // 1 dòng / vị thế: gộp deal mở + (các) deal đóng theo position_id.
    for (const x of dealList.slice().sort((a, b) => Date.parse(a.create_time) - Date.parse(b.create_time))) {
      const p = by.get(x.position_id) ?? by.set(x.position_id, { ins: x.instrument, cl: [] }).get(x.position_id);
      if (x.type === "open") p.o = x; else p.cl.push(x);
    }
    const rows = [...by.values()].map((p) => ({ ...p, t: Date.parse((p.o ?? p.cl[0]).create_time), c: p.cl.at(-1), pl: p.cl.reduce((v, x) => v + num(x.profit?.amount) + num(x.commission), 0) })).sort((a, b) => b.t - a.t);
    $("#dinfo").textContent = `${s.trades} lệnh, thắng ${s.winRate == null ? "—" : Math.round(s.winRate * 100) + " %"}, ròng ${nf.format(s.net)} USD`;
    dRows = rows; dealTable();
  } catch (e) { $("#dinfo").textContent = String(e); }
}
// 2 tab: "Lệnh đang mở" lấy thẳng từ snapshot (lãi/lỗ thả nổi server tính, SSE 2 giây/lần); "Lịch sử đã chốt" = vị thế đã đóng từ deals.
let dRows = [];
function dealTable() {
  const snap = S?.overview?.snapshot ?? {}, pos = (snap.positions ?? []).slice().sort((a, b) => Date.parse(b.create_time) - Date.parse(a.create_time));
  const sltp = (p, k) => num(p[k]) || num((snap.orders ?? []).find((o) => o.order_type === "sltp" && String(o.position_id) === String(p.position_id))?.[k]);
  const tot = pos.reduce((v, p) => v + (p.pl ?? 0), 0);
  $("#b-open").innerHTML = `Lệnh đang mở (${pos.length})`;
  $("#t-open").innerHTML = pos.length ? table(["Mở lúc", "Mã", "Hướng", "Lot", "Giá mở", "SL / TP", "Lãi/lỗ"],
    pos.map((p) => [when(p.create_time), esc(p.instrument), `<span class="${p.direction === "buy" ? "up" : "down"}">${DIR[p.direction]}</span>`, esc(p.volume), esc(p.open_price),
      `${sltp(p, "stop_loss_price") || "—"} / ${sltp(p, "take_profit_price") || "—"}`, p.pl != null ? tone(p.pl) : "…"]).concat([["", "", "", "", "", "<b>Tổng</b>", `<b>${tone(tot)}</b>`]]), [3, 4, 6])
    : `<p class="muted">Không có lệnh đang mở.</p>`;
  $("#t-deals").innerHTML = table(["Mở lúc", "Mã", "Hướng", "Lot", "Giá mở → đóng", "Đóng lúc", "Lãi/lỗ"],
    dRows.filter((p) => p.c).map((p) => [when(p.t), esc(p.ins), esc(p.o ? DIR[p.o.direction] : DIR[p.c.direction === "buy" ? "sell" : "buy"]), esc((p.o ?? p.c).volume),
      `${esc(p.o?.price ?? "?")} → ${esc(p.c.price)}`, when(p.c.create_time), tone(p.pl)]), [3, 4, 6]);
}
// Giá realtime qua SSE (~2 giây/lần): cập nhật nến cuối khung bot và các khung khác (hết nến thì mở nến mới); nến bot mới mở → tính lại kế hoạch/lệnh.
function live() {
  const es = new EventSource("/api/live");
  es.onmessage = (e) => {
    const nw = JSON.parse(e.data), last = cs.at(-1)?.t;
    if (!cs.length || !nw.length) return;
    I.mergeBars(cs, nw);
    const p = nw.at(-1).c;
    for (const k of others()) { const C = big[k], b = C?.at(-1); if (!b) continue; if (Date.now() < b.t + DUR[k]) { b.c = p; b.h = Math.max(b.h, p); b.l = Math.min(b.l, p); } else if (k[0] !== "D" && k !== "H4") C.push({ t: Math.floor(Date.now() / DUR[k]) * DUR[k], o: p, h: p, l: p, c: p }); }
    if (cs.at(-1).t !== last) return refresh();
    A = I.analyze(cs); draw();
  };
  $("#live").hidden = false;
  es.addEventListener("snap", (e) => { if (S?.overview) { S.overview.snapshot = JSON.parse(e.data); render(S); } });
  es.addEventListener("deals", deals);
  es.onerror = () => ($("#live").textContent = "● mất kết nối realtime, đang nối lại…");
  es.onopen = () => ($("#live").textContent = "● realtime");
}
refresh().then(bigTF); deals(); live(); // bigTF cần auto.tf từ refresh
setInterval(refresh, 60e3); setInterval(deals, 60e3); // dự phòng; vị thế/vốn/lệnh đã đẩy qua SSE setInterval(bigTF, 60e3);
setInterval(() => hover || draw(), 1e3); // đếm ngược đóng nến; đang rê chuột thì mousemove tự vẽ
