import { stats, dayKey, num } from "./stats.js";
import * as I from "./indicators.js";
import { drawChart, ticks, palette, SERIES } from "./chart.js";

const { invoke } = window.__TAURI__.core;
const $ = (s) => document.querySelector(s);
// append() chèn text node, không parse HTML: an toàn với dữ liệu API
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter((k) => k != null && k !== false));
  return e;
};
const sv = (tag, attrs = {}, ...kids) => {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
};

// ---------- Nhãn & định dạng ----------
const DEAL_TYPE = { open: "Mở lệnh", close: "Đóng lệnh", balance: "Nạp/Rút", null_compensation: "Bù số dư âm",
  swap_fee: "Phí swap", admin_fee: "Phí quản lý", dividend: "Cổ tức", exness_dollar: "Exness Dollar" };
const DIR = { buy: "Mua", sell: "Bán" };
const ORDER_TYPE = { market: "Thị trường", stop: "Stop", limit: "Limit", sltp: "SL/TP" };
const TRADE_MODE = { enabled: "Được phép", trading_disabled: "Bị tắt" };
const ACC_STATUS = { active: "Hoạt động", close_only: "Chỉ được đóng lệnh" };
const EXEC = { instant: "Instant", market: "Market", undefined: "—" };
const PERIODS = [["today", "Hôm nay"], ["7", "7 ngày"], ["30", "30 ngày"], ["month", "Tháng này"], ["all", "Toàn bộ"]];

const nf = new Intl.NumberFormat("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat("vi-VN", { notation: "compact", maximumFractionDigits: 1 });
let cur = ""; // tiền tệ tài khoản đang xem
const money = (v, signed) => v == null || !isFinite(v) ? "—" : `${signed && v > 0 ? "+" : ""}${nf.format(v)} ${cur}`.trim();
const tone = (v) => (v > 0 ? "up" : v < 0 ? "down" : "");
const signed = (v) => el("span", { className: tone(v) }, money(v, true));
const pct = (v) => (v == null ? "—" : `${nf.format(v * 100)} %`);
const when = (t) => (t ? new Date(t).toLocaleString("vi-VN") : "—");
const lev = (v) => { const n = num(v); return n >= 1e9 ? "Không giới hạn" : n ? `1:${n}` : "—"; };

// ---------- Trạng thái ----------
let accounts = [], selected = null, tab = "overview", period = "30", fIns = "", fType = "";
const cache = {}; // account_id -> { overview, ovErr, ovLoading, at, deals, syncedTo, dealErr, syncing }

async function refreshList() {
  accounts = await invoke("list_accounts");
  $("#list").replaceChildren(...accounts.map((a) => {
    const b = el("button", { onclick: () => select(a.account_id) }, a.name, el("small", {}, `#${a.account_id}`));
    b.setAttribute("aria-current", String(a.account_id === selected));
    return el("li", {}, b);
  }));
  if (!accounts.length) {
    selected = null;
    $("#main").replaceChildren(el("div", { className: "empty muted" }, "Chưa có tài khoản. Bấm + Thêm để kết nối."));
  }
}

function load(id, rediscover = false) {
  const c = (cache[id] ??= {});
  c.ovLoading = true;
  render();
  invoke("fetch_overview", { accountId: id, rediscover })
    .then((v) => { c.overview = v; c.ovErr = null; c.at = new Date(); })
    .catch((e) => { c.ovErr = String(e); })
    .finally(() => { c.ovLoading = false; refreshList().then(render); });
}

function sync(id) {
  const c = (cache[id] ??= {});
  if (c.syncing) return;
  c.syncing = true;
  render();
  invoke("sync_deals", { accountId: id })
    .then((v) => { c.deals = v.deals; c.syncedTo = v.synced_to; c.dealErr = v.error; })
    .catch((e) => { c.dealErr = String(e); })
    .finally(() => { c.syncing = false; render(); });
}

function select(id) {
  selected = id; fIns = ""; fType = "";
  const c = cache[id];
  refreshList();
  if (!c?.overview) load(id);
  if (!c?.deals) sync(id);
  render();
}

// ---------- Khung trang ----------
function render() {
  const a = accounts.find((x) => x.account_id === selected);
  if (!a) return;
  const c = cache[selected] ?? {};
  cur = c.overview?.account?.settings?.currency ?? "";
  const btn = (text, k, fn, dis) => el("button", { className: `btn ${k}`, onclick: fn, disabled: !!dis }, text);
  const busy = c.ovLoading ? "Đang tải..." : c.syncing ? "Đang đồng bộ lịch sử..." : c.at ? `Cập nhật ${c.at.toLocaleTimeString("vi-VN")}` : "";
  const nw = paper(selected).unseen;
  const tl = el("div", { role: "tablist" }, ...[["overview", "Tổng quan"], ["trade", "Giao dịch"], ["paper", `Paper trading${nw ? ` (${nw} lệnh mới)` : ""}`], ["auto", auto(selected).on ? "● Auto trade" : "Auto trade"], ["history", "Lịch sử giao dịch"], ["stats", "Thống kê"]].map(([k, t]) => {
    const b = el("button", { role: "tab", onclick: () => { tab = k; render(); } }, t);
    b.setAttribute("aria-selected", String(tab === k));
    return b;
  }));
  const body = tab === "overview" ? overview(a, c) : tab === "trade" ? trade(a, c) : tab === "paper" ? paperView(a) : tab === "auto" ? autoView(a) : tab === "history" ? history(c) : statsView(c);
  const main = $("#main"), top = main.scrollTop;
  // Giữ ô đang gõ khi vẽ lại (làm mới tự động không cướp focus).
  const fid = document.activeElement?.id, sel = document.activeElement?.selectionStart;
  main.replaceChildren(
    el("div", { className: "row" },
      el("div", {}, el("h1", {}, a.name), el("div", { className: "muted" }, `#${a.account_id}${cur ? ` · ${cur}` : ""}`)),
      el("span", { className: "spacer" }),
      el("span", { className: "muted", role: "status" }, busy),
      btn("Làm mới", "primary", () => { load(a.account_id); sync(a.account_id); }, c.ovLoading || c.syncing),
      btn("Xóa", "danger", () => remove(a))),
    c.msg ? el("p", { className: c.msg.busy ? "muted" : c.msg.ok ? "st-good" : "err", role: "status" }, c.msg.text, " ",
      !c.msg.busy && el("button", { className: "btn", onclick: () => { c.msg = null; render(); } }, "Ẩn")) : "",
    ...guard(selected, c).map((t) => el("p", { className: "err", role: "alert" }, t)),
    tl,
    el("div", { role: "tabpanel" }, ...body));
  main.scrollTop = top;
  const f = fid && document.getElementById(fid);
  if (f && f.tagName === "INPUT") { f.focus(); if (sel != null) f.setSelectionRange(sel, sel); }
  if (tab === "trade") requestAnimationFrame(drawT);
}

/** Canh gác tiền thật: vị thế thiếu SL, lỗ trong ngày vượt giới hạn. Hiện trên mọi tab. */
function guard(id, c) {
  const snap = c.overview?.snapshot;
  if (!snap) return [];
  const eq = num(snap.account_state?.equity), k = `day:${id}`, today = new Date().toDateString();
  let day = JSON.parse(localStorage.getItem(k) ?? "null");
  if (day?.d !== today) localStorage.setItem(k, JSON.stringify((day = { d: today, eq })));
  const loss = day.eq ? ((day.eq - eq) / day.eq) * 100 : 0;
  const noSL = (snap.positions ?? []).filter((p) => !num(p.stop_loss_price) && !(snap.orders ?? []).some((o) => o.order_type === "sltp" && String(o.position_id) === String(p.position_id) && num(o.stop_loss_price)));
  const out = [
    ...noSL.map((p) => `⚠ Vị thế #${p.position_id} ${p.instrument} ${DIR[p.direction] ?? ""} ${p.volume} lot KHÔNG có Stop Loss — đặt SL ngay (Tổng quan → SL/TP).`),
    RISK.dayLoss > 0 && loss >= RISK.dayLoss && `✕ Đã lỗ ${nf.format(loss)} % trong ngày (equity ${money(day.eq)} → ${money(eq)}), vượt giới hạn ${RISK.dayLoss} %. Dừng giao dịch hôm nay.`,
  ].filter(Boolean);
  document.title = out.length ? `⚠ ${out.length} cảnh báo — Exness Manager` : "Exness Manager";
  return out;
}

const act = (text, fn, k = "") => el("button", { className: `btn sm ${k}`, onclick: fn, disabled: !!cache[selected]?.msg?.busy }, text);
const tile = (label, value, sub, k = "") => el("div", { className: "tile" },
  el("dt", {}, label), el("dd", { className: k }, value, sub ? el("small", {}, sub) : null));

function table(head, rows, numCols = []) {
  if (!rows.length) return el("p", { className: "muted" }, "Không có dữ liệu.");
  const td = (tag, v, i) => el(tag, { className: numCols.includes(i) ? "n" : "" }, v instanceof Node ? v : String(v ?? "—"));
  return el("div", { className: "scroll" }, el("table", {},
    el("thead", {}, el("tr", {}, ...head.map((h, i) => td("th", h, i)))),
    el("tbody", {}, ...rows.map((r) => el("tr", {}, ...r.map((v, i) => td("td", v, i)))))));
}

// ---------- Tổng quan ----------
function overview(a, c) {
  if (!c.overview) return [el("p", { className: c.ovErr ? "err" : "muted" }, c.ovErr ? `Lỗi: ${c.ovErr}` : "Đang tải...")];
  const { account, snapshot, snapshot_error } = c.overview;
  const st = account.settings ?? {}, s = snapshot?.account_state ?? {};
  const bal = num(s.balance), eq = num(s.equity), used = num(s.used_margin);
  const level = used ? (eq / used) * 100 : null;
  const mc = num(st.margin_call_level), so = num(st.stopout_level);
  const [rk, rt] = level == null ? ["st-good", "✓ Không dùng margin"] : level <= so ? ["st-bad", "✕ Dưới mức stop out"]
    : level <= mc ? ["st-warn", "⚠ Dưới mức margin call"] : ["st-good", "✓ An toàn"];
  const positions = snapshot?.positions ?? [], orders = snapshot?.orders ?? [];

  const alerts = [
    st.trade_mode === "trading_disabled" && "✕ Tài khoản đang bị tắt giao dịch (lịch sử và snapshot không khả dụng).",
    st.account_status === "close_only" && "⚠ Tài khoản chỉ được đóng lệnh, không mở lệnh mới.",
    level != null && level <= mc && `${rt}: margin level ${nf.format(level)} % (margin call ${mc} %, stop out ${so} %).`,
    snapshot_error && `Không đọc được snapshot: ${snapshot_error}`,
    c.ovErr && `Lần tải gần nhất lỗi: ${c.ovErr}`,
  ].filter(Boolean).map((t) => el("p", { className: "err", role: "alert" }, t));

  return [
    ...alerts,
    el("h2", {}, "Tài sản"),
    el("dl", { className: "tiles" },
      tile("Số dư", money(bal)),
      tile("Equity", money(eq)),
      tile("Lãi/lỗ đang thả nổi", money(eq - bal, true), "Equity − Số dư", tone(eq - bal)),
      tile("Margin đã dùng", money(used)),
      tile("Margin tự do", money(eq - used)),
      tile("Margin level", level == null ? "—" : `${nf.format(level)} %`, el("span", { className: rk }, rt)),
      tile("Đòn bẩy", lev(st.leverage)),
      tile("Vị thế đang mở", String(positions.length), `${orders.length} lệnh chờ`)),
    el("h2", {}, `Vị thế đang mở (${positions.length})`),
    table(["Mã", "Hướng", "Khối lượng", "Giá mở", "Swap", "Hoa hồng", "Mở lúc", "Position ID", "Thao tác"],
      positions.map((p) => [p.instrument, DIR[p.direction] ?? p.direction, p.volume, p.open_price, signed(num(p.swap)), signed(num(p.commission)), when(p.create_time), p.position_id,
        el("span", { className: "row" }, act("SL/TP", () => sltpPos(a, p, orders)), act("Đóng", () => closePos(a, p), "danger"))]),
      [2, 3, 4, 5]),
    el("h2", {}, `Lệnh chờ (${orders.length})`),
    table(["Mã", "Loại", "Hướng", "Khối lượng", "Giá", "SL", "TP", "Đặt lúc", "Thao tác"],
      orders.map((o) => [o.instrument, ORDER_TYPE[o.order_type] ?? o.order_type, DIR[o.direction] ?? o.direction, o.volume, o.price, o.stop_loss_price, o.take_profit_price, when(o.create_time),
        act("Hủy", () => cancelOrd(a, o), "danger")]),
      [3, 4, 5, 6]),
    el("h2", {}, "Thông tin tài khoản"),
    el("dl", { className: "info" }, ...[
      ["Tên tài khoản", account.account_name], ["Account ID", account.account_id], ["Tiền tệ", st.currency],
      ["Ngày mở", when(account.create_date)], ["Giao dịch", TRADE_MODE[st.trade_mode] ?? st.trade_mode],
      ["Trạng thái", ACC_STATUS[st.account_status] ?? st.account_status], ["Khớp lệnh", EXEC[st.execution_mode] ?? st.execution_mode],
      ["Margin call", `${mc} %`], ["Stop out", `${so} %`], ["Gateway", a.gateway], ["Access Point", a.access_point ?? "—"],
    ].flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, String(v ?? "—"))])),
    el("div", { className: "row" }, el("button", { className: "btn", onclick: () => load(a.account_id, true), disabled: !!c.ovLoading }, "Discovery lại Access Point")),
  ];
}

