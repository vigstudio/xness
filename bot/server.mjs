// Bot Exness chạy nền trên máy (bản headless của autoRun trong ui/app.js) + web CHỈ XEM: chart, lịch sử, nhật ký.
// Web không có API đặt lệnh, không có nút điều khiển. Bật bot: touch data/enable. Dừng: Ctrl-C.
// env (file .env, xem README): ACCOUNT, EXN_API_KEY, EXN_KEY (128 hex), [ACCESS_POINT, GATEWAY, PORT].
// Tự kiểm: node bot/server.mjs test
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as I from "../ui/indicators.js";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b64 = (b) => Buffer.from(b).toString("base64url");
const num = (s) => Number(s ?? 0) || 0;
const vn = (t) => new Date(t + 7 * 36e5).toISOString().slice(0, 16).replace("T", " "); // giờ VN (UTC+7, không đổi giờ mùa) cho nhật ký
const iso = (s) => new Date(s * 1000).toISOString().slice(0, 19) + "Z";
const PKCS8 = Buffer.from("302e020100300506032b657004220420", "hex"); // tiền tố DER bọc seed Ed25519 32 byte

/** Key Exness: 128 hex = seed 32 byte + public 32 byte. Trả hàm tạo EXN-* headers. */
export function signer(apiKey, hex) {
  const b = Buffer.from(String(hex).trim(), "hex");
  if (b.length !== 64) throw Error("EXN_KEY phải là 128 ký tự hex");
  const key = crypto.createPrivateKey({ key: Buffer.concat([PKCS8, b.subarray(0, 32)]), format: "der", type: "pkcs8" });
  if (!crypto.createPublicKey(key).export({ format: "der", type: "spki" }).subarray(-32).equals(b.subarray(32))) throw Error("EXN_KEY: public half không khớp seed");
  return (method, p, bytes, idem, ts) => {
    // Khóa xếp a→z giống serde_json (BTreeMap) của bản Rust đang chạy được.
    const data = Buffer.from(JSON.stringify({ api_key: apiKey, body_hash: b64(crypto.createHash("sha256").update(bytes).digest()), idempotency_key: idem, method, path: p, sign_version: 1, timestamp: ts }));
    return { "EXN-API-KEY": apiKey, "EXN-IDEMPOTENCY-KEY": idem, "EXN-TIMESTAMP": String(ts), "EXN-SIGN-VERSION": "1", "EXN-DATA": b64(data), "EXN-SIGN": b64(crypto.sign(null, data, key)) };
  };
}

if (process.argv[2] === "test") {
  const assert = (await import("node:assert/strict")).default;
  const pk = crypto.createPrivateKey({ key: Buffer.concat([PKCS8, Buffer.alloc(32, 7)]), format: "der", type: "pkcs8" });
  const pub = crypto.createPublicKey(pk), hex = Buffer.concat([Buffer.alloc(32, 7), pub.export({ format: "der", type: "spki" }).subarray(-32)]).toString("hex");
  const h = signer("exnsk-test", hex)("GET", "/v1/x?account_id=1", Buffer.alloc(0), "", 1773656070123), data = Buffer.from(h["EXN-DATA"], "base64url"), p = JSON.parse(data);
  assert.equal(p.body_hash, "47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU"); // vector của test Rust
  assert.deepEqual(Object.keys(p), [...Object.keys(p)].sort());
  assert.equal(p.path, "/v1/x?account_id=1"); assert.equal(p.timestamp, 1773656070123); assert.ok(!h["EXN-DATA"].includes("="));
  assert.ok(crypto.verify(null, data, pub, Buffer.from(h["EXN-SIGN"], "base64url")));
  assert.throws(() => signer("x", "00")); assert.throws(() => signer("x", hex.slice(0, 64) + "00".repeat(32)), /public/);
  console.log("server ok");
  process.exit(0);
}

