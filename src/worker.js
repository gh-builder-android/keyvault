// KeyVault: personal redeem-code / license server for Cloudflare Workers + D1
import { shop, SHOP_SCHEMA } from "./shop.js";

const enc = new TextEncoder();
const now = () => Math.floor(Date.now() / 1000);
const SESSION_TTL = 8 * 3600;
const OFFLINE_TTL = 3 * 86400; // how long an app may trust a token without checking again

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, name TEXT NOT NULL, package TEXT NOT NULL, sha1 TEXT, sha256 TEXT,
    pubkey TEXT NOT NULL, privkey TEXT NOT NULL, issue_hash TEXT, active INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS codes(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, hint TEXT NOT NULL,
    duration INTEGER NOT NULL, max_devices INTEGER NOT NULL, plan TEXT NOT NULL, note TEXT, order_id TEXT,
    revoked INTEGER NOT NULL DEFAULT 0, first_used INTEGER, redeem_by INTEGER, created INTEGER NOT NULL)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS codes_order ON codes(project_id, order_id) WHERE order_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS codes_project ON codes(project_id, created)`,
  `CREATE TABLE IF NOT EXISTS activations(code_id TEXT NOT NULL, device TEXT NOT NULL, created INTEGER NOT NULL, seen INTEGER NOT NULL,
    PRIMARY KEY(code_id, device))`,
  `CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, expires INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS limits(k TEXT PRIMARY KEY, n INTEGER NOT NULL, reset INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, action TEXT NOT NULL, detail TEXT)`,
];
let ready = new WeakSet();
async function init(db) {
  if (ready.has(db)) return;
  await db.batch([...SCHEMA, ...SHOP_SCHEMA].map((s) => db.prepare(s)));
  ready.add(db);
}

/* ---------- helpers ---------- */
class Fail extends Error { constructor(status, code) { super(code); this.status = status; this.code = code; } }
const q = (env, sql, ...a) => env.DB.prepare(sql).bind(...a);
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64u = (buf) => b64(buf).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const rand = (n) => crypto.getRandomValues(new Uint8Array(n));
const id = () => hex(rand(12));
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", ...headers } });

async function hmac(env, label, text) {
  const k = await crypto.subtle.importKey("raw", enc.encode(env.MASTER_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, enc.encode(label + ":" + text)));
}
async function aesKey(env) {
  const raw = await crypto.subtle.digest("SHA-256", enc.encode("aes:" + env.MASTER_KEY));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function seal(env, bytes) {
  const iv = rand(12);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(env), bytes);
  return b64(iv) + "." + b64(ct);
}
async function open(env, s) {
  const [iv, ct] = s.split(".");
  return crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await aesKey(env), unb64(ct));
}
function safeEqual(a, b) {
  let d = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1));
  return d === 0;
}

async function body(req) {
  if (!(req.headers.get("content-type") || "").startsWith("application/json")) throw new Fail(415, "json_required");
  const text = await req.text();
  if (text.length > 4096) throw new Fail(413, "too_large");
  let v;
  try { v = JSON.parse(text); } catch { throw new Fail(400, "bad_json"); }
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Fail(400, "bad_json");
  return v;
}
const str = (v, min, max, name) => {
  if (typeof v !== "string" || v.trim().length < min || v.trim().length > max) throw new Fail(400, "invalid_" + name);
  return v.trim();
};
const int = (v, min, max, name) => {
  if (!Number.isInteger(v) || v < min || v > max) throw new Fail(400, "invalid_" + name);
  return v;
};
const fingerprint = (v, bytes, name) => {
  if (v === undefined || v === null || v === "") return null;
  const s = String(v).replace(/[:\s]/g, "").toLowerCase();
  if (!new RegExp(`^[0-9a-f]{${bytes * 2}}$`).test(s)) throw new Fail(400, "invalid_" + name);
  return s;
};

async function limit(env, req, bucket, max, windowSec) {
  const ip = req.headers.get("cf-connecting-ip") || "local";
  const k = bucket + ":" + (await hmac(env, "ip", ip));
  const t = now();
  const r = await q(env,
    `INSERT INTO limits(k,n,reset) VALUES(?1,1,?2) ON CONFLICT(k) DO UPDATE SET
     n=CASE WHEN reset<=?3 THEN 1 ELSE n+1 END, reset=CASE WHEN reset<=?3 THEN ?2 ELSE reset END RETURNING n`,
    k, t + windowSec, t).first();
  if (r.n > max) throw new Fail(429, "too_many_requests");
}
const audit = (env, action, detail = "") => q(env, "INSERT INTO audit(at,action,detail) VALUES(?,?,?)", now(), action, detail).run();

/* ---------- TOTP (RFC 6238) ---------- */
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32(bytes) {
  let bits = 0, val = 0, out = "";
  for (const b of bytes) {
    val = ((val << 8) | b) & 0xffff; bits += 8;
    while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits) out += B32[(val << (5 - bits)) & 31];
  return out;
}
export async function totp(secretBytes, step) {
  const msg = new DataView(new ArrayBuffer(8));
  msg.setUint32(4, step);
  const k = await crypto.subtle.importKey("raw", secretBytes, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const h = new Uint8Array(await crypto.subtle.sign("HMAC", k, msg.buffer));
  const o = h[19] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1e6).padStart(6, "0");
}
async function matchStep(secret, otp) {
  const s = Math.floor(now() / 30);
  for (const step of [s - 1, s, s + 1]) if (safeEqual(await totp(secret, step), String(otp || ""))) return step;
  return null;
}
const setting = async (env, k) => (await q(env, "SELECT v FROM settings WHERE k=?", k).first())?.v;
const setSetting = (env, k, v) =>
  q(env, "INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", k, v).run();

/* ---------- codes ---------- */
const ALPHA = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // 32 symbols, no I L O U
function newCode() {
  const c = [...rand(20)].map((b) => ALPHA[b & 31]).join("");
  return c.match(/.{5}/g).join("-"); // 100 bits of randomness
}
const normalize = (c) => String(c).toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");

async function createCodes(env, projectId, o) {
  const count = int(o.count ?? 1, 1, 40, "count");
  const days = int(o.days, 0, 36500, "days"); // 0 = lifetime
  const maxDevices = int(o.maxDevices ?? 1, 1, 100, "max_devices");
  const redeemDays = int(o.redeemWithinDays ?? 0, 0, 3650, "redeem_within");
  const plan = str(o.plan || "premium", 1, 30, "plan");
  const note = str(o.note || "", 0, 100, "note");
  const t = now(), codes = [], stmts = [];
  for (let i = 0; i < count; i++) {
    const code = newCode();
    codes.push(code);
    stmts.push(q(env,
      `INSERT INTO codes(id,project_id,hash,hint,duration,max_devices,plan,note,order_id,redeem_by,created)
       VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      id(), projectId, await hmac(env, "code", normalize(code)), code.slice(-5), days * 86400, maxDevices, plan, note,
      o.orderId ?? null, redeemDays ? t + redeemDays * 86400 : null, t));
  }
  await env.DB.batch(stmts);
  return codes;
}