// ---------- Lọc ----------
function periodStart() {
  const n = new Date(), d0 = new Date(n.getFullYear(), n.getMonth(), n.getDate());
  const back = (k) => new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() - k).getTime();
  return { today: d0.getTime(), 7: back(6), 30: back(29), month: new Date(n.getFullYear(), n.getMonth(), 1).getTime(), all: 0 }[period];
}

function select_(label, value, opts, on) {
  return el("select", { ariaLabel: label, onchange: (e) => { on(e.target.value); render(); } },
    ...opts.map(([v, t]) => el("option", { value: v, selected: v === value }, t)));
}

function dealsHeader(c, extra = []) {
  if (!c.deals) return [el("p", { className: c.dealErr ? "err" : "muted" }, c.dealErr ? `Lỗi: ${c.dealErr}` : "Đang đồng bộ lịch sử...")];
  return [
    el("div", { className: "row" }, select_("Khoảng thời gian", period, PERIODS, (v) => (period = v)), ...extra),
    el("p", { className: "muted" }, `Lịch sử được lưu trên máy (API Exness chỉ trả khoảng 30 ngày gần nhất). Đồng bộ lúc ${when(c.syncedTo * 1000)}.`),
    c.dealErr && el("p", { className: "err" }, `Đồng bộ lỗi, đang hiển thị dữ liệu đã lưu: ${c.dealErr}`),
  ];
}

// ---------- Lịch sử ----------
function history(c) {
  const all = c.deals ?? [];
  const ins = [...new Set(all.map((d) => d.instrument).filter(Boolean))].sort();
  const head = dealsHeader(c, [
    select_("Mã", fIns, [["", "Tất cả mã"], ...ins.map((i) => [i, i])], (v) => (fIns = v)),
    select_("Loại", fType, [["", "Tất cả loại"], ...Object.entries(DEAL_TYPE)], (v) => (fType = v)),
  ]);
  if (!c.deals) return head;
  const from = periodStart();
  const rows = all
    .filter((d) => Date.parse(d.create_time) >= from && (!fIns || d.instrument === fIns) && (!fType || d.type === fType))
    .sort((x, y) => Date.parse(y.create_time) - Date.parse(x.create_time));
  return [...head, el("h2", {}, `${rows.length} giao dịch`),
    table(["Thời gian", "Loại", "Mã", "Hướng", "Khối lượng", "Giá", "Lãi/lỗ", "Hoa hồng", "Position ID"],
      rows.map((d) => [when(d.create_time), DEAL_TYPE[d.type] ?? d.type, d.instrument, DIR[d.direction], d.volume, d.price,
        d.type === "open" ? "—" : signed(num(d.profit?.amount)), signed(num(d.commission)), d.position_id]),
      [4, 5, 6, 7])];
}

// ---------- Thống kê ----------
function statsView(c) {
  const head = dealsHeader(c);
  if (!c.deals) return head;
  const s = stats(c.deals, periodStart());
  const days = [...s.days.values()];
  const pf = s.profitFactor == null ? "—" : s.profitFactor === Infinity ? "∞" : nf.format(s.profitFactor);
  return [...head,
    el("dl", { className: "tiles" },
      tile("Lãi/lỗ ròng", money(s.net, true), "đã gồm hoa hồng, swap, phí", tone(s.net)),
      tile("Lệnh đã đóng", String(s.trades), `${s.wins} thắng · ${s.losses} thua`),
      tile("Tỉ lệ thắng", pct(s.winRate)),
      tile("Profit factor", pf, "Tổng lãi ÷ tổng lỗ"),
      tile("TB lệnh thắng", money(s.avgWin, true), null, tone(s.avgWin)),
      tile("TB lệnh thua", money(s.avgLoss, true), null, tone(s.avgLoss)),
      tile("Lệnh tốt nhất", money(s.best, true), null, tone(s.best)),
      tile("Lệnh tệ nhất", money(s.worst, true), null, tone(s.worst)),
      tile("Ngày lãi / ngày lỗ", `${days.filter((d) => d.net > 0).length} / ${days.filter((d) => d.net < 0).length}`),
      tile("Hoa hồng", money(s.commission)),
      tile("Swap", money(s.swap)),
      tile("Nạp / Rút", money(s.deposit), `Rút ${money(s.withdraw)}`)),
    el("h2", {}, "Lãi/lỗ theo ngày"),
    dailyChart(fillDays(s.days, periodStart())),
    el("h2", {}, "Lãi/lỗ lũy kế"),
    curveChart(s.curve),
    el("h2", {}, "Chi tiết theo ngày"),
    table(["Ngày", "Lệnh đóng", "Thắng", "Tỉ lệ thắng", "Lãi/lỗ"],
      [...s.days].sort((x, y) => (x[0] < y[0] ? 1 : -1)).map(([k, d]) => [fmtDay(k), d.trades, d.wins, d.trades ? pct(d.wins / d.trades) : "—", signed(d.net)]),
      [1, 2, 3, 4]),
    el("h2", {}, "Theo mã giao dịch"),
    table(["Mã", "Lệnh đóng", "Tỉ lệ thắng", "Lãi/lỗ"],
      [...s.byInstrument].sort((x, y) => y[1].net - x[1].net).map(([k, d]) => [k, d.trades, d.trades ? pct(d.wins / d.trades) : "—", signed(d.net)]),
      [1, 2, 3]),
  ];
}

const fmtDay = (k) => k.split("-").reverse().join("/");

/** Mọi ngày từ đầu khoảng (hoặc ngày có deal đầu tiên) tới hôm nay; ngày trống = 0. */
function fillDays(map, from) {
  const keys = [...map.keys()].sort();
  if (!keys.length) return [];
  const [y, m, d] = keys[0].split("-").map(Number);
  const start = new Date(Math.max(from, new Date(y, m - 1, d).getTime()));
  const end = dayKey(Date.now()), out = [];
  for (let t = new Date(start.getFullYear(), start.getMonth(), start.getDate()); ; t.setDate(t.getDate() + 1)) {
    const k = dayKey(t);
    out.push({ k, ...(map.get(k) ?? { net: 0, trades: 0, wins: 0 }) });
    if (k >= end) return out;
  }
}

// ---------- Biểu đồ (SVG thuần) ----------
const H = 220, PL = 64, PR = 10, PT = 10, PB = 26;

function axes(vals) {
  const W = Math.max(320, $("#main").clientWidth - 80);
  const t = ticks(Math.min(0, ...vals), Math.max(0, ...vals));
  const y = (v) => PT + ((t.at(-1) - v) / (t.at(-1) - t[0])) * (H - PT - PB);
  const svg = sv("svg", { viewBox: `0 0 ${W} ${H}`, role: "img" });
  for (const v of t) {
    svg.append(sv("line", { class: v === 0 ? "base" : "grid", x1: PL, x2: W - PR, y1: y(v), y2: y(v) }),
      sv("text", { x: PL - 8, y: y(v) + 4, "text-anchor": "end" }, compact.format(v)));
  }
  return { svg, W, y };
}

function showTip(ev, ...lines) {
  const t = $("#tip");
  t.replaceChildren(...lines.map((l, i) => (i === 0 ? el("b", {}, l) : el("div", {}, l))));
  t.hidden = false;
  t.style.left = `${Math.min(ev.clientX + 14, innerWidth - t.offsetWidth - 8)}px`;
  t.style.top = `${ev.clientY + 14}px`;
}
const hideTip = () => ($("#tip").hidden = true);

function dailyChart(days) {
  const host = el("div", { className: "chart" });
  if (!days.length) return el("p", { className: "muted" }, "Chưa có giao dịch trong khoảng này.");
  const { svg, W, y } = axes(days.map((d) => d.net));
  svg.setAttribute("aria-label", "Biểu đồ cột lãi/lỗ theo ngày; số liệu chi tiết ở bảng bên dưới");
  const band = (W - PL - PR) / days.length, bw = Math.max(1, Math.min(28, band - 2)), y0 = y(0);
  const every = Math.ceil(days.length / 8);
  days.forEach((d, i) => {
    const x = PL + i * band + (band - bw) / 2, y1 = y(d.net), h = Math.abs(y1 - y0);
    if (h >= 0.5) {
      // Đầu cột bo 4px, chân cột vuông trên baseline.
      const r = Math.min(4, bw / 2, h), s = y1 < y0 ? 1 : -1;
      svg.append(sv("path", { class: d.net > 0 ? "pos" : "neg",
        d: `M${x},${y0}V${y1 + s * r}Q${x},${y1} ${x + r},${y1}H${x + bw - r}Q${x + bw},${y1} ${x + bw},${y1 + s * r}V${y0}Z` }));
    }
    if (i % every === 0) svg.append(sv("text", { x: x + bw / 2, y: H - 6, "text-anchor": "middle" }, fmtDay(d.k).slice(0, 5)));
    const hit = sv("rect", { class: "hit", x: PL + i * band, y: PT, width: band, height: H - PT - PB });
    hit.onpointermove = (ev) => showTip(ev, money(d.net, true), fmtDay(d.k), `${d.trades} lệnh đóng · ${d.wins} thắng`);
    hit.onpointerleave = hideTip;
    svg.append(hit);
  });
  host.append(svg);
  return host;
}

