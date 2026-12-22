// Tests paid survey plans through Paystack against a stand-in for Paystack's API (no real money, no network).
// Run: node tests/payments.test.mjs
import { createHmac } from "node:crypto";
import http from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const SECRET = "sk_test_fake_secret";
const PLAN = { standard: "PLN_std", advantage: "PLN_adv", premier: "PLN_pre" };
// What the fake Paystack knows: transactions it opened, keyed by reference.
const tx = {}, calls = [];
let refN = 0;
const fakePaystack = http.createServer((req, res) => {
  let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
    calls.push({ method: req.method, url: req.url, body: body ? JSON.parse(body) : null });
    const out = (code, data) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
    if (req.headers.authorization !== `Bearer ${SECRET}`) return out(401, { status: false, message: "Invalid key" });
    if (req.method === "POST" && req.url === "/transaction/initialize") {
      const b = JSON.parse(body), ref = "ref_" + ++refN;
      tx[ref] = { reference: ref, status: "abandoned", plan: b.plan, metadata: b.metadata, amount: 8900, currency: "USD", customer: { email: b.email, customer_code: "CUS_" + refN } };
      return out(200, { status: true, data: { authorization_url: `https://checkout.paystack.test/${ref}`, reference: ref } });
    }
    const v = req.url.match(/^\/transaction\/verify\/(.+)$/);
    if (req.method === "GET" && v) { const t = tx[decodeURIComponent(v[1])]; return t ? out(200, { status: true, data: t }) : out(404, { status: false, message: "Transaction reference not found" }); }
    const ml = req.url.match(/^\/subscription\/(.+)\/manage\/link$/);
    if (req.method === "GET" && ml) return out(200, { status: true, data: { link: `https://paystack.test/manage/${ml[1]}` } });
    out(404, { status: false, message: "Not found" });
  });
});
await new Promise((r) => fakePaystack.listen(0, r));

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "pay-"));
process.env.ADMIN_EMAILS = "boss@example.com";
process.env.PUBLIC_URL = "https://surveyspider.test";
process.env.PAYSTACK_SECRET_KEY = SECRET;
process.env.PAYSTACK_API_URL = `http://127.0.0.1:${fakePaystack.address().port}`;
process.env.PAYSTACK_PLAN_STANDARD = PLAN.standard;
process.env.PAYSTACK_PLAN_ADVANTAGE = PLAN.advantage;
process.env.PAYSTACK_PLAN_PREMIER = PLAN.premier;
process.env.BILLING = "test";
delete process.env.RESEND_API_KEY; delete process.env.ANTHROPIC_API_KEY;
const { server, _store } = await import("../server.mjs");
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

