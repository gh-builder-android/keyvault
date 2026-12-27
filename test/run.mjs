// End-to-end test with an in-memory stand-in for D1 (needs Node 22+)
import { DatabaseSync } from "node:sqlite";
import { createPublicKey, verify } from "node:crypto";
import assert from "node:assert/strict";
import worker, { totp } from "../src/worker.js";

const sql = new DatabaseSync(":memory:");
const stmt = (text, args = []) => {
  const run = () => sql.prepare(text);
  return {
    bind: (...a) => stmt(text, a),
    first: async () => run().get(...args) ?? null,
    all: async () => ({ results: run().all(...args) }),
    run: async () => ({ meta: { changes: Number(run().run(...args).changes) } }),
  };
};
const DB = { prepare: (t) => stmt(t), batch: async (l) => { const o = []; for (const s of l) o.push(await s.run()); return o; } };
const env = { DB, ADMIN_PASSWORD: "test-password-123", MASTER_KEY: "x".repeat(40), ASSETS: { fetch: async () => new Response("ok") } };
const O = "https://kv.test";
let cookie = "", ip = 0;
async function call(path, body, headers = {}) {
  const res = await worker.fetch(new Request(O + path, body === undefined ? { headers: { cookie } } : {
    method: "POST", body: JSON.stringify(body),
    headers: { "content-type": "application/json", origin: O, cookie, "cf-connecting-ip": "1." + ip, ...headers },
  }), env);
  return { status: res.status, data: await res.json(), res };
}
let n = 0;
const ok = (name, cond) => { assert.ok(cond, name); n++; console.log("PASS", name); };

ok("weak secrets refused", (await worker.fetch(new Request(O + "/api/admin/me"), { ...env, MASTER_KEY: "short" })).status === 503);
ok("admin needs login", (await call("/api/admin/projects")).status === 401);
ok("wrong password", (await call("/api/admin/login", { password: "nope" })).status === 401);
ok("foreign origin blocked", (await call("/api/admin/login", { password: env.ADMIN_PASSWORD }, { origin: "https://evil.test" })).status === 403);
let r = await call("/api/admin/login", { password: env.ADMIN_PASSWORD });
ok("login", r.status === 200 && r.res.headers.get("set-cookie").includes("HttpOnly"));
cookie = r.res.headers.get("set-cookie").split(";")[0];

const sha = "AB:".repeat(31) + "AB";
r = await call("/api/admin/projects", { name: "Demo", package: "com.example.app", sha256: sha });
const pid = r.data.id; ok("project created", !!pid);
const pub = (await call("/api/admin/projects")).data[0].pubkey;
const [code] = (await call(`/api/admin/projects/${pid}/codes`, { days: 30 })).data.codes;
ok("code format", /^([0-9A-Z]{5}-){3}[0-9A-Z]{5}$/.test(code));
ok("code not stored as text", !JSON.stringify(sql.prepare("SELECT * FROM codes").all()).includes(code));

const req = { project: pid, package: "com.example.app", sha256: sha, device: "device-aaaa", nonce: "n".repeat(20), code };
r = await call("/api/v1/redeem", req);
ok("redeem", r.status === 200 && r.data.expires > Date.now() / 1000);
const [payload, sig] = r.data.token.split(".");
const key = createPublicKey({ key: Buffer.from(pub, "base64"), format: "der", type: "spki" });
ok("signature verifies with public key (DER)", verify("sha256", Buffer.from(payload), key, Buffer.from(sig, "base64url")));
ok("check works", (await call("/api/v1/check", req)).status === 200);
ok("second device refused", (await call("/api/v1/redeem", { ...req, device: "device-bbbb" })).data.error === "device_limit");
ok("wrong certificate refused", (await call("/api/v1/redeem", { ...req, sha256: "CD".repeat(32) })).data.error === "app_mismatch");
ok("wrong code refused", (await call("/api/v1/redeem", { ...req, code: "AAAAA-AAAAA-AAAAA-AAAAA" })).data.error === "invalid_code");

const cid = (await call(`/api/admin/projects/${pid}/codes`)).data[0].id;
await call(`/api/admin/codes/${cid}/revoke`, {});
ok("revoked code refused", (await call("/api/v1/check", req)).data.error === "revoked");
await call(`/api/admin/codes/${cid}/revoke`, {});
sql.exec("UPDATE codes SET first_used=first_used-31*86400");
ok("expired license refused", (await call("/api/v1/check", req)).data.error === "license_expired");