/* ---------- signing ---------- */
// WebCrypto returns raw r||s; Android/Java expects DER
export function toDer(raw) {
  const part = (b) => {
    let i = 0;
    while (i < b.length - 1 && b[i] === 0) i++;
    b = [...b.slice(i)];
    if (b[0] & 0x80) b.unshift(0);
    return [2, b.length, ...b];
  };
  const seq = [...part(raw.slice(0, 32)), ...part(raw.slice(32))];
  return Uint8Array.from([0x30, seq.length, ...seq]);
}
async function sign(env, project, payload) {
  const key = await crypto.subtle.importKey("pkcs8", await open(env, project.privkey),
    { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const data = b64u(enc.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(data)));
  return data + "." + b64u(toDer(sig));
}

/* ---------- public app API ---------- */
async function appApi(env, req, action) {
  await limit(env, req, "app", 30, 60);
  const b = await body(req);
  const project = await q(env, "SELECT * FROM projects WHERE id=? AND active=1", str(b.project, 1, 64, "project")).first();
  if (!project) throw new Fail(404, "unknown_project");

  // Package + certificate are NOT secrets. This only filters honest mistakes and lazy copies.
  const sha1 = fingerprint(b.sha1, 20, "sha1"), sha256 = fingerprint(b.sha256, 32, "sha256");
  const certOk = project.sha256 ? sha256 === project.sha256 : sha1 === project.sha1;
  if (b.package !== project.package || !certOk) throw new Fail(403, "app_mismatch");

  const device = await hmac(env, "device", project.id + ":" + str(b.device, 8, 128, "device"));
  const nonce = str(b.nonce, 16, 128, "nonce");
  const hash = await hmac(env, "code", normalize(str(b.code, 10, 64, "code")));
  const code = await q(env, "SELECT * FROM codes WHERE hash=? AND project_id=?", hash, project.id).first();
  if (!code) throw new Fail(404, "invalid_code");
  if (code.revoked) throw new Fail(403, "revoked");

  const t = now();
  const existing = await q(env, "SELECT 1 AS x FROM activations WHERE code_id=? AND device=?", code.id, device).first();
  if (existing) await q(env, "UPDATE activations SET seen=? WHERE code_id=? AND device=?", t, code.id, device).run();
  else {
    if (action === "check") throw new Fail(403, "not_activated");
    if (!code.first_used && code.redeem_by && t > code.redeem_by) throw new Fail(403, "code_expired");
  }
  if (code.first_used && code.duration && t >= code.first_used + code.duration) throw new Fail(403, "license_expired");

  if (!existing) {
    // single statement, so two phones cannot both take the last slot
    const r = await q(env,
      `INSERT OR IGNORE INTO activations(code_id,device,created,seen)
       SELECT ?1,?2,?3,?3 WHERE (SELECT COUNT(*) FROM activations WHERE code_id=?1) < ?4`,
      code.id, device, t, code.max_devices).run();
    if (!r.meta.changes) throw new Fail(403, "device_limit");
  }
  const { first_used } = await q(env, "UPDATE codes SET first_used=COALESCE(first_used,?) WHERE id=? RETURNING first_used", t, code.id).first();
  const expires = code.duration ? first_used + code.duration : null;
  const token = await sign(env, project, {
    project: project.id, package: project.package, device: b.device.trim(), nonce, plan: code.plan,
    expires, iat: t, validUntil: Math.min(t + OFFLINE_TTL, expires ?? Infinity),
  });
  return json({ ok: true, plan: code.plan, expires, token });
}

// for your own payment backend: Authorization: Bearer <project issue key>
async function issueApi(env, req) {
  await limit(env, req, "issue", 30, 60);
  const key = (req.headers.get("authorization") || "").replace(/^Bearer /, "");
  const b = await body(req);
  const project = await q(env, "SELECT * FROM projects WHERE id=? AND active=1", str(b.project, 1, 64, "project")).first();
  if (!project?.issue_hash || !safeEqual(project.issue_hash, await hmac(env, "issue", key))) throw new Fail(401, "unauthorized");
  const orderId = str(b.orderId, 1, 100, "order_id");
  if (await q(env, "SELECT 1 AS x FROM codes WHERE project_id=? AND order_id=?", project.id, orderId).first())
    throw new Fail(409, "order_already_issued");
  const [code] = await createCodes(env, project.id, { ...b, count: 1, orderId });
  await audit(env, "code.issued_by_api", project.name + " / " + orderId);
  return json({ ok: true, code });
}

const store = shop({ q, json, Fail, limit, body, str, id, hex, rand, hmac, now, audit, normalize, ALPHA });

/* ---------- admin ---------- */
const COOKIE = "__Host-kv";
const cookieOf = (req) => (req.headers.get("cookie") || "").match(/(?:^|;\s*)__Host-kv=([0-9a-f]{64})/)?.[1];
const cookie = (v, age) => `${COOKIE}=${v}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;

async function login(env, req) {
  await limit(env, req, "login", 5, 900);
  const b = await body(req);
  const given = await hmac(env, "pw", String(b.password || ""));
  if (!safeEqual(given, await hmac(env, "pw", env.ADMIN_PASSWORD))) { await audit(env, "login.failed"); throw new Fail(401, "wrong_login"); }
  const sealed = await setting(env, "totp");
  if (sealed) {
    const step = await matchStep(new Uint8Array(await open(env, sealed)), b.otp);
    // each 2FA code works once
    const used = step !== null && (await q(env,
      `INSERT INTO settings(k,v) VALUES('totp_step',?1) ON CONFLICT(k) DO UPDATE SET v=?1 WHERE CAST(v AS INTEGER) < ?1`, String(step)).run());
    if (!used || !used.meta.changes) { await audit(env, "login.failed_2fa"); throw new Fail(401, "wrong_login"); }
  }
  const token = hex(rand(32));
  await env.DB.batch([
    q(env, "DELETE FROM sessions WHERE expires<?", now()),
    q(env, "DELETE FROM limits WHERE reset<?", now()),
    q(env, "INSERT INTO sessions(hash,expires) VALUES(?,?)", await hmac(env, "session", token), now() + SESSION_TTL),
  ]);
  await audit(env, "login.ok");
  return json({ ok: true }, 200, { "set-cookie": cookie(token, SESSION_TTL) });
}

async function admin(env, req, url) {
  const path = url.pathname.slice("/api/admin/".length).split("/");
  const method = req.method;
  if (method !== "GET" && req.headers.get("origin") !== url.origin) throw new Fail(403, "bad_origin");
  if (path[0] === "login" && method === "POST") return login(env, req);

  const token = cookieOf(req);
  const hash = token && (await hmac(env, "session", token));
  if (!hash || !(await q(env, "SELECT 1 AS x FROM sessions WHERE hash=? AND expires>?", hash, now()).first()))
    throw new Fail(401, "login_required");
  const b = method === "POST" ? await body(req) : {};
  const [res, pid, sub] = path;

  if (res === "logout" && method === "POST") {
    await q(env, b.all ? "DELETE FROM sessions" : "DELETE FROM sessions WHERE hash=?", ...(b.all ? [] : [hash])).run();
    return json({ ok: true }, 200, { "set-cookie": cookie("", 0) });
  }
  if (res === "me") return json({ ok: true, twoFactor: !!(await setting(env, "totp")) });
  if (res === "audit") return json((await q(env, "SELECT at,action,detail FROM audit ORDER BY id DESC LIMIT 100").all()).results);

  if (res === "2fa" && method === "POST") {
    if (await setting(env, "totp")) throw new Fail(409, "already_enabled");
    if (pid === "start") {
      const secret = rand(20);
      await setSetting(env, "totp_pending", await seal(env, secret));
      return json({ secret: base32(secret), uri: `otpauth://totp/KeyVault?secret=${base32(secret)}&issuer=KeyVault` });
    }
    const pending = await setting(env, "totp_pending");
    if (!pending || (await matchStep(new Uint8Array(await open(env, pending)), b.otp)) === null) throw new Fail(400, "wrong_otp");
    await setSetting(env, "totp", pending);
    await q(env, "DELETE FROM sessions WHERE hash<>?", hash).run();
    await audit(env, "2fa.enabled");
    return json({ ok: true });
  }

  if (res === "projects" && !pid) {
    if (method === "GET")
      return json((await q(env,
        `SELECT id,name,package,sha1,sha256,pubkey,active,issue_hash IS NOT NULL AS issueKey,
          (SELECT COUNT(*) FROM codes c WHERE c.project_id=p.id) AS codes,
          (SELECT COUNT(*) FROM codes c WHERE c.project_id=p.id AND first_used IS NOT NULL) AS used
         FROM projects p ORDER BY created DESC`).all()).results);
    const name = str(b.name, 1, 50, "name");
    const pkg = str(b.package, 3, 150, "package");
    if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(pkg)) throw new Fail(400, "invalid_package");
    const sha1 = fingerprint(b.sha1, 20, "sha1"), sha256 = fingerprint(b.sha256, 32, "sha256");
    if (!sha1 && !sha256) throw new Fail(400, "fingerprint_required");
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const pubkey = b64(await crypto.subtle.exportKey("spki", pair.publicKey));
    const privkey = await seal(env, await crypto.subtle.exportKey("pkcs8", pair.privateKey));
    const newId = id();
    await q(env, "INSERT INTO projects(id,name,package,sha1,sha256,pubkey,privkey,created) VALUES(?,?,?,?,?,?,?,?)",
      newId, name, pkg, sha1, sha256, pubkey, privkey, now()).run();
    await audit(env, "project.created", name);
    return json({ id: newId });
  }

  if (res === "projects" && pid) {
    const project = await q(env, "SELECT id,name,active FROM projects WHERE id=?", pid).first();
    if (!project) throw new Fail(404, "unknown_project");
    if (sub === "codes" && method === "GET") {
      const find = "%" + (url.searchParams.get("q") || "").slice(0, 40) + "%";
      return json((await q(env,
        `SELECT c.id,hint,duration,max_devices,plan,note,order_id,revoked,first_used,redeem_by,created,
          (SELECT COUNT(*) FROM activations a WHERE a.code_id=c.id) AS devices
         FROM codes c WHERE project_id=?1 AND (hint LIKE ?2 OR note LIKE ?2 OR IFNULL(order_id,'') LIKE ?2)
         ORDER BY created DESC LIMIT 200`, pid, find).all()).results);
    }
    if (sub === "plans" && method === "GET")
      return json((await q(env, "SELECT id,name,days,price,max_devices FROM plans WHERE project_id=? ORDER BY price", pid).all()).results);
    if (sub === "orders" && method === "GET")
      return json((await q(env, "SELECT tran_id,plan,price,phone,status,created FROM orders WHERE project_id=? AND status<>'pending' ORDER BY created DESC LIMIT 50", pid).all()).results);
    if (method !== "POST") throw new Fail(405, "method");
    if (sub === "plans") {
      await q(env, "INSERT INTO plans(id,project_id,name,days,price,max_devices) VALUES(?,?,?,?,?,?)", id(), pid,
        str(b.name, 1, 40, "plan_name"), int(b.days, 0, 36500, "days"), int(b.price, 10, 500000, "price"),
        int(b.maxDevices, 1, 100, "max_devices")).run();
      await audit(env, "plan.created", project.name);
      return json({ ok: true });
    }
    if (sub === "codes") {
      const codes = await createCodes(env, pid, { ...b, orderId: null });
      await audit(env, "codes.created", `${project.name} x${codes.length}`);
      return json({ codes });
    }
    if (sub === "issue-key") {
      const key = "kvk_" + b64u(rand(32));
      await q(env, "UPDATE projects SET issue_hash=? WHERE id=?", await hmac(env, "issue", key), pid).run();
      await audit(env, "issue_key.rotated", project.name);
      return json({ key });
    }
    if (sub === "toggle") {
      await q(env, "UPDATE projects SET active=1-active WHERE id=?", pid).run();
      await audit(env, "project.toggled", project.name);
      return json({ ok: true });
    }
    if (sub === "delete") {
      if (b.confirm !== project.name) throw new Fail(400, "confirm_name");
      await env.DB.batch([
        q(env, "DELETE FROM activations WHERE code_id IN (SELECT id FROM codes WHERE project_id=?)", pid),
        q(env, "DELETE FROM codes WHERE project_id=?", pid),
        q(env, "DELETE FROM plans WHERE project_id=?", pid),
        q(env, "DELETE FROM projects WHERE id=?", pid),
      ]);
      await audit(env, "project.deleted", project.name);
      return json({ ok: true });
    }
  }

  if (res === "plans" && pid && sub === "delete" && method === "POST") {
    await q(env, "DELETE FROM plans WHERE id=?", pid).run();
    await audit(env, "plan.deleted");
    return json({ ok: true });
  }
  if (res === "orders" && pid && sub === "approve" && method === "POST") {
    const order = await q(env, "SELECT * FROM orders WHERE tran_id=? AND status='held'", pid).first();
    if (!order) throw new Fail(404, "unknown_order");
    await store.issue(env, order);
    await audit(env, "payment.approved", pid);
    return json({ ok: true });
  }

  if (res === "codes" && pid && method === "POST") {
    const code = await q(env, "SELECT id,hint FROM codes WHERE id=?", pid).first();
    if (!code) throw new Fail(404, "invalid_code");
    if (sub === "revoke") await q(env, "UPDATE codes SET revoked=1-revoked WHERE id=?", pid).run();
    else if (sub === "reset") await q(env, "DELETE FROM activations WHERE code_id=?", pid).run();
    else if (sub === "extend")
      await q(env, "UPDATE codes SET duration=duration+? WHERE id=? AND duration>0", int(b.days, 1, 3650, "days") * 86400, pid).run();
    else throw new Fail(404, "not_found");
    await audit(env, "code." + sub, "…" + code.hint);
    return json({ ok: true });
  }
  throw new Fail(404, "not_found");
}