function browser(ch) {
  const jar = {}, token = ch.repeat(48);
  const call = async (method, url, body, extra = {}) => {
    const cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ");
    const r = await fetch(base + url, { method, redirect: "manual", headers: { "Content-Type": "application/json", "X-Client-Token": token, ...(cookie ? { Cookie: cookie } : {}), ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const c of r.headers.getSetCookie()) { const [kv] = c.split(";"); const i = kv.indexOf("="); if (/Max-Age=0/.test(c)) delete jar[kv.slice(0, i)]; else jar[kv.slice(0, i)] = kv.slice(i + 1); }
    return { status: r.status, location: r.headers.get("location"), json: r.status === 302 ? null : await r.json().catch(() => null) };
  };
  return { call, jar };
}
let pass = 0, failN = 0;
const check = (name, ok, info) => { ok ? pass++ : failN++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || info === undefined ? "" : "  " + JSON.stringify(info)}`); };
const hook = (ev, sig) => { const raw = JSON.stringify(ev); return fetch(base + "/paystack/webhook", { method: "POST", headers: { "Content-Type": "application/json", "x-paystack-signature": sig === undefined ? createHmac("sha512", SECRET).update(raw).digest("hex") : sig }, body: raw }); };

const Boss = browser("b"), Ama = browser("a"), Anon = browser("n");
await Boss.call("POST", "/api/auth/signup", { name: "Boss", email: "boss@example.com", password: "correct horse 1" });
await Ama.call("POST", "/api/auth/signup", { name: "Ama", email: "ama@example.com", password: "correct horse 2" });
const bossId = (await Boss.call("GET", "/api/me")).json.uid, amaId = (await Ama.call("GET", "/api/me")).json.uid;

// --- test mode: only ADMIN_EMAILS accounts go through checkout ---
check("in test mode an administrator's account is billed, other accounts aren't", (await Boss.call("GET", "/api/me")).json.billing.mode === "test" && (await Ama.call("GET", "/api/me")).json.billing.mode === "off");
check("in test mode other accounts still choose paid plans free", (await Ama.call("PUT", "/api/myplan", { plan: "standard" })).status === 200);
check("…and can't open checkout", (await Ama.call("POST", "/api/billing/checkout", { plan: "standard" })).status === 403);
check("a billed account can't switch to a paid plan without paying", (await Boss.call("PUT", "/api/myplan", { plan: "premier" })).status === 402);
check("checkout needs an account", (await Anon.call("POST", "/api/billing/checkout", { plan: "standard" })).status === 401);
check("checkout refuses plans that aren't sold online", (await Boss.call("POST", "/api/billing/checkout", { plan: "enterprise" })).status === 400 && (await Boss.call("POST", "/api/billing/checkout", { plan: "basic" })).status === 400);

// --- checkout ---
const co = await Boss.call("POST", "/api/billing/checkout", { plan: "advantage" }), init = calls.find((c) => c.url === "/transaction/initialize");
check("checkout returns Paystack's payment page", co.status === 200 && co.json.url === "https://checkout.paystack.test/ref_1", co);
check("checkout asks Paystack for the plan's subscription, returns to our site and names the account", init && init.body.plan === PLAN.advantage && init.body.email === "boss@example.com" && init.body.callback_url === "https://surveyspider.test/billing/return" && init.body.metadata.userId === bossId);
// Back from Paystack without paying: the plan doesn't change, whatever the address says.
let back = await fetch(base + "/billing/return?reference=ref_1", { redirect: "manual" });
check("returning without a successful payment changes nothing", back.status === 302 && back.headers.get("location") === "/#pricing" && (await Boss.call("GET", "/api/me")).json.chosen !== "advantage");
back = await fetch(base + "/billing/return?reference=nope%27%3B", { redirect: "manual" });
check("a made-up reference is refused", back.headers.get("location") === "/#pricing");
// Paid: the site checks with Paystack itself.
Object.assign(tx.ref_1, { status: "success", paid_at: "2026-12-22T10:00:00.000Z" });
back = await fetch(base + "/billing/return?trxref=ref_1&reference=ref_1", { redirect: "manual" });
let me = (await Boss.call("GET", "/api/me")).json;
check("after a confirmed payment the account is on the plan it paid for", back.headers.get("location") === "/#account" && me.chosen === "advantage" && me.billing.status === "active" && me.billing.plan === "advantage", me.billing);
check("the payment is recorded once, without card details", Object.keys(_store().payments).length === 1 && _store().payments.ref_1.amount === 8900 && !JSON.stringify(_store().payments).includes("authorization"));
await fetch(base + "/billing/return?reference=ref_1", { redirect: "manual" });
check("returning twice doesn't record the payment twice", Object.keys(_store().payments).length === 1);
check("a subscriber can't buy the same plan again", (await Boss.call("POST", "/api/billing/checkout", { plan: "advantage" })).status === 409);
check("a subscriber can't drop to Basic without cancelling", (await Boss.call("PUT", "/api/myplan", { plan: "basic" })).status === 409);

// --- webhook ---
check("an unsigned webhook is refused", (await hook({ event: "subscription.disable", data: { customer: { email: "boss@example.com" } } }, "bad")).status === 401 && (await Boss.call("GET", "/api/me")).json.billing.status === "active");
const sub = { event: "subscription.create", data: { subscription_code: "SUB_1", email_token: "tok", next_payment_date: "2027-12-22T10:00:00.000Z", plan: { plan_code: PLAN.advantage }, customer: { email: "boss@example.com", customer_code: "CUS_1" } } };
check("a signed webhook is accepted", (await hook(sub)).status === 200);
me = (await Boss.call("GET", "/api/me")).json;
check("the subscription and renewal date are recorded, so it can be managed", me.billing.canManage && me.billing.nextPaymentAt === Date.parse("2027-12-22T10:00:00.000Z"));
const ml = await Boss.call("POST", "/api/billing/manage", {});
check("a subscriber gets Paystack's page to update payment details or cancel", ml.status === 200 && ml.json.url === "https://paystack.test/manage/SUB_1");
check("someone without a subscription has nothing to manage", (await Ama.call("POST", "/api/billing/manage", {})).status === 404);
await hook({ event: "invoice.payment_failed", data: { customer: { customer_code: "CUS_1" } } });
check("a failed renewal is shown as a failed payment", (await Boss.call("GET", "/api/me")).json.billing.status === "past_due");
await hook({ event: "charge.success", data: { reference: "ref_renew", status: "success", amount: 27600, currency: "USD", plan: { plan_code: PLAN.advantage }, customer: { customer_code: "CUS_1", email: "boss@example.com" } } });
me = (await Boss.call("GET", "/api/me")).json;
check("a renewal payment makes the plan active again", me.billing.status === "active" && _store().payments.ref_renew && _store().payments.ref_renew.userId === bossId);
await hook({ event: "charge.success", data: { reference: "ref_other", status: "success", amount: 100, plan: { plan_code: "PLN_somebody_else" }, customer: { customer_code: "CUS_1" } } });
check("a charge for a plan that isn't ours is ignored", !_store().payments.ref_other);
await hook({ event: "subscription.not_renew", data: { subscription_code: "SUB_1", customer: { customer_code: "CUS_1" } } });
me = (await Boss.call("GET", "/api/me")).json;
check("after cancelling, the plan stays until the paid period ends", me.billing.status === "cancelling" && me.chosen === "advantage");
await hook({ event: "subscription.disable", data: { subscription_code: "SUB_1", customer: { customer_code: "CUS_1" } } });
me = (await Boss.call("GET", "/api/me")).json;
check("when the subscription ends, the account goes back to Basic", me.billing.status === "cancelled" && me.chosen === "basic");
check("Ama's account was never touched by Boss's payments", !_store().users[amaId].billing && _store().users[amaId].plan === "standard");

// --- the page ---
const src = (await (await fetch(base + "/")).text()) + (await (await fetch(base + (await (await fetch(base + "/")).text()).match(/\/app\.[0-9a-f]{16}\.js/)[0])).text());
check("billed accounts see Subscribe buttons that open checkout", src.includes('data-act="checkoutPlan"') && src.includes('"/api/billing/checkout"'));
check("My Account shows billing, with a way to update payment details or cancel", src.includes("function billingBlock()") && src.includes('data-act="manageBilling"'));

console.log(`\n${pass} passed, ${failN} failed`);
server.close(); fakePaystack.close(); process.exit(failN ? 1 : 0);