const issue = (await call(`/api/admin/projects/${pid}/issue-key`, {})).data.key;
const auth = { authorization: "Bearer " + issue };
ok("issue API", !!(await call("/api/v1/issue", { project: pid, orderId: "T1", days: 0 }, auth)).data.code);
ok("same order not issued twice", (await call("/api/v1/issue", { project: pid, orderId: "T1", days: 0 }, auth)).status === 409);
ok("issue API needs key", (await call("/api/v1/issue", { project: pid, orderId: "T2", days: 0 })).status === 401);

const secretText = (await call("/api/admin/2fa/start", {})).data.secret;
let bits = ""; for (const c of secretText) bits += "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0");
const secret = Uint8Array.from(bits.match(/.{8}/g), (b) => parseInt(b, 2));
const otp = () => totp(secret, Math.floor(Date.now() / 30000));
ok("2FA enabled", (await call("/api/admin/2fa/enable", { otp: await otp() })).status === 200);
ip++;
ok("login without OTP refused", (await call("/api/admin/login", { password: env.ADMIN_PASSWORD })).status === 401);
const used = await otp();
ok("login with OTP", (await call("/api/admin/login", { password: env.ADMIN_PASSWORD, otp: used })).status === 200);
ok("OTP cannot be reused", (await call("/api/admin/login", { password: env.ADMIN_PASSWORD, otp: used })).status === 401);
ip++;
let last; for (let i = 0; i < 6; i++) last = await call("/api/admin/login", { password: "bad" });
ok("brute force blocked", last.status === 429);
const pre = (o, path = "/api/v1/redeem", e = { ...env, DEMO_ORIGIN: "https://me.github.io" }) =>
  worker.fetch(new Request(O + path, { method: "OPTIONS", headers: { origin: o } }), e);
ok("demo origin allowed", (await pre("https://me.github.io")).headers.get("access-control-allow-origin") === "https://me.github.io");
ok("other origin not allowed", !(await pre("https://evil.test")).headers.get("access-control-allow-origin"));
ok("admin never cross-origin", !(await pre("https://me.github.io", "/api/admin/login")).headers.get("access-control-allow-origin"));
ok("CORS off by default", !(await pre("https://me.github.io", "/api/v1/redeem", env)).headers.get("access-control-allow-origin"));
// SSLCommerz, with the gateway faked
env.SSLC_STORE_ID = "store"; env.SSLC_STORE_PASSWORD = "pass";
let sent, verdict = {};
globalThis.fetch = async (u, o) => String(u).includes("gwprocess")
  ? (sent = o.body, Response.json({ status: "SUCCESS", GatewayPageURL: "https://sandbox.sslcommerz.com/pay" }))
  : Response.json({ status: "VALID", tran_id: sent.get("tran_id"), currency_type: "BDT", currency_amount: "50.00", risk_level: "0", ...verdict });
await call(`/api/admin/projects/${pid}/plans`, { name: "Month", days: 30, price: 50, maxDevices: 1 });
const planId = (await call(`/api/admin/projects/${pid}/plans`)).data[0].id;
async function buy() {
  ip++;
  await call("/api/shop/start", { plan: planId, name: "Buyer", email: "a@b.co", phone: "01700000000", price: 1 });
  const back = new URL(sent.get("success_url"));
  const pay = () => worker.fetch(new Request(back, { method: "POST", body: "val_id=V1", headers: { "cf-connecting-ip": "2." + ip } }), env);
  return { pay, claim: async () => (await call("/api/shop/claim", { t: back.searchParams.get("t") })).data };
}
let buyer = await buy();
ok("price comes from server", sent.get("total_amount") === "50");
ok("no code before payment", (await buyer.claim()).code === null);
verdict = { currency_amount: "10.00" }; await buyer.pay();
ok("wrong amount gets no code", (await buyer.claim()).status === "pending");
verdict = { status: "INVALID_TRANSACTION" }; await buyer.pay();
ok("fake payment gets no code", (await buyer.claim()).status === "pending");
verdict = {}; await buyer.pay(); await buyer.pay();
const bought = (await buyer.claim()).code;
ok("paid order gets a code", !!bought);
ok("only one code per order", sql.prepare("SELECT COUNT(*) n FROM codes WHERE order_id=?").get(sent.get("tran_id")).n === 1);
ok("bought code redeems", (await call("/api/v1/redeem", { ...req, device: "device-buyer", code: bought })).status === 200);
buyer = await buy(); verdict = { risk_level: "1" }; await buyer.pay();
ok("risky payment is held", (await buyer.claim()).status === "held");
await call(`/api/admin/orders/${sent.get("tran_id")}/approve`, {});
ok("admin can approve held order", (await buyer.claim()).status === "paid");
await call("/api/admin/logout", {});
ok("logout ends session", (await call("/api/admin/projects")).status === 401);
console.log(`\n${n} tests passed`);
