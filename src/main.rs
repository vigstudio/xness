//! Exness Manager (Tauri): quản lý nhiều tài khoản Trader API.
//! Thông tin không bí mật lưu ở app data dir (accounts.json, deals-<id>.json);
//! private key chỉ nằm trong macOS Keychain, không bao giờ gửi về UI.

mod exness;

use exness::{base_url, load_key, Client};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, State};

const KEYCHAIN_SERVICE: &str = "com.vingamagic.exness-manager";
const DEFAULT_GATEWAY: &str = "https://api.exness.com";

#[derive(Serialize, Deserialize, Clone)]
struct Account {
    account_id: u64,
    name: String,
    api_key: String,
    gateway: String,
    access_point: Option<String>,
}

/// Cache deals cục bộ: API chỉ giữ `history_age_days` ngày, cache giữ mãi.
#[derive(Serialize, Deserialize, Default)]
struct DealCache {
    synced_to: u64,
    deals: Vec<Value>,
}

/// Khóa ghi file để tránh 2 command ghi đè nhau.
struct Store(Mutex<()>);

type Res<T> = Result<T, String>;

fn path(app: &AppHandle, name: &str) -> Res<PathBuf> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(name))
}

fn read_json<T: DeserializeOwned + Default>(p: &PathBuf) -> Res<T> {
    match std::fs::read(p) {
        Ok(b) => serde_json::from_slice(&b).map_err(|e| e.to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(T::default()),
        Err(e) => Err(e.to_string()),
    }
}

fn write_json(p: &PathBuf, v: &impl Serialize) -> Res<()> {
    let tmp = p.with_extension("tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(v).unwrap()).map_err(|e| e.to_string())?;
    std::fs::rename(tmp, p).map_err(|e| e.to_string())
}

fn load(app: &AppHandle) -> Res<Vec<Account>> {
    read_json(&path(app, "accounts.json")?)
}

fn save(app: &AppHandle, accs: &[Account]) -> Res<()> {
    write_json(&path(app, "accounts.json")?, &accs)
}

fn keychain(id: u64) -> Res<keyring::Entry> {
    keyring::Entry::new(KEYCHAIN_SERVICE, &id.to_string()).map_err(|e| e.to_string())
}

/// Private key đọc từ Keychain 1 lần mỗi lần mở app rồi giữ trong RAM (không ghi đĩa).
/// Giữ khóa trong lúc đọc để các request song song không bật nhiều hộp thoại Keychain cùng lúc.
static SECRETS: Mutex<Vec<(u64, String)>> = Mutex::new(Vec::new());

fn secret(id: u64) -> Res<String> {
    let mut s = SECRETS.lock().unwrap();
    if let Some((_, v)) = s.iter().find(|x| x.0 == id) {
        return Ok(v.clone());
    }
    let v = keychain(id)?.get_password().map_err(|e| format!("Keychain: {e}"))?;
    s.push((id, v.clone()));
    Ok(v)
}

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs()
}

/// Unix giây -> ISO 8601 UTC (thuật toán civil_from_days của H. Hinnant).
fn iso(secs: u64) -> String {
    let (d, s) = ((secs / 86400) as i64 + 719468, secs % 86400);
    let (era, doe) = (d.div_euclid(146097), d.rem_euclid(146097));
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + (m <= 2) as i64;
    format!("{y:04}-{m:02}-{:02}T{:02}:{:02}:{:02}Z", doy - (153 * mp + 2) / 5 + 1, s / 3600, s / 60 % 60, s % 60)
}

/// Percent-encode cursor (opaque) để path ký trùng path gửi.
fn enc(s: &str) -> String {
    s.bytes().map(|b| match b {
        b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => (b as char).to_string(),
        _ => format!("%{b:02X}"),
    }).collect()
}

/// Chia [from, now) thành các đoạn ≤ step; đoạn cuối bỏ `to` (server dùng giờ hiện tại).
fn chunks(mut from: u64, now: u64, step: u64) -> Vec<(u64, Option<u64>)> {
    let mut v = vec![];
    while from < now {
        let to = from + step;
        if to >= now {
            v.push((from, None));
            break;
        }
        v.push((from, Some(to)));
        from = to;
    }
    v
}

/// Client đã ký + Access Point (discovery qua Gateway rồi cache).
fn ctx(app: &AppHandle, store: &Store, account_id: u64, rediscover: bool) -> Res<(Client, String)> {
    let acc = load(app)?.into_iter().find(|a| a.account_id == account_id).ok_or("Không tìm thấy tài khoản")?;
    let client = Client { api_key: acc.api_key.clone(), key: load_key(&secret(account_id)?).map_err(|e| e.to_string())? };
    if let Some(ap) = acc.access_point.filter(|_| !rediscover) {
        return Ok((client, ap));
    }
    let d = client.get(&acc.gateway, &format!("/v1/trading/access-point?account_id={account_id}")).map_err(|e| e.to_string())?;
    let ap = base_url(d["access_point"].as_str().ok_or("Discovery thiếu access_point")?);
    let _g = store.0.lock().unwrap();
    let mut accs = load(app)?;
    if let Some(a) = accs.iter_mut().find(|a| a.account_id == account_id) {
        a.access_point = Some(ap.clone());
    }
    save(app, &accs)?;
    Ok((client, ap))
}

#[tauri::command]
fn list_accounts(app: AppHandle) -> Res<Vec<Account>> {
    load(&app)
}

#[tauri::command]
fn add_account(app: AppHandle, store: State<Store>, name: String, account_id: String, api_key: String, private_key: String, gateway: String) -> Res<()> {
    let account_id: u64 = account_id.trim().parse().ok().filter(|&n| n > 0).ok_or("Account ID phải là số nguyên dương")?;
    let api_key = api_key.trim().to_string();
    if !api_key.starts_with("exnsk") || api_key.contains(char::is_whitespace) {
        return Err("API key phải bắt đầu bằng exnsk và không chứa khoảng trắng (đừng dán private key vào ô này)".into());
    }
    // ponytail: host tĩnh trong docs chỉ là review/prototype; nên dùng Gateway từ DNS widget khi có.
    let gateway = if gateway.trim().is_empty() { DEFAULT_GATEWAY.to_string() } else { gateway };
    load_key(&private_key).map_err(|e| e.to_string())?;

    let _g = store.0.lock().unwrap();
    let mut accs = load(&app)?;
    if accs.iter().any(|a| a.account_id == account_id) {
        return Err(format!("Tài khoản {account_id} đã tồn tại"));
    }
    keychain(account_id)?.set_password(private_key.trim()).map_err(|e| e.to_string())?;
    let name = if name.trim().is_empty() { account_id.to_string() } else { name.trim().into() };
    accs.push(Account { account_id, name, api_key, gateway: base_url(&gateway), access_point: None });
    save(&app, &accs)
}

#[tauri::command]
fn remove_account(app: AppHandle, store: State<Store>, account_id: u64) -> Res<()> {
    let _g = store.0.lock().unwrap();
    let mut accs = load(&app)?;
    accs.retain(|a| a.account_id != account_id);
    save(&app, &accs)?;
    SECRETS.lock().unwrap().retain(|x| x.0 != account_id);
    match std::fs::remove_file(path(&app, &format!("deals-{account_id}.json"))?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.to_string()),
        _ => {}
    }
    match keychain(account_id)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

/// Thông tin tài khoản + snapshot (số dư, equity, margin, vị thế, lệnh chờ).
#[tauri::command(async)]
fn fetch_overview(app: AppHandle, store: State<Store>, account_id: u64, rediscover: bool) -> Res<Value> {
    let (c, ap) = ctx(&app, &store, account_id, rediscover)?;
    let account = c.get(&ap, &format!("/v1/configuration/accounts/{account_id}/account")).map_err(|e| e.to_string())?;
    // Snapshot không có khi trade_mode=trading_disabled: vẫn trả account info.
    let snap = c.get(&ap, &format!("/v1/trading/accounts/{account_id}/snapshot"));
    Ok(json!({ "account": account, "snapshot": snap.as_ref().ok(), "snapshot_error": snap.err().map(|e| e.to_string()) }))
}

/// Kéo deals mới vào cache; lỗi mạng/API vẫn trả cache cũ kèm `error`.
#[tauri::command(async)]
fn sync_deals(app: AppHandle, store: State<Store>, account_id: u64) -> Res<Value> {
    let file = path(&app, &format!("deals-{account_id}.json"))?;
    let error = pull_deals(&app, &store, account_id, &file).err();
    let cache: DealCache = read_json(&file)?;
    Ok(json!({ "deals": cache.deals, "synced_to": cache.synced_to, "error": error }))
}

fn pull_deals(app: &AppHandle, store: &Store, account_id: u64, file: &PathBuf) -> Res<()> {
    let (c, ap) = ctx(app, store, account_id, false)?;
    // Rate limit history = 2 req/s.
    let get = |p: String| -> Res<Value> {
        std::thread::sleep(Duration::from_millis(550));
        c.get(&ap, &p).map_err(|e| e.to_string())
    };
    let lim = get(format!("/v1/configuration/accounts/{account_id}/limits"))?;
    let m = lim["limits"]["rest"]["methods"].as_array().into_iter().flatten().find(|m| m["api_operation_id"] == "getDealsHistory");
    let days = |k: &str| m.and_then(|m| m["limits"][k].as_u64()).unwrap_or(30) * 86400;

    let now = now_secs();
    // Lùi 1 giờ để không sót deal sát mốc; giữ 1 giờ an toàn trong history_age.
    let from = read_json::<DealCache>(file)?.synced_to.saturating_sub(3600).max(now - days("history_age_days") + 3600);
    let base = format!("/v1/history/accounts/{account_id}/deals");
    let mut fresh = vec![];
    for (f, t) in chunks(from, now, days("history_range_days") - 3600) {
        let mut p = format!("{base}?from={}{}&limit=200", iso(f), t.map(|t| format!("&to={}", iso(t))).unwrap_or_default());
        loop {
            let page = get(p)?;
            fresh.extend(page["items"].as_array().into_iter().flatten().map(|it| it["deal"].clone()));
            match page["next_cursor"].as_str().filter(|_| page["has_more"] == true) {
                Some(cur) => p = format!("{base}?cursor={}&limit=200", enc(cur)),
                None => break,
            }
        }
    }

    let _g = store.0.lock().unwrap();
    let mut cache: DealCache = read_json(file)?;
    let mut seen: HashSet<String> = cache.deals.iter().map(|d| d["deal_id"].to_string()).collect();
    cache.deals.extend(fresh.into_iter().filter(|d| seen.insert(d["deal_id"].to_string())));
    cache.synced_to = now;
    write_json(file, &cache)
}

// ---------- Thị trường & giao dịch ----------

const TIMEFRAMES: [&str; 15] = ["S1", "S5", "S15", "M1", "M3", "M5", "M10", "M15", "M30", "H1", "H2", "H4", "D1", "W1", "MN"];

/// ID trong path phải là số: chặn chèn path/query.
fn ok_id(s: &str) -> Res<&str> {
    if !s.is_empty() && s.len() <= 20 && s.bytes().all(|b| b.is_ascii_digit()) { Ok(s) } else { Err(format!("ID không hợp lệ: {s}")) }
}

/// InstrumentName theo spec: ^[A-Za-z0-9._-]{1,11}$
fn ok_name(s: &str) -> Res<&str> {
    if (1..=11).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b)) { Ok(s) } else { Err(format!("Mã không hợp lệ: {s}")) }
}

