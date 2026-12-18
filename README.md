# xness — Exness Manager + bot asiaBO

Tải về, chạy trên máy của bạn. Hai phần dùng chung một bộ chỉ báo (`ui/indicators.js`):

| Phần | Làm gì |
|---|---|
| **App desktop** (Tauri, Rust + JS, macOS) | Quản lý tài khoản Exness qua Trading API: xem vốn, vị thế, lịch sử, thống kê; chart nến + SMC/PA; đặt/sửa/đóng lệnh; backtest, paper trading, auto trade |
| **Bot nền** (`bot/server.mjs`, Node, không dependency) | Bản headless của Auto trade, chạy trong terminal: chiến lược asiaBO, tự đặt lệnh có SL/TP; kèm web **chỉ xem** realtime tại `http://localhost:8787` |

> ⚠️ **Cảnh báo rủi ro.** Đây là phần mềm đặt lệnh bằng tiền thật. Kết quả backtest không đảm bảo lợi nhuận. Tác giả đã từng cháy tài khoản thử nghiệm. Chạy paper / tài khoản Cent nhỏ trước, chỉ dùng tiền chấp nhận mất. Không có bảo hành.

---

## 1. Yêu cầu

- Tài khoản Exness có bật **Trading API** (API key dạng `exnsk-…` + private key Ed25519 dạng **128 ký tự hex** = seed 32 byte + public key 32 byte).
- App: macOS, [Rust](https://rustup.rs) stable (Cargo). Không cần Node/Tauri CLI.
- Bot nền: [Node.js](https://nodejs.org) **≥ 20.6** (cần `--env-file`), chạy được trên macOS/Linux/Windows.

## 2. Cấu trúc

```
src/main.rs          Tauri commands (tài khoản, overview, deals, nến, đặt/sửa/hủy/đóng lệnh)
src/exness.rs        Client HTTP + ký EXN-* headers bằng Ed25519
examples/probe.rs    Công cụ CHỈ ĐỌC: gọi GET tùy ý bằng tài khoản đã lưu
ui/                  Giao diện app (index.html, app.js, chart.js)
ui/indicators.js     Chỉ báo, SMC, tín hiệu (asiaBO, sweepUS…), backtest, sizing
ui/stats.js          Thống kê lịch sử deal
bot/server.mjs       Bot nền + web xem (127.0.0.1:8787)
bot/index.html, view.js   Giao diện web xem
data/                Trạng thái bot (tự tạo khi chạy, không commit)
```

## 3. App desktop (macOS)

### Cài & chạy

```bash
git clone https://github.com/vigstudio/xness.git
cd xness
cargo run --release
```

`ui/` được nhúng vào binary (feature `custom-protocol` mặc định), không cần dev server.

### Thêm tài khoản

1. Bấm **+ Thêm**.
2. Điền **Account ID**, **API key** (`exnsk-…`), **Private key (128 hex)**, tên hiển thị, gateway (mặc định `https://api.exness.com`).
3. **Lưu**. Private key lưu vào **macOS Keychain** (service `com.vingamagic.exness-manager`), danh sách tài khoản (không chứa private key) ở `~/Library/Application Support/com.vingamagic.exness-manager/accounts.json`.

### Các tab

| Tab | Nội dung |
|---|---|
| **Tổng quan** | Số dư, equity, margin, vị thế/lệnh chờ đang mở |
| **Giao dịch** | Chart nến (kéo, zoom, kéo trục giá như TradingView), SMC: swing, BOS/CHoCH, order block, FVG, liquidity; đặt lệnh Market/Limit/Stop với SL/TP, sửa, hủy, đóng |
| **Paper trading** | Chạy tín hiệu trên giá thật, không đặt lệnh |
| **Auto trade** | Bot chạy trong app (cùng logic với bot nền). Có giới hạn rủi ro %/lệnh, rủi ro tối đa, lỗ tối đa/ngày, số lệnh/ngày |
| **Lịch sử giao dịch** | Deal đã đóng, lọc theo mã/loại/kỳ |
| **Thống kê** | Tỉ lệ thắng, lãi/lỗ, lệnh tốt/tệ nhất, theo ngày |

> **Không chạy Auto trade trong app cùng lúc với bot nền trên cùng tài khoản** — hai bot sẽ đặt lệnh chồng nhau.

### Kiểm tra tài khoản (chỉ đọc)

```bash
cargo run --example probe -- <account_id> "/v1/trading/accounts/{id}/snapshot"
```

Cần mở app ít nhất 1 lần để có `access_point`. Không in key/headers.

## 4. Bot nền (Node)

### 4.1 Cấu hình key

Tạo file `.env` ở thư mục gốc repo (đã nằm trong `.gitignore`, **không bao giờ commit**):

```ini
ACCOUNT=<account_id>
EXN_API_KEY=exnsk-...
EXN_KEY=<private key 128 hex>
# PORT=8787                          (tuỳ chọn)
# GATEWAY=https://api.exness.com     (tuỳ chọn)
# ACCESS_POINT=https://...           (tuỳ chọn, mặc định tự hỏi gateway)
```

macOS/Linux nên khóa quyền đọc:

```bash
chmod 600 .env
```

### 4.2 Chạy

```bash
node --env-file=.env bot/server.mjs
```

Mở http://localhost:8787 để xem chart, lệnh đang mở (lãi/lỗ thả nổi), lịch sử đã chốt, nhật ký. Web chỉ nghe `127.0.0.1`, chỉ nhận `GET`, không có nút đặt lệnh.

Máy phải bật và có mạng thì bot mới chạy. Tắt terminal = tắt bot.

### 4.3 Bật / tắt đặt lệnh

Khởi động xong bot ở chế độ **chỉ xem** (đồng bộ vốn, nến, deal, không đặt lệnh). Bật đặt lệnh, ở terminal khác:

```bash
touch data/enable
```

File tự xóa sau khi bot nhận, nhật ký ghi `▶ Bật bot`. Trạng thái bật được lưu, lần chạy sau vẫn bật. Tắt hẳn: `Ctrl-C`, rồi sửa `"on": false` trong `data/state.json`.

Bot tự dừng khi: 2 lần lệnh bị từ chối liên tiếp, không rõ kết quả lệnh, equity dưới mức sàn, lỗ trong ngày vượt giới hạn.

> **Không chạy Auto trade trong app cùng lúc với bot nền trên cùng tài khoản.**

### 4.4 Cấu hình

Trạng thái ở `data/state.json`, lịch sử deal ở `data/deals.json`. **Chỉ sửa khi bot đã dừng** (bot ghi đè khi đang chạy).

| Khóa | Ý nghĩa | Mặc định |
|---|---|---|
| `auto.ins` | Mã hiển thị trên chart | `EURUSD` |
| `auto.tf` | Khung nến | `M15` |
| `auto.rr` | R:R chốt lời | `2` |
| `auto.exec` | `market` / `instant` | `market` |
| `risk.pct` | % rủi ro mỗi lệnh | `5` |
| `risk.max` | Bỏ lệnh nếu lot tối thiểu rủi ro vượt % này | `100` (nên đặt 20) |
| `risk.dayLoss` | Dừng khi lỗ trong ngày ≥ % (0 = tắt) | `0` |
| `risk.maxDay` | Số lệnh tối đa/ngày (0 = không giới hạn) | `0` |
| `risk.floor` | Dừng khi equity < % vốn lúc bật (0 = tắt) | `0` |

Ví dụ `data/state.json` tối thiểu:

```json
{ "auto": { "on": false, "log": [], "ins": "EURUSD", "tf": "M15", "rr": 2, "exec": "market" },
  "risk": { "pct": 2, "max": 20, "dayLoss": 5 } }
```

Danh sách mã bot đánh nằm ở hằng `SYMS` trong `bot/server.mjs` (mỗi mã: giờ UTC hết nhận tín hiệu `until`, số chữ số `d`, kích thước lot `size`). Tài khoản Cent: `contract` tính theo USC (EURUSD = 100000, XAUUSD = 100).

Xóa lịch sử hiển thị mà không kéo lại 30 ngày cũ (bot đang dừng):

```bash
echo "{\"synced_to\":$(date +%s),\"deals\":[]}" > data/deals.json
```

### 4.5 Chiến lược asiaBO

- Vùng phiên Á: high/low nến 00:00–07:00 UTC.
- Tín hiệu: nến đóng ngoài vùng trong 07:00–16:00 UTC, cùng chiều xu hướng H4 (cấu trúc swing).
- SL = giữa vùng, TP = `rr` × rủi ro. Mỗi mã tối đa 1 vị thế/lệnh chờ.
- Lot tính theo `risk.pct` của equity; bỏ lệnh nếu lot tối thiểu rủi ro quá `risk.max`.
- Đóng vị thế bot lúc 23:45 UTC.
- Vị thế **không có SL** được coi là lệnh tay → bot bỏ qua.

### 4.6 API web xem

| Đường dẫn | Nội dung |
|---|---|
| `/` | Giao diện xem |
| `/api/state` | Trạng thái bot, rủi ro, overview tài khoản |
| `/api/candles?tf=M5` | Nến (khung bot hoặc M1/M5/M15/H1/H4/D1) |
| `/api/deals` | Lịch sử deal |
| `/api/live` | SSE: nến mới, `snap` (vị thế + lãi/lỗ thả nổi, 2 giây), `deals` |

## 5. Kiểm thử

```bash
node ui/indicators.test.js
```

```bash
node ui/stats.test.js
```

```bash
node bot/server.mjs test
```

```bash
cargo test
```

## 6. Giới hạn API Exness đã gặp

- Nến: 2 req/giây; snapshot: 2 req/giây; toàn tài khoản: 15 req/giây → server xếp hàng request nến ≥ 550 ms.
- Đôi khi `401 AUTH_INVALID_SIGNATURE` ngẫu nhiên → GET tự ký lại, thử 1 lần.
- Snapshot không trả lãi/lỗ vị thế → server tự tính từ giá bid/ask × volume × contract_size (×100 với tài khoản Cent).

## License

[MIT](LICENSE). Phần mềm cung cấp "nguyên trạng", không bảo hành; bạn tự chịu mọi rủi ro giao dịch.