// ---------- Cấu hình, trạng thái ----------
const env = process.env, ID = env.ACCOUNT, DATA = path.join(ROOT, "data");
if (!/^\d{1,20}$/.test(ID ?? "")) throw Error("ACCOUNT không hợp lệ");
const sign = signer(env.EXN_API_KEY ?? "", env.EXN_KEY ?? "");
const load = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };
const save = (f, v) => { fs.writeFileSync(f + ".tmp", JSON.stringify(v)); fs.renameSync(f + ".tmp", f); };
const SF = path.join(DATA, "state.json"), DF = path.join(DATA, "deals.json"), ENABLE = path.join(DATA, "enable");
const S = load(SF, { auto: { on: false, log: [] }, risk: {} }), A = S.auto, D = load(DF, { synced_to: 0, deals: [] });
// Mã bot đánh, mỗi mã tối đa 1 vị thế/Limit, chung số dư. until = giờ UTC hết nhận tín hiệu asiaBO (Limit chưa khớp thì hủy).
// Backtest 25/05–05/12 (lot như bot, không dời hòa vốn, rủi ro 5 %): nạp 200$ chỉ EURUSD → 332$, thêm BTC 07–14 → 450$, sụt 42 %.
// d/vd/size trống = lấy từ state (A.*, app ghi). BTC: contract 1, lot 0.01–200 bước 0.01, 2 chữ số (conditions 12/2026).
// Vốn 10$ (12/2026): chỉ EURUSD lot min 0.01, risk.max 30 (bỏ lệnh lot 0.01 rủi ro > 30 % số dư). BTC lot 0.01 ≈ 46 % của 10$ → tắt.
// ponytail: bật lại BTC khi số dư ≳ 100$ — bỏ comment dòng dưới.
// Tài khoản Cent (08/12/2026): số dư USC, mã vẫn "EURUSD", contract 1000 → tính theo USC = 1000×100 = 1e5, trùng A.size cũ nên không đổi.
// XAUUSD (08/12/2026, theo yêu cầu): Cent contract 1 oz/lot = 100 USC mỗi 1$ giá, 3 chữ số. Backtest 26/06–08/12, 1081 USC, risk 5 %:
// XAU 101 lệnh thắng 54 % → 2275 USC sụt 17 %; 14 lần × 60 ngày trung vị 1278 (EURUSD 1488), 3/14 lần lỗ — tương đương EURUSD.
// 18/12/2026: XAU M1 cháy TK (11/12, kèm lệnh tay BTC) → về EURUSD M15, ổn định nhất trong backtest trên.
const SYMS = { EURUSD: { until: 16, d: 5, vd: 2, size: { contract: 100000, min: 0.01, max: 200, step: 0.01 } } };
// SYMS.XAUUSD = { until: 16, d: 3, vd: 2, size: { contract: 100, min: 0.01, max: 200, step: 0.01 } };
// SYMS.BTCUSD = { until: 14, d: 2, vd: 2, size: { contract: 1, min: 0.01, max: 200, step: 0.01 }, exec: "market" };
const RISK = (S.risk = { pct: 5, max: 100, dayLoss: 0, maxDay: 0, floor: 0, minWin: 0, ...S.risk });
const V = { overview: null, candles: [], at: 0, tf: {} }; // cho web xem; tf = nến các khung khác khung bot
const saveA = () => save(SF, S);
const alog = (text, k = "") => { A.log.unshift({ t: Date.now(), text, k }); A.log.length = Math.min(A.log.length, 300); saveA(); console.log(text); };
const stop = (why) => { if (!A.on) return; A.on = false; alog(`■ DỪNG: ${why}`, "err"); };
const DIR = { buy: "Mua", sell: "Bán" };

// ---------- Exness API ----------
let AP = env.ACCESS_POINT, seq = 0, cq = Promise.resolve();
async function api(method, p, body, base = AP, retry = true) {
  // Nến: giới hạn 2 req/giây cho cả tài khoản; bot + SSE web + khung lớn từng đụng nhau → 429. Xếp hàng, cách nhau ≥ 550 ms.
  if (p.includes("/candles")) { const t = cq; cq = cq.then(() => sleep(550)); await t; }
  const bytes = body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0);
  const idem = method === "GET" ? "" : `exm-${Date.now()}-${seq++}`;
  const headers = sign(method, p, bytes, idem, Date.now());
  if (body) headers["Content-Type"] = "application/json";
  const r = await fetch(base + p, { method, headers, body: body ? bytes : undefined, signal: AbortSignal.timeout(20e3) });
  const t = await r.text();
  // 08/12: /deals thỉnh thoảng 401 AUTH_INVALID_SIGNATURE (11:22, 11:33), gọi lại y hệt 40/40 OK → lỗi phía Exness. GET chỉ đọc: ký lại, thử 1 lần.
  if (r.status === 401 && method === "GET" && retry) { console.error(`401 ${p.split("?")[0]}, thử lại`); await sleep(1000); return api(method, p, body, base, false); }
  if (!r.ok) throw Error(`HTTP ${r.status} ${p.split("?")[0]}: ${t.slice(0, 300)}`);
  return t.trim() ? JSON.parse(t) : null;
}
const acc = `/v1/trading/accounts/${ID}`;
const toCandles = (r) => (r?.candles ?? []).map((x) => { const b = x.bid ?? x; return { t: Date.parse(x.time), o: b.open, h: b.high, l: b.low, c: b.close, ask: x.ask?.close ?? b.close }; });

