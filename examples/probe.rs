//! Chỉ ĐỌC (GET) để kiểm tra tài khoản: cargo run --example probe -- <account_id> [path...]
//! Không in key/headers. Không có lệnh ghi.
#[path = "../src/exness.rs"]
#[allow(dead_code)]
mod exness;

fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let id: u64 = a[0].parse().unwrap();
    let dir = std::env::var("HOME").unwrap() + "/Library/Application Support/com.vingamagic.exness-manager/accounts.json";
    let accs: Vec<serde_json::Value> = serde_json::from_slice(&std::fs::read(dir).unwrap()).unwrap();
    let acc = accs.iter().find(|x| x["account_id"] == id).expect("không thấy tài khoản");
    let secret = keyring::Entry::new("com.vingamagic.exness-manager", &id.to_string()).unwrap().get_password().unwrap();
    let c = exness::Client { api_key: acc["api_key"].as_str().unwrap().into(), key: exness::load_key(&secret).unwrap() };
    let ap = acc["access_point"].as_str().expect("chưa có access_point: mở app 1 lần");
    for p in &a[1..] {
        let p = p.replace("{id}", &id.to_string());
        println!("== {p}\n{}", match c.get(ap, &p) { Ok(v) => serde_json::to_string(&v).unwrap(), Err(e) => format!("ERR {e}") });
        std::thread::sleep(std::time::Duration::from_millis(600));
    }
}
