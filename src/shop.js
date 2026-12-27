// SSLCommerz checkout: /buy page -> gateway -> server-side validation -> redeem code
export const SHOP_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS plans(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, name TEXT NOT NULL, days INTEGER NOT NULL,
    price INTEGER NOT NULL, max_devices INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS orders(tran_id TEXT PRIMARY KEY, claim TEXT NOT NULL UNIQUE, project_id TEXT NOT NULL, plan TEXT NOT NULL,
    days INTEGER NOT NULL, price INTEGER NOT NULL, max_devices INTEGER NOT NULL, phone TEXT NOT NULL, status TEXT NOT NULL,
    val_id TEXT, created INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS orders_project ON orders(project_id, created)`,
];

const host = (env) => (env.SSLC_LIVE === "true" ? "https://securepay.sslcommerz.com" : "https://sandbox.sslcommerz.com");

export function shop(h) {
  const { q, json, Fail, limit, body, str, id, hex, rand, hmac, now, audit, normalize, ALPHA } = h;
  const configured = (env) => !!(env.SSLC_STORE_ID && env.SSLC_STORE_PASSWORD);

  // derived from the order, so it can be shown again without storing it as text
  async function codeFor(env, tranId) {
    const d = await hmac(env, "order-code", tranId);
    const c = [...Array(20)].map((_, i) => ALPHA[parseInt(d.slice(i * 2, i * 2 + 2), 16) & 31]).join("");
    return c.match(/.{5}/g).join("-");
  }

  async function issue(env, o) {
    const code = await codeFor(env, o.tran_id);
    await env.DB.batch([
      q(env, `INSERT OR IGNORE INTO codes(id,project_id,hash,hint,duration,max_devices,plan,note,order_id,created)
        VALUES(?,?,?,?,?,?,?,?,?,?)`, id(), o.project_id, await hmac(env, "code", normalize(code)), code.slice(-5),
        o.days * 86400, o.max_devices, "premium", "SSLCommerz · " + o.phone, o.tran_id, now()),
      q(env, "UPDATE orders SET status='paid' WHERE tran_id=?", o.tran_id),
    ]);
  }

  // never trust the browser: ask SSLCommerz itself whether this payment happened
  async function fulfil(env, o, valId) {
    if (o.status !== "pending" || !valId) return;
    const url = new URL(host(env) + "/validator/api/validationserverAPI.php");
    url.search = new URLSearchParams({ val_id: valId, store_id: env.SSLC_STORE_ID, store_passwd: env.SSLC_STORE_PASSWORD, format: "json" });
    const v = await (await fetch(url)).json();
    if (!["VALID", "VALIDATED"].includes(v.status) || v.tran_id !== o.tran_id) return;
    if (v.currency_type !== "BDT" || Math.abs(Number(v.currency_amount) - o.price) > 0.01) {
      await audit(env, "payment.amount_mismatch", o.tran_id);
      return;
    }
    if (String(v.risk_level) !== "0") {
      await q(env, "UPDATE orders SET status='held' WHERE tran_id=? AND status='pending'", o.tran_id).run();
      await audit(env, "payment.held_risky", o.tran_id);
      return;
    }
    await issue(env, o);
    await audit(env, "payment.paid", o.tran_id + " ৳" + o.price);
  }

  async function api(env, req, url) {
    const path = url.pathname.slice("/api/shop/".length);
    if (!configured(env)) throw new Fail(503, "shop_not_set");

    if (path === "plans" && req.method === "GET") {
      const project = await q(env, "SELECT id,name FROM projects WHERE id=? AND active=1", url.searchParams.get("project") || "").first();
      if (!project) throw new Fail(404, "unknown_project");
      const plans = (await q(env, "SELECT id,name,days,price,max_devices FROM plans WHERE project_id=? ORDER BY price", project.id).all()).results;
      return json({ name: project.name, plans, test: env.SSLC_LIVE !== "true" });
    }

    if (path === "start" && req.method === "POST") {
      if (req.headers.get("origin") !== url.origin) throw new Fail(403, "bad_origin");
      await limit(env, req, "buy", 10, 600);
      const b = await body(req);
      const plan = await q(env, `SELECT pl.* FROM plans pl JOIN projects p ON p.id=pl.project_id AND p.active=1 WHERE pl.id=?`,
        str(b.plan, 1, 64, "plan")).first();
      if (!plan) throw new Fail(404, "unknown_plan");
      const name = str(b.name, 2, 50, "name"), email = str(b.email, 5, 50, "email"), phone = str(b.phone, 11, 15, "phone");
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Fail(400, "invalid_email");
      if (!/^\+?[0-9]+$/.test(phone)) throw new Fail(400, "invalid_phone");
      const tran = "KV" + hex(rand(12)), claim = hex(rand(32));
      await q(env, `INSERT INTO orders(tran_id,claim,project_id,plan,days,price,max_devices,phone,status,created)
        VALUES(?,?,?,?,?,?,?,?,'pending',?)`, tran, await hmac(env, "claim", claim), plan.project_id, plan.name, plan.days,
        plan.price, plan.max_devices, phone, now()).run();
      const back = (r) => `${url.origin}/api/shop/return?t=${claim}&r=${r}`;
      const res = await fetch(host(env) + "/gwprocess/v4/api.php", {
        method: "POST",
        body: new URLSearchParams({
          store_id: env.SSLC_STORE_ID, store_passwd: env.SSLC_STORE_PASSWORD,
          total_amount: String(plan.price), currency: "BDT", tran_id: tran,
          success_url: back("ok"), fail_url: back("fail"), cancel_url: back("cancel"), ipn_url: url.origin + "/api/shop/ipn",
          product_name: plan.name, product_category: "software", product_profile: "non-physical-goods", shipping_method: "NO",
          cus_name: name, cus_email: email, cus_phone: phone, cus_add1: "Dhaka", cus_city: "Dhaka", cus_postcode: "1200", cus_country: "Bangladesh",
        }),
      });
      const data = await res.json();
      let gateway;
      try { gateway = new URL(data.GatewayPageURL); } catch {}
      if (data.status !== "SUCCESS" || gateway?.protocol !== "https:" || !gateway.hostname.endsWith(".sslcommerz.com")) {
        console.error("sslcommerz", data.status, data.failedreason);
        throw new Fail(502, "gateway_error");
      }
      return json({ url: gateway.href });
    }

    // IPN (server to server) and the browser coming back both land here
    if ((path === "ipn" || path === "return") && req.method === "POST") {
      await limit(env, req, path, 60, 60);
      const form = new URLSearchParams((await req.text()).slice(0, 8192));
      if (path === "ipn") {
        const o = await q(env, "SELECT * FROM orders WHERE tran_id=?", form.get("tran_id") || "").first();
        if (o && ["VALID", "VALIDATED"].includes(form.get("status"))) {
          await q(env, "UPDATE orders SET val_id=? WHERE tran_id=?", form.get("val_id"), o.tran_id).run();
          await fulfil(env, o, form.get("val_id"));
        }
        return json({ ok: true });
      }
      const claim = url.searchParams.get("t") || "";
      const o = await q(env, "SELECT * FROM orders WHERE claim=?", await hmac(env, "claim", claim)).first();
      if (!o) throw new Fail(404, "unknown_order");
      const ok = url.searchParams.get("r") === "ok";
      if (ok && form.get("val_id")) {
        await q(env, "UPDATE orders SET val_id=? WHERE tran_id=?", form.get("val_id"), o.tran_id).run();
        await fulfil(env, o, form.get("val_id")).catch((e) => console.error(e)); // the claim step retries
      }
      return new Response(null, { status: 303, headers: { location: `/buy?p=${o.project_id}${ok ? "#t=" + claim : "&failed=1"}` } });
    }

    if (path === "claim" && req.method === "POST") {
      await limit(env, req, "claim", 30, 60);
      const hash = await hmac(env, "claim", str((await body(req)).t, 64, 64, "token"));
      let o = await q(env, "SELECT * FROM orders WHERE claim=?", hash).first();
      if (!o) throw new Fail(404, "unknown_order");
      if (o.status === "pending" && o.val_id) {
        await fulfil(env, o, o.val_id);
        o = await q(env, "SELECT * FROM orders WHERE claim=?", hash).first();
      }
      return json({ status: o.status, orderId: o.tran_id, code: o.status === "paid" ? await codeFor(env, o.tran_id) : null });
    }
    throw new Fail(404, "not_found");
  }

  return { api, issue };
}