/** Gửi 1 lệnh ghi (không gửi lại), chờ operation ~10 giây; kết quả không rõ → dừng bot. */
async function send(method, p, body, label) {
  try {
    const ack = await api(method, p, body), op = String(ack?.operation_id ?? "");
    let s = ack ?? {};
    for (let k = 0; /^\d{1,20}$/.test(op) && k < 20 && !["confirmed", "rejected", "failed"].includes(s.status); k++) {
      await sleep(500);
      s = await api("GET", `${acc}/operations/${op}`);
    }
    if (s.status === "confirmed") { A.fails = 0; alog(`✓ ${label} (op ${op})`, "ok"); }
    else if (["rejected", "failed"].includes(s.status)) { alog(`✕ ${label}: ${s.error_message ?? s.error_code ?? s.status}`, "err"); if (++A.fails >= 2) stop("2 lần bị từ chối liên tiếp"); }
    else stop(`${label}: chưa rõ kết quả (op ${op || "?"}) — kiểm tra vị thế thủ công`);
  } catch (e) { stop(`${label}: ${e} — kiểm tra vị thế thủ công`); }
  saveA();
}

// ---------- Bot: 1 vòng = autoRun của app ----------
async function tick() {
  if (fs.existsSync(ENABLE)) { fs.rmSync(ENABLE); if (!A.on) { Object.assign(A, { on: true, fails: 0, start: null }); alog("▶ Bật bot (file enable)"); } }
  AP ??= (await api("GET", `/v1/trading/access-point?account_id=${ID}`, null, env.GATEWAY ?? "https://api.exness.com")).access_point.replace(/\/$/, "").replace(/^(?!https?:\/\/)/, "https://");
  let cs;
  try {
    const account = await api("GET", `/v1/configuration/accounts/${ID}/account`);
    let snapshot = null, snapshot_error = null;
    try { snapshot = await api("GET", `${acc}/snapshot`); } catch (e) { snapshot_error = String(e); }
    V.overview = { account, snapshot, snapshot_error };
    // Vị thế đổi (mở/đóng, cả lệnh tay) → kéo deal ngay cho web, không chờ vòng 10 phút.
    if (snapshot) onSnap(snapshot);
    cs = toCandles(await api("GET", `/v1/market-data/accounts/${ID}/candles?instrument=${A.ins ?? "EURUSD"}&timeframe=${A.tf ?? "M15"}&price_type=both&from=${iso(Math.floor(Date.now() / 1000))}&count=-1000`));
    V.candles = cs.slice(); V.at = Date.now(); A.err = null;
  } catch (e) { A.err = String(e); return saveA(); } // lỗi mạng: thử lại vòng sau
  if (A.tf === "M1") hfPaper(cs);
  if (!A.on) return saveA();
  const snap = V.overview.snapshot;
  // Lỗi snapshot thường thoáng qua (đã gặp 401 AUTH_INVALID_API_KEY 1 lần rồi tự hết): bỏ vòng này, không đặt lệnh, thử lại sau 15 giây.
  if (!snap) { A.err = `snapshot: ${V.overview.snapshot_error}`; return saveA(); }
  const eq = num(snap.account_state?.equity), now = new Date(), day = now.toDateString(), h = now.getUTCHours();
  const ords = snap.orders ?? [], hasSL = (p) => num(p.stop_loss_price) || ords.some((o) => o.order_type === "sltp" && String(o.position_id) === String(p.position_id) && num(o.stop_loss_price));
  // 10/12/2026 (theo yêu cầu): vị thế KHÔNG SL = lệnh tay của người dùng → bot bỏ qua (không dừng, không đóng 23:45, không tính là đang bận).
  // ponytail: bot luôn đặt SL nên "có SL" = của bot; lệnh tay có SL sẽ bị coi là của bot. Cần tách hẳn thì lưu position_id bot mở.
  const pos = (snap.positions ?? []).filter(hasSL);
  if (S.dayEq?.d !== day) S.dayEq = { d: day, eq };
  const loss = S.dayEq.eq ? ((S.dayEq.eq - eq) / S.dayEq.eq) * 100 : 0;
  if (RISK.dayLoss > 0 && loss >= RISK.dayLoss) return stop(`lỗ ${loss.toFixed(2)} % trong ngày, vượt ${RISK.dayLoss} %`);
  A.start ??= eq;
  const floor = A.start * RISK.floor / 100;
  if (floor && eq < floor) return stop(`equity ${eq.toFixed(2)} < mức sàn ${floor.toFixed(2)}`);
  // Không dời SL hòa vốn (bỏ 12/2026): backtest 25/05–05/12 EURUSD dời ở 0.5R +6R (36 % lệnh hòa), giữ SL gốc +13R.
  for (const ins of Object.keys(SYMS)) {
    if (!A.on) return;
    let c = cs;
    if (ins !== A.ins) try { c = toCandles(await api("GET", `/v1/market-data/accounts/${ID}/candles?instrument=${ins}&timeframe=${A.tf ?? "M15"}&price_type=both&from=${iso(Math.floor(Date.now() / 1000))}&count=-1000`)); } catch (e) { A.err = `nến ${ins}: ${e}`; continue; }
    if (c.length) await trade(ins, c.slice(), { eq, now, day, h, pos, ords });
  }
  saveA();
}

