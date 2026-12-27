const main = document.querySelector("#main"), nav = document.querySelector("#nav"), msg = document.querySelector("#msg");

// all text goes through textContent, so stored values can never run as HTML
function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter((k) => k !== null && k !== false));
  return e;
}
const ERRORS = {
  wrong_login: "পাসওয়ার্ড বা 2FA কোড ভুল", too_many_requests: "অনেকবার চেষ্টা হয়েছে, পরে আসুন",
  secrets_not_set: "Cloudflare-এ ADMIN_PASSWORD (১২+) ও MASTER_KEY (৩২+) Secret যোগ করুন",
  invalid_package: "প্যাকেজ নেম ঠিক নয়", invalid_sha1: "SHA-1 ঠিক নয়", invalid_sha256: "SHA-256 ঠিক নয়",
  invalid_price: "দাম ১০ থেকে ৫ লাখ টাকার মধ্যে দিন", invalid_plan_name: "প্ল্যানের নাম দিন", fingerprint_required: "SHA-1 বা SHA-256 দিন", confirm_name: "নাম মেলেনি", wrong_otp: "কোডটি ভুল",
};
function toast(t) { msg.textContent = t; msg.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (msg.hidden = true), 4000); }
async function api(path, body) {
  const res = await fetch("/api/admin/" + path, body === undefined ? {} :
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) {
    if (data.error === "login_required") { loginView(); throw new Error(data.error); }
    toast(ERRORS[data.error] || "সমস্যা: " + data.error);
    throw new Error(data.error);
  }
  return data;
}
const btn = (text, fn, cls = "") => el("button", { type: "button", textContent: text, className: cls, onclick: () => fn().catch?.(() => {}) });
const field = (label, props) => { const i = el(props.tag || "input", props.attr); return [el("label", {}, label, i), i]; };
const show = (...n) => main.replaceChildren(...n.filter(Boolean));
const badge = (text, cls) => el("span", { className: "badge " + cls, textContent: text });
const stat = (n, label) => el("div", { className: "stat" }, el("b", { textContent: n.toLocaleString("bn-BD") }), el("span", { textContent: label }));
const status = (c) => c.revoked ? badge("বাতিল", "off")
  : c.first_used && c.duration && Date.now() / 1000 >= c.first_used + c.duration ? badge("মেয়াদ শেষ", "warn")
  : c.first_used ? badge("চালু", "ok") : badge("অব্যবহৃত", "muted");
const date = (s) => new Date(s * 1000).toLocaleString("bn-BD");

function loginView() {
  nav.hidden = true;
  const [pl, p] = field("পাসওয়ার্ড", { attr: { type: "password", autocomplete: "current-password" } });
  const [ol, o] = field("2FA কোড (চালু থাকলে)", { attr: { inputMode: "numeric", maxLength: 6 } });
  show(el("form", { className: "card login", onsubmit: (ev) => { ev.preventDefault(); api("login", { password: p.value, otp: o.value }).then(start).catch(() => {}); } },
    el("h2", { textContent: "🔐 অ্যাডমিন লগইন" }), pl, ol, el("button", { textContent: "লগইন" })));
}

async function start() {
  const me = await api("me");
  nav.hidden = false;
  const tab = (text, view) => { const b = btn(text, async () => { nav.querySelector(".on")?.classList.remove("on"); b.classList.add("on"); await view(); }); return b; };
  nav.replaceChildren(
    tab("প্রজেক্ট", projectsView), tab("লগ", auditView),
    !me.twoFactor && btn("2FA চালু করুন", twoFactorView, "bad"),
    btn("লগআউট", async () => { await api("logout", {}); loginView(); }, "alt"),
    btn("সব ডিভাইস থেকে লগআউট", async () => { await api("logout", { all: true }); loginView(); }, "alt"));
  [...nav.childNodes].forEach((n) => n.nodeType === 3 && n.remove());
  nav.firstChild.classList.add("on");
  await projectsView();
}