function curveChart(curve, fmt = (v) => money(v, true)) {
  if (curve.length < 2) return el("p", { className: "muted" }, "Cần ít nhất 2 giao dịch để vẽ đường lũy kế.");
  const host = el("div", { className: "chart" });
  const { svg, W, y } = axes(curve.map((p) => p[1]));
  svg.setAttribute("aria-label", "Biểu đồ đường lãi/lỗ lũy kế theo thời gian");
  const t0 = curve[0][0], t1 = curve.at(-1)[0] || t0 + 1;
  const x = (t) => PL + ((t - t0) / (t1 - t0 || 1)) * (W - PL - PR);
  svg.append(sv("path", { class: "line", d: curve.map((p, i) => `${i ? "L" : "M"}${x(p[0])},${y(p[1])}`).join("") }));
  for (let i = 0; i <= 4; i++) {
    const t = t0 + ((t1 - t0) * i) / 4;
    svg.append(sv("text", { x: x(t), y: H - 6, "text-anchor": i === 0 ? "start" : i === 4 ? "end" : "middle" }, new Date(t).toLocaleDateString("vi-VN")));
  }
  const hair = sv("line", { class: "hair", y1: PT, y2: H - PB, visibility: "hidden" });
  const dot = sv("circle", { class: "dot", r: 4, visibility: "hidden" });
  const hit = sv("rect", { class: "hit", x: PL, y: PT, width: W - PL - PR, height: H - PT - PB });
  hit.onpointermove = (ev) => {
    const box = svg.getBoundingClientRect(), mx = ((ev.clientX - box.left) / box.width) * W;
    const p = curve.reduce((b, q) => (Math.abs(x(q[0]) - mx) < Math.abs(x(b[0]) - mx) ? q : b));
    for (const [k, v] of [["x1", x(p[0])], ["x2", x(p[0])]]) hair.setAttribute(k, v);
    dot.setAttribute("cx", x(p[0])); dot.setAttribute("cy", y(p[1]));
    hair.setAttribute("visibility", "visible"); dot.setAttribute("visibility", "visible");
    showTip(ev, fmt(p[1]), when(p[0]), `Giao dịch này: ${fmt(p[2])}`);
  };
  hit.onpointerleave = () => { hideTip(); hair.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); };
  svg.append(hair, dot, hit);
  host.append(svg);
  return host;
}

// ---------- Giao dịch: chart + chỉ báo + đặt lệnh ----------
const TFS = ["M1", "M5", "M15", "M30", "H1", "H4", "D1", "W1"];
const LAYERS = [["ema", "EMA"], ["bb", "Bollinger"], ["smc", "SMC"], ["pa", "Price Action"], ["sr", "Hỗ trợ/Kháng cự"], ["rsi", "RSI"]];
const PA = { pin: "Pin bar", engulf: "Engulfing", inside: "Inside bar" };
const DEC = /^\d+(\.\d+)?$/;
// Giới hạn rủi ro (% số dư); dayLoss/maxDay/floor = 0 là tắt. Người dùng chấp nhận cháy TK 10 USD (2026-11-29) nên mặc định tắt chặn.
// ponytail: pct 10 % = mức lãi cao nhất khi mô phỏng M15 (25/50/100 % lãi ít hơn hoặc cháy); vốn lớn nên hạ 1–2 %.
const RISK = { pct: 10, max: 100, dayLoss: 0, maxDay: 0, floor: 0, minWin: 0, ...JSON.parse(localStorage.getItem("risk") ?? "{}") };
const riskInput = (k, label) => el("label", {}, label, el("input", { id: `risk-${k}`, value: String(RISK[k]), inputMode: "decimal", autocomplete: "off",
  onchange: (e) => { const v = e.target.value.trim() === "" ? NaN : Number(e.target.value); if (k === "pct" ? v > 0 && v <= 100 : v >= 0 && v <= 1000) { RISK[k] = v; localStorage.setItem("risk", JSON.stringify(RISK)); } render(); } }));
const arrow = (d) => el("span", { className: tone(d) }, d > 0 ? "▲ Tăng" : d < 0 ? "▼ Giảm" : "– Trung tính");
const R = (r) => (r == null ? "—" : `${r > 0 ? "+" : ""}${nf.format(r || 0)} R`); // r || 0: tránh "-0"
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let hov = null, geom = null, drag = null;

// Mặc định gọn: chỉ nến + vùng bot chờ + lệnh backtest; lớp khác bật khi cần.
const T = (c) => (c.t ??= { ins: "", tf: "M5", on: { ema: false, bb: false, smc: false, pa: false, sr: false, rsi: false },
  view: { n: 150, off: -15, py: 0 }, form: { side: "buy", type: "market", volume: "", price: "", sl: "", tp: "" },
  bot: { tp: "n", pa: false, show: true } });
// TP: "s<minRR>" = theo cấu trúc (đỉnh/đáy nhịp phá), số = R:R cố định. Bản cũ chỉ lưu rr.
// "f" = TP cấu trúc + Fibo: chỉ vào khi giá hồi ≥ 61.8 % nhịp phá, TP = mở rộng 61.8 % (backtest 29/11: tốt nhất trong nhóm TP cấu trúc trên 7 mã/khung).
// "g" = swing k2, SL sau swing ngoài, hồi ≥ 61.8 %, TP = mở rộng 100 % nhịp, R:R ≥ 2 (backtest BTCUSD M5 42 ngày 18/10–29/11: 2.1 lệnh/ngày, ΣR +61, 4/4 quý lãi;
// bản "f" cùng dữ liệu: dd 88 %, chuỗi thua 12). ponytail: 1 mã 1 khung 42 ngày — chạy lại /tmp/m5st.mjs khi có thêm dữ liệu.
const G = { k: 2, slSwing: true, struct: true, fibMin: 0.618, ext: 1, minRR: 2, keep: 2 }; // keep 2: giữ vùng cũ khi có cú phá mới
// "n" = nhiều lệnh: k3, Pin bar/Engulfing, 3 vùng, SL sau swing, R:R 1:0.5 — 126 ngày: 4.6 lệnh/ngày, thắng 67 %, nhưng 2/3 giai đoạn cháy tài khoản 15 $.
const N = { k: 3, pa: true, keep: 3, rr: 0.5, slSwing: true };
// "a" = phá vỡ vùng phiên Á (I.asiaBO), R:R 1 — EURUSD M15 103 ngày: 0.7 lệnh/ngày, thắng 65 %, rủi ro 20 %: 15.3 → 175 $, sụt tối đa 53 %.
const sig = (cs, tp, pa) => (tp === "a" ? I.asiaBO(cs) : I.signals(cs, sopt(tp, pa)));
const sopt = (tp, pa) => ({ pa, ...(tp === "n" ? N : tp === "g" ? G : tp === "f" ? { struct: true, minRR: 1, fibMin: 0.618, ext: 0.618 } : String(tp)[0] === "s" ? { struct: true, minRR: +tp.slice(1) } : { rr: +tp }) });
const tpName = (tp) => (tp === "a" ? "Phá vùng phiên Á: vùng 00–07 UTC, vào khi nến đóng ngoài vùng (07–16 UTC), SL giữa vùng, R:R 1:1, 1 lệnh/ngày" : tp === "n" ? "Nhiều lệnh: 3 vùng OB, Pin bar/Engulfing, SL sau swing, R:R 1:0.5" : tp === "g" ? "SMC swing: hồi ≥ 61.8 %, SL sau swing, TP mở rộng 100 %, R:R ≥ 2" : tp === "f" ? "TP cấu trúc + Fibo (hồi ≥ 61.8 %, mở rộng 61.8 %)" : String(tp)[0] === "s" ? `TP cấu trúc (R:R ≥ ${tp.slice(1)})` : `R:R 1:${tp}`);

/** Chiến lược + backtest trên nến đã đóng; tính lại khi có nến mới hoặc đổi tham số. */
function strat(t) {
  const key = `${t.ins}|${t.tf}|${t.candles.at(-2)?.t}|${t.bot.tp}|${t.bot.pa}`;
  if (t.S?.key !== key) {
    const cs = t.candles.slice(0, -1); // ponytail: bỏ nến đang chạy để tín hiệu không bị vẽ lại
    const s = sig(cs, t.bot.tp, t.bot.pa);
    t.S = { key, ...s, bt: I.backtest(cs, s.list), n: cs.length };
  }
  return t.S;
}

const toCandles = (r) => (r.candles ?? []).map((x) => { const b = x.bid ?? x; return { t: Date.parse(x.time), o: b.open, h: b.high, l: b.low, c: b.close, ask: x.ask?.close ?? b.close }; });

async function market(id) {
  const t = T((cache[id] ??= {}));
  if (t.loading) return;
  t.loading = true; render();
  try {
    if (!t.instruments) {
      const r = await invoke("list_instruments", { accountId: id });
      t.instruments = (r.instruments ?? []).map((x) => x.instrument ?? x.name ?? x).sort();
      const A = auto(id); // mở tab = xem đúng mã/khung bot đang chạy
      if (A.on) Object.assign(t, { ins: A.ins, tf: A.tf }), Object.assign(t.bot, { tp: A.tp ?? t.bot.tp, pa: !!A.pa });
      t.ins ||= t.instruments.find((x) => x.startsWith("BTCUSD")) ?? t.instruments[0] ?? "";
    }
    if (!t.ins) throw "Tài khoản không có mã giao dịch nào";
    if (t.cond?.instrument !== t.ins) t.cond = await invoke("instrument_conditions", { accountId: id, instrument: t.ins });
    const r = await invoke("fetch_candles", { accountId: id, instrument: t.ins, timeframe: t.tf, count: 1000 });
    t.candles = toCandles(r);
    t.A = t.candles.length ? I.analyze(t.candles) : null;
    t.err = null; t.at = new Date();
    t.form.volume ||= t.cond.volume_min ?? "";
  } catch (e) { t.err = String(e); }
  t.loading = false; render();
}

function drawT() {
  const cv = document.getElementById("tcv"), c = cache[selected], t = c?.t;
  if (!cv || !t?.candles?.length) return;
  const d = t.cond?.point_digits ?? 5, intraday = !/^[DW]/.test(t.tf);
  geom = drawChart(cv, t.candles, t.A, t.on, t.view, marksFor(c, t), hov, {
    price: (p) => p.toFixed(d),
    time: (ms) => {
      const x = new Date(ms);
      return intraday && (x.getHours() || x.getMinutes()) ? x.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })
        : x.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" });
    },
  }, t.bot.show ? strat(t).bt.trades : [], pending(t));
}

/** Các vùng OB bot đang chờ + mức Fibo giá phải hồi tới (khớp `fibMin` của chiến lược). */
function pending(t) {
  const o = sopt(t.bot.tp, t.bot.pa);
  return (strat(t).zones ?? []).map((z) => {
    const seg = t.candles.slice(z.i, -1), hi = Math.max(...seg.map((c) => c.h)), lo = Math.min(...seg.map((c) => c.l)), bull = z.dir === "bull";
    return { ...z, fib: o.fibMin ? (bull ? hi - o.fibMin * (hi - lo) : lo + o.fibMin * (hi - lo)) : null, label: `Bot chờ ${bull ? "MUA" : "BÁN"} ở vùng này` };
  });
}