fn ok_dec(s: &str) -> Res<&str> {
    if !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit() || b == b'.') && s.matches('.').count() <= 1 { Ok(s) } else { Err(format!("Số không hợp lệ: {s}")) }
}

/// Request đã ký tới Access Point của tài khoản.
fn call(app: &AppHandle, store: &Store, account_id: u64, method: &str, path: String, body: Option<Value>) -> Res<Value> {
    let (c, ap) = ctx(app, store, account_id, false)?;
    c.send(method, &ap, &path, body.as_ref()).map_err(|e| e.to_string())
}

/// Lệnh mới phải có instrument hợp lệ trong body.
fn order_body(body: Value) -> Res<Value> {
    ok_name(body["instrument"].as_str().unwrap_or(""))?;
    Ok(body)
}

/// `count` nến gần nhất (count âm = lùi từ `from`), có cả bid và ask.
#[tauri::command(async)]
fn fetch_candles(app: AppHandle, store: State<Store>, account_id: u64, instrument: String, timeframe: String, count: u32) -> Res<Value> {
    if !TIMEFRAMES.contains(&timeframe.as_str()) {
        return Err(format!("Khung thời gian không hợp lệ: {timeframe}"));
    }
    let q = format!("instrument={}&timeframe={timeframe}&price_type=both&from={}&count=-{}", ok_name(&instrument)?, iso(now_secs()), count.clamp(1, 1000));
    call(&app, &store, account_id, "GET", format!("/v1/market-data/accounts/{account_id}/candles?{q}"), None)
}