async function projectsView() {
  const list = await api("projects");
  const [nl, name] = field("অ্যাপের নাম", { attr: {} });
  const [pl, pkg] = field("প্যাকেজ নেম", { attr: { placeholder: "com.example.app" } });
  const [al, s1] = field("SHA-1", { attr: {} });
  const [bl, s256] = field("SHA-256 (দেওয়া ভালো)", { attr: {} });
  show(
    el("div", { className: "stats" }, stat(list.length, "প্রজেক্ট"), stat(list.reduce((n, p) => n + p.codes, 0), "মোট কোড"),
      stat(list.reduce((n, p) => n + p.used, 0), "ব্যবহৃত")),
    !list.length && el("p", { className: "muted", textContent: "এখনো কোনো প্রজেক্ট নেই। নিচে প্রথমটি বানান।" }),
    ...list.map((p) => el("div", { className: "card" },
      el("div", { className: "head" }, el("h2", { textContent: p.name }), p.active ? badge("সক্রিয়", "ok") : badge("বন্ধ", "off")),
      el("div", { className: "muted", textContent: `${p.package} · কোড ${p.codes} · ব্যবহৃত ${p.used}` }),
      btn("খুলুন", () => projectView(p.id)))),
    el("div", { className: "card" }, el("h2", { textContent: "নতুন প্রজেক্ট" }), nl, pl, al, bl,
      btn("তৈরি করুন", async () => {
        await api("projects", { name: name.value, package: pkg.value, sha1: s1.value, sha256: s256.value });
        await projectsView();
      })));
}

