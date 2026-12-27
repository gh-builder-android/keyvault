const main = document.querySelector("#main");
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const ERRORS = { shop_not_set: "দোকান এখনো চালু হয়নি", unknown_project: "পেজটি পাওয়া যায়নি", gateway_error: "পেমেন্ট গেটওয়েতে সমস্যা",
  invalid_email: "ইমেইল ঠিক নয়", invalid_phone: "ফোন নম্বর ঠিক নয়", invalid_name: "নাম দিন", too_many_requests: "অনেকবার চেষ্টা, পরে আসুন" };
const params = new URLSearchParams(location.search);

async function api(path, body) {
  const res = await fetch("/api/shop/" + path, body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json();
  if (data.ok === false) throw new Error(ERRORS[data.error] || data.error);
  return data;
}

async function result(t) {
  for (let i = 0; i < 6; i++) {
    const r = await api("claim", { t });
    if (r.code) return main.replaceChildren(el("div", { className: "card" },
      el("h2", { textContent: "✅ পেমেন্ট সফল" }), el("p", { textContent: "আপনার রিডিম কোড। এখনই কপি করে রাখুন:" }),
      el("pre", { textContent: r.code }), el("button", { textContent: "কপি", onclick: () => navigator.clipboard.writeText(r.code) }),
      el("p", { className: "muted", textContent: "অর্ডার: " + r.orderId })));
    main.textContent = r.status === "held" ? `পেমেন্টটি যাচাই করা হচ্ছে। অর্ডার ${r.orderId} জানিয়ে যোগাযোগ করুন।`
      : "পেমেন্ট যাচাই হচ্ছে… অর্ডার: " + r.orderId;
    if (r.status === "held") return;
    await new Promise((ok) => setTimeout(ok, 3000));
  }
  main.append(el("p", { textContent: "কিছুক্ষণ পরে পেজটি রিফ্রেশ করুন।" }));
}

async function shopView() {
  const shop = await api("plans?project=" + encodeURIComponent(params.get("p") || ""));
  document.querySelector("#title").textContent = shop.name + " প্রিমিয়াম";
  const inputs = [["name", "আপনার নাম", "text"], ["email", "ইমেইল", "email"], ["phone", "মোবাইল নম্বর", "tel"]]
    .map(([k, label, type]) => ({ k, input: el("input", { type, required: true, autocomplete: type === "text" ? "name" : type }), label }));
  const note = el("p", { role: "status", textContent: params.get("failed") ? "পেমেন্ট সম্পন্ন হয়নি, আবার চেষ্টা করুন।" : "" });
  main.replaceChildren(
    ...(shop.test ? [el("p", { className: "badge warn", textContent: "টেস্ট মোড: আসল টাকা কাটবে না" })] : []),
    el("div", { className: "card" }, ...inputs.map((i) => el("label", {}, i.label, i.input))),
    note,
    ...shop.plans.map((p) => el("div", { className: "card" },
      el("h2", { textContent: `${p.name} · ৳${p.price}` }),
      el("div", { className: "muted", textContent: `${p.days ? p.days + " দিন" : "লাইফটাইম"} · ${p.max_devices}টি ডিভাইস` }),
      el("button", { textContent: "কিনুন", onclick: async () => {
        try {
          const r = await api("start", { plan: p.id, ...Object.fromEntries(inputs.map((i) => [i.k, i.input.value])) });
          location.href = r.url;
        } catch (e) { note.textContent = "❌ " + e.message; note.scrollIntoView(); }
      } }))));
}

const token = location.hash.match(/^#t=([0-9a-f]{64})$/)?.[1];
(token ? result(token) : shopView()).catch((e) => (main.textContent = "❌ " + e.message));