/** Vị thế, lệnh chờ, SL/TP thật của mã đang xem + giá nháp từ form. */
function marksFor(c, t) {
  const snap = c.overview?.snapshot ?? {}, out = [], f = t.form;
  const add = (price, kind, label, fit) => price > 0 && out.push({ price, kind, label, fit });
  for (const p of snap.positions ?? []) if (p.instrument === t.ins) add(num(p.open_price), "pos", `${DIR[p.direction]} ${p.volume} #${p.position_id}`);
  for (const o of snap.orders ?? []) {
    if (o.instrument && o.instrument !== t.ins) continue;
    if (o.order_type !== "sltp") add(num(o.price), "order", `${ORDER_TYPE[o.order_type]} ${DIR[o.direction] ?? ""} ${o.volume ?? ""}`);
    add(num(o.stop_loss_price), "sl", `SL #${o.position_id ?? o.order_id}`);
    add(num(o.take_profit_price), "tp", `TP #${o.position_id ?? o.order_id}`);
  }
  if (f.type !== "market") add(Number(f.price), "draft", `Giá ${ORDER_TYPE[f.type]} (nháp)`, true);
  add(Number(f.sl), "sl", "SL (nháp)", true);
  add(Number(f.tp), "tp", "TP (nháp)", true);
  return out;
}

function trade(a, c) {
  const t = T(c), id = a.account_id;
  if (!t.instruments && !t.loading && !t.err) queueMicrotask(() => market(id));
  const home = () => Object.assign(t.view, { off: -15, py: 0 });
  const reset = () => { home(); market(id); };
  const pick = (v) => { if (!v) return; t.ins = v; t.grp = I.symbolGroup(v); t.q = ""; Object.assign(t.form, { volume: "", price: "", sl: "", tp: "" }); reset(); };
  const head = el("div", { className: "row" },
    t.instruments && symbolPicker(t, pick),
    select_("Khung thời gian", t.tf, TFS.map((x) => [x, x]), (v) => { t.tf = v; reset(); }),
    el("button", { className: "btn", onclick: () => market(id), disabled: !!t.loading }, t.loading ? "Đang tải..." : "Tải lại"),
    el("span", { className: "spacer" }),
    el("details", { className: "layers" }, el("summary", {}, "Lớp chỉ báo"),
      ...LAYERS.map(([k, label]) => el("label", { className: "chk" },
        el("input", { type: "checkbox", checked: t.on[k], onchange: (e) => { t.on[k] = e.target.checked; render(); } }), label)),
      el("label", { className: "chk" }, el("input", { type: "checkbox", checked: t.bot.show, onchange: (e) => { t.bot.show = e.target.checked; render(); } }), "Lệnh backtest")));
  if (!t.candles?.length) return [head, el("p", { className: t.err ? "err" : "muted" }, t.err ? `Lỗi: ${t.err}` : t.loading ? "Đang tải dữ liệu thị trường..." : "Không có nến.")];

  const cs = t.candles, A = t.A, last = cs.at(-1), d = t.cond?.point_digits ?? 5;
  const fp = (p) => (p == null || !isFinite(p) ? "—" : p.toFixed(d));
  const P = palette();
  const legend = (t.on.ema || t.on.bb) && el("div", { className: "row legend muted" },
    ...SERIES.filter(([k]) => t.on[k === "bb" ? "bb" : "ema"]).map(([, label, ci]) => el("span", {}, el("i", { className: "sw", style: `background:${P[ci]}` }), label)));

  const cv = el("canvas", { id: "tcv", role: "img", ariaLabel: `Biểu đồ nến ${t.ins} ${t.tf}; số liệu ở các bảng bên dưới` });
  const pos = (ev) => { const r = cv.getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top }; };
  cv.onpointerdown = (ev) => { drag = { ...pos(ev), off: t.view.off, py: t.view.py ?? 0 }; cv.setPointerCapture(ev.pointerId); };
  cv.ondblclick = () => { home(); drawT(); };
  cv.onpointerup = () => (drag = null);
  cv.onpointerleave = () => { hov = null; hideTip(); drawT(); };
  cv.onpointermove = (ev) => {
    const { x, y } = pos(ev), cw = geom.PW / Math.min(t.view.n, cs.length);
    if (drag) {
      t.view.off = drag.off + Math.round((x - drag.x) / cw);
      t.view.py = drag.py + (y - drag.y) / geom.MH;
      hov = null; hideTip(); return drawT();
    }
    hov = { x, y }; drawT();
    if (x > geom.PW) return hideTip();
    const i = geom.idx(x), k = cs[i];
    showTip(ev, new Date(k.t).toLocaleString("vi-VN"), `O ${fp(k.o)} · H ${fp(k.h)}`, `L ${fp(k.l)} · C ${fp(k.c)}`,
      ...(t.on.ema ? [`EMA20 ${fp(A.ema20[i])} · EMA50 ${fp(A.ema50[i])} · EMA200 ${fp(A.ema200[i])}`] : []),
      ...(t.on.bb ? [`BB ${fp(A.bb.lo[i])} – ${fp(A.bb.up[i])}`] : []),
      ...(A.rsi[i] != null ? [`RSI ${A.rsi[i].toFixed(1)}`] : []),
      ...A.patterns.filter((p) => p.i === i).map((p) => `${PA[p.name]} ${p.dir === "bull" ? "tăng" : "giảm"}`));
  };
  cv.onwheel = (ev) => {
    ev.preventDefault();
    const cw = geom.PW / Math.min(t.view.n, cs.length);
    if (Math.abs(ev.deltaX) > Math.abs(ev.deltaY)) t.view.off -= Math.round(ev.deltaX / cw);
    else t.view.n = Math.round(Math.max(20, Math.min(cs.length, t.view.n * (ev.deltaY > 0 ? 1.1 : 1 / 1.1))));
    drawT();
  };

  // Phân tích
  const b = I.bias(cs, A), dn = (x) => (x === "bull" ? 1 : -1), dname = (x) => (x === "bull" ? "tăng" : "giảm");
  const signals = [
    ...A.events.map((e) => [e.i, `${e.kind} ${dname(e.dir)}`, dn(e.dir), fp(e.price)]),
    ...A.obs.filter((z) => z.end == null).map((z) => [z.i, `Order Block ${dname(z.dir)} còn hiệu lực`, dn(z.dir), `${fp(z.bottom)} – ${fp(z.top)}`]),
    ...A.fvgs.filter((z) => z.end == null).map((z) => [z.i, `FVG ${dname(z.dir)} chưa lấp`, dn(z.dir), `${fp(z.bottom)} – ${fp(z.top)}`]),
    ...A.liquidity.filter((q) => q.swept == null).map((q) => [q.i2, `${q.type}: thanh khoản chưa bị quét`, q.type === "EQH" ? -1 : 1, fp(q.price)]),
    ...A.patterns.filter((p) => p.name !== "inside").map((p) => [p.i, `${PA[p.name]} ${dname(p.dir)}`, dn(p.dir), fp(cs[p.i].c)]),
  ].sort((x, y) => y[0] - x[0]).slice(0, 12);

  const [now, ...bv] = botView(t, cs, d, fp);
  return [head, legend || "", now,
    el("div", { className: "trade" },
      el("div", { className: "chart cv", title: "Kéo = di chuyển, cuộn = phóng to/thu nhỏ, nháy đúp = về mặc định" }, cv),
      orderForm(a, c, t, last.c, last.ask, d, fp)),
    ...bv,
    el("details", {}, el("summary", {}, "Phân tích chi tiết (thiên hướng, sự kiện SMC, hỗ trợ/kháng cự, 30 nến)"),
    el("h2", {}, "Thiên hướng thị trường ",el("span", { className: tone(b.score) }, `${b.score > 0 ? "+" : ""}${b.score}`)),
    el("p", { className: "muted" }, "Tổng hợp cơ học từ cấu trúc SMC, EMA, vùng premium/discount, RSI, mô hình nến. Chỉ để tham khảo, không phải khuyến nghị."),
    table(["Yếu tố", "Thiên hướng", "Chi tiết"], b.factors.map((f) => [f.name, arrow(f.dir), f.note])),
    el("h2", {}, "Sự kiện SMC / Price Action gần đây"),
    table(["Thời gian", "Tín hiệu", "Hướng", "Giá / vùng"], signals.map(([i, s, dir, p]) => [when(cs[i].t), s, arrow(dir), p]), [3]),
    el("h2", {}, "Hỗ trợ / kháng cự"),
    table(["Giá", "Số lần chạm", "Cách giá hiện tại"], A.levels.map((l) => [fp(l.price), l.touches, `${nf.format(((l.price - last.c) / last.c) * 100)} %`]), [0, 1, 2]),
    el("details", {}, el("summary", {}, "Bảng dữ liệu 30 nến gần nhất"),
      table(["Thời gian", "Mở", "Cao", "Thấp", "Đóng", "EMA 20", "RSI"],
        cs.slice(-30).reverse().map((k, j) => { const i = cs.length - 1 - j; return [when(k.t), fp(k.o), fp(k.h), fp(k.l), fp(k.c), fp(A.ema20[i]), A.rsi[i]?.toFixed(1)]; }),
        [1, 2, 3, 4, 5, 6]))),
  ];
}

/** Nhóm (Forex/Vàng/Crypto...) → danh sách mã của nhóm; ô tìm kiếm gợi ý toàn bộ mã (datalist có sẵn của trình duyệt). */
function symbolPicker(t, pick) {
  const grp = (t.grp ??= I.symbolGroup(t.ins));
  const groups = I.GROUPS.map(([k, label]) => [k, label, t.instruments.filter((x) => I.symbolGroup(x) === k)]).filter((g) => g[2].length);
  const inGrp = groups.find((g) => g[0] === grp)?.[2] ?? [];
  const chip = ([k, label, xs]) => {
    const b = el("button", { className: "btn sm", onclick: () => { t.grp = k; render(); } }, `${label} (${xs.length})`);
    b.setAttribute("aria-pressed", String(k === grp));
    return b;
  };
  const find = (v) => t.instruments.find((x) => x.toLowerCase() === v.trim().toLowerCase());
  const q = el("input", { id: "f-sym", type: "search", value: t.q ?? "", placeholder: `Tìm trong ${t.instruments.length} mã: XAU, BTC, EUR...`, autocomplete: "off", spellcheck: false, ariaLabel: "Tìm mã",
    oninput: (e) => { t.q = e.target.value; const m = find(t.q); if (m) pick(m); },
    onkeydown: (e) => { if (e.key !== "Enter") return; const s = t.q?.trim().toLowerCase(), m = s && t.instruments.find((x) => x.toLowerCase().includes(s)); if (m) pick(m); } });
  q.setAttribute("list", "syms"); // `list` chỉ đặt được qua attribute
  return el("div", { className: "picker" },
    el("div", { className: "row chips", role: "group", ariaLabel: "Nhóm mã" }, ...groups.map(chip)),
    el("div", { className: "row" }, q,
      el("datalist", { id: "syms" }, ...t.instruments.map((x) => el("option", { value: x }))),
      el("select", { ariaLabel: "Mã trong nhóm", onchange: (e) => pick(e.target.value) },
        !inGrp.includes(t.ins) && el("option", { value: "", selected: true, disabled: true }, `Đang xem ${t.ins} — chọn mã`),
        ...inGrp.map((x) => el("option", { value: x, selected: x === t.ins }, x)))));
}