async function projectView(pid, fresh, search = "") {
  const p = (await api("projects")).find((x) => x.id === pid);
  if (!p) return projectsView();
  const codes = await api(`projects/${pid}/codes?q=${encodeURIComponent(search)}`);
  const plans = await api(`projects/${pid}/plans`), orders = await api(`projects/${pid}/orders`);
  const [pnl, pname] = field("প্ল্যানের নাম", { attr: { placeholder: "১ মাস" } });
  const [pdl, pdays] = field("মেয়াদ (দিন), ০ = লাইফটাইম", { attr: { type: "number", value: 30, min: 0 } });
  const [ppl, price] = field("দাম (টাকা, কমপক্ষে ১০)", { attr: { type: "number", value: 50, min: 10 } });
  const [pml, pmax] = field("ডিভাইস", { attr: { type: "number", value: 1, min: 1 } });
  const shopLink = `${location.origin}/buy?p=${pid}`;
  const num = (v) => ({ attr: { type: "number", value: v, min: 0 } });
  const [dl, days] = field("মেয়াদ (দিন), ০ = লাইফটাইম", num(30));
  const [cl, count] = field("কয়টি কোড (সর্বোচ্চ ৪০)", num(1));
  const [ml, max] = field("প্রতি কোডে ডিভাইস", num(1));
  const [rl, within] = field("কত দিনের মধ্যে রিডিম করতে হবে (০ = সীমা নেই)", num(0));
  const [ll, plan] = field("প্ল্যান", { attr: { value: "premium" } });
  const [tl, note] = field("নোট (যেমন TrxID)", { attr: {} });
  const [sl, find] = field("খুঁজুন (কোডের শেষ ৫ অক্ষর / নোট / অর্ডার)", { attr: { value: search } });
  const act = async (path, body = {}) => { await api(path, body); await projectView(pid, null, find.value); };

  show(
    el("h2", { textContent: p.name }),
    fresh && el("div", { className: "card" }, el("b", { textContent: "এখনই কপি করুন, কোড আর দেখা যাবে না" }),
      el("pre", { textContent: fresh.join("\n") }),
      btn("কপি", async () => { await navigator.clipboard.writeText(fresh.join("\n")); toast("কপি হয়েছে"); })),
    el("details", { className: "card" }, el("summary", { textContent: "অ্যাপে যা লাগবে" }),
      el("pre", { textContent: `Project ID: ${p.id}\nAPI: ${location.origin}/api/v1/redeem\nCheck: ${location.origin}/api/v1/check\nPublic key: ${p.pubkey}\nPackage: ${p.package}\n${p.sha256 ? "SHA-256: " + p.sha256 : "SHA-1: " + p.sha1}` }),
      btn("সব কপি (ডেমোতে পেস্ট করুন)", async () => { await navigator.clipboard.writeText(document.querySelector("details pre").textContent); toast("কপি হয়েছে"); })),
    el("div", { className: "card" }, el("h2", { textContent: "কোড বানান" }), dl, cl, ml, rl, ll, tl,
      btn("বানান", async () => {
        const r = await api(`projects/${pid}/codes`, { days: +days.value, count: +count.value, maxDevices: +max.value,
          redeemWithinDays: +within.value, plan: plan.value, note: note.value });
        await projectView(pid, r.codes);
      })),
    el("details", { className: "card" }, el("summary", { textContent: "💳 বিক্রি (SSLCommerz)" }),
      el("pre", { textContent: shopLink }),
      btn("কেনার লিংক কপি", async () => { await navigator.clipboard.writeText(shopLink); toast("কপি হয়েছে"); }, "alt"),
      ...plans.map((x) => el("div", { className: "head" },
        el("span", { textContent: `${x.name} · ৳${x.price} · ${x.days ? x.days + " দিন" : "লাইফটাইম"}` }),
        el("div", { className: "row" }, btn("মুছুন", () => act(`plans/${x.id}/delete`), "bad")))),
      pnl, pdl, ppl, pml,
      btn("প্ল্যান যোগ করুন", () => act(`projects/${pid}/plans`, { name: pname.value, days: +pdays.value, price: +price.value, maxDevices: +pmax.value })),
      ...orders.map((o) => el("div", { className: "card" },
        el("div", { textContent: `৳${o.price} · ${o.plan} · ${o.phone}` }),
        el("div", { className: "muted", textContent: `${o.tran_id} · ${date(o.created)}` }),
        o.status === "paid" ? badge("পরিশোধিত", "ok") : badge("যাচাইয়ের জন্য আটকানো", "warn"),
        o.status === "held" && el("div", { className: "row" }, btn("অনুমোদন করুন", () => act(`orders/${o.tran_id}/approve`)))))),
    el("div", { className: "card" }, sl, btn("খুঁজুন", () => projectView(pid, null, find.value))),
    ...codes.map((c) => el("div", { className: "card" },
      el("div", { className: "head" },
        el("b", { textContent: `…${c.hint} · ${c.plan} · ${c.duration ? c.duration / 86400 + " দিন" : "লাইফটাইম"}` }), status(c)),
      el("div", { textContent: `ডিভাইস ${c.devices}/${c.max_devices}${c.first_used ? " · চালু " + date(c.first_used) : " · অব্যবহৃত"}${c.note ? " · " + c.note : ""}${c.order_id ? " · " + c.order_id : ""}` }),
      el("div", { className: "row" },
        btn(c.revoked ? "ফিরিয়ে আনুন" : "বাতিল", () => act(`codes/${c.id}/revoke`), "bad"),
        btn("ডিভাইস রিসেট", () => act(`codes/${c.id}/reset`), "alt"),
        c.duration > 0 && btn("+৩০ দিন", () => act(`codes/${c.id}/extend`, { days: 30 }), "alt")))),
    el("div", { className: "card" }, el("h2", { textContent: "সেটিংস" }),
      btn(p.issueKey ? "পেমেন্ট API key বদলান" : "পেমেন্ট API key বানান", async () => {
        const r = await api(`projects/${pid}/issue-key`, {});
        prompt("এখনই কপি করে গোপন রাখুন (অ্যাপে রাখবেন না)", r.key);
      }, "alt"),
      btn(p.active ? "প্রজেক্ট বন্ধ করুন" : "প্রজেক্ট চালু করুন", () => act(`projects/${pid}/toggle`), "alt"),
      btn("প্রজেক্ট মুছুন", async () => {
        const confirm = prompt(`মুছতে প্রজেক্টের নাম লিখুন: ${p.name}`);
        if (confirm === null) return;
        await api(`projects/${pid}/delete`, { confirm });
        await projectsView();
      }, "bad")));
  [...main.childNodes].forEach((n) => n.nodeType === 3 && n.remove());
}

async function twoFactorView() {
  const r = await api("2fa/start", {});
  const [ol, o] = field("অ্যাপে দেখানো ৬ সংখ্যা", { attr: { inputMode: "numeric", maxLength: 6 } });
  show(el("p", { textContent: "Google Authenticator / Aegis-এ এই key হাতে যোগ করুন (Time based):" }),
    el("pre", { textContent: r.secret }), el("a", { href: r.uri, textContent: "অথবা Authenticator অ্যাপে খুলুন" }), ol,
    btn("চালু করুন", async () => { await api("2fa/enable", { otp: o.value }); toast("2FA চালু হয়েছে"); await start(); }));
}

async function auditView() {
  show(...(await api("audit")).map((a) => el("div", { className: "card", textContent: `${date(a.at)} · ${a.action} ${a.detail || ""}` })));
}

api("me").then(start).catch(loginView);