/** 1 mã: hủy Limit hết giờ, đóng mọi vị thế trước swap, vào lệnh asiaBO. Trạng thái mã chính nằm ở A (web đọc), mã khác ở A.x[ins]. */
async function trade(ins, cs, { eq, now, day, h, pos, ords }) {
  const T = ins === A.ins ? A : ((A.x ??= {})[ins] ??= {}), { until: UNTIL, d = A.d, vd = A.vd, size = A.size } = SYMS[ins];
  const mine = pos.filter((p) => p.instrument === ins), pend = ords.filter((o) => o.instrument === ins && o.order_type !== "sltp");
  // 08/12 (theo yêu cầu): đóng cả Bán lúc 23:45 UTC, trước chỉ đóng Mua → Bán treo tới 23 ngày, chặn mọi tín hiệu mới (1 vị thế cùng lúc).
  // Backtest XAU M1 3R lọc H4 17/06–08/12: chỉ đóng Mua 72 lệnh +26R sụt 22 % lỗ 1/12 đợt 60 ngày; đóng cả Bán 91 lệnh +27R sụt 19 % lỗ 0/12.
  if (h === 23 && now.getUTCMinutes() >= 45 && mine.length) return send("DELETE", `${acc}/positions/${mine[0].position_id}`, null, `Đóng ${DIR[mine[0].direction]} ${ins} #${mine[0].position_id} trước giờ swap`);

  // Limit chưa khớp tới UNTIL giờ UTC hoặc sót từ hôm trước (bot tắt lúc đó) → hủy.
  // ponytail: hủy mọi Limit cùng mã — tài khoản chỉ bot dùng; có lệnh tay thì lọc theo giá/lot.
  const stale = pend.find((o) => o.order_type === "limit" && (h >= UNTIL || Date.parse(o.create_time) < Math.floor(now / 864e5) * 864e5));
  if (stale) return send("DELETE", `${acc}/orders/${stale.order_id}`, null, `Hủy Limit ${ins} #${stale.order_id} (hết giờ, chưa khớp)`);

  const live = cs.pop();
  if (now - live.t > ({ M1: 2, M5: 6, M15: 16, M30: 31 }[A.tf] ?? 61) * 60e3) { T.checked = Date.now(); return saveA(); } // thị trường nghỉ
  if (T.day?.d !== day) { T.day = { d: day, n: 0 }; T.skip = null; }
  // Không giới hạn lệnh/ngày (theo yêu cầu): mọi nến đóng ngoài vùng là tín hiệu, nhưng chỉ 1 vị thế/Limit cùng lúc.
  // TP 3R (08/12/2026, theo yêu cầu): backtest XAU 17/06–08/12 1R +15R sụt 20 % lỗ 2/12 đợt; 3R +26R sụt 17 % lỗ 0/12 (thắng 43 %). Mẫu nhỏ, có thể nhiễu.
  const list = A.tp === "a" ? I.asiaBO(cs, { once: false, until: UNTIL, rr: 3 }).list : I.signals(cs, { pa: A.pa }).list; // ponytail: bot nền chỉ chạy chế độ "a"; chế độ khác cần sopt() của app.js
  const busy = mine.length + pend.length > 0, { s, err } = I.autoDecide({ list, n: cs.length, lastT: T.lastT, busy, done: T.day.n, maxDay: RISK.maxDay || Infinity });
  T.checked = Date.now(); saveA();
  if (!s || busy) return; // đang có lệnh: im lặng, không ghi nhật ký mỗi nến
  // Vào không giới hạn, chỉ bỏ khi TRÙNG CHỖ: hôm nay (UTC) đã khớp cùng chiều ở giá cách < 0.25R (04/12 Bán 3 lần quanh 1.0802).
  // Backtest 19/08–30/11 (TP như bot thật): không giới hạn 38 lệnh +19R; luật này 37 lệnh +18R; mỗi chiều 1 lệnh/ngày 30 lệnh +17R.
  await sync().catch((e) => alog(`⚠ Kéo lịch sử deal lỗi (${String(e).slice(0, 80)}), vẫn xét tín hiệu`, "err")); // 08/12: 401 ở đây từng làm bỏ lệnh im lặng
  const same = (side, price, sl) => D.deals.some((d) => d.type === "open" && d.instrument === ins && d.direction === side && d.create_time?.slice(0, 10) === now.toISOString().slice(0, 10) && Math.abs(num(d.price) - price) < 0.25 * Math.abs(price - sl));
  // Lọc H4: chỉ vào cùng chiều cấu trúc H4 (BOS/CHoCH trên nến H4 đã đóng, như bảng đa khung). Backtest Limit 19/08–30/11:
  // lọc 32 lệnh, thắng 69 %, +17R, 15$→393$; không lọc 64 lệnh, 59 %, +23R, 15$→340$ — ít lệnh hơn, vốn cuối tương đương.
  let h4;
  try { const C = toCandles(await api("GET", `/v1/market-data/accounts/${ID}/candles?instrument=${ins}&timeframe=H4&price_type=both&from=${iso(Math.floor(Date.now() / 1000))}&count=-500`)).filter((x) => x.t + 144e5 <= Date.now()); h4 = I.structure(C, I.swings(C)).trend; }
  catch (e) { T.err = `nến H4: ${e}`; return saveA(); } // thử lại vòng sau, tín hiệu còn hiệu lực tới hết nến
  T.lastT = s.t; saveA(); // đánh dấu trước khi gửi: không bao giờ vào 2 lần cùng tín hiệu
  // Vào Market ngay, TP = rr·R tính lại từ giá thật. Backtest 10,81$ (13 lần × 60 ngày): Market trung vị 46$ sụt 41 %, 0/13 lần <5$;
  // Limit k0.5 cũ 32$ sụt 77 %, 4/13 lần <5$. ponytail: muốn quay lại Limit thì đặt lim = buy ? mkt > s.lim : mkt < s.lim.
  const buy = s.dir === "bull", side = buy ? "buy" : "sell", mkt = buy ? live.ask : live.c, lim = false, price = mkt, tp = price + (price - s.sl) * s.rr;
  const name = `${lim ? "Limit " : ""}${DIR[side]} ${ins} (nến ${vn(s.t)} giờ VN)`;
  const z = I.sizing({ balance: eq, entry: price, sl: s.sl, ...size, riskPct: RISK.pct, maxPct: RISK.max, minWin: RISK.minWin, rr: Math.abs(tp - price) / Math.abs(price - s.sl) });
  const why = err ?? (same(side, price, s.sl) ? `trùng chỗ lệnh ${DIR[side]} đã vào hôm nay` : h4 !== (buy ? 1 : -1) ? `ngược chiều H4 (H4 ${h4 > 0 ? "tăng" : h4 < 0 ? "giảm" : "chưa rõ"})` : buy && h >= 23 ? "không mở Mua sau 06:00 giờ VN (swap)" : I.levelsError(side, price, s.sl, tp) ?? z.err);
  if (why) { if (T.skip !== why) alog(`Bỏ tín hiệu ${name}: ${why}`); T.skip = why; return saveA(); } // cùng lý do liên tiếp chỉ ghi 1 lần
  T.skip = null;
  const body = { instrument: ins, side, volume: z.lot.toFixed(vd), stop_loss_price: s.sl.toFixed(d), take_profit_price: tp.toFixed(d) };
  if (lim) Object.assign(body, { type: "limit", price: price.toFixed(d) });
  else if ((SYMS[ins].exec ?? A.exec) === "instant") body.price = price.toFixed(d);
  T.day.n++; saveA();
  await send("POST", `${acc}/${lim ? "orders" : "positions"}`, body, `${name} ${body.volume} lot @${lim ? "" : "≈"}${price.toFixed(d)} SL ${body.stop_loss_price} TP ${body.take_profit_price}, rủi ro ≈ ${z.risk.toFixed(2)} ${V.overview?.account?.settings?.currency ?? "USD"} (${z.pct.toFixed(1)} %)${lim ? `, hủy lúc ${(UNTIL + 7) % 24}:00 giờ VN nếu chưa khớp` : ""}`);
}