#[tauri::command(async)]
fn list_instruments(app: AppHandle, store: State<Store>, account_id: u64) -> Res<Value> {
    call(&app, &store, account_id, "GET", format!("/v1/configuration/accounts/{account_id}/instruments"), None)
}

#[tauri::command(async)]
fn instrument_conditions(app: AppHandle, store: State<Store>, account_id: u64, instrument: String) -> Res<Value> {
    call(&app, &store, account_id, "GET", format!("/v1/configuration/accounts/{account_id}/instruments/{}/conditions", ok_name(&instrument)?), None)
}

#[tauri::command(async)]
fn open_position(app: AppHandle, store: State<Store>, account_id: u64, body: Value) -> Res<Value> {
    call(&app, &store, account_id, "POST", format!("/v1/trading/accounts/{account_id}/positions"), Some(order_body(body)?))
}

#[tauri::command(async)]
fn place_order(app: AppHandle, store: State<Store>, account_id: u64, body: Value) -> Res<Value> {
    let body = if body["type"] == "sltp" { ok_id(body["position_id"].as_str().unwrap_or(""))?; body } else { order_body(body)? };
    call(&app, &store, account_id, "POST", format!("/v1/trading/accounts/{account_id}/orders"), Some(body))
}

#[tauri::command(async)]
fn modify_order(app: AppHandle, store: State<Store>, account_id: u64, order_id: String, body: Value) -> Res<Value> {
    call(&app, &store, account_id, "PATCH", format!("/v1/trading/accounts/{account_id}/orders/{}", ok_id(&order_id)?), Some(body))
}