/** Gợi ý vào lệnh của chiến lược + kết quả backtest trên các nến đã tải. */
function botView(t, cs, d, fp) {
  const S = strat(t), bt = S.bt, bot = t.bot, f = t.form;
  const P = paper(selected), watching = P.watch.some((w) => w.ins === t.ins && w.tf === t.tf);
  const side = (x) => (x === "bull" ? "Mua" : "Bán");
  const goto = (i) => { t.view.off = cs.length - i - Math.round(t.view.n * 0.3); t.view.py = 0; drawT(); document.getElementById("tcv").scrollIntoView({ block: "center" }); };
  const use = (s) => { Object.assign(f, { side: s.dir === "bull" ? "buy" : "sell", type: "market", price: "", sl: s.sl.toFixed(d), tp: s.tp.toFixed(d) }); render(); };
  const last = S.list.at(-1), fresh = last && last.i === S.n - 1, z = S.setup;
  const now = fresh
    ? el("div", { className: "panel" }, el("b", { className: last.dir === "bull" ? "up" : "down" }, `TÍN HIỆU ${side(last.dir).toUpperCase()} — nến ${when(last.t)}`),
      el("p", {}, `${last.why}. Vào ≈ ${fp(last.entry)} · SL ${fp(last.sl)} · TP ${fp(last.tp)} (R:R 1:${nf.format(last.rr)})`),
      el("button", { className: `btn primary ${last.dir === "bull" ? "buy" : "sell"}`, onclick: () => use(last) }, "Dùng tín hiệu này (điền vào form, chưa đặt lệnh)"))
    : el("p", { className: "muted" }, z
      ? `Chưa có tín hiệu. Đang chờ ${pending(t).map((p) => `${side(p.dir).toLowerCase()} khi giá retest OB ${fp(p.bottom)} – ${fp(p.top)} (sau ${p.kind}${p.fib ? `, hồi tới Fibo 61.8 % ≈ ${fp(p.fib)}` : ""})`).join(" hoặc ")}, rồi có nến ${bot.pa ? "Pin bar/Engulfing" : "đóng cửa"} xác nhận.`
      : "Chưa có setup: chờ BOS/CHoCH mới tạo Order Block.");
  const span = cs.length > 1 ? `${when(cs[0].t)} → ${when(cs[S.n - 1].t)}` : "";
  return [now,
    el("h2", {}, "Chiến lược bot"),
    el("p", { className: "muted" }, "BOS/CHoCH → giá hồi về Order Block (≥ 61.8 % nhịp phá với \"SMC swing\") → nến xác nhận cùng chiều → vào ở giá đóng cửa. Chỉ dùng nến đã đóng."),
    el("div", { className: "row" },
      el("label", { className: "chk" }, "Kiểu ", select_("Kiểu", bot.tp, [["a", "Phiên Á (EURUSD M15)"], ["n", "Nhiều lệnh"], ["g", "SMC swing"], ["f", "Cấu trúc + Fibo (cũ)"], ["s1", "Cấu trúc, R:R ≥ 1"], ["2", "R:R 1:2"], ["3", "R:R 1:3"]], (v) => (bot.tp = v))),
      el("label", { className: "chk" }, el("input", { type: "checkbox", checked: bot.pa, onchange: (e) => { bot.pa = e.target.checked; render(); } }), "Bắt buộc Pin bar/Engulfing"),
      el("button", { className: "btn", disabled: watching, onclick: () => {
        P.watch.push({ ins: t.ins, tf: t.tf, tp: bot.tp, pa: bot.pa, d, since: null, trades: [] }); savePaper(selected); render(); paperTick();
      } }, watching ? `Đang paper trading ${t.ins} ${t.tf}` : `Paper trading ${t.ins} ${t.tf} (${tpName(bot.tp)})`),
      auto(selected).on ? el("button", { className: "btn", onclick: () => { tab = "auto"; render(); } }, `● Auto trade đang chạy ${auto(selected).ins} ${auto(selected).tf}`)
        : el("button", { className: "btn danger", onclick: () => enableAuto(accounts.find((x) => x.account_id === selected), t) }, `Bật auto trade TIỀN THẬT ${t.ins} ${t.tf}…`)),
    el("h2", {}, `Backtest ${t.ins} ${t.tf} `, el("span", { className: "muted" }, span)),
    el("dl", { className: "tiles" },
      tile("Lệnh đã đóng", String(bt.n), `${bt.wins} thắng · ${bt.n - bt.wins} thua`),
      tile("Tỉ lệ thắng", pct(bt.winRate), `hòa vốn cần ${pct(1 / (1 + (bt.trades.reduce((s, x) => s + x.rr, 0) / bt.trades.length || 2)))}`),
      tile("Tổng", R(bt.totalR), "1 R = số tiền rủi ro mỗi lệnh", tone(bt.totalR)),
      tile("Trung bình / lệnh", R(bt.avgR), null, tone(bt.avgR)),
      tile("Sụt giảm tối đa", R(-bt.maxDD), "từ đỉnh lũy kế", bt.maxDD ? "down" : "")),
    el("p", { className: "muted" }, "Giả định: cùng nến chạm cả SL và TP tính là thua; chưa tính trượt giá, hoa hồng, swap. Mẫu < 30 lệnh chưa đủ tin cậy."),
    curveChart(bt.curve, R),
    ...moneySim(t, bt),
    bt.trades.length ? el("details", {}, el("summary", {}, `Danh sách ${bt.trades.length} lệnh backtest`),
      el("div", { className: "scroll" }, table(["Vào lúc", "Hướng", "Lý do", "Giá vào", "SL", "TP", "Kết quả", ""],
        bt.trades.slice().reverse().map((x) => [when(x.t), el("span", { className: x.dir === "bull" ? "up" : "down" }, side(x.dir)), x.why, fp(x.entry), fp(x.sl), fp(x.tp),
          x.r == null ? "Đang mở" : el("span", { className: tone(x.r) }, R(x.r)), act("Xem", () => goto(x.at))]),
        [3, 4, 5, 6]))) : "",
  ];
}

/** Backtest quy ra tiền: vốn = equity hiện tại, lot theo RISK, bỏ lệnh khi min lot quá rủi ro. */
function moneySim(t, bt) {
  const cond = t.cond, eq = num(cache[selected]?.overview?.snapshot?.account_state?.equity);
  if (!cond || !eq) return [];
  const m = I.simulate(bt.trades, { balance: eq, contract: num(cond.contract_size) || 1, min: num(cond.volume_min), max: num(cond.volume_max) || Infinity, step: num(cond.volume_step) || 0.01, riskPct: RISK.pct, maxPct: RISK.max, minWin: RISK.minWin });
  return [
    el("h3", {}, `Nếu chạy bằng tiền thật: vốn ${money(eq)}, rủi ro ${RISK.pct} %/lệnh, bỏ lệnh rủi ro > ${RISK.max} %`),
    el("dl", { className: "tiles" },
      tile("Vốn cuối", money(m.end), `${money(m.end - eq, true)}`, tone(m.end - eq)),
      tile("Sụt giảm tối đa", pct(m.dd), "từ đỉnh vốn", m.dd ? "down" : ""),
      tile("Lệnh bị bỏ", String(m.skip), "SL quá xa so với min lot")),
    m.curve.length ? curveChart(m.curve) : "",
  ];
}

const pxInfo = (t, bid, ask, d) => `Spread ${Math.round((ask - bid) * 10 ** d)} điểm · ${EXEC[t.cond?.exec_mode] ?? "—"} · cập nhật ${t.at?.toLocaleTimeString("vi-VN") ?? "—"}`;

function orderForm(a, c, t, bid, ask, d, fp) {
  const f = t.form, cond = t.cond ?? {}, st = c.overview?.account?.settings ?? {}, A = t.A;
  const blocked = st.trade_mode === "trading_disabled" || cond.trade_mode === "trading_disabled" ? "Giao dịch đang bị tắt cho tài khoản hoặc mã này."
    : st.account_status === "close_only" ? "Tài khoản chỉ được đóng lệnh, không mở lệnh mới."
    : !t.cond ? "Chưa tải được điều kiện giao dịch của mã." : null;
  const types = [["market", "Thị trường"], ...["limit", "stop"].filter((x) => cond.order_types?.includes(x)).map((x) => [x, ORDER_TYPE[x]])];
  const vol = Number(f.volume), price = f.type === "market" ? (f.side === "buy" ? ask : bid) : Number(f.price);
  const sl = Number(f.sl) || 0, tp = Number(f.tp) || 0;
  const errs = [
    blocked,
    I.volumeError(vol, num(cond.volume_min), num(cond.volume_max), num(cond.volume_step)),
    f.type !== "market" && I.pendingError(f.side, f.type, price, bid, ask),
    ...[["SL", f.sl], ["TP", f.tp]].map(([k, v]) => v && !DEC.test(v) && `${k} không hợp lệ`),
    price > 0 && I.levelsError(f.side, price, sl, tp),
  ].filter(Boolean);

  const bal = num(c.overview?.snapshot?.account_state?.equity);
  const risk = sl && price ? Math.abs(price - sl) * vol * num(cond.contract_size) : null;
  const rp = risk != null && bal ? (risk / bal) * 100 : null;
  const size = () => I.sizing({ balance: bal, entry: price, sl, contract: num(cond.contract_size) || 1, min: num(cond.volume_min), max: num(cond.volume_max) || Infinity, step: num(cond.volume_step) || 0.01, riskPct: RISK.pct, maxPct: RISK.max });
  // Tiền thật: bắt buộc SL và chặn lệnh rủi ro vượt giới hạn.
  errs.push(...[guard(selected, c).find((x) => x.startsWith("✕ Đã lỗ")), !sl &&"Bắt buộc đặt Stop Loss (bảo vệ tài khoản)", rp > RISK.max && `Rủi ro ${nf.format(rp)} % số dư > giới hạn ${RISK.max} %: giảm lot hoặc dời SL gần hơn`].filter(Boolean));
  const rr = sl && tp && price ? Math.abs(tp - price) / Math.abs(price - sl) : null;
  const inp = (k, label, extra = {}) => el("label", {}, label, el("input", { id: `f-${k}`, value: f[k], inputMode: "decimal", autocomplete: "off", spellcheck: false,
    oninput: (e) => { f[k] = e.target.value.trim(); render(); }, ...extra }));
  const sideBtn = (s, label, p) => {
    const x = el("button", { className: `btn side ${s}`, onclick: () => { f.side = s; render(); } }, label, el("small", { id: `px-${s}` }, fp(p)));
    x.setAttribute("aria-pressed", String(f.side === s));
    return x;
  };
  const busy = !!c.msg?.busy;
  return el("div", { className: "panel" },
    el("div", { className: "row sides" }, sideBtn("sell", "Bán", bid), sideBtn("buy", "Mua", ask)),
    el("p", { className: "muted", id: "px-info" }, pxInfo(t, bid, ask, d)),
    el("label", {}, "Loại lệnh", select_("Loại lệnh", f.type, types, (v) => (f.type = v))),
    inp("volume", `Khối lượng (lot, ${cond.volume_min ?? "?"}–${cond.volume_max ?? "?"}, bước ${cond.volume_step ?? "?"})`),
    f.type !== "market" && inp("price", `Giá ${ORDER_TYPE[f.type]}`),
    inp("sl", "Stop Loss (tùy chọn)"),
    inp("tp", "Take Profit (tùy chọn)"),
    el("button", { className: "btn", disabled: !(price > 0) || !A?.atr, onclick: () => {
      const s = I.suggestSLTP(f.side, price, A.swings, A.atr);
      Object.assign(f, { sl: s.sl.toFixed(d), tp: s.tp.toFixed(d) }); render();
    } }, "Gợi ý SL/TP (swing SMC, R:R 1:2)"),
    el("div", { className: "row" },
      riskInput("pct", "Rủi ro / lệnh (% số dư)"), riskInput("max", "Chặn khi rủi ro > (%)"),
      el("button", { className: "btn", disabled: !(price > 0 && sl && bal), onclick: () => {
        const s = size(); f.volume = String(s.lot); render(); if (s.err) fail(a.account_id, s.err);
      } }, "Tính lot theo rủi ro")),
    el("dl", { className: "info" },
      el("dt", {}, "Giá vào"), el("dd", {}, f.type === "market" ? `≈ ${fp(price)}` : fp(price)),
      el("dt", {}, "Rủi ro tới SL"), el("dd", { className: rp > RISK.max ? "down" : "" }, risk == null ? "Không đặt SL" : `≈ ${nf.format(risk)} ${cond.quote_currency ?? ""}${rp == null ? "" : ` = ${nf.format(rp)} % số dư`}`),
      el("dt", {}, "R:R"), el("dd", {}, rr == null ? "—" : `1 : ${nf.format(rr)}`)),
    ...errs.map((e) => el("p", { className: "err" }, e)),
    el("button", { className: `btn primary wide ${f.side}`, disabled: errs.length > 0 || busy, onclick: () => submitOrder(a, t, price, d) },
      `Xem lại lệnh ${DIR[f.side].toLowerCase()} ${t.ins}`));
}