/** GIẤY ~120 lệnh/ngày (09/12/2026, theo yêu cầu "100 lệnh/ngày"): KHÔNG gọi send(), chỉ tính số dư ảo 0,01 lot.
 *  Hết lệnh thì vào theo màu nến M1 vừa đóng, SL = TP = 2·ATR14, Mua ở ask / đóng ở bid. Backtest 146 ngày: 122 lệnh/ngày, thắng 47 %, ≈ −37 USC/ngày (phần lớn là spread). */
function hfPaper(cs) {
  const H = (A.hf ??= { bal: 1043.4, start: Date.now(), n: 0, w: 0, fee: 0, o: null, last: cs.at(-2)?.t ?? 0, d: null }), a = I.atr(cs), now = Date.now();
  for (let i = 20; i < cs.length; i++) {
    const x = cs[i]; if (x.t <= H.last || x.t + 60e3 > now) continue;
    const q = x.ask - x.c, o = H.o, day = new Date(x.t).toISOString().slice(0, 10); H.last = x.t;
    if (H.d?.day !== day) { if (H.d) alog(`📝 Giấy HF ngày ${H.d.day}: ${H.d.n} lệnh, ${H.d.pnl >= 0 ? "+" : ""}${H.d.pnl.toFixed(1)} USC, số dư ảo ${H.bal.toFixed(1)} USC`, "paper"); H.d = { day, n: 0, pnl: 0 }; }
    if (o) {
      const hit = o.buy ? (x.l <= o.sl ? o.sl : x.h >= o.tp ? o.tp : null) : (x.h + q >= o.sl ? o.sl : x.l + q <= o.tp ? o.tp : null); // SL trước khi cùng nến
      if (hit != null) { const p = o.buy ? hit - o.e : o.e - hit; H.bal += p; H.n++; H.d.n++; H.d.pnl += p; if (p > 0) H.w++; (H.h ??= []).unshift({ ...o, x: x.t, p }); H.h.length = Math.min(H.h.length, 60); H.o = null; }
    }
    if (!H.o && x.c !== x.o && a[i]) { const buy = x.c > x.o, e = buy ? x.ask : x.c, r = 2 * a[i]; H.fee += q; H.o = { buy, e, sl: e + (buy ? -r : r), tp: e + (buy ? r : -r), t: x.t }; }
  }
}

