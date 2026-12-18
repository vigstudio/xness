// Thống kê thuần từ danh sách deal (không DOM) để test được bằng node.
// ponytail: Number (float64) đủ cho hiển thị; cần đối soát kế toán tuyệt đối thì dùng thư viện decimal.
// ponytail: giả định commission có dấu như MT5 (âm = phí); kiểm lại khi tài khoản có deal thật.
export const num = (s) => Number(s ?? 0) || 0;

/** Khóa ngày theo giờ máy: "YYYY-MM-DD". */
export const dayKey = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/**
 * Một "lệnh" = một deal close; kết quả = profit + commission của deal đó.
 * Lãi/lỗ ròng = mọi deal trừ balance (nạp/rút): gồm phí mở lệnh, swap, phí khác.
 */
export function stats(deals, fromMs = 0, toMs = Infinity) {
  const s = { net: 0, trades: 0, wins: 0, losses: 0, grossWin: 0, grossLoss: 0, best: null, worst: null,
    commission: 0, swap: 0, other: 0, deposit: 0, withdraw: 0, days: new Map(), byInstrument: new Map(), curve: [] };
  const list = deals
    .filter((d) => { const t = Date.parse(d.create_time); return t >= fromMs && t < toMs; })
    .sort((a, b) => Date.parse(a.create_time) - Date.parse(b.create_time));

  for (const d of list) {
    const p = num(d.profit?.amount), c = num(d.commission);
    if (d.type === "balance") { if (p >= 0) s.deposit += p; else s.withdraw -= p; continue; }
    const k = dayKey(d.create_time);
    if (!s.days.has(k)) s.days.set(k, { net: 0, trades: 0, wins: 0 });
    const day = s.days.get(k);
    day.net += p + c; s.net += p + c; s.commission += c;
    s.curve.push([Date.parse(d.create_time), s.net, p + c]); // lãi/lỗ lũy kế (không tính nạp/rút)
    if (d.type === "swap_fee") s.swap += p;
    else if (d.type !== "open" && d.type !== "close") s.other += p;
    if (d.instrument) {
      if (!s.byInstrument.has(d.instrument)) s.byInstrument.set(d.instrument, { net: 0, trades: 0, wins: 0 });
      s.byInstrument.get(d.instrument).net += p + c;
    }
    if (d.type !== "close") continue;

    const r = p + c, win = r > 0;
    s.trades++; day.trades++;
    if (win) { s.wins++; day.wins++; s.grossWin += r; } else if (r < 0) { s.losses++; s.grossLoss -= r; }
    if (s.best == null || r > s.best) s.best = r;
    if (s.worst == null || r < s.worst) s.worst = r;
    const ins = s.byInstrument.get(d.instrument);
    if (ins) { ins.trades++; if (win) ins.wins++; }
  }
  s.winRate = s.trades ? s.wins / s.trades : null;
  s.profitFactor = s.grossLoss ? s.grossWin / s.grossLoss : s.grossWin ? Infinity : null;
  s.avgWin = s.wins ? s.grossWin / s.wins : null;
  s.avgLoss = s.losses ? -s.grossLoss / s.losses : null;
  return s;
}