async function submitOrder(a, t, price, d) {
  const f = t.form, cond = t.cond, vd = (String(cond.volume_step ?? "0.01").split(".")[1] ?? "").length;
  const body = { instrument: t.ins, side: f.side, volume: Number(f.volume).toFixed(vd) };
  if (f.type !== "market") Object.assign(body, { type: f.type, price: Number(f.price).toFixed(d) });
  else if (cond.exec_mode === "instant") body.price = price.toFixed(d);
  if (Number(f.sl)) body.stop_loss_price = Number(f.sl).toFixed(d);
  if (Number(f.tp)) body.take_profit_price = Number(f.tp).toFixed(d);
  const eq = num(cache[a.account_id].overview?.snapshot?.account_state?.equity), loss = Math.abs(price - Number(f.sl)) * Number(f.volume) * num(cond.contract_size);
  const ok = await ask(`Xác nhận lệnh ${DIR[f.side].toLowerCase()} ${t.ins}`, [
    ["Tài khoản", `${a.name} #${a.account_id}`], ["Mã", t.ins], ["Hướng", DIR[f.side]],
    ["Loại", f.type === "market" ? `Thị trường (${EXEC[cond.exec_mode] ?? "—"})` : ORDER_TYPE[f.type]],
    ["Khối lượng", `${body.volume} lot`],
    ["Giá", f.type === "market" ? `≈ ${price.toFixed(d)} (giá khớp thực tế có thể khác)` : body.price],
    ["Stop Loss", body.stop_loss_price ?? "Không đặt"], ["Take Profit", body.take_profit_price ?? "Không đặt"],
    ["Mất nếu chạm SL", `≈ ${nf.format(loss)} ${cond.quote_currency ?? ""}${eq ? ` (${nf.format((loss / eq) * 100)} % equity)` : ""}`],
    ["Cảnh báo", "TIỀN THẬT — lệnh không thể hoàn tác"],
  ], [], f.type === "market" ? "Mở vị thế" : "Đặt lệnh chờ");
  if (!ok) return;
  await execute(a.account_id, f.type === "market" ? "open_position" : "place_order", { body }, `${DIR[f.side]} ${body.volume} ${t.ins}`);
  Object.assign(f, { price: "", sl: "", tp: "" });
  render();
}

/** Hộp xác nhận; trả giá trị các ô nhập hoặc null nếu hủy. Mặc định focus vào nút Hủy/ô nhập. */
function ask(title, rows, fields = [], okLabel = "Xác nhận") {
  return new Promise((done) => {
    const inputs = fields.map(([name, , value]) => el("input", { name, value: value ?? "", inputMode: "decimal", autocomplete: "off" }));
    const dlg = el("dialog", { ariaLabel: title },
      el("form", { method: "dialog" },
        el("h2", { className: "dlg-title" }, title),
        el("dl", { className: "info" }, ...rows.flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, String(v ?? "—"))])),
        ...fields.map(([, label], i) => el("label", {}, label, inputs[i])),
        el("p", { className: "err" }, "⚠ Thao tác dùng tiền thật, không hoàn tác được sau khi khớp."),
        el("div", { className: "row" }, el("span", { className: "spacer" }),
          el("button", { className: "btn", value: "no" }, "Hủy bỏ"),
          el("button", { className: "btn primary", value: "ok" }, okLabel))));
    dlg.onclose = () => { done(dlg.returnValue === "ok" ? Object.fromEntries(inputs.map((x) => [x.name, x.value.trim()])) : null); dlg.remove(); };
    document.body.append(dlg);
    dlg.showModal();
  });
}

/** Gửi lệnh rồi theo dõi operation tới khi có kết quả (API xử lý bất đồng bộ). */
/** Gửi 1 lệnh ghi (không tự gửi lại) rồi chờ trạng thái operation tối đa ~10 giây. */
async function opWait(id, cmd, args) {
  const ack = await invoke(cmd, { accountId: id, ...args });
  const op = String(ack?.operation_id ?? "");
  let s = ack ?? {};
  for (let k = 0; op && k < 20 && !["confirmed", "rejected", "failed"].includes(s.status); k++) {
    await sleep(500);
    s = await invoke("operation_status", { accountId: id, operationId: op });
  }
  return { s, op };
}

async function execute(id, cmd, args, label) {
  const c = (cache[id] ??= {});
  if (c.msg?.busy) return;
  c.msg = { busy: true, text: `${label}: đang gửi...` };
  render();
  try {
    const { s, op } = await opWait(id, cmd, args);
    c.msg = s.status === "confirmed" ? { ok: true, text: `✓ ${label}: đã xác nhận (operation ${op}).` }
      : ["rejected", "failed"].includes(s.status) ? { text: `✕ ${label}: bị từ chối — ${s.error_message ?? s.error_code ?? s.status}` }
      : { text: `${label}: vẫn đang xử lý (operation ${op || "?"}). Kiểm tra lại vị thế trước khi gửi lại.` };
  } catch (e) {
    c.msg = { text: `✕ ${label}: ${e}` };
  }
  load(id);
}

const fail = (id, text) => { cache[id].msg = { text: `✕ ${text}` }; render(); };

async function closePos(a, p) {
  const v = await ask(`Đóng vị thế #${p.position_id}`, [["Mã", p.instrument], ["Hướng", DIR[p.direction]], ["Khối lượng đang mở", p.volume], ["Giá mở", p.open_price]],
    [["volume", "Khối lượng đóng (giữ nguyên = đóng toàn bộ)", p.volume]], "Đóng vị thế");
  if (!v) return;
  const part = v.volume && num(v.volume) !== num(p.volume) ? v.volume : null;
  if (part != null && !(DEC.test(part) && num(part) > 0 && num(part) < num(p.volume))) return fail(a.account_id, `Khối lượng đóng không hợp lệ: ${part}`);
  execute(a.account_id, "close_position", { positionId: String(p.position_id), volume: part }, `Đóng #${p.position_id}${part ? ` (${part} lot)` : ""}`);
}

async function sltpPos(a, p, orders) {
  const o = orders.find((x) => x.order_type === "sltp" && String(x.position_id) === String(p.position_id));
  const v = await ask(`SL/TP vị thế #${p.position_id}`, [["Mã", p.instrument], ["Hướng", DIR[p.direction]], ["Khối lượng", p.volume], ["Giá mở", p.open_price]],
    [["sl", "Stop Loss (để trống = không đặt)", o?.stop_loss_price], ["tp", "Take Profit (để trống = không đặt)", o?.take_profit_price]], "Lưu SL/TP");
  if (!v) return;
  const bad = [v.sl, v.tp].find((x) => x && !DEC.test(x));
  if (bad) return fail(a.account_id, `Giá không hợp lệ: ${bad}`);
  const label = `SL/TP #${p.position_id}`;
  if (o && !v.sl && !v.tp) return execute(a.account_id, "cancel_order", { orderId: String(o.order_id) }, label);
  if (o) return execute(a.account_id, "modify_order", { orderId: String(o.order_id), body: { stop_loss_price: v.sl || null, take_profit_price: v.tp || null } }, label);
  if (!v.sl && !v.tp) return;
  execute(a.account_id, "place_order", { body: { type: "sltp", position_id: String(p.position_id), ...(v.sl && { stop_loss_price: v.sl }), ...(v.tp && { take_profit_price: v.tp }) } }, label);
}

async function cancelOrd(a, o) {
  const ok = await ask(`Hủy lệnh #${o.order_id}`, [["Mã", o.instrument], ["Loại", ORDER_TYPE[o.order_type] ?? o.order_type], ["Hướng", DIR[o.direction]],
    ["Khối lượng", o.volume], ["Giá", o.price], ["SL", o.stop_loss_price], ["TP", o.take_profit_price]], [], "Hủy lệnh");
  if (ok) execute(a.account_id, "cancel_order", { orderId: String(o.order_id) }, `Hủy lệnh #${o.order_id}`);
}

// ---------- Paper trading (forward test, KHÔNG đặt lệnh thật) ----------
// ponytail: lưu localStorage của webview theo tài khoản; cần sao lưu/nhiều máy thì chuyển sang file JSON qua Rust.
const PKEY = (id) => `paper:${id}`;
const paper = (id) => ((cache[id] ??= {}).paper ??= JSON.parse(localStorage.getItem(PKEY(id)) ?? "null") ?? { on: true, watch: [] });
const savePaper = (id) => localStorage.setItem(PKEY(id), JSON.stringify(paper(id)));
let paperBusy = false;

/** Mỗi mã theo dõi: lấy nến, bỏ nến đang chạy, ghi tín hiệu mới + đóng lệnh chạm SL/TP. Không bao giờ gọi API đặt lệnh. */
async function paperTick() {
  if (paperBusy) return;
  paperBusy = true;
  let fresh = 0;
  try {
    for (const a of accounts) {
      const id = a.account_id, P = paper(id);
      if (!P.on) continue;
      for (const w of [...P.watch]) {
        try {
          if (!w.size) { // điều kiện mã cho mô phỏng tiền thật, lấy 1 lần
            const c = await invoke("instrument_conditions", { accountId: id, instrument: w.ins });
            w.size = { contract: num(c.contract_size) || 1, min: num(c.volume_min), max: num(c.volume_max) || 1e9, step: num(c.volume_step) || 0.01 };
          }
          const cs = toCandles(await invoke("fetch_candles", { accountId: id, instrument: w.ins, timeframe: w.tf, count: 1000 })).slice(0, -1);
          w.since ??= cs.at(-1)?.t ?? 0; // chỉ tính tín hiệu từ nến đóng sau lúc bắt đầu
          const n0 = w.trades.length;
          w.trades = I.paperStep(w.trades, cs, sig(cs, w.tp ?? w.rr, w.pa).list, w.since);
          if (w.trades.length > n0) { P.unseen = (P.unseen ?? 0) + w.trades.length - n0; fresh++; }
          w.err = null; w.last = Date.now();
        } catch (e) { w.err = String(e); }
        savePaper(id);
        await sleep(1000); // chừa quota nến cho chart trực tiếp
      }
    }
  } finally { paperBusy = false; }
  if (tab === "paper" || fresh) render();
}