/** Kéo deal mới (API chỉ giữ ~30 ngày, 2 req/s) vào data/deals.json. */
async function syncDeals() {
  const get = async (p) => { await sleep(550); return api("GET", p); };
  const m = (await get(`/v1/configuration/accounts/${ID}/limits`))?.limits?.rest?.methods?.find((x) => x.api_operation_id === "getDealsHistory");
  const days = (k) => (m?.limits?.[k] ?? 30) * 86400, now = Math.floor(Date.now() / 1000), step = days("history_range_days") - 3600;
  const base = `/v1/history/accounts/${ID}/deals`, seen = new Set(D.deals.map((d) => String(d.deal_id)));
  for (let f = Math.max(D.synced_to - 3600, now - days("history_age_days") + 3600); f < now; f += step) {
    let p = `${base}?from=${iso(f)}${f + step < now ? `&to=${iso(f + step)}` : ""}&limit=200`;
    for (;;) {
      const page = await get(p);
      for (const it of page?.items ?? []) if (!seen.has(String(it.deal.deal_id))) { seen.add(String(it.deal.deal_id)); D.deals.push(it.deal); }
      if (!(page?.has_more && page.next_cursor)) break;
      p = `${base}?cursor=${encodeURIComponent(page.next_cursor)}&limit=200`;
    }
  }
  D.synced_to = now; save(DF, D);
}

