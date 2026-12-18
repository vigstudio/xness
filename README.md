<div align="center">

# 📈 xness

**Trạm giao dịch Exness tự chạy trên máy bạn: app quản lý + bot tự động + chart SMC realtime.**

Không server trung gian · Không dependency Node · Key nằm trên máy bạn

[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e.svg)](LICENSE)
![Rust](https://img.shields.io/badge/Rust-Tauri_2-f97316?logo=rust&logoColor=white)
![Node](https://img.shields.io/badge/Node-%E2%89%A5_20.6-339933?logo=node.js&logoColor=white)
![Dependencies](https://img.shields.io/badge/npm_deps-0-0ea5e9)
![Platform](https://img.shields.io/badge/app-macOS-111827?logo=apple&logoColor=white)
![Exness](https://img.shields.io/badge/Exness-Trading_API-facc15)

[Tính năng](#-tính-năng) · [Bắt đầu nhanh](#-bắt-đầu-nhanh) · [Bot](#-bot-nền) · [Chiến lược](#-chiến-lược-asiabo) · [Cấu hình](#%EF%B8%8F-cấu-hình)

</div>

> [!CAUTION]
> **Tiền thật, rủi ro thật.** Bot tự đặt lệnh trên tài khoản của bạn. Backtest đẹp không có nghĩa là lãi. Tác giả từng cháy tài khoản thử nghiệm. Chạy paper / tài khoản Cent nhỏ trước, chỉ dùng tiền bạn chấp nhận mất.

---

## ✨ Tính năng

<table>
<tr>
<td width="50%" valign="top">

### 🖥️ App desktop
*Tauri 2 · Rust · JS thuần*

- 💼 Nhiều tài khoản, private key cất trong **macOS Keychain**
- 📊 Tổng quan vốn, equity, margin, vị thế, lệnh chờ
- 🕯️ Chart nến kéo/zoom/giãn trục **như TradingView**
- 🧠 SMC tự vẽ: swing, BOS/CHoCH, order block, FVG, liquidity, fibo
- 🎯 Đặt Market / Limit / Stop, sửa SL/TP, hủy, đóng
- 🧪 Backtest · 📝 Paper trading · 🤖 Auto trade
- 📈 Thống kê: tỉ lệ thắng, lãi/lỗ theo ngày, lệnh tốt/tệ nhất

</td>
<td width="50%" valign="top">

### 🤖 Bot nền
*1 file Node · 0 dependency*

- ⚡ Chiến lược **asiaBO** lọc xu hướng H4, luôn có SL/TP
- 🛡️ Quản lý rủi ro: % mỗi lệnh, trần rủi ro, lỗ tối đa/ngày, mức sàn equity
- 🧯 Tự dừng khi lệnh bị từ chối, lỗ quá ngưỡng, kết quả không rõ
- 🌐 Web xem **realtime** (SSE 2 giây) tại `localhost:8787`
- 💹 Lãi/lỗ thả nổi từng lệnh, tab lệnh đang mở / lịch sử đã chốt
- 🔒 Web chỉ nghe localhost, chỉ `GET`, không có nút đặt lệnh

</td>
</tr>
</table>

## 🧭 Kiến trúc

```mermaid
flowchart LR
    subgraph May["💻 Máy của bạn"]
        direction TB
        App["🖥️ App Tauri<br/><sub>src/ + ui/</sub>"]
        Bot["🤖 Bot Node<br/><sub>bot/server.mjs</sub>"]
        Ind["🧠 ui/indicators.js<br/><sub>SMC · tín hiệu · sizing</sub>"]
        Web["🌐 Web xem<br/><sub>localhost:8787</sub>"]
        App --> Ind
        Bot --> Ind
        Bot -- SSE --> Web
    end
    App -- "Ed25519 ký EXN-*" --> API[("☁️ Exness<br/>Trading API")]
    Bot -- "Ed25519 ký EXN-*" --> API
```

App và bot dùng **chung một bộ chỉ báo**, nên tín hiệu backtest trong app trùng với tín hiệu bot đánh thật.

## 🚀 Bắt đầu nhanh

**Cần:** tài khoản Exness bật **Trading API** — API key `exnsk-…` + private key Ed25519 **128 ký tự hex** (seed 32 byte + public 32 byte).

```bash
git clone https://github.com/vigstudio/xness.git && cd xness
```

<table>
<tr><th>🖥️ App (macOS, cần <a href="https://rustup.rs">Rust</a>)</th><th>🤖 Bot (mọi OS, cần <a href="https://nodejs.org">Node ≥ 20.6</a>)</th></tr>
<tr>
<td valign="top">

```bash
cargo run --release
```

Bấm **+ Thêm** → điền Account ID, API key, private key → **Lưu**.

</td>
<td valign="top">

```bash
touch .env && chmod 600 .env
# điền .env (xem bên dưới)
node --env-file=.env bot/server.mjs
```

Mở **http://localhost:8787**

</td>
</tr>
</table>

> [!WARNING]
> Không chạy **Auto trade trong app** cùng lúc với **bot nền** trên cùng tài khoản — hai bot sẽ đặt lệnh chồng nhau.

---

## 🖥️ App desktop

`ui/` được nhúng thẳng vào binary, không cần dev server hay Tauri CLI.

| Tab | Nội dung |
|---|---|
| 📊 **Tổng quan** | Số dư, equity, margin, vị thế / lệnh chờ đang mở |
| 🕯️ **Giao dịch** | Chart + SMC, đặt lệnh Market/Limit/Stop có SL/TP, sửa, hủy, đóng |
| 📝 **Paper trading** | Chạy tín hiệu trên giá thật, không đặt lệnh |
| 🤖 **Auto trade** | Bot trong app, cùng logic bot nền, đủ bộ giới hạn rủi ro |
| 📜 **Lịch sử giao dịch** | Deal đã đóng, lọc theo mã / loại / kỳ |
| 📈 **Thống kê** | Tỉ lệ thắng, lãi/lỗ, theo ngày, lệnh tốt/tệ nhất |

<details>
<summary>🔐 Key được lưu ở đâu?</summary>

- **Private key** → macOS Keychain, service `com.vingamagic.exness-manager`.
- **Danh sách tài khoản** (không có private key) → `~/Library/Application Support/com.vingamagic.exness-manager/accounts.json`.
- Key không bao giờ gửi tới UI hay ghi log.

</details>

<details>
<summary>🔎 Gọi thử API (chỉ đọc)</summary>

```bash
cargo run --example probe -- <account_id> "/v1/trading/accounts/{id}/snapshot"
```

Cần mở app ít nhất 1 lần để có `access_point`. Không in key / headers, không có lệnh ghi.

</details>

## 🤖 Bot nền

### 1️⃣ Điền `.env`

File ở thư mục gốc repo, đã nằm trong `.gitignore` — **đừng bao giờ commit**.

```ini
ACCOUNT=<account_id>
EXN_API_KEY=exnsk-...
EXN_KEY=<private key 128 hex>
# PORT=8787                          (tuỳ chọn)
# GATEWAY=https://api.exness.com     (tuỳ chọn)
# ACCESS_POINT=https://...           (tuỳ chọn, mặc định tự hỏi gateway)
```

### 2️⃣ Chạy

```bash
node --env-file=.env bot/server.mjs
```

Bot khởi động ở chế độ **👀 chỉ xem**: đồng bộ vốn, nến, deal, **chưa đặt lệnh**. Máy phải bật và có mạng; tắt terminal là tắt bot.

### 3️⃣ Bật đặt lệnh

```bash
touch data/enable
```

Nhật ký hiện `▶ Bật bot`. Trạng thái bật được lưu cho lần chạy sau. Tắt hẳn: `Ctrl-C` rồi sửa `"on": false` trong `data/state.json`.

```mermaid
stateDiagram-v2
    direction LR
    [*] --> ChiXem: node bot/server.mjs
    ChiXem --> DangDanh: touch data/enable
    DangDanh --> ChiXem: tự dừng 🧯
    DangDanh --> [*]: Ctrl-C
    ChiXem: 👀 Chỉ xem
    DangDanh: 🤖 Đang đánh
```

**🧯 Tự dừng khi:** 2 lệnh bị từ chối liên tiếp · không rõ kết quả lệnh · equity dưới mức sàn · lỗ trong ngày vượt giới hạn.

<details>
<summary>🌐 API web xem</summary>

| Đường dẫn | Nội dung |
|---|---|
| `/` | Giao diện xem |
| `/api/state` | Trạng thái bot, rủi ro, overview tài khoản |
| `/api/candles?tf=M5` | Nến (khung bot hoặc M1/M5/M15/H1/H4/D1) |
| `/api/deals` | Lịch sử deal |
| `/api/live` | SSE: nến mới, `snap` (vị thế + lãi/lỗ thả nổi, 2 giây), `deals` |

</details>

## 🎯 Chiến lược asiaBO

*Asia Breakout* — đánh phá vỡ vùng tích lũy phiên Á, theo xu hướng khung lớn.

```mermaid
gantt
    title Một ngày giao dịch (giờ UTC)
    dateFormat HH:mm
    axisFormat %H:%M
    todayMarker off
    section Vùng giá
    Phiên Á đo high và low         :a, 00:00, 7h
    section Tín hiệu
    Nến đóng ngoài vùng → vào lệnh  :b, 07:00, 9h
    section Đóng
    Đóng vị thế còn mở              :milestone, m1, 23:45, 0m
```

| | Quy tắc |
|---|---|
| 📦 **Vùng** | High / low nến 00:00–07:00 UTC |
| 🚦 **Vào lệnh** | Nến đóng ngoài vùng trong 07:00–16:00 UTC, **cùng chiều xu hướng H4** |
| 🛑 **SL** | Giữa vùng |
| 🎯 **TP** | `rr` × rủi ro |
| ⚖️ **Lot** | `risk.pct` % equity; bỏ lệnh nếu lot tối thiểu rủi ro quá `risk.max` |
| 🔁 **Giới hạn** | Mỗi mã tối đa 1 vị thế / lệnh chờ |
| ✋ **Lệnh tay** | Vị thế **không có SL** được coi là lệnh tay → bot bỏ qua |

## ⚙️ Cấu hình

Nằm ở `data/state.json` (lịch sử deal ở `data/deals.json`). **Chỉ sửa khi bot đã dừng** — bot ghi đè khi đang chạy.

| Khóa | Ý nghĩa | Mặc định |
|---|---|---|
| `auto.ins` | Mã hiển thị trên chart | `EURUSD` |
| `auto.tf` | Khung nến | `M15` |
| `auto.rr` | R:R chốt lời | `2` |
| `auto.exec` | `market` / `instant` | `market` |
| `risk.pct` | % rủi ro mỗi lệnh | `5` |
| `risk.max` | Bỏ lệnh nếu lot tối thiểu rủi ro vượt % này | `100` *(nên 20)* |
| `risk.dayLoss` | Dừng khi lỗ trong ngày ≥ % (0 = tắt) | `0` |
| `risk.maxDay` | Số lệnh tối đa / ngày (0 = không giới hạn) | `0` |
| `risk.floor` | Dừng khi equity < % vốn lúc bật (0 = tắt) | `0` |

> [!TIP]
> Cấu hình an toàn để bắt đầu:
> ```json
> { "auto": { "on": false, "log": [], "ins": "EURUSD", "tf": "M15", "rr": 2, "exec": "market" },
>   "risk": { "pct": 2, "max": 20, "dayLoss": 5 } }
> ```

<details>
<summary>🪙 Thêm / đổi mã giao dịch</summary>

Danh sách mã bot đánh là hằng `SYMS` trong `bot/server.mjs`. Mỗi mã có: giờ UTC hết nhận tín hiệu `until`, số chữ số `d`, kích thước lot `size`.

Tài khoản **Cent**: `contract` tính theo USC — EURUSD = `100000`, XAUUSD = `100`.

</details>

<details>
<summary>🧹 Xóa lịch sử hiển thị</summary>

Khi bot đang dừng (không kéo lại 30 ngày cũ):

```bash
echo "{\"synced_to\":$(date +%s),\"deals\":[]}" > data/deals.json
```

</details>

## 🗂️ Cấu trúc

```
📁 src/
   main.rs            Tauri commands: tài khoản, overview, deals, nến, đặt/sửa/hủy/đóng lệnh
   exness.rs          HTTP client + ký EXN-* headers bằng Ed25519
📁 ui/
   app.js · chart.js  Giao diện app, chart canvas
   indicators.js      Chỉ báo, SMC, tín hiệu (asiaBO, sweepUS…), backtest, sizing
   stats.js           Thống kê lịch sử deal
📁 bot/
   server.mjs         Bot nền + web xem (127.0.0.1:8787)
   index.html · view.js   Giao diện web xem
📁 examples/
   probe.rs           Gọi GET tùy ý, chỉ đọc
📁 data/              Trạng thái bot (tự tạo, không commit)
```

## 🧪 Kiểm thử

```bash
node ui/indicators.test.js && node ui/stats.test.js && node bot/server.mjs test && cargo test
```

## 📡 Ghi chú API Exness

| Gặp | Cách xử lý |
|---|---|
| Nến 2 req/s, snapshot 2 req/s, toàn tài khoản 15 req/s | Xếp hàng request nến cách nhau ≥ 550 ms |
| `401 AUTH_INVALID_SIGNATURE` ngẫu nhiên | GET tự ký lại, thử 1 lần |
| Snapshot không trả lãi/lỗ vị thế | Tự tính từ bid/ask × volume × contract_size (×100 với Cent) |

## 🤝 Đóng góp

Issue và PR luôn được chào đón. Trước khi gửi PR, chạy bộ [kiểm thử](#-kiểm-thử).

## 📄 License

[MIT](LICENSE) © vigstudio — phần mềm cung cấp "nguyên trạng", không bảo hành; bạn tự chịu mọi rủi ro giao dịch.

<div align="center">

⭐ **Thấy hữu ích? Cho repo một sao!** ⭐

</div>