const HEADERS = {
  "content-security-policy": "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};
function harden(res, api) {
  const r = new Response(res.body, res);
  for (const [k, v] of Object.entries(HEADERS)) r.headers.set(k, v);
  if (api) r.headers.set("cache-control", "no-store");
  return r;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const api = url.pathname.startsWith("/api/");
    // only redeem/check, and only for the one demo page you name in DEMO_ORIGIN
    const origin = req.headers.get("origin");
    const cors = !!env.DEMO_ORIGIN && origin === env.DEMO_ORIGIN.replace(/\/+$/, "") &&
      (url.pathname === "/api/v1/redeem" || url.pathname === "/api/v1/check");
    const reply = (res) => {
      const r = harden(res, true);
      if (cors) { r.headers.set("access-control-allow-origin", origin); r.headers.set("vary", "origin"); }
      return r;
    };
    if (cors && req.method === "OPTIONS")
      return reply(new Response(null, { status: 204, headers: {
        "access-control-allow-methods": "POST", "access-control-allow-headers": "content-type", "access-control-max-age": "600" } }));
    try {
      if (!api) return harden(await env.ASSETS.fetch(req), false);
      // refuse to run with missing or weak secrets
      if ((env.ADMIN_PASSWORD || "").length < 12 || (env.MASTER_KEY || "").length < 32) throw new Fail(503, "secrets_not_set");
      await init(env.DB);
      let res;
      if (url.pathname.startsWith("/api/admin/")) res = await admin(env, req, url);
      else if (url.pathname.startsWith("/api/shop/")) res = await store.api(env, req, url);
      else if (req.method !== "POST") throw new Fail(405, "method");
      else if (url.pathname === "/api/v1/redeem") res = await appApi(env, req, "redeem");
      else if (url.pathname === "/api/v1/check") res = await appApi(env, req, "check");
      else if (url.pathname === "/api/v1/issue") res = await issueApi(env, req);
      else throw new Fail(404, "not_found");
      return reply(res);
    } catch (e) {
      if (!(e instanceof Fail)) console.error(e);
      return reply(json({ ok: false, error: e instanceof Fail ? e.code : "server_error" }, e.status || 500));
    }
  },
};