let syncing; // tick() và vòng 10 phút dùng chung 1 lần sync đang chạy → không kéo trùng deal
const sync = () => (syncing ??= syncDeals().then(() => push("deals", 1)).finally(() => { syncing = null; })); // xong → web tải lại bảng lệnh ngay
const loop = (fn, ms) => { let busy = false; const run = async () => { if (busy) return; busy = true; try { await fn(); } catch (e) { console.error(String(e)); } finally { busy = false; } }; run(); setInterval(run, ms); };
loop(tick, 15e3); // vào lệnh trong ~15 giây sau khi nến đóng
setTimeout(() => loop(sync, 10 * 60e3), 5e3);

// Lệnh GIẤY phiên Mỹ (I.sweepUS): CHỈ ghi nhật ký + theo dõi kết quả, KHÔNG gọi send(). Theo dõi 1–2 tháng rồi người dùng mới quyết định bật.
// Chỉ hỏi nến M5 trong 12–17 UTC hoặc khi còn lệnh giấy chưa xong; Limit chưa khớp tới 17 UTC (00h VN) = hủy, như backtest.
A.paper ??= [];
setTimeout(() => loop(async () => {
  const now = Date.now(), h = new Date(now).getUTCHours(), open = A.paper.filter((p) => p.r == null), d = 5; // sweepUS chỉ chỉnh cho EURUSD
  if ((h < 12 || h >= 17) && !open.length) return;
  const m5 = toCandles(await api("GET", `/v1/market-data/accounts/${ID}/candles?instrument=EURUSD&timeframe=M5&price_type=both&from=${iso(Math.floor(now / 1000))}&count=-300`)).filter((x) => x.t + 3e5 <= now);
  for (const s of I.sweepUS(m5).list) {
    if (s.t <= (A.paperT ?? now - 6 * 36e5)) continue;
    A.paperT = s.t;
    const p = { t: s.t, dir: s.dir, lim: s.lim, sl: s.sl, tp: s.tp, rr: s.rr, seen: s.t, end: Math.floor(s.t / 864e5) * 864e5 + 17 * 36e5 };
    A.paper.unshift(p); open.push(p);
    alog(`📝 Giấy (không vào lệnh): ${s.dir === "bull" ? "Mua" : "Bán"} Limit ${s.lim.toFixed(d)} SL ${s.sl.toFixed(d)} TP ${s.tp.toFixed(d)} — giá quét ${s.dir === "bull" ? "đáy" : "đỉnh"} trong ngày rồi quay đầu (nến ${vn(s.t)})`, "paper");
  }
  for (const p of open) if (I.limitStep(p, m5).r != null)
    alog(`📝 Giấy ${p.dir === "bull" ? "Mua" : "Bán"} Limit ${p.lim.toFixed(d)}: ${p.r > 0 ? `chạm TP +${p.rr}R` : p.r < 0 ? "chạm SL −1R" : "không khớp, hủy lúc 00:00"}`, "paper");
  A.paper.length = Math.min(A.paper.length, 200); saveA();
}, 60e3), 12e3);
// Khung khác khung bot cho chart/bảng đa khung trên web (bot không dùng). 1 phút/lần (5 req/phút, giới hạn 2 req/giây); api() tự giãn request nến.
setTimeout(() => loop(async () => { for (const tf of ["M1", "M5", "M15", "H1", "H4", "D1"].filter((x) => x !== A.tf)) { V.tf[tf] = toCandles(await api("GET", `/v1/market-data/accounts/${ID}/candles?instrument=${A.ins ?? "EURUSD"}&timeframe=${tf}&price_type=both&from=${iso(Math.floor(Date.now() / 1000))}&count=-500`)); } }, 60e3), 8e3);

