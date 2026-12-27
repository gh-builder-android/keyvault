const $ = (id) => document.getElementById(id);
const store = {
  get: (k) => { try { return localStorage.getItem("kv_" + k) || ""; } catch { return ""; } },
  set: (k, v) => { try { localStorage.setItem("kv_" + k, v); } catch {} },
};
const ERRORS = {
  unknown_project: "প্রজেক্ট পাওয়া যায়নি বা বন্ধ", app_mismatch: "প্যাকেজ নেম বা SHA মেলেনি", invalid_code: "কোডটি ভুল",
  revoked: "কোডটি বাতিল করা হয়েছে", device_limit: "ডিভাইস সীমা শেষ", license_expired: "মেয়াদ শেষ",
  code_expired: "রিডিম করার সময় শেষ", not_activated: "এই ডিভাইসে চালু করা হয়নি", too_many_requests: "অনেকবার চেষ্টা, ১ মিনিট পরে আসুন",
  secrets_not_set: "Worker-এ Secret যোগ করা হয়নি",
};
let device = store.get("device") || crypto.randomUUID();
store.set("device", device);
$("origin").textContent = location.origin;
$("config").value = store.get("config");
$("code").value = store.get("code");

function config() {
  const get = (name) => $("config").value.match(new RegExp("^\\s*" + name + ":\\s*(\\S+)", "mi"))?.[1];
  const c = { project: get("Project ID"), api: get("API"), key: get("Public key"), package: get("Package"),
    sha256: get("SHA-256"), sha1: get("SHA-1") };
  if (!c.project || !c.api || !c.key || !c.package || !(c.sha256 || c.sha1)) throw new Error("কনফিগ অসম্পূর্ণ, 'সব কপি' করে আবার পেস্ট করুন");
  return c;
}
const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
function fromDer(d) { // Web Crypto wants raw r||s
  const out = new Uint8Array(64);
  let i = 2;
  for (const end of [32, 64]) {
    const len = d[i + 1];
    let n = d.slice(i + 2, i + 2 + len);
    if (n.length > 32) n = n.slice(-32);
    out.set(n, end - n.length);
    i += 2 + len;
  }
  return out;
}
async function verify(token, c) {
  const [data, sig] = token.split(".");
  const key = await crypto.subtle.importKey("spki", bytes(c.key), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, fromDer(bytes(sig)), new TextEncoder().encode(data));
  const p = JSON.parse(new TextDecoder().decode(bytes(data)));
  return ok && p.project === c.project && p.package === c.package && p.device === device && Date.now() / 1000 < p.validUntil ? p : null;
}
function premium(p) {
  $("premium").className = "box " + (p ? "on" : "off");
  $("premium").textContent = p
    ? `✅ প্রিমিয়াম চালু · ${p.plan} · ${p.expires ? "শেষ হবে " + new Date(p.expires * 1000).toLocaleString("bn-BD") : "লাইফটাইম"}`
    : "🔒 প্রিমিয়াম বন্ধ";
}
async function run(action) {
  const out = $("result");
  out.textContent = "অপেক্ষা করুন…";
  try {
    const c = config();
    store.set("config", $("config").value);
    store.set("code", $("code").value);
    const url = c.api.replace(/redeem$/, action);
    const nonce = crypto.randomUUID();
    let res;
    try {
      res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ project: c.project, package: c.package, sha256: c.sha256, sha1: c.sha1, code: $("code").value, device, nonce }) });
    } catch {
      throw new Error("সার্ভারে পৌঁছানো যায়নি। API লিংক আর DEMO_ORIGIN ঠিক আছে কিনা দেখুন");
    }
    const data = await res.json();
    if (!data.ok) { premium(null); store.set("token", ""); throw new Error(ERRORS[data.error] || data.error); }
    const p = await verify(data.token, c);
    if (!p || p.nonce !== nonce) { premium(null); throw new Error("সিগনেচার যাচাই ব্যর্থ, Public key দেখুন"); }
    store.set("token", data.token);
    premium(p);
    out.textContent = "✅ সিস্টেম চালু আছে, সার্ভারের উত্তর ও সিগনেচার ঠিক আছে";
  } catch (e) {
    out.textContent = "❌ " + e.message;
  }
}
$("redeem").onclick = () => run("redeem");
$("check").onclick = () => run("check");
$("newdevice").onclick = () => {
  device = crypto.randomUUID();
  store.set("device", device);
  store.set("token", "");
  premium(null);
  $("result").textContent = "এখন এটা নতুন ডিভাইস";
};
// unlock from the saved token on reload, the way an app would while offline
if (store.get("token")) { try { verify(store.get("token"), config()).then(premium).catch(() => {}); } catch {} }