function paperView(a) {
  const id = a.account_id, P = paper(id);
  if (P.unseen) { P.unseen = 0; savePaper(id); queueMicrotask(render); }
  const all = P.watch.flatMap((w) => w.trades.map((x) => ({ ...x, w, size: w.size })));
  const eq = num(cache[id]?.overview?.snapshot?.account_state?.equity);
  // Lệnh của mã thiếu điều kiện (watch cũ) bị bỏ khỏi mô phỏng tiền.
  const m = eq ? I.simulate(all.filter((x) => x.size), { balance: eq, riskPct: RISK.pct, maxPct: RISK.max, minWin: RISK.minWin }) : null;
  const usd = new Map(m?.rows.map((r) => [r.x, r]));
  const s = I.summary(all), side = (x) => el("span", { className: x === "bull" ? "up" : "down" }, x === "bull" ? "Mua" : "Bán");
  const fp = (w, v) => (v == null ? "—" : v.toFixed(w.d ?? 5));
  return [
    el("p", { className: "muted" }, "Forward test chiến lược SMC + Price Action trên nến thật mới đóng: tự ghi tín hiệu và theo dõi tới SL/TP. KHÔNG đặt lệnh thật. App phải đang mở (kiểm tra mỗi phút); mở lại sẽ tự bù các nến đã lỡ (tối đa 1000 nến gần nhất)."),
    el("div", { className: "row" },
      el("button", { className: `btn ${P.on ? "" : "primary"}`, onclick: () => { P.on = !P.on; savePaper(id); render(); if (P.on) paperTick(); } }, P.on ? "Tạm dừng" : "Chạy"),
      el("button", { className: "btn", disabled: paperBusy || !P.on, onclick: () => { paperTick(); render(); } }, "Kiểm tra ngay"),
      el("span", { className: "muted", role: "status" }, !P.on ? "Đã tạm dừng" : paperBusy ? "Đang kiểm tra..." : "Đang chạy"),
      el("span", { className: "spacer" }),
      all.length > 0 && el("button", { className: "btn danger", onclick: () => {
        if (!confirm("Xóa toàn bộ lệnh paper và bắt đầu lại từ nến tiếp theo?")) return;
        for (const w of P.watch) Object.assign(w, { trades: [], since: null });
        savePaper(id); render();
      } }, "Xóa kết quả")),
    el("h2", {}, "Đang theo dõi"),
    P.watch.length
      ? table(["Mã", "Khung", "R:R", "Xác nhận", "Tính từ nến", "Kiểm tra lúc", "Lệnh", "Tổng", ""], P.watch.map((w, k) => [
        w.ins, w.tf, tpName(w.tp ?? w.rr), w.pa ? "Pin bar/Engulfing" : "Nến đóng cửa", w.since ? when(w.since) : "Chờ lần kiểm tra đầu",
        w.err ? el("span", { className: "err" }, w.err) : when(w.last), w.trades.length, el("span", { className: tone(I.summary(w.trades).totalR) }, R(I.summary(w.trades).totalR)),
        act("Bỏ", () => { if (w.trades.length && !confirm(`Bỏ theo dõi ${w.ins} ${w.tf} và xóa ${w.trades.length} lệnh paper của nó?`)) return; P.watch.splice(k, 1); savePaper(id); render(); }, "danger")]), [6, 7])
      : el("p", { className: "muted" }, "Chưa theo dõi mã nào. Mở tab Giao dịch, chọn mã + khung, chỉnh R:R rồi bấm “Paper trading …”."),
    el("h2", {}, "Kết quả paper"),
    el("dl", { className: "tiles" },
      tile("Lệnh đã đóng", String(s.n), `${s.wins} thắng · ${s.n - s.wins} thua · ${all.length - s.n} đang mở`),
      tile("Tỉ lệ thắng", pct(s.winRate)),
      tile("Tổng", R(s.totalR), "1 R = số tiền rủi ro mỗi lệnh", tone(s.totalR)),
      tile("Trung bình / lệnh", R(s.avgR), null, tone(s.avgR)),
      tile("Sụt giảm tối đa", R(-s.maxDD), "từ đỉnh lũy kế", s.maxDD ? "down" : "")),
    curveChart(s.curve, R),
    ...(m ? [
      el("h3", {}, `Quy ra tiền thật: vốn ${money(eq)}, rủi ro ${RISK.pct} %/lệnh, bỏ lệnh rủi ro > ${RISK.max} % (chỉnh ở form lệnh)`),
      el("dl", { className: "tiles" },
        tile("Vốn cuối", money(m.end), money(m.end - eq, true), tone(m.end - eq)),
        tile("Sụt giảm tối đa", pct(m.dd), "từ đỉnh vốn", m.dd ? "down" : ""),
        tile("Lệnh bị bỏ", String(m.skip), "SL quá xa so với min lot")),
      m.curve.length ? curveChart(m.curve) : ""] : []),
    el("h2", {}, "Lệnh paper"),
    table(["Vào lúc (nến)", "Mã", "Hướng", "Lý do", "Giá vào", "SL", "TP", "Kết quả", "Tiền thật", "Đóng lúc (nến)"],
      all.sort((x, y) => y.t - x.t).map((x) => { const u = usd.get(x); return [when(x.t), `${x.w.ins} ${x.w.tf}`, side(x.dir), x.why, fp(x.w, x.entry), fp(x.w, x.sl), fp(x.w, x.tp),
        x.r == null ? "Đang mở" : el("span", { className: tone(x.r) }, R(x.r)),
        !u ? "—" : u.err ? el("span", { className: "muted", title: u.err }, "Bỏ (SL xa)") : el("span", { className: tone(u.pnl) }, `${money(u.pnl, true)} · ${u.lot} lot`),
        when(x.exitT)]; }), [4, 5, 6, 7, 8]),
  ];
}

// ---------- Auto trade (TIỀN THẬT: chỉ khi người dùng bật qua hộp xác nhận, chỉ chạy khi app mở) ----------
// ponytail: chạy trong webview; macOS có thể làm chậm timer khi app bị ẩn lâu. SL nằm trên sàn nên vẫn bảo vệ khi app tắt.
const AKEY = (id) => `auto:${id}`;
const auto = (id) => ((cache[id] ??= {}).auto ??= JSON.parse(localStorage.getItem(AKEY(id)) ?? "null") ?? { on: false, log: [] });
const saveAuto = (id) => localStorage.setItem(AKEY(id), JSON.stringify(auto(id)));
const alog = (id, text, k = "") => { const A = auto(id); A.log.unshift({ t: Date.now(), text, k }); A.log.length = Math.min(A.log.length, 300); saveAuto(id); };
const stopAuto = (id, why) => { const A = auto(id); if (!A.on) return; A.on = false; alog(id, `■ DỪNG: ${why}`, "err"); render(); };
let autoBusy = false;

async function enableAuto(a, t) {
  const id = a.account_id, eq = num(cache[id]?.overview?.snapshot?.account_state?.equity);
  if (!eq || !t.cond) return fail(id, "Chưa đọc được equity hoặc điều kiện mã");
  const ok = await ask(`Bật auto trade ${t.ins} ${t.tf} — TIỀN THẬT`, [
    ["Tài khoản", `${a.name} #${id}`],
    ["Chiến lược", `${tpName(t.bot.tp)}, lãi tối thiểu ${RISK.minWin} USD khi chạm TP, xác nhận ${t.bot.pa ? "Pin bar/Engulfing" : "nến đóng cửa"}`],
    ["Rủi ro / lệnh", `${RISK.pct} % equity, bỏ lệnh nếu lot tối thiểu rủi ro > ${RISK.max} %`],
    ["Giới hạn", `1 vị thế cùng lúc, ${RISK.maxDay ? `tối đa ${RISK.maxDay}` : "không giới hạn"} lệnh/ngày, luôn có SL + TP`],
    ["Tự dừng khi", `${RISK.dayLoss ? `lỗ ngày ≥ ${RISK.dayLoss} %, ` : ""}${RISK.floor ? `equity < ${money(eq * RISK.floor / 100)}, ` : ""}có vị thế thiếu SL, lỗi gửi lệnh (chỉnh ở tab Auto trade)`],
    ["Lệnh Mua", "không mở sau 23:00 UTC, tự đóng lúc 23:45 UTC (tránh swap qua đêm)"],
    ["Lưu ý", `Bot coi mọi vị thế/lệnh chờ ${t.ins} là của bot. Chỉ chạy khi app đang mở. Backtest chưa chứng minh có lãi.`],
  ], [], "Bật auto trade");
  if (!ok) return;
  const A = auto(id), step = t.cond.volume_step ?? "0.01";
  Object.assign(A, { on: true, ins: t.ins, tf: t.tf, v: 8, tp: t.bot.tp, pa: t.bot.pa, d: t.cond.point_digits ?? 2, vd: (String(step).split(".")[1] ?? "").length,
    exec: t.cond.exec_mode, size: { contract: num(t.cond.contract_size) || 1, min: num(t.cond.volume_min), max: num(t.cond.volume_max) || 1e9, step: num(step) || 0.01 },
    lastT: t.candles.at(-2)?.t ?? 0, start: eq, fails: 0, err: null });
  alog(id, `▶ Bật ${t.ins} ${t.tf} ${tpName(t.bot.tp)}, equity ${money(eq)}`);
  render(); autoTick();
}

async function autoTick() {
  if (autoBusy) return;
  autoBusy = true;
  try { for (const a of accounts) if (auto(a.account_id).on) await autoRun(a.account_id); } finally { autoBusy = false; }
  if (tab === "auto") render();
}

