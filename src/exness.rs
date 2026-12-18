//! Exness Trader API: ký request Ed25519 (EXN-* headers) và gửi request đã ký.
//! Không log khóa hay signed headers.

use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use ed25519_dalek::{Signer, SigningKey};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

pub type R<T> = Result<T, Box<dyn std::error::Error>>;

pub struct Client {
    pub api_key: String,
    pub key: SigningKey,
}

/// Key do Exness tạo: 128 hex = 32-byte seed + 32-byte public key.
// ponytail: chưa hỗ trợ PEM (key tự tạo bằng OpenSSL); thêm feature `pkcs8` của ed25519-dalek khi cần.
pub fn load_key(hex_key: &str) -> R<SigningKey> {
    let b = hex::decode(hex_key.trim()).map_err(|_| "Private key phải là chuỗi hex")?;
    if b.len() != 64 {
        return Err("Private key phải là 128 ký tự hex".into());
    }
    let key = SigningKey::from_bytes(b[..32].try_into()?);
    if key.verifying_key().as_bytes()[..] != b[32..] {
        return Err("Private key: public half không khớp seed".into());
    }
    Ok(key)
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as u64
}

pub fn base_url(s: &str) -> String {
    let s = s.trim().trim_end_matches('/');
    if s.contains("://") { s.into() } else { format!("https://{s}") }
}

impl Client {
    /// `path` gồm query, đúng như gửi đi; ký bytes JSON của EXN-DATA.
    fn headers(&self, method: &str, path: &str, body: &[u8], idem: &str, ts: u64) -> Vec<(&'static str, String)> {
        let payload = serde_json::to_vec(&json!({
            "api_key": self.api_key,
            "idempotency_key": idem,
            "timestamp": ts,
            "sign_version": 1,
            "method": method,
            "path": path,
            "body_hash": B64.encode(Sha256::digest(body)),
        }))
        .unwrap();
        vec![
            ("EXN-API-KEY", self.api_key.clone()),
            ("EXN-IDEMPOTENCY-KEY", idem.into()),
            ("EXN-TIMESTAMP", ts.to_string()),
            ("EXN-SIGN-VERSION", "1".into()),
            ("EXN-DATA", B64.encode(&payload)),
            ("EXN-SIGN", B64.encode(self.key.sign(&payload).to_bytes())),
        ]
    }

    pub fn get(&self, base: &str, path: &str) -> R<Value> {
        self.send("GET", base, path, None)
    }

    /// Request đã ký. Lệnh ghi (POST/PATCH/DELETE) cần idempotency key 5..128 ký tự.
    // ponytail: mỗi lần gọi một key mới, không tự retry; muốn retry an toàn thì truyền lại cùng key.
    pub fn send(&self, method: &str, base: &str, path: &str, body: Option<&Value>) -> R<Value> {
        static N: AtomicU64 = AtomicU64::new(0);
        let bytes = body.map(|b| serde_json::to_vec(b).unwrap()).unwrap_or_default();
        let idem = if method == "GET" { String::new() } else { format!("exm-{}-{}", now_ms(), N.fetch_add(1, Ordering::Relaxed)) };
        let mut req = ureq::request(method, &format!("{base}{path}"));
        for (k, v) in self.headers(method, path, &bytes, &idem, now_ms()) {
            req = req.set(k, &v);
        }
        let res = if body.is_some() { req.set("Content-Type", "application/json").send_bytes(&bytes) } else { req.call() };
        match res {
            Ok(r) => {
                let t = r.into_string()?;
                Ok(if t.trim().is_empty() { Value::Null } else { serde_json::from_str(&t)? })
            }
            Err(ureq::Error::Status(code, r)) => {
                Err(format!("HTTP {code} {path}: {}", r.into_string().unwrap_or_default()).into())
            }
            Err(e) => Err(e.into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signature, Verifier};
    use std::io::{Read, Write};

    fn client() -> Client {
        let k = SigningKey::from_bytes(&[7; 32]);
        let hex_key = hex::encode([k.to_bytes(), *k.verifying_key().as_bytes()].concat());
        Client { api_key: "exnsk-test".into(), key: load_key(&hex_key).unwrap() }
    }

    #[test]
    fn signs_decoded_payload() {
        let c = client();
        let h = c.headers("GET", "/v1/x?account_id=1", b"", "", 1773656070123);
        let get = |n| h.iter().find(|(k, _)| *k == n).unwrap().1.clone();
        let data = B64.decode(get("EXN-DATA")).unwrap();
        let p: Value = serde_json::from_slice(&data).unwrap();
        assert_eq!(p["body_hash"], "47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU");
        assert_eq!(p["path"], "/v1/x?account_id=1");
        assert_eq!(p["timestamp"], 1773656070123u64);
        let sig = Signature::from_slice(&B64.decode(get("EXN-SIGN")).unwrap()).unwrap();
        c.key.verifying_key().verify(&data, &sig).unwrap();
        assert!(!get("EXN-DATA").contains('='));
        assert!(load_key("00").is_err());
    }

    #[test]
    fn sends_empty_idempotency_header() {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", l.local_addr().unwrap());
        let srv = std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            let mut buf = [0u8; 4096];
            let n = s.read(&mut buf).unwrap();
            s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}").unwrap();
            String::from_utf8_lossy(&buf[..n]).to_lowercase()
        });
        client().get(&base, "/v1/x?account_id=1").unwrap();
        let raw = srv.join().unwrap();
        assert!(raw.starts_with("get /v1/x?account_id=1 "));
        assert!(raw.contains("exn-idempotency-key:"));
    }

    #[test]
    fn post_signs_body_and_idempotency() {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", l.local_addr().unwrap());
        let srv = std::thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            let mut buf = [0u8; 8192];
            let mut n = 0;
            while !buf[..n].ends_with(b"}") {
                n += s.read(&mut buf[n..]).unwrap();
            }
            s.write_all(b"HTTP/1.1 202 Accepted\r\nContent-Length: 21\r\n\r\n{\"status\":\"accepted\"}").unwrap();
            String::from_utf8_lossy(&buf[..n]).to_string()
        });
        let body = json!({ "instrument": "EURUSD", "side": "buy" });
        let ack = client().send("POST", &base, "/v1/p", Some(&body)).unwrap();
        assert_eq!(ack["status"], "accepted");
        let raw = srv.join().unwrap();
        let hv = |n: &str| raw.lines().find_map(|l| l.strip_prefix(n)).unwrap().trim().to_string();
        let p: Value = serde_json::from_slice(&B64.decode(hv("EXN-DATA:")).unwrap()).unwrap();
        let sent = raw.split("\r\n\r\n").nth(1).unwrap();
        assert_eq!(p["method"], "POST");
        assert_eq!(p["body_hash"], B64.encode(Sha256::digest(sent.as_bytes())));
        assert_eq!(p["idempotency_key"], hv("EXN-IDEMPOTENCY-KEY:"));
        assert!((5..=128).contains(&hv("EXN-IDEMPOTENCY-KEY:").len()));
        assert!(raw.to_lowercase().contains("content-type: application/json"));
    }
}