#[tauri::command(async)]
fn cancel_order(app: AppHandle, store: State<Store>, account_id: u64, order_id: String) -> Res<Value> {
    call(&app, &store, account_id, "DELETE", format!("/v1/trading/accounts/{account_id}/orders/{}", ok_id(&order_id)?), None)
}

/// `volume` bỏ trống = đóng toàn bộ.
#[tauri::command(async)]
fn close_position(app: AppHandle, store: State<Store>, account_id: u64, position_id: String, volume: Option<String>) -> Res<Value> {
    let q = match volume.as_deref().map(str::trim).filter(|v| !v.is_empty()) {
        Some(v) => format!("?volume={}", ok_dec(v)?),
        None => String::new(),
    };
    call(&app, &store, account_id, "DELETE", format!("/v1/trading/accounts/{account_id}/positions/{}{q}", ok_id(&position_id)?), None)
}

#[tauri::command(async)]
fn operation_status(app: AppHandle, store: State<Store>, account_id: u64, operation_id: String) -> Res<Value> {
    call(&app, &store, account_id, "GET", format!("/v1/trading/accounts/{account_id}/operations/{}", ok_id(&operation_id)?), None)
}

fn main() {
    tauri::Builder::default()
        .manage(Store(Mutex::new(())))
        .invoke_handler(tauri::generate_handler![
            list_accounts, add_account, remove_account, fetch_overview, sync_deals,
            fetch_candles, list_instruments, instrument_conditions,
            open_position, place_order, modify_order, cancel_order, close_position, operation_status
        ])
        .run(tauri::generate_context!())
        .expect("không khởi động được ứng dụng");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_and_chunks() {
        assert_eq!(iso(0), "1970-01-01T00:00:00Z");
        assert_eq!(iso(951782400), "2000-02-29T00:00:00Z");
        assert_eq!(iso(1773656070), "2026-03-16T10:14:30Z");
        assert_eq!(chunks(0, 25, 10), vec![(0, Some(10)), (10, Some(20)), (20, None)]);
        assert_eq!(chunks(5, 5, 10), vec![]);
        assert_eq!(enc("a+b/=_"), "a%2Bb%2F%3D_");
    }

    #[test]
    fn rejects_path_injection() {
        assert!(ok_id("123").is_ok() && ok_id("1/../x").is_err() && ok_id("").is_err());
        assert!(ok_name("XAUUSDm").is_ok() && ok_name("EUR?x=1").is_err() && ok_name("ABCDEFGHIJKL").is_err());
        assert!(ok_dec("0.01").is_ok() && ok_dec("1.2.3").is_err() && ok_dec("1&x=2").is_err());
        assert!(order_body(json!({"instrument": "a/b"})).is_err());
    }
}