/** 1 vòng: kiểm tra an toàn → (đóng Mua trước swap) → tín hiệu ở nến vừa đóng → tính lot → gửi 1 lệnh. */
async function autoRun(id) {
  const A = auto(id), c = (cache[id] ??= {});
  let cs;
  try {
    c.overview = await invoke("fetch_overview", { accountId: id, rediscover: false }); c.at = new Date();
    cs = toCandles(await invoke("fetch_candles", { accountId: id, instrument: A.ins, timeframe: A.tf, count: 1000 }));
    A.err = null;
  } catch (e) { A.err = String(e); return saveAuto(id); } // lỗi mạng: thử lại vòng sau
  const snap = c.overview.snapshot;
  if (!snap) return stopAuto(id, `không đọc được snapshot: ${c.overview.snapshot_error}`);
  const bad = guard(id, c);
  if (bad.length) return stopAuto(id, bad[0]);
  const eq = num(snap.account_state?.equity);
  const floor = (A.start ?? A.floor * 2) * RISK.floor / 100; // A.floor: bản cũ lưu sàn = 50 % equity lúc bật
  if (floor && eq < floor) return stopAuto(id, `equity ${money(eq)} < mức sàn ${money(floor)}`);
  const mine = (snap.positions ?? []).filter((p) => p.instrument === A.ins);
  const pend = (snap.orders ?? []).filter((o) => o.instrument === A.ins && o.order_type !== "sltp");
  const now = new Date(), h = now.getUTCHours();
  const longs = mine.filter((p) => p.direction === "buy");
  if (h === 23 && now.getUTCMinutes() >= 45 && longs.length)
    return send(id, "close_position", { positionId: String(longs[0].position_id), volume: null }, `Đóng Mua #${longs[0].position_id} trước giờ swap`);

  if (!(A.v >= 4)) { Object.assign(A, { v: 4, tf: "M5", tp: "g", pa: false }); alog(id, "Theo dõi 2 vùng OB cùng lúc (trước chỉ 1: vùng bị cú phá mới thay trước khi giá kịp retest → 40 h không lệnh) — backtest BTCUSD M5 43 ngày: 2.5 lệnh/ngày, +90 R, 4/4 quý lãi, sụt tối đa 56 %"); } // ponytail: chuyển 1 lần cho bot bật từ bản cũ
  if (A.v === 4) { A.v = 5; Object.assign(RISK, { pct: 5, max: 5, minWin: 0 }); localStorage.setItem("risk", JSON.stringify(RISK)); alog(id, "Rủi ro 5 %/lệnh, BỎ lệnh khi lot 0.01 rủi ro > 5 %, tắt lãi tối thiểu 5 USD — backtest 126 ngày: cấu hình cũ (rủi ro tới 100 %) cháy về ~0.1 $, cấu hình mới 15.3 → ~22 $, sụt tối đa 44 %, ít lệnh hơn (~1 lệnh/2–3 ngày)"); }
  if (A.v === 5) { Object.assign(A, { v: 6, tp: "n" }); Object.assign(RISK, { pct: 10, max: 100 }); localStorage.setItem("risk", JSON.stringify(RISK)); alog(id, "Theo yêu cầu: chế độ Nhiều lệnh (R:R 1:0.5, 3 vùng OB), không bỏ lệnh vì rủi ro lot 0.01 — backtest 126 ngày: 4.6 lệnh/ngày, thắng 67 %, nhưng 2/3 giai đoạn cháy tài khoản"); }
  if (A.v === 6) { Object.assign(A, { v: 7, ins: "XAUUSD", d: 3, vd: 2, exec: "market", size: { contract: 100, min: 0.01, max: 200, step: 0.01 }, lastT: 0 }); alog(id, "Theo yêu cầu: chuyển sang XAUUSD M5 (lot 0.01 = 1 oz, rủi ro ~7–12 $/lệnh ≈ 50–80 % tài khoản) — backtest 206 ngày: 3.4 lệnh/ngày, thắng 60 %, 15.3 → 0.4 $"); return saveAuto(id); } // nến đang có là BTC: vòng sau mới đọc XAU
  if (A.v === 7) { Object.assign(A, { v: 8, ins: "EURUSD", tf: "M15", tp: "a", d: 5, vd: 2, exec: "market", size: { contract: 1e5, min: 0.01, max: 200, step: 0.01 }, lastT: 0 }); Object.assign(RISK, { pct: 20, max: 100 }); localStorage.setItem("risk", JSON.stringify(RISK)); alog(id, "Theo yêu cầu: chuyển sang EURUSD M15, phá vỡ vùng phiên Á, rủi ro 20 %/lệnh — backtest 103 ngày: 0.7 lệnh/ngày, thắng 65 %, 15.3 → 175 $, sụt tối đa 53 %; 500 lần xáo thứ tự: trung vị 171 $, cháy 0 %"); return saveAuto(id); }
  const live = cs.pop(), day = now.toDateString();
  if (now - live.t > ({ M1: 2, M5: 6, M15: 16, M30: 31 }[A.tf] ?? 61) * 60e3) { A.checked = Date.now(); return saveAuto(id); } // ponytail: không có nến mới = thị trường nghỉ (XAU 22–23 UTC, cuối tuần); lệnh lọt khe vẫn bị chặn bởi "2 lần bị từ chối"
  if (A.day?.d !== day) A.day = { d: day, n: 0 };
  const { s, err } = I.autoDecide({ list: sig(cs, A.tp ?? A.rr, A.pa).list, n: cs.length, lastT: A.lastT, busy: mine.length + pend.length > 0, done: A.day.n, maxDay: RISK.maxDay || Infinity });
  A.checked = Date.now(); saveAuto(id);
  if (!s) return;
  A.lastT = s.t; saveAuto(id); // đánh dấu trước khi gửi: không bao giờ vào 2 lần cùng tín hiệu
  const buy = s.dir === "bull", side = buy ? "buy" : "sell", price = buy ? live.ask : live.c, name = `${DIR[side]} ${A.ins} (nến ${when(s.t)})`;
  const z = I.sizing({ balance: eq, entry: price, sl: s.sl, ...A.size, riskPct: RISK.pct, maxPct: RISK.max, minWin: RISK.minWin, rr: Math.abs(s.tp - price) / Math.abs(price - s.sl) });
  const why = err ?? (buy && h >= 23 ? "không mở Mua sau 23:00 UTC (swap)" : I.levelsError(side, price, s.sl, s.tp) ?? z.err);
  if (why) return alog(id, `Bỏ tín hiệu ${name}: ${why}`);
  const body = { instrument: A.ins, side, volume: z.lot.toFixed(A.vd), stop_loss_price: s.sl.toFixed(A.d), take_profit_price: s.tp.toFixed(A.d) };
  if (A.exec === "instant") body.price = price.toFixed(A.d);
  A.day.n++; saveAuto(id);
  await send(id, "open_position", { body }, `${name} ${body.volume} lot @≈${price.toFixed(A.d)} SL ${body.stop_loss_price} TP ${body.take_profit_price}, rủi ro ≈ ${money(z.risk)} (${nf.format(z.pct)} %)`);
}

/** Gửi lệnh của bot; kết quả không rõ hoặc lỗi mạng khi gửi → dừng bot để người dùng kiểm tra. */
async function send(id, cmd, args, label) {
  const A = auto(id);
  try {
    const { s, op } = await opWait(id, cmd, args);
    if (s.status === "confirmed") { A.fails = 0; alog(id, `✓ ${label} (op ${op})`, "ok"); }
    else if (["rejected", "failed"].includes(s.status)) { alog(id, `✕ ${label}: ${s.error_message ?? s.error_code ?? s.status}`, "err"); if (++A.fails >= 2) stopAuto(id, "2 lần bị từ chối liên tiếp"); }
    else stopAuto(id, `${label}: chưa rõ kết quả (op ${op || "?"}) — kiểm tra vị thế thủ công`);
  } catch (e) { stopAuto(id, `${label}: ${e} — kiểm tra vị thế thủ công`); }
  saveAuto(id); load(id);
}

function autoView(a) {
  const id = a.account_id, A = auto(id);
  return [
    el("p", { className: A.on ? "st-warn" : "muted", role: "status" }, A.on
      ? `● ĐANG CHẠY TIỀN THẬT: ${A.ins} ${A.tf}, ${tpName(A.tp ?? A.rr)}, ${A.day?.n ?? 0}${RISK.maxDay ? `/${RISK.maxDay}` : ""} lệnh hôm nay, kiểm tra lúc ${A.checked ? new Date(A.checked).toLocaleTimeString("vi-VN") : "—"}${A.err ? ` · lỗi mạng: ${A.err}` : ""}`
      : "Auto trade đang TẮT. Bật ở tab Giao dịch → phần Gợi ý vào lệnh (chọn mã, khung, kiểu TP trước)."),
    A.on ? el("button", { className: "btn danger", onclick: () => stopAuto(id, "người dùng bấm dừng") }, "■ Dừng auto trade ngay") : "",
    el("p", { className: "muted" }, "Dừng bot không đóng vị thế đang mở: vị thế vẫn có SL/TP trên sàn; muốn đóng thì vào Tổng quan."),
    el("h2", {}, "Giới hạn (0 = tắt, áp dụng ngay vòng sau)"),
    el("div", { className: "row" },
      riskInput("pct", "Rủi ro / lệnh (% equity)"), riskInput("max", "Bỏ lệnh khi rủi ro > (%)"),
      riskInput("maxDay", "Lệnh tối đa / ngày"), riskInput("dayLoss", "Dừng khi lỗ ngày ≥ (%)"), riskInput("floor", "Dừng khi equity < (% lúc bật)"), riskInput("minWin", "Lãi tối thiểu khi chạm TP (USD)")),
    el("p", { className: "muted" }, "Mô phỏng M15 vốn 15 USD: rủi ro 10 % → 62.6 USD, 25 % → 51.0, 50 % → 17.5, 100 % → 0.9 (cháy). Rủi ro cao hơn = lãi ít hơn. SL/TP bắt buộc vẫn giữ. Lãi tối thiểu > 0: tăng lot khi TP gần, nên rủi ro lệnh đó có thể vượt % ở trên."),
    el("h2", {}, "Nhật ký bot"),
    table(["Lúc", "Sự kiện"], A.log.map((x) => [new Date(x.t).toLocaleString("vi-VN"), el("span", { className: x.k === "err" ? "err" : x.k === "ok" ? "st-good" : "" }, x.text)])),
  ];
}

// ---------- Thêm / xóa ----------
async function remove(a) {
  if (!confirm(`Xóa tài khoản "${a.name}" (#${a.account_id}), lịch sử đã lưu và private key khỏi Keychain?`)) return;
  await invoke("remove_account", { accountId: a.account_id });
  delete cache[a.account_id];
  selected = null;
  await refreshList();
  if (accounts.length) select(accounts[0].account_id);
}

$("#add").onclick = () => { $("#form").reset(); $("#form-err").textContent = ""; $("#dlg").showModal(); };
$("#cancel").onclick = () => $("#dlg").close();
$("#form").onsubmit = async (ev) => {
  ev.preventDefault();
  const f = Object.fromEntries(new FormData(ev.target));
  try {
    await invoke("add_account", { name: f.name, accountId: f.account_id, apiKey: f.api_key, privateKey: f.private_key, gateway: f.gateway });
    ev.target.reset(); // xóa private key khỏi DOM ngay
    $("#dlg").close();
    await refreshList();
    select(Number(f.account_id));
  } catch (e) {
    $("#form-err").textContent = String(e);
  }
};

// Theo dõi sát: làm mới tổng quan mỗi 30 giây ở mọi tab, kể cả khi thu nhỏ (để canh gác SL/lỗ ngày).
// ponytail: polling REST; muốn realtime thì dùng WebSocket /ws/events.
setInterval(() => {
  if (!selected) return;
  if (!cache[selected]?.ovLoading) load(selected);
}, 30_000);

// Chart trực tiếp: mỗi 2 giây lấy 2 nến cuối ghép vào; chỉ vẽ lại toàn trang khi có nến mới đóng.
// ponytail: polling REST (giới hạn nến 2 lần/giây); muốn từng tick thì dùng WebSocket ticks.
setInterval(async () => {
  const t = cache[selected]?.t;
  if (tab !== "trade" || document.hidden || !t?.candles?.length || t.loading || t.live) return;
  t.live = true;
  const key = `${t.ins}|${t.tf}`, cs = t.candles, last = cs.at(-1).t;
  try {
    const r = await invoke("fetch_candles", { accountId: selected, instrument: t.ins, timeframe: t.tf, count: 2 });
    if (key !== `${t.ins}|${t.tf}` || cs !== t.candles) return; // đã đổi mã/khung hoặc tải lại
    for (const k of toCandles(r)) {
      const i = cs.findLastIndex((x) => x.t === k.t);
      if (i >= 0) cs[i] = k; else if (k.t > cs.at(-1).t) { cs.push(k); if (cs.length > 1000) cs.shift(); }
    }
    t.A = I.analyze(cs); t.at = new Date();
    if (cs.at(-1).t !== last) return render();
    drawT();
    const k = cs.at(-1), d = t.cond?.point_digits ?? 5, set = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
    set("px-sell", k.c.toFixed(d)); set("px-buy", k.ask.toFixed(d)); set("px-info", pxInfo(t, k.c, k.ask, d));
  } catch { /* lần sau thử lại */ } finally { t.live = false; }
}, 2_000);
setTimeout(paperTick, 3_000);
setInterval(paperTick, 60_000);
setInterval(autoTick, 15_000); // bot: vào lệnh trong ~15 giây sau khi nến đóng
let resizeT;
addEventListener("resize", () => { clearTimeout(resizeT); resizeT = setTimeout(() => (tab === "stats" || tab === "trade") && render(), 150); });

refreshList().then(() => accounts.length && select(accounts[0].account_id));