// Giá realtime cho web: API Exness không có stream giá → hỏi 2 nến M15 cuối mỗi 2 giây, CHỈ khi có người đang xem, đẩy qua SSE.
// ponytail: SSE thay WebSocket (1 chiều server→trình duyệt là đủ, không cần thư viện); trễ ≤ 2 giây. Có API stream thì đổi nguồn ở đây.
// Vị thế/vốn cũng đẩy qua SSE mỗi 2 giây (snapshot giới hạn 2 req/giây, đây + tick ≈ 0,6 req/giây).
const SUBS = new Set(), push = (ev, d) => { const m = `${ev ? `event: ${ev}\n` : ""}data: ${JSON.stringify(d)}\n\n`; for (const r of SUBS) r.write(m); };
/** Vị thế đổi (mở/đóng, cả lệnh tay) → kéo deal ngay, không chờ vòng 10 phút. */
function onSnap(snap) {
  const ids = (snap.positions ?? []).map((p) => p.position_id).sort().join();
  if (V.ids != null && ids !== V.ids) sync().catch((e) => console.error(String(e)));
  V.ids = ids;
}
// Snapshot không có lãi/lỗ từng vị thế → tự tính: (bid − giá mở cho Mua | giá mở − ask cho Bán) × lot × contract_size × 100 + swap + phí.
// ponytail: ×100 vì tài khoản Cent (USC); khớp equity − balance (BTC 3×0,1 lot: −24,06 vs −24,45). Tài khoản USD thì bỏ ×100.
const MULT = {};
const lastPx = async (ins) => toCandles(await api("GET", `/v1/market-data/accounts/${ID}/candles?instrument=${ins}&timeframe=M1&price_type=both&from=${iso(Math.floor(Date.now() / 1000))}&count=-1`)).at(-1);
loop(async () => {
  if (!SUBS.size || !AP) return;
  let nw = [];
  try { nw = toCandles(await api("GET", `/v1/market-data/accounts/${ID}/candles?instrument=${A.ins ?? "EURUSD"}&timeframe=${A.tf ?? "M15"}&price_type=both&from=${iso(Math.floor(Date.now() / 1000))}&count=-2`)); } catch {} // lỗi mạng: im lặng, thử lại 2 giây sau
  if (nw.length) { I.mergeBars(V.candles, nw); push(null, nw); }
  try {
    const snap = await api("GET", `${acc}/snapshot`), px = { [A.ins]: nw.at(-1) };
    for (const p of snap.positions ?? []) {
      const ins = p.instrument;
      MULT[ins] ??= num((await api("GET", `/v1/configuration/accounts/${ID}/instruments/${ins}/conditions`)).contract_size) * 100;
      const b = (px[ins] ??= await lastPx(ins).catch(() => null));
      if (b) p.pl = (p.direction === "buy" ? b.c - num(p.open_price) : num(p.open_price) - b.ask) * num(p.volume) * MULT[ins] + num(p.swap) + num(p.commission);
    }
    if (V.overview) { V.overview.snapshot = snap; V.overview.snapshot_error = null; }
    onSnap(snap); push("snap", snap);
  } catch {}
}, 2e3);

// ---------- Web chỉ xem ----------
const FILES = { "/": "bot/index.html", "/view.js": "bot/view.js", "/ui/chart.js": "ui/chart.js", "/ui/indicators.js": "ui/indicators.js", "/ui/stats.js": "ui/stats.js" };
const SEC = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY" };
http.createServer((q, r) => {
  const url = new URL(q.url, "http://x"), u = url.pathname, tf = url.searchParams.get("tf");
  // Công khai, chỉ xem (theo yêu cầu: không có nút dừng). Dừng bot: Ctrl-C.
  if (q.method !== "GET") { r.writeHead(405, SEC); return r.end(); }
  if (u === "/api/live") { // web công khai: giới hạn số kết nối mở cùng lúc
    if (SUBS.size >= 50) { r.writeHead(503, SEC); return r.end(); }
    r.writeHead(200, { "Content-Type": "text/event-stream", "X-Accel-Buffering": "no", ...SEC });
    SUBS.add(r); q.on("close", () => SUBS.delete(r));
    return r.write("retry: 3000\n\n");
  }
  const data = { "/api/state": () => ({ id: ID, auto: A, risk: RISK, overview: V.overview, at: V.at }), "/api/candles": () => (tf && tf !== A.tf ? V.tf[tf] ?? [] : V.candles), "/api/deals": () => D }[u];
  if (data) { r.writeHead(200, { "Content-Type": "application/json", ...SEC }); return r.end(JSON.stringify(data())); }
  if (!FILES[u]) { r.writeHead(404, SEC); return r.end(); }
  r.writeHead(200, { "Content-Type": `${u === "/" ? "text/html" : "text/javascript"}; charset=utf-8`, ...SEC });
  fs.createReadStream(path.join(ROOT, FILES[u])).pipe(r);
}).listen(Number(env.PORT ?? 8787), "127.0.0.1"); // chỉ nghe localhost
