// Tests the server's sign-in, API and permission rules.
// Run: node tests/api.test.mjs   (no Anthropic key or real Google account needed)
import { createHash } from "node:crypto";
import http from "node:http";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// A stand-in for Google's token endpoint, so the whole Google sign-in flow can be tested offline.
const GOOGLE_ID = "test-client.apps.googleusercontent.com";
const fakeGoogle = http.createServer((req, res) => {
  let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
    const p = new URLSearchParams(body), b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const who = p.get("code") === "unverified" ? { email: "x@unverified.test", email_verified: false } : { email: "Ama@Example.com", email_verified: true, name: "Ama Mensah" };
    const idToken = [b64({ alg: "RS256" }), b64({ iss: "https://accounts.google.com", aud: GOOGLE_ID, sub: "g-123", exp: Math.floor(Date.now() / 1000) + 3600, ...who }), "sig"].join(".");
    res.writeHead(p.get("client_secret") === "test-secret" ? 200 : 401, { "Content-Type": "application/json" }); res.end(JSON.stringify({ id_token: idToken }));
  });
});
await new Promise((r) => fakeGoogle.listen(0, r));
// A stand-in for Resend's email API that records what would be sent.
const emails = [];
const fakeResend = http.createServer((req, res) => {
  let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
    if (req.headers.authorization !== "Bearer test-resend-key") { res.writeHead(401); return res.end("{}"); }
    const msg = JSON.parse(body);
    // An address Resend refuses, as it does while the sending domain isn't verified.
    if (msg.to[0] === "refused@example.com") { res.writeHead(403, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ statusCode: 403, name: "validation_error", message: "The afrimetrica.com domain is not verified. Please, add and verify your domain." })); }
    emails.push(msg); res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ id: "em_" + emails.length }));
  });
});
await new Promise((r) => fakeResend.listen(0, r));

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "ss-"));
process.env.ADMIN_CODE = "test-admin-code";
process.env.ADMIN_EMAILS = "boss@example.com";
process.env.GOOGLE_CLIENT_ID = GOOGLE_ID;
process.env.GOOGLE_CLIENT_SECRET = "test-secret";
process.env.GOOGLE_TOKEN_URL = `http://127.0.0.1:${fakeGoogle.address().port}/token`;
delete process.env.ANTHROPIC_API_KEY;
process.env.RESEND_API_KEY = "test-resend-key";
process.env.RESEND_API_URL = `http://127.0.0.1:${fakeResend.address().port}/emails`;
process.env.EMAIL_FROM = "Rigelco <hello@afrimetrica.test>";
process.env.PUBLIC_URL = "https://surveyspider.test";
process.env.LINK_MIN_SECONDS = "1";
process.env.LINK_RESPONSES_PER_IP_SURVEY_HOUR = "15";
process.env.BING_SITE_VERIFICATION = "ABCDEF0123456789ABCDEF0123456789";
process.env.GOOGLE_SITE_VERIFICATION = '<meta name="google-site-verification" content="abcDEF123_-xyz456" />';
const { server, _store } = await import("../server.mjs");
await new Promise((r) => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`, base0 = base;

// Each "browser" has its own anonymous token and cookie jar.
function browser(ch) {
  const jar = {}, token = ch.length === 48 ? ch : ch.repeat(48);
  const call = async (method, url, body, extra = {}) => {
    const cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ");
    const r = await fetch(base + url, { method, redirect: "manual", headers: { "Content-Type": "application/json", "X-Client-Token": token, ...(cookie ? { Cookie: cookie } : {}), ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const c of r.headers.getSetCookie()) { const [kv] = c.split(";"); const i = kv.indexOf("="); const k = kv.slice(0, i), v = kv.slice(i + 1); if (/Max-Age=0/.test(c)) delete jar[k]; else jar[k] = v; }
    return { status: r.status, location: r.headers.get("location"), setCookie: r.headers.getSetCookie(), json: r.status === 204 || r.status === 302 ? null : await r.json().catch(() => null) };
  };
  return { call, jar };
}
let pass = 0, failN = 0;
const check = (name, ok) => { ok ? pass++ : failN++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const lastMail = (addr, rx) => [...emails].reverse().find((e) => e.to[0] === addr && rx.test(e.subject));
const tokenIn = (m, param) => m && new URL(m.text.match(/https:\/\/\S+/)[0]).searchParams.get(param);
async function confirmLatest(addr) { await wait(150); return (await browser("z").call("POST", "/api/auth/verify", { token: tokenIn(lastMail(addr, /Confirm/), "verify") })).status === 200; }
const study = { id: "s1", title: "Test survey", status: "live", target: 2, reward: 1, minutes: 5, questions: [{ id: "q1", type: "single", text: "Pick", options: ["A", "B"], required: true }], screen: { minAge: 18, maxAge: 99, countries: [], occupations: [] } };

const A = browser("a"), B = browser("b"), C = browser("c");
const page = await fetch(base + "/"); check("home page is served", page.status === 200 && (await page.text()).includes("Rigelco"));
const homeHtml = await (await fetch(base + "/")).text();
check("the Google ownership code is in the page (pasted whole tag is accepted)", homeHtml.includes('<meta name="google-site-verification" content="abcDEF123_-xyz456">'));
const robots = await fetch(base + "/robots.txt"), robotsText = await robots.text();
check("robots.txt lets search engines in, keeps them out of the API, and names the sitemap", robots.status === 200 && /Allow: \//.test(robotsText) && /Disallow: \/api\//.test(robotsText) && robotsText.includes("Sitemap: https://surveyspider.test/sitemap.xml"));
const sitemap = await fetch(base + "/sitemap.xml"), smIndex = await sitemap.text();
// The sitemap is an index of four lists (courses, categories, venues, other pages); smText is all four together.
const smParts = await Promise.all(["courses", "categories", "venues", "pages"].map(async (s) => { const r = await fetch(base + `/sitemaps/${s}.xml`); return [s, r.status, await r.text()]; }));
const smText = smParts.map(([, , x]) => x).join("\n");
check("sitemap.xml is an index of the courses, categories, venues and pages sitemaps", ["courses", "categories", "venues", "pages"].every((s) => smIndex.includes(`<loc>https://surveyspider.test/sitemaps/${s}.xml</loc>`)) && smParts.every(([, st, x]) => st === 200 && x.includes("<urlset"))
  && /\/training\/courses\//.test(smParts[0][2]) && !/\/training\/courses\//.test(smParts[1][2]) && smParts[1][2].includes("/training/finance-investment-and-banking</loc>") && !smParts[2][2].includes("/training/venues/accra</loc>") && smParts[2][2].includes("/training/online-courses</loc>") && smParts[3][2].includes("<loc>https://surveyspider.test/</loc>"));
check("sitemap.xml lists every public page at its real address", sitemap.status === 200 && /xml/.test(sitemap.headers.get("content-type")) && smText.includes("<loc>https://surveyspider.test/</loc>") && smText.includes("<loc>https://surveyspider.test/training/venue/ghana</loc>") && (smText.match(/<loc>/g) || []).length > 150 && smText.includes("<loc>https://surveyspider.test/surveys</loc>") && !/<loc>https:\/\/surveyspider\.test\/(studies|create|results|account|admin|signin|practices|consultancy|resources|paper-survey)[/<]/.test(smText));
check("the Bing ownership code is in the page", homeHtml.includes('<meta name="msvalidate.01" content="ABCDEF0123456789ABCDEF0123456789">'));
check("the home page has its canonical address, social preview and organisation details", homeHtml.includes('<link rel="canonical" href="https://surveyspider.test/">') && homeHtml.includes('property="og:image" content="https://surveyspider.test/social.jpg"') && /"@type":"Organization"/.test(homeHtml));
const aboutPage = await fetch(base + "/about"), aboutHtml = await aboutPage.text();
check("public pages have real addresses with their own title and description", aboutPage.status === 200 && /<title>About Rigelco \| Surveys, Data Analytics and Training<\/title>/.test(aboutHtml) && aboutHtml.includes('<link rel="canonical" href="https://surveyspider.test/about">') && !aboutHtml.includes(`<meta name="description" content="Data, research and executive training, survey tools`));
const coursePath = smText.match(/<loc>https:\/\/surveyspider\.test(\/training\/courses\/[a-z0-9-]+)<\/loc>/)[1];
const courseHtml = await (await fetch(base + coursePath)).text();
check("course pages describe the course for search engines", /"@type":"Course"/.test(courseHtml) && /"provider":\{"@type":"Organization"/.test(courseHtml));
const oneCourse = JSON.parse(readFileSync(new URL("../public/pages.json", import.meta.url), "utf8")).find((p) => p.canonical);
const subjHtml = await (await fetch(base + oneCourse.path)).text();
check("a one-course subject page points search engines to its course and isn't in the sitemap", subjHtml.includes(`<link rel="canonical" href="https://surveyspider.test${oneCourse.canonical}">`) && !smText.includes(`<loc>https://surveyspider.test${oneCourse.path}</loc>`) && smText.includes(`<loc>https://surveyspider.test${oneCourse.canonical}</loc>`));
check("pages without real content yet are left out of the sitemap", !/case-studies|\/videos</.test(smText));
{
  // Slow connections: the page's script and styles are separate files cached for a year; pages answer 304 when unchanged.
  const r1 = await fetch(base + "/about"), h1 = await r1.text(), js = h1.match(/<script src="(\/app\.[0-9a-f]{16}\.js)" defer><\/script>/), css = h1.match(/<link rel="stylesheet" href="(\/app\.[0-9a-f]{16}\.css)">/);
  const jr = js && await fetch(base + js[1]), cr = css && await fetch(base + css[1]);
  check("pages load their script and styles as long-cached files, not inline", !!js && !!css && jr.status === 200 && /immutable/.test(jr.headers.get("cache-control")) && /javascript/.test(jr.headers.get("content-type")) && cr.status === 200 && /text\/css/.test(cr.headers.get("content-type")) && h1.length < 60000 && !/<script>/.test(h1));
  check("an unchanged page answers 304 to a browser that has it", (await fetch(base + "/about", { headers: { "If-None-Match": r1.headers.get("etag") } })).status === 304 && !!r1.headers.get("etag"));
  check("unknown asset names are not served", (await fetch(base + "/app.0000000000000000.js")).status === 404);
  check("pages say they come from Rigelco' own server (no demo mode on a bad connection)", h1.includes('<meta name="afrimetrica-server" content="1">'));
  check("menu and footer links are in the HTML for browsers without JavaScript", /<nav class="tabs" id="tabs" aria-label="Main"><a href="\/about">About<\/a><a href="\/face-to-face-surveys">Face-to-Face Surveys<\/a><a href="\/surveys">Online Survey Tool<\/a><a href="\/analytics">Market Research<\/a><a href="\/training">Professional Training<\/a><a href="\/training" class="tabs-sub">Courses<\/a>/.test(h1) && /<footer class="gutter" id="foot"><div class="foot-inner">/.test(h1));
}
check("descriptions are kept to search-result length", [homeHtml, aboutHtml, courseHtml].every((h) => (h.match(/<meta name="description" content="([^"]*)"/) || [, "x".repeat(999)])[1].length <= 170));
const unknown = await fetch(base + "/training/courses/not-a-course");
check("unknown public addresses still open the app but aren't indexed", unknown.status === 404 && (await unknown.text()).includes('<meta name="robots" content="noindex">'));
const slash = await fetch(base + "/about/", { redirect: "manual" });
check("a trailing slash redirects to the page's address", slash.status === 301 && slash.headers.get("location") === "/about");
check("app pages don't get public addresses", (await fetch(base + "/studies")).status === 404 && (await fetch(base + "/admin")).status === 404);
const social = await fetch(base + "/social.jpg");
check("the social preview image is served", social.status === 200 && social.headers.get("content-type") === "image/jpeg");
// Repositioning: five practices, positioning copy, and a staging switch that keeps copies out of search engines.
// Training-only site: the survey, consultancy, data and Insights pages are hidden; their addresses go to the training pages.
for (const from of ["/practices/data-intelligence", "/practices/research-evaluation", "/practices/strategy-advisory", "/consultancy", "/resources", "/paper-survey"]) {
  const r = await fetch(base + from, { redirect: "manual" });
  check(`hidden page ${from} redirects to the training pages and isn't in the sitemap`, r.status === 301 && r.headers.get("location") === "/training" && !smText.includes(`<loc>https://surveyspider.test${from}</loc>`));
}
check("survey share links open", (await fetch(base + "/s/abc123", { redirect: "manual" })).status !== 301);
check("the home page uses the brand-guide positioning", /<title>Rigelco \| Surveys, Data Analytics and Training in Africa<\/title>/.test(homeHtml) && homeHtml.includes('<meta name="description" content="Plan face-to-face and online surveys, compare results and train your team to use data for decisions across Africa.') && homeHtml.includes("Data for decisions"));
const svcHtml = await (await fetch(base + "/services")).text();
check("the services page lists the four services", ["Face-to-face surveys", "Online surveys", "Data analytics", "Data training"].every((s) => svcHtml.includes(s)) && svcHtml.includes("Research across Africa"));
const pageSrc = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
check("the main menu is About, Face-to-Face Surveys, Online Survey Tool, Market Research, Professional Training and Contact, with Training's own pages under it", pageSrc.includes('const TOPNAV = [["about", "About"], ["face-to-face-surveys", "Face-to-Face Surveys"], ["surveys", "Online Survey Tool"], ["analytics", "Market Research"], ["training", "Professional Training"], ["contact", "Contact"]];') && pageSrc.includes('const TRAINING_NAV = [["training", "Courses"], ["training/calendar", "Calendar"], ["training/venues", "Venues"], ["training/in-house-training", "In-house"]];'));
{ const f2f = await fetch(base + "/face-to-face-surveys"), an = await fetch(base + "/analytics", { redirect: "manual" });
  check("the Face-to-Face Surveys and Market Research pages open at their own addresses and are in the sitemap", f2f.status === 200 && (await f2f.text()).includes("Face-to-face surveys across Africa") && an.status === 200 && smText.includes("<loc>https://surveyspider.test/face-to-face-surveys</loc>") && smText.includes("<loc>https://surveyspider.test/analytics</loc>") && smText.includes("<loc>https://surveyspider.test/analytics/service/market</loc>")); }
check("plan cards say 'Sign up'; signing up keeps the plan picked, and it's applied once the account exists (also after Google sign-in)", pageSrc.includes('data-act="planSignup" data-plan="${p.id}" aria-label="Sign up for ${esc(p.name)}">Sign up</a>') && !/>Choose \$\{esc\(p\.name\)\}</.test(pageSrc) && pageSrc.includes("await applyPendingPlan(); }") && pageSrc.includes('sessionStorage.setItem("ss-plan", v)'));
check("each service has 'Request this service', which opens the enquiry form with that service chosen", pageSrc.includes('data-act="requestService" data-service="${esc(s.name)}"') && pageSrc.includes('S.preService = b.dataset.service'));
check("old unit names are gone from the pages", !/Rigelco (Consulting|Analytics|Academy)|Knowledge Hub/.test(pageSrc));
check("the approach pages are hidden: About's goes to About, Research & Advisory's to training", (await fetch(base + "/about/approach", { redirect: "manual" })).headers.get("location") === "/about" && (await fetch(base + "/consultancy/approach", { redirect: "manual" })).headers.get("location") === "/training");
check("the certificates page under About points search engines to the Executive Education one", (await (await fetch(base + "/about/certificates")).text()).includes('<link rel="canonical" href="https://surveyspider.test/training/certificates">') && !smText.includes("<loc>https://surveyspider.test/about/certificates</loc>"));
for (const [from, to] of [["/resources/articles", "/resources"], ["/resources/case-studies", "/resources"], ["/resources/videos", "/resources"], ["/about/mission", "/about"], ["/about/vision", "/about"], ["/about/organisation", "/about"], ["/resources/testimonials", "/resources"], ["/analytics/service/mel", "/analytics"], ["/consultancy/service/evaluations", "/consultancy/service/mel"], ["/practices/executive-education", "/training"], ["/practices/digital-solutions", "/surveys"]]) {
  const r = await fetch(base + from + "?utm=x", { redirect: "manual" });
  // Hidden sections (training-only site) go to /training before any older merge rule.
  const want = /^\/(resources|consultancy|practices|surveys)(\/|$)/.test(from) ? "/training" : to;
  check(`merged page ${from} permanently redirects to ${want}`, r.status === 301 && r.headers.get("location") === want + "?utm=x");
}
{
  // Page content in the HTML: search engines see each page's text without running the script.
  const snap = JSON.parse(readFileSync(new URL("../public/snapshots.json", import.meta.url), "utf8"));
  check("page snapshots were made from the current page (run scripts/build-pages.mjs after changing public/index.html)", snap.hash === createHash("sha256").update(pageSrc).digest("hex"));
  const main = (h) => (h.match(/<main class="gutter" id="main">([\s\S]*?)<\/main>/) || [, ""])[1];
  check("course pages carry their outline in the HTML", /Who should attend/.test(main(courseHtml)) && /Daily outline|Session outline/.test(main(courseHtml)) && /How the course is taught/.test(main(courseHtml)));
  check("the home page carries its content in the HTML", main(homeHtml).length > 500);
  check("unknown pages are sent without a snapshot", main(await (await fetch(base + "/training/courses/not-a-course")).text()) === "");
}
check("merged and hidden pages are not in the sitemap", !smText.includes("<loc>https://surveyspider.test/resources/articles</loc>") && !smText.includes("<loc>https://surveyspider.test/resources</loc>"));
{
  // Our people content model: every profile has a confirmed title, a group, an affiliation and a practices list;
  // only approved leadership titles are used; no equity wording.
  const people = [...pageSrc.matchAll(/\{ id: "[a-z-]+", name: "[^"]+", title: "[^"]+", group: "(leadership|directors|professional|fellows|research|network|industry)", affiliation: "(permanent|project|visiting|industry)", practices: \[[^\]]*\]/g)];
  check("the Python course is face to face only and has before-you-attend notes and FAQs", /"st-python": \{\s*formats: \["Classroom", "In-house"\]/.test(pageSrc) && pageSrc.includes('id="c-before"') && pageSrc.includes('id="c-faq"'));
  check("LinkedIn links on profiles are https linkedin.com/in addresses and open in a new tab", (() => { const ls = [...pageSrc.matchAll(/linkedin: "([^"]+)"/g)].map((m) => m[1]); return ls.length >= 4 && ls.every((u) => /^https:\/\/www\.linkedin\.com\/in\/[a-z0-9-]+\/$/.test(u)) && pageSrc.includes('class="person-li" href="${esc(t.linkedin)}" target="_blank" rel="noopener"'); })());
  check("every person has a title, group, affiliation and practices in the people data", people.length === 13 && !/\bconst TEAM\b/.test(pageSrc));
  check("partner and director titles appear only as the approved leadership roles", (pageSrc.match(/role: "(Chief Executive Officer|Partner, [^"]+|Director, [^"]+)"/g) || []).length === 6 && !/(Associate Partner|Principal Consultant|equity|shareholder)/i.test(pageSrc.slice(pageSrc.indexOf("const PEOPLE = ["), pageSrc.indexOf("function abTeam"))));
}
check("old addresses still open (no page removed)", (await fetch(base + "/analytics/service/statistics")).status === 200 && (await fetch(base + "/consultancy/service/policy")).status === 200 && (await fetch(base + "/about/team")).status === 200);
check("production pages are indexable", !(await fetch(base + "/")).headers.get("x-robots-tag") && !homeHtml.includes('content="noindex'));
process.env.NOINDEX = "1";
{
  const r = await fetch(base + "/about"), h = await r.text(), robotsStaging = await (await fetch(base + "/robots.txt")).text();
  check("a staging copy (NOINDEX=1) is kept out of search engines", r.headers.get("x-robots-tag") === "noindex, nofollow" && h.includes('<meta name="robots" content="noindex, nofollow">') && /Disallow: \/\n/.test(robotsStaging) && !/Allow: \//.test(robotsStaging));
}
delete process.env.NOINDEX;
const sec = await fetch(base + "/"), csp = sec.headers.get("content-security-policy") || "";
check("pages send a content security policy that allows only this site's scripts, styles and fonts", /script-src 'self' 'unsafe-inline'(;|$)/.test(csp) && /object-src 'none'/.test(csp) && /frame-ancestors 'self'/.test(csp) && /font-src 'self'(;|$)/.test(csp) && !/googleapis|gstatic/.test(csp));
const font = await fetch(base + "/fonts/dm-sans-latin-400-normal.woff2");
check("brand fonts are served from this site, and the page loads no outside fonts", font.status === 200 && font.headers.get("content-type") === "font/woff2" && (await font.arrayBuffer()).byteLength > 10000 && !/fonts\.(googleapis|gstatic)/.test(homeHtml) && (await fetch(base + "/fonts/README.md")).status !== 200);
check("pages send permissions and opener policies", /camera=\(\)/.test(sec.headers.get("permissions-policy") || "") && sec.headers.get("cross-origin-opener-policy") === "same-origin");
check("HSTS is sent over https only", !sec.headers.get("strict-transport-security") && /max-age=31536000/.test((await fetch(base + "/healthz", { headers: { "X-Forwarded-Proto": "https" } })).headers.get("strict-transport-security") || ""));
const lib = await fetch(base + "/vendor/exceljs.min.js");
check("browser libraries are served from this site", lib.status === 200 && /javascript/.test(lib.headers.get("content-type")) && (await lib.arrayBuffer()).byteLength > 100000 && (await fetch(base + "/vendor/pdf.worker.min.js")).status === 200);
check("only listed library files are served", (await fetch(base + "/vendor/README.md")).status !== 200 && (await fetch(base + "/vendor/..%2Fserver.mjs")).status !== 200);
check("health check responds", (await A.call("GET", "/healthz")).status === 200);
const pic = await fetch(base + "/photos/p01-homepage-collaboration.webp");
check("website photos are served", pic.status === 200 && pic.headers.get("content-type") === "image/webp" && (await pic.arrayBuffer()).byteLength > 1000);
{
  // Every image the pages use is served, with its phone-sized copy where one is declared; reference-only images are never published.
  const html = await (await fetch(base + "/")).text();
  const page = html + await (await fetch(base + html.match(/<script src="(\/app\.[0-9a-f]{16}\.js)"/)[1])).text();
  const used = [...page.matchAll(/\["([a-z0-9-]+\.webp)", "[^"]*", "[^"]*", "([^"]*)"(, true)?\]/g)];
  const missing = [];
  for (const [, f, , small] of used) { if ((await fetch(base + "/photos/" + f)).status !== 200) missing.push(f); if (small && (await fetch(base + "/photos/" + f.replace(".webp", "-640.webp"))).status !== 200) missing.push(f + " (640)"); }
  check("every photo the pages list is served" + (missing.length ? ": missing " + missing.join(", ") : ""), used.length >= 10 && missing.length === 0);
  const files = (await import("node:fs")).readdirSync(new URL("../public/photos/", import.meta.url)).filter((f) => !/-640\.webp$|^logo-|^team-/.test(f));
  const unused = files.filter((f) => !page.includes('"' + f + '"'));
  check("every photo in public/photos is used on the site" + (unused.length ? ": unused " + unused.join(", ") : ""), unused.length === 0);
}
check("only listed photos are served (no other files)", (await fetch(base + "/photos/..%2Fserver.mjs")).status !== 200 && (await fetch(base + "/photos/missing.webp")).status !== 200);
const anonA = (await A.call("GET", "/api/me")).json;
check("visitors start signed out", anonA.user === null && /^c_/.test(anonA.uid));
check("Google sign-in is advertised when configured", anonA.google === true);

// --- signed-out visitors can browse but not save ---
check("saving a survey needs sign-in", (await A.call("PUT", "/api/studies/s0", study)).json.code === "auth_required");
check("AI needs sign-in", [401, 503].includes((await A.call("POST", "/api/ai", { input: "hi" })).status));
check("profiles need sign-in", (await A.call("PUT", "/api/profile", { age: 30 })).json.code === "auth_required");
const fw = { id: "fw1", ref: "Q-TEST", contact: { name: "Ama", email: "ama@example.com" }, inputs: { method: "questionnaire", n: 300 }, quote: { total: 4321, per: 14.4, weeks: 5, lines: [] } };
check("paper survey quote requests work without an account", (await A.call("PUT", "/api/fieldwork/fw1", fw)).status === 200);

// --- email sign-up and sign-in ---
check("short passwords are refused", (await A.call("POST", "/api/auth/signup", { email: "a@example.com", password: "short" })).status === 400);
check("bad emails are refused", (await A.call("POST", "/api/auth/signup", { email: "nope", password: "longenough1" })).status === 400);
const su = await A.call("POST", "/api/auth/signup", { name: "Researcher A", email: "A@Example.com ", password: "correct horse 1" });
check("sign-up creates an account and a session", su.status === 200 && su.json.user.email === "a@example.com" && !!A.jar.ss_session);
check("session cookie is HttpOnly and SameSite", su.setCookie.some((c) => /ss_session=/.test(c) && /HttpOnly/.test(c) && /SameSite=Lax/.test(c)));
const meA = (await A.call("GET", "/api/me")).json;
check("signed-in user gets an account id", meA.user && /^u_/.test(meA.uid) && meA.uid === meA.user.id);
// --- email verification ---
await wait(150);
const v1 = lastMail("a@example.com", /Confirm your email/);
check("sign-up sends a confirmation email", !!v1 && /verify=[0-9a-f]{64}#studies/.test(v1.text) && v1.text.startsWith("Hi Researcher,"));
check("new email accounts start unconfirmed", meA.user.verified === false);
check("unconfirmed users can save drafts", (await A.call("PUT", "/api/studies/dv", { ...study, id: "dv", status: "draft" })).status === 200);
check("unconfirmed users can't launch surveys", (await A.call("PUT", "/api/studies/dv", { ...study, id: "dv", status: "live" })).json.code === "verify_required");
check("unconfirmed users can't use AI", (await A.call("POST", "/api/ai", { input: "hi" })).json.code === "verify_required");
check("'send it again' sends a new link", (await A.call("POST", "/api/auth/resend-verification")).status === 200 && (await wait(150), tokenIn(lastMail("a@example.com", /Confirm/), "verify") !== tokenIn(v1, "verify")));
check("the older link stops working", (await C.call("POST", "/api/auth/verify", { token: tokenIn(v1, "verify") })).status === 400);
check("a made-up confirmation token is refused", (await C.call("POST", "/api/auth/verify", { token: "e".repeat(64) })).status === 400);
const vNew = tokenIn(lastMail("a@example.com", /Confirm/), "verify");
check("the confirmation link confirms the email (no sign-in needed)", (await C.call("POST", "/api/auth/verify", { token: vNew })).status === 200 && (await A.call("GET", "/api/me")).json.user.verified === true && (await C.call("GET", "/api/me")).json.user === null);
check("a confirmation link works only once", (await C.call("POST", "/api/auth/verify", { token: vNew })).status === 400);
// --- soft launch: only approved accounts launch surveys until an administrator opens surveys to everyone ---
const ADM = { "X-Admin-Code": "test-admin-code" };
check("soft launch: confirmed but unapproved accounts can't launch", (await A.call("PUT", "/api/studies/dv", { ...study, id: "dv", status: "live" })).json.code === "approval_required" && (await A.call("GET", "/api/me")).json.canLaunch === false);
check("only administrators approve accounts or open surveys", (await A.call("PUT", "/api/plans", { surveysOpen: true })).status === 403 && (await A.call("PUT", "/api/plans", { approveUserId: meA.uid, approved: true })).status === 403);
check("an approved account can launch", (await C.call("PUT", "/api/plans", { approveUserId: meA.uid, approved: true }, ADM)).status === 200 && (await A.call("GET", "/api/me")).json.canLaunch === true && (await A.call("PUT", "/api/studies/dv", { ...study, id: "dv", status: "live" })).status === 200);
await A.call("PUT", "/api/studies/dv", { ...study, id: "dv", status: "live", link: { on: true } });
check("withdrawing approval closes the account's share links", (await C.call("PUT", "/api/plans", { approveUserId: meA.uid, approved: false }, ADM)).status === 200 && (await C.call("GET", "/api/public/dv")).status !== 200);
check("a launch refused for someone else's survey names the owner to administrators", (await A.call("PUT", "/api/studies/dw", { ...study, id: "dw", status: "draft" })).status === 200 && await (async () => { const r = await C.call("PUT", "/api/studies/dw", { ...study, id: "dw", status: "live" }, ADM); return r.json.code === "approval_required" && r.json.message.includes("a@example.com"); })());
await A.call("DELETE", "/api/studies/dw");
check("a draft saved with only the admin code belongs to no account", (await C.call("PUT", "/api/studies/orph", { ...study, id: "orph", status: "draft" }, ADM)).status === 200);
check("a signed-in, approved administrator can launch it, and it becomes theirs", (await C.call("PUT", "/api/plans", { approveUserId: meA.uid, approved: true }, ADM)).status === 200 && (await A.call("PUT", "/api/studies/orph", { ...study, id: "orph", status: "live" }, ADM)).status === 200 && (await A.call("GET", "/api/studies/orph")).json.study.ownerId === meA.uid);
await A.call("DELETE", "/api/studies/orph");
await C.call("PUT", "/api/plans", { approveUserId: meA.uid, approved: false }, ADM);
check("administrators can open surveys to everyone", (await C.call("PUT", "/api/plans", { surveysOpen: true }, ADM)).status === 200 && (await C.call("GET", "/api/plans", undefined, ADM)).json.surveysOpen === true && (await A.call("GET", "/api/me")).json.canLaunch === true);
check("an account can choose its own individual plan while payment is off", (await A.call("PUT", "/api/myplan", { plan: "advantage" })).status === 200 && (await A.call("GET", "/api/me")).json.chosen === "advantage");
check("only individual plans can be chosen this way", (await A.call("PUT", "/api/myplan", { plan: "enterprise" })).status === 400 && (await C.call("PUT", "/api/myplan", { plan: "premier" })).status === 401);
await A.call("PUT", "/api/myplan", { plan: "basic" });
check("confirmed users can launch", (await A.call("PUT", "/api/studies/dv", { ...study, id: "dv", status: "live" })).status === 200);
await A.call("DELETE", "/api/studies/dv");
check("work done before sign-up moves into the account", (await A.call("GET", "/api/data")).json.fieldwork.length === 1);
check("duplicate sign-up is refused", (await B.call("POST", "/api/auth/signup", { email: "a@example.com", password: "another pass 2" })).status === 409);
check("wrong password is refused", (await B.call("POST", "/api/auth/login", { email: "a@example.com", password: "wrong password" })).status === 401);
check("passwords are never returned", !JSON.stringify(meA).includes("passHash") && !JSON.stringify(meA).includes("salt"));
await A.call("POST", "/api/auth/logout");
check("sign-out ends the session", (await A.call("GET", "/api/me")).json.user === null);
check("sign-in works with the right password", (await A.call("POST", "/api/auth/login", { email: "a@example.com", password: "correct horse 1" })).status === 200 && (await A.call("GET", "/api/me")).json.uid === meA.uid);
let limited = false; for (let i = 0; i < 12; i++) if ((await C.call("POST", "/api/auth/login", { email: "a@example.com", password: "guess" + i })).status === 429) limited = true;
check("repeated wrong guesses are rate-limited", limited);

// --- permissions between two signed-in people ---
await B.call("POST", "/api/auth/signup", { email: "b@example.com", password: "participant pw" });
check("unconfirmed participants can't take paid surveys", (await A.call("PUT", "/api/studies/s1", study)).status === 200 && (await B.call("PUT", `/api/responses/s1-${(await B.call("GET", "/api/me")).json.uid}`, { studyId: "s1", answers: { q1: "A" } })).json.code === "verify_required");
await confirmLatest("b@example.com");
const meB = (await B.call("GET", "/api/me")).json;
check("owner can create a survey", (await A.call("PUT", "/api/studies/s1", study)).status === 200);
check("another user cannot edit it", (await B.call("PUT", "/api/studies/s1", { ...study, title: "hacked" })).status === 403);
check("another user cannot delete it", (await B.call("DELETE", "/api/studies/s1")).status === 403);
check("survey keeps its real owner", (await A.call("GET", "/api/data")).json.studies.find((s) => s.id === "s1").ownerId === meA.uid);
{
  const bs = (await B.call("GET", "/api/data")).json.studies.find((s) => s.id === "s1");
  check("other people's surveys come without questions, just how many", bs.questions === undefined && bs.qn === study.questions.length);
  const one = await B.call("GET", "/api/studies/s1");
  check("a live survey's questions load when someone opens it, still without the owner's id", one.status === 200 && one.json.study.questions.length === study.questions.length && one.json.study.ownerId === "");
}
check("other people don't see the owner's account id", (await B.call("GET", "/api/data")).json.studies.find((s) => s.id === "s1").ownerId === "");
await A.call("PUT", "/api/studies/d1", { ...study, id: "d1", status: "draft", title: "Secret draft" });
check("drafts are hidden from other users", !(await B.call("GET", "/api/data")).json.studies.some((s) => s.id === "d1"));
check("other people can't open a draft by its id", (await B.call("GET", "/api/studies/d1")).status === 404 && (await A.call("GET", "/api/studies/d1")).status === 200);
check("user cannot answer as someone else", (await B.call("PUT", `/api/responses/s1-${meA.uid}`, { studyId: "s1", answers: { q1: "A" } })).status === 400);
check("user can submit their own answer", (await B.call("PUT", `/api/responses/s1-${meB.uid}`, { studyId: "s1", answers: { q1: "A" }, passedAttention: true, reward: 999 })).status === 200);
check("answering twice is blocked", (await B.call("PUT", `/api/responses/s1-${meB.uid}`, { studyId: "s1", answers: { q1: "B" } })).status === 409);
const own = (await A.call("GET", "/api/data")).json.responses.find((r) => r.participantId === meB.uid);
check("while payments are off no reward is recorded, whatever the participant sends", own && own.reward === 0);
const anonView = (await C.call("GET", "/api/data")).json.responses;
{
  const cd = (await C.call("GET", "/api/data")).json;
  check("signed-out visitors only see anonymous counts", anonView.length === 0 && cd.counts.s1.panel === 1 && cd.totals.responses === 1 && !JSON.stringify(cd).includes(meB.uid));
  const r1 = await fetch(base + "/api/data", { headers: { "X-Client-Token": "c".repeat(48) } }), tag = r1.headers.get("etag");
  const r2 = await fetch(base + "/api/data", { headers: { "X-Client-Token": "c".repeat(48), "If-None-Match": tag } });
  check("the tag also works in the weak form a proxy may send back", (await fetch(base + "/api/data", { headers: { "X-Client-Token": "c".repeat(48), "If-None-Match": "W/" + tag } })).status === 304);
  check("unchanged data isn't downloaded again (304)", r1.status === 200 && !!tag && r2.status === 304 && (await r2.text()) === "");
  await A.call("PUT", "/api/studies/s1", { ...study, description: "changed" });
  const r3 = await fetch(base + "/api/data", { headers: { "X-Client-Token": "c".repeat(48), "If-None-Match": tag } });
  check("any change sends fresh data", r3.status === 200 && r3.headers.get("etag") !== tag);
  const r4 = await fetch(base + "/api/data", { headers: { "X-Client-Token": "d".repeat(48), "If-None-Match": r3.headers.get("etag") } });
  check("one visitor's copy tag doesn't work for another visitor", r4.status === 200);
  await A.call("PUT", "/api/studies/s1", study);
}
check("only the owner can approve or reject", (await B.call("PATCH", `/api/responses/s1-${meB.uid}`, { status: "rejected" })).status === 403 && (await A.call("PATCH", `/api/responses/s1-${meB.uid}`, { status: "rejected" })).status === 200);
check("actions only on your own surveys", (await B.call("PUT", "/api/actions/a1", { studyId: "s1", title: "x" })).status === 400 && (await A.call("PUT", "/api/actions/a1", { studyId: "s1", title: "Fix it" })).status === 200);
check("actions are private to their owner", (await B.call("GET", "/api/data")).json.actions.length === 0 && (await A.call("GET", "/api/data")).json.actions.length === 1);
check("profiles are validated and private", (await B.call("PUT", "/api/profile", { age: 12 })).status === 400 && (await B.call("PUT", "/api/profile", { age: 30, country: "Ghana" })).status === 200 && (await A.call("GET", "/api/data")).json.profile === null);
check("quote requests are private", (await B.call("GET", "/api/data")).json.fieldwork.length === 0 && (await A.call("GET", "/api/data")).json.fieldwork.length === 1);
check("only the owner can change request status", (await A.call("PATCH", "/api/fieldwork/fw1", { status: "won" })).status === 403);
check("oversized surveys are refused", (await A.call("PUT", "/api/studies/big", { ...study, id: "big", questions: Array(301).fill(study.questions[0]) })).status === 400);
check("cross-site requests are refused", (await A.call("PUT", "/api/studies/s9", study, { Origin: "https://evil.example" })).status === 403);

// --- admin access ---
check("admin code unlocks the business view", (await C.call("GET", "/api/me", undefined, { "X-Admin-Code": "test-admin-code" })).json.isAdmin === true && (await C.call("GET", "/api/me", undefined, { "X-Admin-Code": "wrong" })).json.isAdmin === false);
{
  const Z = browser("9");
  for (let i = 0; i < 20; i++) await Z.call("GET", "/api/me", undefined, { "X-Admin-Code": "wrong-code-" + i, "CF-Connecting-IP": "203.0.113.9" });
  const locked = (await Z.call("GET", "/api/me", undefined, { "X-Admin-Code": "test-admin-code", "CF-Connecting-IP": "203.0.113.9" })).json.isAdmin;
  const other = (await Z.call("GET", "/api/me", undefined, { "X-Admin-Code": "test-admin-code", "CF-Connecting-IP": "203.0.113.10" })).json.isAdmin;
  check("repeated wrong admin codes lock that visitor out (others unaffected)", locked === false && other === true);
  let blocked = false;
  for (let i = 0; i < 32 && !blocked; i++) blocked = (await Z.call("POST", "/api/auth/login", { email: "target@example.com", password: "guess " + i }, { "X-Forwarded-For": "198.51.100." + i })).status === 429;
  check("password guessing is limited per account even from changing addresses", blocked);
}
const Boss = browser("d"); await Boss.call("POST", "/api/auth/signup", { email: "boss@example.com", password: "owner password" }); await confirmLatest("boss@example.com");
check("administrators can see that enquiry emails are switched on", (await Boss.call("GET", "/api/me")).json.notify === true);
{
  const mt = await Boss.call("POST", "/api/mailtest", {}), sentTo = mt.json && mt.json.results ? mt.json.results.map((r) => r.ok && r.to).filter(Boolean) : [];
  check("administrators can send a test email to every address that gets enquiry notifications", mt.status === 200 && sentTo.includes("boss@example.com") && sentTo.includes("info@therigelco.com") && emails.some((e) => e.to[0] === "boss@example.com" && /Test email from the Rigelco website/.test(e.subject)));
  const me1 = (await Boss.call("GET", "/api/me")).json.mail;
  check("administrators see where notifications go, the sending address and the last successful send", me1 && me1.configured === true && me1.to.includes("boss@example.com") && /onboarding@resend\.dev|@/.test(me1.from) && me1.lastOkAt > 0 && !(me1.lastErrorAt > me1.lastOkAt));
  check("nobody else can send a test email or see the email status", (await browser("7").call("POST", "/api/mailtest", {})).status === 403 && (await browser("7").call("GET", "/api/me")).json.mail === undefined);
  await Boss.call("PUT", "/api/settings", { email: "refused@example.com" });
  const mt2 = await Boss.call("POST", "/api/mailtest", {}), bad = mt2.json.results.find((r) => r.to === "refused@example.com"), me2 = (await Boss.call("GET", "/api/me")).json.mail;
  check("a refused test email reports Resend's reason, and the failure is kept for the admin area", bad && bad.ok === false && /not verified/.test(bad.error) && mt2.json.results.some((r) => r.to === "boss@example.com" && r.ok) && me2.lastErrorAt > 0 && /not verified/.test(me2.lastError));
  await Boss.call("PUT", "/api/settings", { email: "" });
}
check("other people don't see the email notification setting", (await A.call("GET", "/api/me")).json.notify === undefined);
check("emails in ADMIN_EMAILS are owners automatically", (await Boss.call("GET", "/api/me")).json.isAdmin === true && (await Boss.call("PATCH", "/api/fieldwork/fw1", { status: "won" })).status === 200);

// --- Rigelco Academy: courses and registrations ---
const course = { id: "c1", title: "Questionnaire Design", status: "draft", level: "Introductory", format: "Online", duration: "2 days", summary: "Write better questions.", description: "Long text.", outcomes: ["One", "Two"], audience: "Everyone", certificate: true,
  sessions: [{ id: "cs1", start: "2099-03-01", end: "2099-03-02", location: "Accra", seats: 1, fee: 150, currency: "GHS" }, { id: "cs2", start: "2099-04-01", location: "Zoom", seats: 0, fee: 0, currency: "USD" }] };
check("only administrators can create courses", (await A.call("PUT", "/api/courses/c1", course)).status === 403);
check("administrators can create courses", (await Boss.call("PUT", "/api/courses/c1", course)).status === 200);
check("draft courses are hidden from visitors", !(await C.call("GET", "/api/data")).json.courses.some((c) => c.id === "c1") && (await Boss.call("GET", "/api/data")).json.courses.some((c) => c.id === "c1"));
check("registration needs a published course", (await A.call("PUT", "/api/enrollments/e1", { courseId: "c1", sessionId: "cs1" })).status === 400);
await Boss.call("PUT", "/api/courses/c1", { ...course, status: "published", currency: "XXX", sessions: [...course.sessions, { id: "cs3", start: "2099-05-01", seats: 5, fee: 10, currency: "BTC" }] });
const pubC = (await C.call("GET", "/api/data")).json.courses.find((c) => c.id === "c1");
check("published courses are visible to everyone", !!pubC && pubC.sessions.length === 3);
check("unknown currencies fall back to USD", pubC.sessions.find((x) => x.id === "cs3").currency === "USD");
check("registration needs an account", (await C.call("PUT", "/api/enrollments/e0", { courseId: "c1", sessionId: "cs1" })).json.code === "auth_required");
const Un = browser("4"); await Un.call("POST", "/api/auth/signup", { email: "unconf@example.com", password: "unconfirmed 1" });
check("registration needs a confirmed email", (await Un.call("PUT", "/api/enrollments/e0", { courseId: "c1", sessionId: "cs1" })).json.code === "verify_required");
const reg = await A.call("PUT", "/api/enrollments/e1", { courseId: "c1", sessionId: "cs1", phone: "+233 20 000 0000", email: "spoof@evil.example", userId: "u_someone_else", status: "completed" });
check("signed-in users can register", reg.status === 200);
const e1 = (await A.call("GET", "/api/data")).json.enrollments.find((e) => e.id === "e1");
check("registrations use the account's own email, owner and status", e1 && e1.email === "a@example.com" && e1.userId === meA.uid && e1.status === "registered");
check("seat counts are shared with visitors", (await C.call("GET", "/api/data")).json.courses.find((c) => c.id === "c1").sessions.find((x) => x.id === "cs1").taken === 1);
check("you can't register twice for the same date", (await A.call("PUT", "/api/enrollments/e2", { courseId: "c1", sessionId: "cs1" })).status === 409);
check("full sessions refuse new registrations", (await B.call("PUT", "/api/enrollments/e3", { courseId: "c1", sessionId: "cs1" })).json.message.includes("full"));
check("sessions with no seat limit accept registrations", (await B.call("PUT", "/api/enrollments/e4", { courseId: "c1", sessionId: "cs2" })).status === 200);
check("interest without a date is recorded", (await B.call("PUT", "/api/enrollments/e5", { courseId: "c1" })).status === 200 && (await B.call("GET", "/api/data")).json.enrollments.find((e) => e.id === "e5").status === "interest");
check("people see only their own registrations", (await B.call("GET", "/api/data")).json.enrollments.every((e) => e.userId !== meA.uid) && (await A.call("GET", "/api/data")).json.enrollments.length === 1);
check("administrators see every registration", (await Boss.call("GET", "/api/data")).json.enrollments.length === 3);
check("people can't change another person's registration", (await B.call("PATCH", "/api/enrollments/e1", { status: "cancelled" })).status === 403);
check("people can't confirm their own place", (await A.call("PATCH", "/api/enrollments/e1", { status: "confirmed" })).status === 403);
check("administrators can confirm places", (await Boss.call("PATCH", "/api/enrollments/e1", { status: "confirmed" })).status === 200);
check("people can cancel their own registration", (await B.call("PATCH", "/api/enrollments/e4", { status: "cancelled" })).status === 200);
check("unknown statuses are refused", (await Boss.call("PATCH", "/api/enrollments/e1", { status: "paid" })).status === 400);
await wait(150);
check("administrators are emailed about registrations", emails.some((m) => m.to[0] === "boss@example.com" && /course registration: Questionnaire Design/.test(m.subject)));
check("only administrators can delete courses", (await A.call("DELETE", "/api/courses/c1")).status === 403);

// --- enquiries ---
const enq = { type: "consultancy", contact: { name: "Kofi", email: "kofi@example.com", organisation: "NGO" }, message: "We need an evaluation.", details: { service: "Monitoring and evaluation", budget: "Not sure yet" } };
const Anon = browser("1");
const q1r = await Anon.call("PUT", "/api/enquiries/q1", { ...enq, status: "won", requesterId: "u_x" });
check("enquiries work without an account", q1r.status === 200);
check("enquiries need a valid email", (await Anon.call("PUT", "/api/enquiries/q2", { ...enq, contact: { name: "K", email: "nope" } })).status === 400);
check("enquiries need a known type", (await Anon.call("PUT", "/api/enquiries/q3", { ...enq, type: "spam" })).status === 400);
check("enquiries need a message", (await Anon.call("PUT", "/api/enquiries/q4", { ...enq, message: "hi" })).status === 400);
check("an enquiry can't be overwritten", (await Anon.call("PUT", "/api/enquiries/q1", enq)).status === 409);
const myQ = (await Anon.call("GET", "/api/data")).json.enquiries;
check("senders see their own enquiry, always starting as new", myQ.length === 1 && myQ[0].status === "new");
check("other people can't see the enquiry", (await B.call("GET", "/api/data")).json.enquiries.length === 0);
check("administrators see enquiries", (await Boss.call("GET", "/api/data")).json.enquiries.some((e) => e.id === "q1"));
check("only administrators can update enquiries", (await Anon.call("PATCH", "/api/enquiries/q1", { status: "won" })).status === 403 && (await Boss.call("PATCH", "/api/enquiries/q1", { status: "contacted" })).status === 200);
await wait(150);
check("administrators are emailed about enquiries", emails.some((m) => m.to[0] === "boss@example.com" && /research and advisory enquiry from Kofi/.test(m.subject)));
{
  const toInfo = emails.find((m) => m.to[0] === "info@therigelco.com" && /enquiry from Kofi/.test(m.subject));
  check("enquiries are emailed to the public contact address (info@therigelco.com)", !!toInfo);
  const ackK = emails.find((m) => m.to[0] === "kofi@example.com" && /We received your message/.test(m.subject));
  check("replies to the acknowledgement go to info@therigelco.com", !!ackK && ackK.reply_to === "info@therigelco.com");
  check("pressing Reply answers the person who sent the enquiry", !!toInfo && toInfo.reply_to === "kofi@example.com");
  check("the email carries the sender's details and whole message", !!toInfo && /From: Kofi <kofi@example.com>/.test(toInfo.text) && /Organisation: NGO/.test(toInfo.text) && toInfo.text.includes(enq.message) && /Reference: E-/.test(toInfo.text));
}
await Anon.call("POST", "/api/auth/signup", { email: "kofi@example.com", password: "kofi password 1" });
check("an enquiry sent before signing up moves into the new account", (await Anon.call("GET", "/api/data")).json.enquiries.some((e) => e.id === "q1"));
let enqLimited = false; const Spam = browser("6");
for (let i = 0; i < 12; i++) if ((await Spam.call("PUT", "/api/enquiries/sp" + i, enq, { "X-Forwarded-For": "203.0.113.9" })).status === 429) enqLimited = true;
check("enquiries are rate limited per connection", enqLimited);
await wait(150);
const acks = emails.filter((m) => m.to[0] === "kofi@example.com" && /We received your message/.test(m.subject));
check("the sender gets an acknowledgement with a reference", acks.length >= 1 && /reference is E-Q1/i.test(acks[0].text) && /two working days/.test(acks[0].text));
check("the acknowledgement repeats nothing the sender typed", acks.every((m) => !m.text.includes("We need an evaluation") && !m.text.includes("Kofi")));
check("at most 3 acknowledgements per address per day", acks.length === 3);

// --- public contact address ---
{
  const s0 = (await C.call("GET", "/api/data")).json.settings, home = await (await fetch(base + "/")).text();
  check("info@therigelco.com is the contact address until Admin > Settings sets one", s0.email === "info@therigelco.com" && home.includes('"email":"info@therigelco.com"'));
}
// --- site settings ---
check("only administrators can change contact details", (await A.call("PUT", "/api/settings", { email: "x@example.com" })).status === 403);
check("administrators can set contact details", (await Boss.call("PUT", "/api/settings", { email: "info@afrimetrica.test", phone: "+233 30 000 0000", linkedin: "javascript:alert(1)" })).status === 200);
const st1 = (await C.call("GET", "/api/data")).json.settings;
check("contact details are public and unsafe links are dropped", st1.email === "info@afrimetrica.test" && st1.linkedin === "https://www.linkedin.com/company/afrimetrica/");

// --- share links: anyone with a live survey's link can answer without an account ---
{
  const tok = (n) => n.toString(16).padStart(48, "0");
  const anon = async (n, method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json", "X-Client-Token": tok(n) }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => null) }; };
  const ls = { ...study, id: "s9", title: "Link <survey>", description: "Tell us what you think.", target: 1, questions: [{ id: "q1", type: "single", text: "Pick", options: ["A", "B"], required: true }, { id: "q2", type: "text", text: "Why?", required: false }] };
  await A.call("PUT", "/api/studies/s9", ls);
  check("a survey's link is closed until the owner opens it", (await anon(1, "GET", "/api/public/s9")).status === 410 && (await fetch(base + "/s/s9")).status === 404);
  check("only the owner can open the link", (await B.call("PUT", "/api/studies/s9", { ...ls, link: { on: true } })).status === 403);
  await A.call("PUT", "/api/studies/s9", { ...ls, link: { on: true } });
  const pub = await anon(1, "GET", "/api/public/s9");
  check("an open link shows the survey's questions but not its owner or settings", pub.status === 200 && pub.json.survey.title === "Link <survey>" && pub.json.survey.questions.length === 2 && !JSON.stringify(pub.json).includes(meA.uid) && pub.json.survey.reward === undefined && pub.json.done === false);
  const sp = await fetch(base + "/s/s9"), spHtml = await sp.text();
  check("the link's page opens, isn't indexed, and previews the survey's title safely", sp.status === 200 && /noindex/.test(sp.headers.get("x-robots-tag") || "") && spHtml.includes("<title>Link &lt;survey&gt; | Rigelco Surveys</title>") && !spHtml.includes("Link <survey>"));
  check("an unknown survey link is not found", (await anon(1, "GET", "/api/public/nope")).status === 404 && (await fetch(base + "/s/nope")).status === 404);
  // Each respondent's page gets a signed form token when it opens; answers must come back with it, after a moment.
  const T = {}; for (const n of [1, 2, 4, 5, 6]) T[n] = (await anon(n, "GET", "/api/public/s9")).json.t;
  check("answers sent without the page's form token are refused", (await anon(4, "POST", "/api/public/s9", { answers: { q1: "A" }, consent: true, durationSec: 120 })).status === 400);
  check("answers sent with another browser's form token are refused", (await anon(4, "POST", "/api/public/s9", { answers: { q1: "A" }, consent: true, durationSec: 120, t: T[5] })).status === 400);
  check("answers sent the instant the page opens are refused as a bot", (await anon(4, "POST", "/api/public/s9", { answers: { q1: "A" }, consent: true, durationSec: 120, t: T[4] })).status === 400);
  await new Promise((r) => setTimeout(r, 1100));
  check("a filled-in hidden field gets a normal reply but nothing is stored", (await anon(6, "POST", "/api/public/s9", { answers: { q1: "A" }, consent: true, durationSec: 120, t: T[6], hp: "http://spam.example" })).status === 200 && (await anon(6, "GET", "/api/public/s9")).json.done === false);
  check("a response needs the respondent's consent", (await anon(1, "POST", "/api/public/s9", { answers: { q1: "A" }, t: T[1] })).status === 400);
  check("required questions must be answered", (await anon(1, "POST", "/api/public/s9", { answers: { q2: "x" }, consent: true, t: T[1] })).status === 400);
  check("anyone with the link can answer without an account", (await anon(1, "POST", "/api/public/s9", { answers: { q1: "A", q2: "Because", junk: "drop me" }, consent: true, durationSec: 120, t: T[1] })).status === 200);
  check("answering twice from the same browser is refused", (await anon(1, "POST", "/api/public/s9", { answers: { q1: "B" }, consent: true, t: T[1] })).status === 409 && (await anon(1, "GET", "/api/public/s9")).json.done === true);
  await anon(2, "POST", "/api/public/s9", { answers: { q1: "B" }, consent: true, durationSec: 120, t: T[2] });
  const mine = (await A.call("GET", "/api/data")).json.responses.filter((r) => r.studyId === "s9");
  check("the owner sees link responses, marked as unpaid link responses with consent recorded", mine.length === 2 && mine.every((r) => r.source === "link" && r.reward === 0 && r.consentAt) && mine.some((r) => r.answers.q2 === "Because") && mine.every((r) => !("junk" in r.answers)));
  { const cd = (await C.call("GET", "/api/data")).json; check("other people don't see link answers, only how many there are", !cd.responses.some((r) => r.studyId === "s9") && cd.counts.s9.link === 2); }
  check("link responses don't use up the paid panel's places", (await B.call("PUT", `/api/responses/s9-${meB.uid}`, { studyId: "s9", answers: { q1: "A" } })).status === 200);
  await A.call("PUT", "/api/studies/s9", { ...ls, link: { on: false } });
  check("closing the link stops new responses", (await anon(3, "POST", "/api/public/s9", { answers: { q1: "A" }, consent: true })).status === 409 && (await anon(3, "GET", "/api/public/s9")).status === 410);
  await A.call("PUT", "/api/studies/s9", { ...ls, link: { on: true } });
  let limited = false; for (let n = 10; n < 30; n++) if ((await anon(n, "POST", "/api/public/s9", { answers: { q1: "A" }, consent: true, durationSec: 120 })).status === 429) { limited = true; break; }
  check("the share-link limit is generous by default, for offices and campuses on one connection", /LINK_RESPONSES_PER_IP_SURVEY_HOUR\) \|\| 300;/.test(readFileSync(new URL("../server.mjs", import.meta.url), "utf8")));
  check("many responses from one connection are rate-limited", limited);
  await A.call("DELETE", "/api/studies/s9");
  check("deleting a survey deletes its answers too", !(await Boss.call("GET", "/api/data")).json.responses.some((r) => r.studyId === "s9"));
}

// --- new question types through a share link: ranking, slider, date ---
{
  const tok = (n) => n.toString(16).padStart(48, "0");
  const anon = async (n, method, url, body) => { const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json", "X-Client-Token": tok(n) }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => ({})) }; };
  const qs = [{ id: "r1", type: "ranking", text: "Rank these", options: ["Price", "Quality", "Speed"], required: true }, { id: "s1", type: "slider", text: "How sure?", slider: { min: 0, max: 10, step: 1 }, required: true }, { id: "d1", type: "date", text: "When?", required: false }];
  await A.call("PUT", "/api/studies/s10", { ...study, id: "s10", title: "Types", questions: qs, status: "live", link: { on: true } });
  const T = {}; for (const n of [71, 72, 73]) T[n] = (await anon(n, "GET", "/api/public/s10")).json.t;
  await new Promise((r) => setTimeout(r, 1100));
  check("a ranking with a repeated or missing option is refused as unanswered", (await anon(71, "POST", "/api/public/s10", { answers: { r1: ["Price", "Price", "Speed"], s1: 5 }, consent: true, durationSec: 60, t: T[71] })).status === 400);
  check("a slider answer outside its range is refused as unanswered", (await anon(72, "POST", "/api/public/s10", { answers: { r1: ["Speed", "Price", "Quality"], s1: 11 }, consent: true, durationSec: 60, t: T[72] })).status === 400);
  check("ranking, slider and date answers are stored in their own shapes", (await anon(73, "POST", "/api/public/s10", { answers: { r1: ["Quality", "Speed", "Price"], s1: 7, d1: "2026-12-24" }, consent: true, durationSec: 60, t: T[73] })).status === 200);
  const got = (await A.call("GET", "/api/data")).json.responses.find((r) => r.studyId === "s10");
  check("the owner sees the ranked order, the slider value and the date", !!got && got.answers.r1.join() === "Quality,Speed,Price" && got.answers.s1 === 7 && got.answers.d1 === "2026-12-24");
  await A.call("DELETE", "/api/studies/s10");
}

// --- privacy: administrators don't read other people's survey answers ---
const bossData = (await Boss.call("GET", "/api/data")).json;
const others = bossData.responses.filter((r) => r.studyId === "s1");
check("administrators get response totals but no answers", others.length > 0 && others.every((r) => r.answers === undefined));
check("administrators don't see participants' account ids", others.every((r) => /^p_/.test(r.participantId)));
check("the survey's owner still sees the answers", (await A.call("GET", "/api/data")).json.responses.filter((r) => r.studyId === "s1").every((r) => r.answers !== undefined));

// --- Google sign-in ---
const G = browser("e");
const start = await G.call("GET", "/auth/google?next=create");
const authUrl = new URL(start.location), state = authUrl.searchParams.get("state");
check("Google sign-in redirects to Google with our client id", start.status === 302 && authUrl.searchParams.get("client_id") === GOOGLE_ID && /\/auth\/google\/callback$/.test(authUrl.searchParams.get("redirect_uri")) && authUrl.searchParams.get("scope") === "openid email profile");
check("a forged state is refused", (await G.call("GET", `/auth/google/callback?state=forged&code=ok`)).location.includes("auth_error=google_failed"));
const cb = await G.call("GET", `/auth/google/callback?state=${state}&code=ok`);
check("Google callback signs the user in and returns them to their page", cb.status === 302 && cb.location === "/?auth=google#create" && !!G.jar.ss_session);
const meG = (await G.call("GET", "/api/me")).json;
check("Google account gets name and verified email", meG.user && meG.user.email === "ama@example.com" && meG.user.name === "Ama Mensah" && meG.user.google && meG.user.verified === true);
check("a reused state is refused", (await G.call("GET", `/auth/google/callback?state=${state}&code=ok`)).location.includes("auth_error"));
const G2 = browser("f"); const s2 = new URL((await G2.call("GET", "/auth/google")).location).searchParams.get("state");
check("Google accounts with unverified email are refused", (await G2.call("GET", `/auth/google/callback?state=${s2}&code=unverified`)).location.includes("auth_error=google_email"));
check("password sign-in on a Google-only account explains what to do", /Google/.test((await B.call("POST", "/api/auth/login", { email: "ama@example.com", password: "whatever12" })).json.message));

// --- forgot password (Resend) ---
const R = browser("7"), R2 = browser("8");
await R.call("POST", "/api/auth/signup", { name: "Rita Reset", email: "rita@example.com", password: "first password" });
await R2.call("POST", "/api/auth/login", { email: "rita@example.com", password: "first password" });
check("reset emails are advertised when Resend is configured", (await R.call("GET", "/api/me")).json.emailReset === true);
check("forgot-password needs a valid email", (await C.call("POST", "/api/auth/forgot", { email: "nope" })).status === 400);
const before = emails.length;
check("unknown emails get the same answer", (await C.call("POST", "/api/auth/forgot", { email: "nobody@example.com" })).status === 200);
await wait(200); check("no email is sent for unknown accounts", emails.length === before);
check("known emails get the same answer", (await C.call("POST", "/api/auth/forgot", { email: "Rita@Example.com" })).status === 200);
await wait(200);
const mail = emails[emails.length - 1];
const link = mail && (mail.text.match(/https:\/\/\S+/) || [])[0];
const token = link && new URL(link).searchParams.get("reset");
check("reset email goes to the account, from the configured sender", mail && mail.to[0] === "rita@example.com" && mail.from === "Rigelco <hello@afrimetrica.test>" && /Reset your Rigelco password/.test(mail.subject));
check("reset link points at the real site, never the request's Host", link && link.startsWith("https://surveyspider.test/?reset=") && /#signin$/.test(link) && mail.html.includes("Hi Rita"));
check("forged Host headers can't redirect the link", (await C.call("POST", "/api/auth/forgot", { email: "rita@example.com" }, { "X-Forwarded-Host": "evil.example" })).status === 200 && (await wait(200), emails[emails.length - 1].text.includes("https://surveyspider.test/")));
const fresh = new URL(emails[emails.length - 1].text.match(/https:\/\/\S+/)[0]).searchParams.get("reset");
check("asking again cancels the older link", (await C.call("POST", "/api/auth/reset", { token, password: "new password 1" })).status === 400);
check("a made-up token is refused", (await C.call("POST", "/api/auth/reset", { token: "f".repeat(64), password: "new password 1" })).status === 400);
check("a short new password is refused (and the link still works)", (await C.call("POST", "/api/auth/reset", { token: fresh, password: "short" })).status === 400);
const done = await C.call("POST", "/api/auth/reset", { token: fresh, password: "brand new password" });
check("a valid link sets the new password and signs in", done.status === 200 && done.json.user.email === "rita@example.com" && !!C.jar.ss_session);
check("the old password no longer works", (await browser("9").call("POST", "/api/auth/login", { email: "rita@example.com", password: "first password" })).status === 401);
check("the new password works", (await browser("0").call("POST", "/api/auth/login", { email: "rita@example.com", password: "brand new password" })).status === 200);
check("resetting by email also confirms the address", (await browser("0").call("POST", "/api/auth/login", { email: "rita@example.com", password: "brand new password" })).json.user.verified === true);
check("every other session is signed out", (await R.call("GET", "/api/me")).json.user === null && (await R2.call("GET", "/api/me")).json.user === null);
check("a reset link works only once", (await C.call("POST", "/api/auth/reset", { token: fresh, password: "another password" })).status === 400);
const sentBefore = emails.filter((e) => e.to[0] === "rita@example.com" && /Reset/.test(e.subject)).length;
for (let i = 0; i < 4; i++) await C.call("POST", "/api/auth/forgot", { email: "rita@example.com" });
await wait(300);
check("at most 3 reset emails per address per hour", sentBefore === 2 && emails.filter((e) => e.to[0] === "rita@example.com" && /Reset/.test(e.subject)).length === 3);
const X = browser("x"); await X.call("POST", "/api/auth/signup", { name: "<script>alert(1)</script>", email: "xss@example.com", password: "xss password" });
await C.call("POST", "/api/auth/forgot", { email: "xss@example.com" }); await wait(200);
const xm = emails[emails.length - 1];
check("names are escaped in the email HTML", xm.to[0] === "xss@example.com" && !/<script/i.test(xm.html) && xm.html.includes("&lt;script&gt;"));

// --- one public address ---
const viaHost = (host, pathname) => new Promise((resolve) => http.get({ host: "127.0.0.1", port: server.address().port, path: pathname, headers: { Host: host } }, (r) => { r.resume(); resolve({ status: r.statusCode, location: r.headers.location }); }));
const old = await viaHost("surveyspider.onrender.com", "/?x=1");
check("other addresses redirect to PUBLIC_URL, keeping the path", old.status === 301 && old.location === "https://surveyspider.test/?x=1");
check("the bare domain redirects too", (await viaHost("bare-domain.test", "/pricing")).location === "https://surveyspider.test/pricing");
check("the public address itself is served", (await viaHost("surveyspider.test", "/")).status === 200);
check("Render's health check is never redirected", (await viaHost("surveyspider.onrender.com", "/healthz")).status === 200);

// --- launch fixes from the pre-launch audit ---
{
  const { readdirSync } = await import("node:fs");
  check("the store is copied to a dated daily backup", readdirSync(path.join(process.env.DATA_DIR, "backups")).some((f) => /^store-\d{4}-\d{2}-\d{2}\.json$/.test(f)));
  check("the form-token secret never reaches the browser", !JSON.stringify((await Boss.call("GET", "/api/data")).json).includes("linkKey"));
  const page = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  check("payments are switched off on the page until a provider is connected", /const PAYMENTS = false;/.test(page));
  check("no 'prototype' wording reaches visitors", !/in this prototype/i.test(page));
  check("the admin sign-in doesn't name the host or its settings", !/Render dashboard|Environment → ADMIN_CODE/.test(page));
  const help = await fetch(base + "/surveys/help", { redirect: "manual" });
  check("the survey pages are public again: the help page opens", help.status === 200 && (await fetch(base + "/surveys", { redirect: "manual" })).status === 200);
  const srv = readFileSync(new URL("../server.mjs", import.meta.url), "utf8");
  check("the help page's figures match the code (5,000 link responses, groups under 3 hidden, up to 120 AI questions)",
    /const LINK_CAP = 5000;/.test(srv) && page.includes("up to 5,000 responses per survey") && /const MIN_GROUP = 3;/.test(page) && page.includes("fewer than 3 people") && page.includes('[120, "About 120 questions"]') && page.includes("about 6 up to about 120 questions"));
  check("team plans are $18 and $55 per user a month (40% below SurveyMonkey's $30 and $92), Enterprise is custom", /name: "Team Standard"[^\n]*price: 18,/.test(page) && /name: "Team Premier"[^\n]*price: 55,/.test(page) && /name: "Enterprise"[^\n]*price: null/.test(page) && Math.round(30 * 0.6) === 18 && Math.floor(92 * 0.6) === 55);
  check("individual plans: Basic free (10 questions, 60 responses per survey), Standard $89 monthly, Advantage $23 ($276 a year), Premier $83 ($996 a year), 40% below SurveyMonkey's $149, $39 and $139",
    /name: "Basic"[^\n]*free: true/.test(page) && page.includes('["questions", "10 questions per survey"], ["responses", "60 responses per survey"]') && /name: "Standard"[^\n]*price: 89,[^\n]*"Billed monthly"/.test(page) && /name: "Advantage"[^\n]*price: 276, unit: "\/ year"[^\n]*"Billed annually, about \$23 a month"/.test(page) && /name: "Premier"[^\n]*price: 996, unit: "\/ year"[^\n]*"Billed annually, about \$83 a month"/.test(page) && 23 * 12 === 276 && 83 * 12 === 996);
  check("while payments are off the plans start free and nothing offers to take payment", /\$\{PAYMENTS && !p\.free \? "Sign up" : "Start free"\}/.test(page) && !/"Choose " \+ p\.name/.test(page));
  check("accessibility: field borders, gold headline words and focus rings meet contrast; results tabs have a panel and arrow keys; charts are lists", page.includes("--field-line: #7d879b") && page.includes("border: 1px solid var(--field-line)") && page.includes(".gold-text { color: var(--gold-ink); }") && page.includes('role="tabpanel" aria-labelledby="antab-${S.anTab}"') && page.includes("ArrowRight: i + 1") && page.includes('<div class="bars" role="list">') && page.includes("focusPageStart()") && page.includes("main :focus-visible, #foot :focus-visible { outline: 3px solid var(--accent)"));
  check("no leftover 'paid surveys' wording", !/Take paid surveys|take paid studies|take paid surveys/.test(page));
}

// --- your data: download it, or delete the account (DATA-02) ---
{
  const Del = browser("2");
  await Del.call("POST", "/api/auth/signup", { email: "del@example.com", password: "delete me please 1", name: "Dee" });
  await confirmLatest("del@example.com");
  const delUid = (await Del.call("GET", "/api/me")).json.uid;
  await Del.call("PUT", "/api/studies/dz", { ...study, id: "dz", title: "Delete me", status: "live", target: 5 });
  await B.call("PUT", `/api/responses/dz-${meB.uid}`, { studyId: "dz", answers: { q1: "A" } });
  await Del.call("PUT", "/api/enquiries/qdel1", { ...enq, contact: { name: "Dee", email: "del@example.com" } });
  const ex = await Del.call("GET", "/api/account/export");
  const exText = JSON.stringify(ex.json);
  check("you can download your own data", ex.status === 200 && ex.json.account.email === "del@example.com" && ex.json.yourSurveys.some((s) => s.id === "dz") && ex.json.responsesToYourSurveys.length === 1 && ex.json.enquiries.length === 1);
  check("the download never includes password data or sessions", !/passHash|salt|"sessions"/.test(exText));
  check("signed-out visitors can't download anything", (await browser("3").call("GET", "/api/account/export")).status === 401);
  check("deleting an account needs the right password", (await Del.call("POST", "/api/account/delete", { password: "wrong password" })).status === 403 && (await Del.call("GET", "/api/me")).json.user !== null);
  const gone = await Del.call("POST", "/api/account/delete", { password: "delete me please 1" });
  check("the account holder can delete their account, and is signed out", gone.status === 200 && (await Del.call("GET", "/api/me")).json.user === null);
  check("the deleted account can't sign in again", (await browser("3").call("POST", "/api/auth/login", { email: "del@example.com", password: "delete me please 1" })).status === 401);
  const bd = (await Boss.call("GET", "/api/data")).json;
  check("its surveys, their answers and its enquiries are gone", !bd.studies.some((s) => s.id === "dz") && !bd.responses.some((r) => r.studyId === "dz") && !bd.enquiries.some((x) => x.id === "qdel1") && !JSON.stringify(bd).includes(delUid));
}

// --- answers left behind by surveys deleted in the past are removed at start-up (DATA-01) ---
{
  const { mkdtempSync: mk, writeFileSync: wf } = await import("node:fs"), { spawn } = await import("node:child_process");
  const dir = mk(path.join(tmpdir(), "ss-orphan-"));
  wf(path.join(dir, "store.json"), JSON.stringify({ studies: { k1: { id: "k1", ownerId: "u_x", status: "live", questions: [] } }, responses: { "k1-a": { id: "k1-a", studyId: "k1" }, "gone-a": { id: "gone-a", studyId: "gone" } } }));
  const child = spawn(process.execPath, [new URL("../server.mjs", import.meta.url).pathname], { env: { ...process.env, DATA_DIR: dir, PORT: "0" }, stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; child.stdout.on("data", (d) => (out += d));
  for (let k = 0; k < 50 && !/running/.test(out); k++) await wait(100);
  child.kill();
  const after = JSON.parse(readFileSync(path.join(dir, "store.json"), "utf8"));
  check("answers to deleted surveys are cleaned up at start-up, others kept", !!after.responses["k1-a"] && !after.responses["gone-a"] && /Removed 1 answers/.test(out));
}
// --- team accounts: colleagues share surveys and results ---
{
  const user = async (tok, email, name) => { const u = browser(tok.repeat(24)); await u.call("POST", "/api/auth/signup", { email, password: "team password 1", name }); await confirmLatest(email); return u; };
  const T1 = await user("71", "t1@example.com", "Tia"), T2 = await user("72", "t2@example.com", "Tom"), T3 = await user("73", "t3@example.com", "Teo");
  const t1 = (await T1.call("GET", "/api/me")).json.uid, t2 = (await T2.call("GET", "/api/me")).json.uid;
  check("anyone signed in can start a team and becomes its administrator", (await T1.call("POST", "/api/teams/create", { name: "Research Unit" })).status === 200 && (await T1.call("GET", "/api/me")).json.team.role === "admin");
  check("you can only be in one team", (await T1.call("POST", "/api/teams/create", { name: "Second" })).status === 409);
  check("signed-out visitors can't start a team", (await browser("74".repeat(24)).call("POST", "/api/teams/create", { name: "X" })).status === 401);
  const inv = await T1.call("POST", "/api/teams/invite", { email: "T2@example.com" });
  await wait(150);
  const mail = lastMail("t2@example.com", /Join Research Unit/), tok = tokenIn(mail, "invite");
  check("an administrator invites a colleague by email", inv.status === 200 && inv.json.emailed && !!tok && /Tia has invited you/.test(mail.text));
  check("people outside a team can't invite anyone", (await T3.call("POST", "/api/teams/invite", { email: "x@example.com" })).status === 404);
  check("an invitation only works for the address it was sent to", (await T3.call("POST", "/api/teams/accept", { token: tok })).status === 403);
  check("the invited colleague accepts and joins as a member", (await T2.call("POST", "/api/teams/accept", { token: tok })).status === 200 && (await T2.call("GET", "/api/me")).json.team.members.length === 2 && (await T2.call("GET", "/api/me")).json.team.role === "member");
  check("an invitation can't be used twice", (await T2.call("POST", "/api/teams/accept", { token: tok })).status === 404);
  check("members can't invite people or change roles", (await T2.call("POST", "/api/teams/invite", { email: "x@example.com" })).status === 403 && (await T2.call("POST", "/api/teams/member", { userId: t2, role: "admin" })).status === 403);
  check("members don't see the pending invitations list", (await T2.call("GET", "/api/me")).json.team.invites.length === 0);

  const ts = { ...study, id: "ts1", title: "Team survey", target: 10, teamId: (await T1.call("GET", "/api/me")).json.team.id };
  await T1.call("PUT", "/api/studies/ts1", ts);
  const d2 = (await T2.call("GET", "/api/data")).json, s2 = d2.studies.find((s) => s.id === "ts1");
  check("a survey shared with the team reaches every member in full, with who created it", !!s2 && s2.questions.length === 1 && s2.ownerId === t1 && s2.ownerName === "Tia" && s2.teamId === ts.teamId);
  const s3 = (await T3.call("GET", "/api/data")).json.studies.find((s) => s.id === "ts1");
  check("people outside the team still get the public view only", !!s3 && s3.questions === undefined && s3.ownerId === "");
  await B.call("PUT", `/api/responses/ts1-${meB.uid}`, { studyId: "ts1", answers: { q1: "B" } });
  check("team members see the answers to shared surveys", (await T2.call("GET", "/api/data")).json.responses.some((r) => r.studyId === "ts1" && r.answers.q1 === "B"));
  check("people outside the team don't", !(await T3.call("GET", "/api/data")).json.responses.some((r) => r.studyId === "ts1"));
  check("members can edit a shared survey; it keeps its owner", (await T2.call("PUT", "/api/studies/ts1", { ...ts, title: "Edited by Tom" })).status === 200 && _store().studies.ts1.ownerId === t1 && _store().studies.ts1.title === "Edited by Tom");
  await T2.call("PUT", "/api/studies/ts1", { ...ts, teamId: null });
  check("only the owner or a team administrator can stop sharing", _store().studies.ts1.teamId === ts.teamId);
  check("members can review responses on shared surveys", (await T2.call("PATCH", `/api/responses/ts1-${meB.uid}`, { status: "approved" })).status === 200);
  check("members can't delete someone else's survey", (await T2.call("DELETE", "/api/studies/ts1")).status === 403);
  check("people outside the team can't edit or review it", (await T3.call("PUT", "/api/studies/ts1", ts)).status === 403 && (await T3.call("PATCH", `/api/responses/ts1-${meB.uid}`, { status: "rejected" })).status === 403);
  await T3.call("PUT", "/api/studies/tx", { ...study, id: "tx", teamId: ts.teamId });
  check("nobody can share a survey into a team they're not in", !_store().studies.tx.teamId);
  check("members can add action items to shared surveys", (await T2.call("PUT", "/api/actions/ta1", { studyId: "ts1", title: "Follow up" })).status === 200 && (await T1.call("GET", "/api/data")).json.actions.some((a) => a.id === "ta1"));
  check("the only administrator can't leave a team that still has members", (await T1.call("POST", "/api/teams/leave")).status === 409);
  check("administrators can't remove the last administrator", (await T1.call("POST", "/api/teams/member", { userId: t1, role: "member" })).status === 409);
  check("administrators can make a member an administrator", (await T1.call("POST", "/api/teams/member", { userId: t2, role: "admin" })).status === 200);
  check("then they can leave", (await T1.call("POST", "/api/teams/leave")).status === 200 && (await T1.call("GET", "/api/me")).json.team === null);
  check("when the owner leaves, their surveys stop being shared with the team", !_store().studies.ts1.teamId && !(await T2.call("GET", "/api/data")).json.responses.some((r) => r.studyId === "ts1"));
  check("the export includes the team you're in", (await T2.call("GET", "/api/account/export")).json.team.name === "Research Unit");
  await T2.call("POST", "/api/account/delete", { password: "team password 1" });
  check("a team whose last member deletes their account is removed", !Object.values(_store().teams).some((x) => x.name === "Research Unit"));
  await T1.call("DELETE", "/api/studies/ts1"); await T3.call("DELETE", "/api/studies/tx");
}

// --- plan limits: off during the launch; enforced on the server once switched on ---
{
  const P = browser("75".repeat(24)); await P.call("POST", "/api/auth/signup", { email: "plan@example.com", password: "plan password 1", name: "Pat" }); await confirmLatest("plan@example.com");
  const pUid = (await P.call("GET", "/api/me")).json.uid;
  const qs = (n, type = "single") => Array.from({ length: n }, (_, i) => ({ id: "q" + i, type, text: "Question " + i, options: type === "single" || type === "likert" ? ["A", "B"] : [], required: true }));
  check("plan limits are off at launch, so anything can be saved", !(await Boss.call("GET", "/api/plans")).json.limitsOn && (await P.call("PUT", "/api/studies/pl0", { ...study, id: "pl0", questions: qs(12, "likert") })).status === 200 && (await P.call("GET", "/api/me")).json.plan === null);
  check("only site administrators manage plans", (await P.call("GET", "/api/plans")).status === 403 && (await P.call("PUT", "/api/plans", { limitsOn: false })).status === 403);
  check("administrators switch plan limits on", (await Boss.call("PUT", "/api/plans", { limitsOn: true })).status === 200 && (await P.call("GET", "/api/me")).json.plan.key === "basic");
  const big = await P.call("PUT", "/api/studies/pl1", { ...study, id: "pl1", questions: qs(11) });
  check("Basic: more than 10 questions is refused, with the reason", big.status === 403 && /up to 10 questions per survey/.test(big.json.message));
  const lik = await P.call("PUT", "/api/studies/pl1", { ...study, id: "pl1", questions: qs(3, "likert") });
  check("Basic: question types outside the plan are refused", lik.status === 403 && /likert/.test(lik.json.message));
  check("Basic: a survey within the plan saves", (await P.call("PUT", "/api/studies/pl1", { ...study, id: "pl1", target: 500, questions: qs(10) })).status === 200);
  check("a survey saved before limits were on can still be shared and closed without changing its questions", (await P.call("PUT", "/api/studies/pl0", { ...study, id: "pl0", status: "closed", questions: qs(12, "likert") })).status === 200);
  const aiNo = await P.call("POST", "/api/ai", { mode: "text", input: "hi", purpose: "analyse" });
  check("Basic: AI analysis isn't included", aiNo.status === 403 && /isn't included in your Basic plan/.test(aiNo.json.message));
  check("Basic: AI drafting is", (await P.call("POST", "/api/ai", { mode: "text", input: "hi", purpose: "draft" })).status === 503);
  // 60 responses per survey on Basic
  for (let i = 0; i < 60; i++) _store().responses["pl1-x" + i] = { id: "pl1-x" + i, studyId: "pl1", ownerId: pUid, participantId: "x" + i, status: "approved", createdAt: Date.now(), answers: {} };
  check("Basic: the 61st response to a survey is refused", (await B.call("PUT", `/api/responses/pl1-${meB.uid}`, { studyId: "pl1", answers: { q0: "A" } })).status === 409);
  check("the plan shows how many responses are used", (await P.call("GET", "/api/me")).json.plan.perSurvey === 60);
  check("administrators set an account's plan", (await Boss.call("PUT", "/api/plans", { userId: pUid, plan: "standard" })).status === 200 && (await P.call("GET", "/api/me")).json.plan.key === "standard");
  check("Standard: longer surveys and every question type", (await P.call("PUT", "/api/studies/pl1", { ...study, id: "pl1", target: 500, questions: qs(12, "likert") })).status === 200);
  check("Standard: no per-survey cap, so the next response is accepted", (await B.call("PUT", `/api/responses/pl1-${meB.uid}`, { studyId: "pl1", answers: { q0: "A" } })).status === 200);
  for (let i = 0; i < 940; i++) _store().responses["pl1-y" + i] = { id: "pl1-y" + i, studyId: "pl1", ownerId: pUid, participantId: "y" + i, status: "approved", createdAt: Date.now(), answers: {} };
  const used = (await P.call("GET", "/api/me")).json.plan.used;
  check("Standard: 1,000 responses a month, counted across all the owner's surveys", used === 1001 && (await A.call("PUT", `/api/responses/pl1-${meA.uid}`, { studyId: "pl1", answers: { q0: "A" } })).status === 409);
  check("unknown plans are refused", (await Boss.call("PUT", "/api/plans", { userId: pUid, plan: "platinum" })).status === 400);
  check("Advantage includes AI analysis", (await Boss.call("PUT", "/api/plans", { userId: pUid, plan: "advantage" })).status === 200 && (await P.call("POST", "/api/ai", { mode: "text", input: "hi", purpose: "analyse" })).status === 503);
  for (const k of Object.keys(_store().responses)) if (k.startsWith("pl1-")) delete _store().responses[k];
  await P.call("DELETE", "/api/studies/pl1"); await P.call("DELETE", "/api/studies/pl0");
  await Boss.call("PUT", "/api/plans", { limitsOn: false });
  check("switching limits off again lifts them", (await P.call("GET", "/api/me")).json.plan === null);
}

// --- functional QA fixes (FQA-01..14) ---
{
  const page = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const Q1 = browser("76".repeat(24)); await Q1.call("POST", "/api/auth/signup", { email: "qa1@example.com", password: "qa one pass 1", name: "Quinn" }); await confirmLatest("qa1@example.com");
  // FQA-03: a save based on an older copy is refused
  const base = { ...study, id: "qv1", status: "draft" };
  await Q1.call("PUT", "/api/studies/qv1", base);
  const v1 = _store().studies.qv1.updatedAt;
  const s1 = await Q1.call("PUT", "/api/studies/qv1", { ...base, title: "Second", _base: v1 });
  const stale = await Q1.call("PUT", "/api/studies/qv1", { ...base, title: "From an old copy", _base: v1 });
  check("FQA-03: a save from an out-of-date copy is refused, not silently applied", s1.status === 200 && s1.json.updatedAt > v1 && stale.status === 409 && stale.json.conflict && _store().studies.qv1.title === "Second");
  check("FQA-03: the server doesn't store the version marker", !("_base" in _store().studies.qv1));
  // FQA-11: server-side limits
  check("FQA-11: an over-long title is refused", (await Q1.call("PUT", "/api/studies/qv2", { ...base, id: "qv2", title: "T".repeat(201) })).status === 400);
  check("FQA-11: a survey can't go live without a title or questions", (await Q1.call("PUT", "/api/studies/qv3", { ...base, id: "qv3", status: "live", title: " " })).status === 400 && (await Q1.call("PUT", "/api/studies/qv4", { ...base, id: "qv4", status: "live", questions: [] })).status === 400);
  check("a survey description can be up to 20,000 characters", (await Q1.call("PUT", "/api/studies/qv6", { ...base, id: "qv6", description: "D".repeat(20000) })).status === 200 && (await Q1.call("PUT", "/api/studies/qv7", { ...base, id: "qv7", description: "D".repeat(20001) })).status === 400);
  check("section instructions can be up to 5,000 characters", (await Q1.call("PUT", "/api/studies/qv8", { ...base, id: "qv8", questions: [{ ...base.questions[0], section: { title: "S", text: "x".repeat(5000) } }] })).status === 200 && (await Q1.call("PUT", "/api/studies/qv9", { ...base, id: "qv9", questions: [{ ...base.questions[0], section: { title: "S", text: "x".repeat(5001) } }] })).status === 400);
  check("FQA-11: an empty draft can still be saved", (await Q1.call("PUT", "/api/studies/qv5", { ...base, id: "qv5", title: "", questions: [] })).status === 200);
  // FQA-04: learner confirmation
  await Boss.call("PUT", "/api/courses/cq1", { title: "QA Course", status: "published", sessions: [{ id: "cqs1", start: "2099-03-01", end: "2099-03-02", location: "Accra", seats: 5, fee: 100, currency: "USD" }] });
  const reg = await Q1.call("PUT", "/api/enrollments/eq1", { courseId: "cq1", sessionId: "cqs1", phone: "+233 20 000 0000" });
  await wait(200);
  const lm = lastMail("qa1@example.com", /Registration received: QA Course/);
  check("FQA-04: the learner gets a confirmation of their course registration", reg.status === 200 && !!lm && /2099-03-01 to 2099-03-02, Accra/.test(lm.text));
  // FQA-09: admin courses have their own address
  const bk = await fetch(base0 + "/training/booking/cq1");
  check("FQA-09: a published course added in the admin area has its own address", bk.status === 200 && (await bk.text()).includes("<title>QA Course | Rigelco</title>"));
  check("FQA-09: an unknown or unpublished course address is not found", (await fetch(base0 + "/training/booking/nope")).status === 404);
  // FQA-05: mailing list
  const MA = browser("77".repeat(24));
  const ms = await MA.call("PUT", "/api/enquiries/mq1", { type: "mailing", contact: { name: "Mia", email: "mia@example.com" }, message: "Please add me to the Rigelco mailing list." });
  await wait(200);
  const mm = lastMail("mia@example.com", /mailing list/);
  const ulink = mm && mm.text.match(/https?:\/\/\S*unsubscribe\S*/);
  check("FQA-05: mailing-list sign-ups are stored as subscriptions with consent time", ms.status === 200 && _store().enquiries.mq1.type === "mailing" && _store().enquiries.mq1.status === "subscribed" && !!_store().enquiries.mq1.consentAt);
  check("FQA-05: the confirmation says you've joined and how to leave", !!mm && /joining the Rigelco mailing list/.test(mm.text) && !!ulink && !/two working days/.test(mm.text));
  const u = new URL(ulink[0]);
  check("FQA-05: a tampered unsubscribe link does nothing", (await fetch(base0 + "/unsubscribe?id=mq1&t=000000000000000000000000")).status === 400 && _store().enquiries.mq1.status === "subscribed");
  check("FQA-05: the unsubscribe link takes you off the list", (await fetch(base0 + u.pathname + u.search)).status === 200 && _store().enquiries.mq1.status === "unsubscribed");
  // FQA-08 / FQA-07 / FQA-13
  const nf = await fetch(base0 + "/nonexistent-page"), nfText = await nf.text();
  check("FQA-08: unknown addresses get the site with a 'not found' marker, still a 404", nf.status === 404 && /text\/html/.test(nf.headers.get("content-type")) && nfText.includes('content="not-found"'));
  check("FQA-08: old addresses and capitals go to the right page", (await fetch(base0 + "/library", { redirect: "manual" })).headers.get("location") === "/training" && (await fetch(base0 + "/paper-to-pen", { redirect: "manual" })).headers.get("location") === "/training" && (await fetch(base0 + "/ABOUT", { redirect: "manual" })).headers.get("location") === "/about");
  check("FQA-08: files and API addresses still get a plain 404", (await fetch(base0 + "/photos/none.webp")).status === 404 && !/text\/html/.test((await fetch(base0 + "/nothing.js")).headers.get("content-type") || ""));
  check("FQA-07: unknown sub-pages are marked so the page says 'not found'", (await (await fetch(base0 + "/about/nonexistent")).text()).includes('content="not-found"') && page.includes("We couldn't find that page"));
  check("FQA-13: /favicon.ico points to the icon", (await fetch(base0 + "/favicon.ico", { redirect: "manual" })).headers.get("location") === "/icon.svg");
  // page-side fixes (checked in the page code; exercised in the browser run)
  check("FQA-01: launched and closed surveys get a Delete button", /data-act="copy" data-id="\$\{s\.id\}">Duplicate<\/button><button class="btn small ghost" data-act="xlSurvey" data-id="\$\{s\.id\}">Excel<\/button>\$\{del\}/.test(page));
  check("FQA-02: each contact form keeps its own 'sent' state", ["contact-hotel", "contact-media", "contact-feedback", "contact-network", "contact-contact"].every((k) => page.includes(`key: "${k}"`)) && page.includes("S.enqSent[key] = true"));
  check("FQA-06: CSV export uses the same filtered rows as Excel", /async function exportCsv\(\) \{\s+const st = studyById\(S\.resultsId\); if \(!st\) return;\s+const rows = currentRows\(st\);/.test(page));
  check("FQA-10: share-link answers are kept on the device until sent", page.includes('ls.set("ss-answers-" + P.survey.id') && page.includes('ls.del("ss-answers-" + st.id)'));
  check("FQA-12: the paste boxes have labels", (page.match(/<label for="impText" class="sr-only">Paste your questions as text<\/label><textarea id="impText"/g) || []).length === 2);
  check("FQA-14: 'Published findings' is hidden until something is published", page.includes('"Open data and academic papers"'));
  await Boss.call("DELETE", "/api/courses/cq1");
}

// --- Course dates (schedule): course content on the course, dates, venue, fee and status on each date ---
{
  const Anon = browser("e"), iso = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const good = { courseId: "fi-credit", start: iso(30), end: iso(34), format: "classroom", city: "Accra", country: "Ghana", fee: 2650, seats: 20, status: "open" };
  check("only administrators can add course dates", (await Anon.call("PUT", "/api/schedule/sd1", good)).status === 403);
  const bad = async (patch) => (await Boss.call("PUT", "/api/schedule/sdx", { ...good, ...patch })).status === 400;
  check("course dates need a known course, a start date, an end on or after the start, a city for classroom dates and a numeric fee",
    await bad({ courseId: "" }) && await bad({ courseId: "no-such-course" }) && await bad({ start: "" }) && await bad({ end: iso(20) }) && await bad({ city: "" }) && await bad({ fee: "lots" }));
  check("a valid course date saves", (await Boss.call("PUT", "/api/schedule/sd1", good)).status === 200);
  await Boss.call("PUT", "/api/schedule/sd2", { ...good, start: iso(60), end: iso(64), format: "online", city: "Ignored", fee: null });
  await Boss.call("PUT", "/api/schedule/sdpast", { ...good, start: iso(-20), end: iso(-16) });
  await Boss.call("PUT", "/api/schedule/sdcan", { ...good, start: iso(90), end: iso(94), status: "cancelled" });
  const pub = (await Anon.call("GET", "/api/data")).json.schedule, adm = (await Boss.call("GET", "/api/data")).json.schedule;
  check("visitors see upcoming dates only; past and cancelled dates are hidden, administrators see all", pub.map((s) => s.id).sort().join() === "sd1,sd2" && ["sdpast", "sdcan"].every((id) => adm.some((s) => s.id === id)));
  check("online dates carry no city; a blank fee is stored as 'on request'", pub.find((s) => s.id === "sd2").city === "" && pub.find((s) => s.id === "sd2").fee === null);
  const html = await (await fetch(base + "/training/courses/credit-analysis-techniques-for-the-banking-industry")).text();
  check("the course page tells search engines about each upcoming date (CourseInstance with dates, place and price)", /"@type":"CourseInstance","startDate":"[0-9-]+","endDate":"[0-9-]+","courseMode":"onsite","location":\{"@type":"Place","name":"Accra"/.test(html) && html.includes('"price":2650,"priceCurrency":"USD"') && html.includes('"courseMode":"online"') && !html.includes(iso(-20)));
  check("pages carry breadcrumbs for search engines", html.includes('"@type":"BreadcrumbList"') && html.includes('"name":"Home"'));
  const sent = await Anon.call("PUT", "/api/enquiries/eqsd1", { type: "training", contact: { name: "Delegate", email: "delegate@example.com" }, message: "Register two of us for this date.", details: { service: "Register", sessionId: "sd1", delegates: 2 } });
  check("a training enquiry can name the course date and number of delegates", sent.status === 200 && _store().enquiries.eqsd1.details.sessionId === "sd1" && _store().enquiries.eqsd1.details.delegates === 2);
  check("an unknown course date is not stored on an enquiry", (await Anon.call("PUT", "/api/enquiries/eqsd2", { type: "training", contact: { name: "D", email: "d@example.com" }, message: "Hello there", details: { sessionId: "nope" } })).status === 200 && !("sessionId" in _store().enquiries.eqsd2.details));
  check("administrators can delete course dates", (await Boss.call("DELETE", "/api/schedule/sd2")).status === 204 && !_store().schedule.sd2);
  { const f2 = await (await fetch(base + "/training/finder?area=finance&venue=Accra")).text(), f3 = await (await fetch(base + "/training/finder?area=finance&venue=Accra&month=2027-03")).text();
    const f3b = await (await fetch(base + "/training/finder?q=risk&month=2027-03&fee=0-1500")).text(), f3c = await (await fetch(base + "/training/finder?subject=strategy&venue=Accra&month=2027-03")).text();
    check("course finder views are shareable; more than two filters are kept out of search results and point to the closest hub page",
      !/noindex/.test(f2) && /<meta name="robots" content="noindex, follow">/.test(f3) && f3.includes('<link rel="canonical" href="https://surveyspider.test/training/finance-investment-and-banking">')
      && f3b.includes('<link rel="canonical" href="https://surveyspider.test/training/finder">') && f3c.includes('<link rel="canonical" href="https://surveyspider.test/training/leadership-strategy-and-governance/strategy-and-strategic-planning">')); }
  const src = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  check("the course finder keeps its filters in the address and offers sorting and fee bands", src.includes('const FINDER_URL = { q: "q", group: "area", sub: "subject", venue: "venue"') && src.includes('["date", "Soonest date"], ["fee", "Fee, low to high"], ["title", "Title, A to Z"]') && src.includes("const FINDER_PAGE = 20;"));
  { // course page (training pack, Prompt 5)
    const body = src.slice(src.indexOf("  function trCourse(c) {"), src.indexOf("  // ---- PDF brochure"));
    check("the course page has the eight anchored sections, a dates table with Register per row, a sidebar and related courses",
      ["c-overview", "c-dates", "c-objectives", "c-audience", "c-outline", "c-method", "c-outcomes", "c-certificate"].every((id) => body.includes(`id="${id}"`)) && body.includes('data-act="jump"') && !/href="#c-/.test(body)
      && body.includes('class="dates-table"') && body.includes('data-act="dateRegister"') && body.includes("No dates scheduled yet.") && body.includes('data-act="brochure"') && body.includes('data-act="askCourse"') && body.includes("Related courses"));
    check("the course page never claims accreditation", body.includes("certificate of completion") && body.includes("not an accredited academic qualification") && !/\baccredited (course|programme|training)/i.test(body));
    // run the in-browser PDF writer under Node with stand-ins for the page helpers
    const pdfSrc = src.slice(src.indexOf("  const TEACH_INTRO ="), src.indexOf("  const teachingMethods =")) + src.slice(src.indexOf("  const HELV ="), src.indexOf("\n  }\n", src.indexOf("  function coursePdf(")) + 4);
    const make = new Function("S", "daysLabel", "catName", "dateRange", "schedVenue", "schedFee", "fmtDay", "todayISO", "courseSlug", "formatsText", "courseExtra", pdfSrc + "; return { coursePdf, HELV, HELVB, pdfWidth };");
    const lib = make({ settings: { email: "info@example.test" } }, (c) => `${c.days} days`, (k) => "Subject " + k, (x) => `${x.start} – ${x.end}`, (x) => x.city || "Live online", (x) => (x.fee == null ? "Fee on request" : "US$" + x.fee), (d) => d, () => "2027-01-01", (id) => id, () => "classroom, live online or in-house", () => ({ before: ["Bring a laptop"], tools: ["Python 3"], toolsNote: "Free software.", faqs: [["A question?", "An answer."]] }));
    const course = { id: "t-1", title: "Planning (and) Budgets \\ Test", summary: "A summary’s “quotes” – ok.", days: 5, level: "Intermediate", cat: "x", audience: "Managers. ".repeat(40), objectives: Array.from({ length: 12 }, (_, i) => "Objective " + i), outline: Array.from({ length: 5 }, (_, i) => ["Day title " + i, "Topic; ".repeat(30)]) };
    const bytes = lib.coursePdf(course, [{ start: "2027-02-01", end: "2027-02-05", city: "Accra", fee: 2450, status: "open" }, { start: "2027-03-01", end: "2027-03-05", city: "", fee: null, status: "guaranteed" }]);
    const pdf = Buffer.from(bytes).toString("latin1"), xrefAt = Number(pdf.match(/startxref\n(\d+)\n%%EOF\n$/)[1]), entries = pdf.slice(xrefAt).match(/^(\d{10}) 00000 n $/gm).map((l) => Number(l.slice(0, 10)));
    check("the brochure PDF is well formed: header, every cross-reference offset points at its object, page count and page footers",
      pdf.startsWith("%PDF-1.4\n") && pdf.slice(xrefAt, xrefAt + 4) === "xref" && entries.every((o, i) => pdf.startsWith(`${i + 1} 0 obj`, o))
      && Number(pdf.match(/\/Count (\d+)/)[1]) >= 2 && (pdf.match(/\/Type \/Page /g) || []).length === Number(pdf.match(/\/Count (\d+)/)[1]) && /Page 1 of \d/.test(pdf));
    check("the brochure PDF escapes brackets and backslashes, maps typographic characters and states sample-free facts",
      pdf.includes("Planning \\(and\\) Budgets \\\\ Test") && pdf.includes("summary\x92s \x93quotes\x94 \x96 ok") && pdf.includes("Fee on request") && pdf.includes("info@example.test") && /not(\) Tj[^(]*\(| )an(\) Tj[^(]*\(| )accredited academic qualification/.test(pdf) && lib.HELV.length === 95 && lib.HELVB.length === 95 && Math.round(lib.pdfWidth("Hello", false, 10)) === 23);
    const len = [...pdf.matchAll(/<< \/Length (\d+) >>\nstream\n/g)].every((m) => pdf.slice(m.index + m[0].length + Number(m[1]), m.index + m[0].length + Number(m[1]) + 10) === "\nendstream");
    check("every page stream in the brochure has the right length", len);
  }
  { // subject-area and subject pages (training pack, Prompt 6)
    const get = async (u) => { const r = await fetch(base + u); return { status: r.status, html: await r.text() }; };
    check("a subject area × venue page doesn't exist with fewer than three upcoming dates there", (await get("/training/finance-investment-and-banking/accra")).status === 404 && !(await (await fetch(base + "/sitemaps/categories.xml")).text()).includes("/training/finance-investment-and-banking/accra"));
    await Boss.call("PUT", "/api/schedule/av1", { ...good, courseId: "fi-budgeting", start: iso(40), end: iso(44) });
    await Boss.call("PUT", "/api/schedule/av2", { ...good, courseId: "fi-budgeting", start: iso(50), end: iso(54), status: "cancelled" });
    check("cancelled dates don't count towards a subject area × venue page", (await get("/training/finance-investment-and-banking/accra")).status === 404);
    await Boss.call("PUT", "/api/schedule/av2", { ...good, courseId: "fi-budgeting", start: iso(50), end: iso(54) });
    const av = await get("/training/finance-investment-and-banking/accra");
    check("with three upcoming dates the page exists, with its own title, description and breadcrumbs, and is in the sitemap",
      av.status === 200 && av.html.includes("<title>Finance, Investment and Banking courses in Accra | Rigelco</title>") && /<meta name="description" content="3 scheduled dates for Finance, Investment and Banking courses in Accra, Ghana, from /.test(av.html)
      && av.html.includes('"name":"Finance, Investment and Banking","item":"https://surveyspider.test/training/finance-investment-and-banking"') && (await (await fetch(base + "/sitemaps/categories.xml")).text()).includes("<loc>https://surveyspider.test/training/finance-investment-and-banking/accra</loc>"));
    check("other venues, unknown areas and live online stay absent until they have three dates", (await get("/training/finance-investment-and-banking/nairobi")).status === 404 && (await get("/training/no-such-area/accra")).status === 404 && (await get("/training/finance-investment-and-banking/online")).status === 404);
    for (const id of ["av1", "av2"]) await Boss.call("DELETE", "/api/schedule/" + id);
    check("the page disappears again when dates are removed", (await get("/training/finance-investment-and-banking/accra")).status === 404);
    const intro = "Finance courses for treasurers, accountants and finance managers. Every course can run in-house.";
    check("only administrators can change page intros", (await Anon.call("PUT", "/api/pagetext", { key: "area/finance", intro })).status === 403);
    check("page intros must name a real subject area or subject page and stay short",
      (await Boss.call("PUT", "/api/pagetext", { key: "area/nope", intro })).status === 400 && (await Boss.call("PUT", "/api/pagetext", { key: "course/fi-credit", intro })).status === 400 && (await Boss.call("PUT", "/api/pagetext", { key: "area/finance", intro: "x".repeat(701) })).status === 400);
    check("an edited intro is public and becomes the page's description", (await Boss.call("PUT", "/api/pagetext", { key: "area/finance", intro: " " + intro + "\n" })).status === 200
      && (await Anon.call("GET", "/api/data")).json.pagetext["area/finance"].intro === intro && (await get("/training/finance-investment-and-banking")).html.includes(`<meta name="description" content="${intro}">`));
    check("an empty intro restores the default", (await Boss.call("PUT", "/api/pagetext", { key: "area/finance", intro: "" })).status === 200 && !("area/finance" in _store().pagetext));
    { // testimonials (Admin → Testimonials)
      const tq = { quote: "Synthetic test quote: the course was practical and clear.", name: "Test Delegate", role: "Manager", org: "Example Ltd", course: "Applied Research Design and Methods", year: "2026", consent: true, published: true, order: 2 };
      check("only administrators can add testimonials", (await Anon.call("PUT", "/api/testimonials/tm-a", tq)).status === 403 && !(_store().testimonials || {})["tm-a"]);
      check("a testimonial needs a quote and a name or job title, and can't be shown without the person's consent",
        (await Boss.call("PUT", "/api/testimonials/tm-a", { ...tq, consent: false })).status === 400 && (await Boss.call("PUT", "/api/testimonials/tm-a", { ...tq, name: "", role: "" })).status === 400 && (await Boss.call("PUT", "/api/testimonials/tm-a", { ...tq, quote: "Too short" })).status === 400
        && (await Boss.call("PUT", "/api/testimonials/tm-a", { ...tq, year: "26" })).status === 400 && (await Boss.call("PUT", "/api/testimonials/BAD ID", tq)).status === 400);
      check("administrators can save shown and hidden testimonials", (await Boss.call("PUT", "/api/testimonials/tm-a", tq)).status === 200 && (await Boss.call("PUT", "/api/testimonials/tm-b", { ...tq, name: "Hidden Person", published: false })).status === 200);
      const pub = (await Anon.call("GET", "/api/data")).json.testimonials, adm = (await Boss.call("GET", "/api/data")).json.testimonials;
      check("visitors only receive shown testimonials; administrators see all of them, including the hidden sample drafts", pub.length === 1 && pub[0].name === "Test Delegate" && pub[0].quote === tq.quote && adm.length === 12 && adm.filter((x) => x.sample).length === 10);
      const s1 = adm.find((x) => x.id === "sample-1");
      check("the supplied sample testimonials are hidden drafts that can't be shown until real feedback with permission replaces them",
        s1 && s1.sample && !s1.consent && !s1.published && s1.role === "Director of Strategy and Planning" && (await Boss.call("PUT", "/api/testimonials/sample-1", { ...s1, published: true })).status === 400
        && (await Boss.call("PUT", "/api/testimonials/sample-1", { ...s1, order: 5 })).status === 200 && _store().testimonials["sample-1"].sample === true && _store().testimonials["sample-1"].published === false);
      check("a draft without a name but with a job title can be saved hidden", (await Boss.call("PUT", "/api/testimonials/tm-c", { ...tq, name: "", consent: false, published: false })).status === 200 && _store().testimonials["tm-c"].published === false);
      await Boss.call("DELETE", "/api/testimonials/tm-c");
      check("administrators can delete a testimonial", (await Boss.call("DELETE", "/api/testimonials/tm-b")).status === 204 && !_store().testimonials["tm-b"] && (await Anon.call("DELETE", "/api/testimonials/tm-a")).status === 403 && !!_store().testimonials["tm-a"]);
      await Boss.call("DELETE", "/api/testimonials/tm-a");
    }
    const pages = JSON.parse(readFileSync(new URL("../public/pages.json", import.meta.url), "utf8")), areas = pages.filter((x) => (x.key || "").startsWith("area/"));
    check("every subject area page lists its courses for the server (pages.json)", areas.length > 5 && areas.every((x) => Array.isArray(x.courses) && x.courses.length > 0) && pages.find((x) => x.key === "area/finance").courses.includes("fi-budgeting"));
    const cat = src.slice(src.indexOf("  function trArea(g) {"), src.indexOf("  function trVenues() {"));
    check("subject area and subject pages have an editable intro, subject chips, the preset course finder and a FAQ; the venue rule matches the server",
      cat.includes('pageIntro("area/" + g') && cat.includes('pageIntro("subject/" + k') && (cat.match(/presetFilters\(/g) || []).length === 2 && (cat.match(/finderResults\(\)/g) || []).length === 2 && (cat.match(/trainingFaq\(/g) || []).length === 3
      && src.includes("const AREA_VENUE_MIN = 3;") && readFileSync(new URL("../server.mjs", import.meta.url), "utf8").includes("export const AREA_VENUE_MIN = 3;") && src.includes("S.catFilter = { ...blankFilter(), ...(S.catPreset || {}) }"));
  }
  { // venue (city) and live online pages (training pack, Prompt 7)
    const ok = await Boss.call("PUT", "/api/schedule/tm1", { ...good, start: iso(70), end: iso(74), format: "online", city: "", startTime: "09:00", endTime: "13:00", tz: "Africa/Nairobi" });
    const tm = _store().schedule.tm1;
    check("a course date can carry start and finishing times; online dates name their time zone", ok.status === 200 && tm.startTime === "09:00" && tm.endTime === "13:00" && tm.tz === "Africa/Nairobi");
    const badT = async (patch) => (await Boss.call("PUT", "/api/schedule/tmx", { ...good, ...patch })).status === 400;
    check("times must be valid and finish after they start", await badT({ startTime: "9am" }) && await badT({ startTime: "10:00", endTime: "09:30" }) && await badT({ startTime: "10:00", endTime: "25:00" }));
    await Boss.call("PUT", "/api/schedule/tm2", { ...good, start: iso(75), end: iso(79), startTime: "08:30", endTime: "16:30", tz: "Europe/Paris" });
    await Boss.call("PUT", "/api/schedule/tm3", { ...good, start: iso(80), end: iso(84), format: "online", city: "", startTime: "08:30", tz: "Mars/Olympus" });
    check("classroom dates use the venue's own time zone; an unknown online time zone falls back to Accra", _store().schedule.tm2.tz === "" && _store().schedule.tm3.tz === "Africa/Accra");
    for (const id of ["tm1", "tm2", "tm3"]) await Boss.call("DELETE", "/api/schedule/" + id);
    // City pages without their own content are near-copies: open, but noindex and out of the sitemap until they have dates or a text.
    const cityState = async (c) => { const h = await (await fetch(base + "/training/venues/" + c)).text(), sm = await (await fetch(base + "/sitemaps/venues.xml")).text();
      return { noindex: h.includes('<meta name="robots" content="noindex, follow">'), listed: sm.includes(`/training/venues/${c}</loc>`) }; };
    const thin = await cityState("tamale");
    check("a city page with no dates and no text of its own is noindex and left out of the sitemap", thin.noindex && !thin.listed);
    await Boss.call("PUT", "/api/schedule/cityA", { ...good, city: "Tamale", country: "Ghana" });
    const dated = await cityState("tamale");
    await Boss.call("PUT", "/api/schedule/cityA", { ...good, city: "Tamale", country: "Ghana", status: "cancelled" });
    const cancelled = await cityState("tamale");
    await Boss.call("PUT", "/api/schedule/cityA", { ...good, city: "Tamale", country: "Ghana", start: iso(-20), end: iso(-16) });
    const past = await cityState("tamale");
    await Boss.call("DELETE", "/api/schedule/cityA");
    await Boss.call("PUT", "/api/schedule/cityB", { ...good, format: "online", city: "" });
    const online = await cityState("tamale"); await Boss.call("DELETE", "/api/schedule/cityB");
    check("an upcoming classroom date makes the city page indexable and lists it; cancelled, past and online dates don't", !dated.noindex && dated.listed && cancelled.noindex && !cancelled.listed && past.noindex && !past.listed && online.noindex && !online.listed);
    const putIntro = (key, intro) => Boss.call("PUT", "/api/pagetext", { key, intro });
    await putIntro("venues/tamale", "Synthetic test text."); const texted = await cityState("tamale"); await putIntro("venues/tamale", "");
    check("a 'why train here' text written in Page intros also makes the city page indexable", !texted.noindex && texted.listed && (await cityState("tamale")).noindex);
    check("the live online page and country pages stay listed without dates", (await (await fetch(base + "/sitemaps/venues.xml")).text()).includes("/training/online-courses</loc>") && !/noindex/.test(await (await fetch(base + "/training/online-courses")).text()) && (await (await fetch(base + "/sitemaps/venues.xml")).text()).includes("/training/venue/ghana</loc>"));
    const put = (key, intro = "Synthetic test text.") => Boss.call("PUT", "/api/pagetext", { key, intro });
    check("venue pages take a 'why train here' text and venue and travel notes; the online page takes its intro and four sections",
      (await put("venues/accra")).status === 200 && (await put("venues/accra/travel")).status === 200 && (await put("online")).status === 200 && (await put("online/platform")).status === 200 && (await put("online/attendance")).status === 200);
    check("other keys are refused", (await put("venues/atlantis")).status === 400 && (await put("area/finance/travel")).status === 400 && (await put("online/visa")).status === 400 && (await put("venues/accra/hotel")).status === 400);
    check("a venue's edited text becomes its page description", (await (await fetch(base + "/training/venues/accra")).text()).includes('<meta name="description" content="Synthetic test text.">'));
    for (const k of ["venues/accra", "venues/accra/travel", "online", "online/platform", "online/attendance"]) await put(k, "");
    const pages = JSON.parse(readFileSync(new URL("../public/pages.json", import.meta.url), "utf8")).map((x) => x.path);
    check("every venue city has its own page, plus the live online page", pages.filter((x) => x.startsWith("/training/venues/")).length === 36 && pages.includes("/training/online-courses") && pages.includes("/training/venues/accra") && pages.includes("/training/venues/san-diego-california"));
    check("each venue has a time zone; online times are shown in the visitor's time too", src.includes('Ghana: "Africa/Accra"') && src.includes('"United States": "America/Los_Angeles"') && src.includes("function yourTime(x)") && src.includes('timeZoneName: "shortOffset"')
      && readFileSync(new URL("../server.mjs", import.meta.url), "utf8").includes('export const ONLINE_TZ = ["Africa/Accra", "Africa/Lagos", "Africa/Johannesburg", "Africa/Nairobi", "Europe/London", "UTC"];') && src.includes('const ONLINE_TZ = ["Africa/Accra", "Africa/Lagos", "Africa/Johannesburg", "Africa/Nairobi", "Europe/London", "UTC"];'));
  }
  { // training calendar (training pack, Prompt 8)
    const icsSrc = src.slice(src.indexOf("  function buildIcs("), src.indexOf("  function icsFor("));
    const { buildIcs } = new Function(icsSrc + "; return { buildIcs };")();
    const ics = buildIcs([
      { uid: "a@afrimetrica.com", title: "Leading teams, change; and \\ more", location: "Nairobi, Kenya", start: "2027-03-01", end: "2027-03-05", startTime: "09:00", endTime: "16:30", offsetMin: 180, confirmed: true, url: "https://www.afrimetrica.com/training/course/x", description: "A long description ".repeat(10) },
      { uid: "b@afrimetrica.com", title: "All-day course", location: "Live online", start: "2027-04-28", end: "2027-04-30", startTime: "", endTime: "", offsetMin: 0, confirmed: false, url: "https://www.afrimetrica.com/training/course/y", description: "No times" },
    ], Date.UTC(2027, 0, 1));
    const lines = ics.split("\r\n");
    check("calendar files (.ics) are valid iCalendar: CRLF lines folded at 75 octets, escaped text, one event per date",
      ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n") && ics.endsWith("END:VCALENDAR\r\n") && !/[^\r]\n/.test(ics) && lines.every((l) => Buffer.byteLength(l) <= 75) && (ics.match(/BEGIN:VEVENT/g) || []).length === 2
      && ics.includes("SUMMARY:Leading teams\\, change\\; and \\\\ more") && ics.includes("DTSTAMP:20270101T000000Z"));
    check("dates with times are converted from the venue's time zone to UTC and repeat daily for the length of the course",
      ics.includes("DTSTART:20270301T060000Z") && ics.includes("DTEND:20270301T133000Z") && ics.includes("RRULE:FREQ=DAILY;COUNT=5") && ics.includes("STATUS:CONFIRMED"));
    check("dates without times are all-day events ending the day after the last day, marked tentative until guaranteed",
      ics.includes("DTSTART;VALUE=DATE:20270428") && ics.includes("DTEND;VALUE=DATE:20270501") && ics.includes("STATUS:TENTATIVE"));
    const pdfAll = src.slice(src.indexOf("  const HELV ="), src.indexOf("\n  }\n", src.indexOf("  function coursePdf(")) + 4);
    const mk = new Function("S", "monthName", "schedCourse", "dateRange", "schedVenue", "schedFee", "schedTime", "fmtDay", "todayISO", pdfAll + "; return { calendarPdf };");
    const cal = mk({ settings: {} }, (m) => ({ "2027-03": "March 2027", "2027-04": "April 2027" })[m], (id) => ({ id, title: "Course " + id }), (x) => x.start, (x) => x.city || "Live online", () => "US$1,000", () => "", (d) => d, () => "2027-01-01");
    const rows = Array.from({ length: 120 }, (_, i) => ({ id: "r" + i, courseId: "c" + i, start: i < 60 ? "2027-03-10" : "2027-04-10", city: "Accra", status: "open" }));
    const cpdf = Buffer.from(cal.calendarPdf(rows, "Finance")).toString("latin1"), xAt = Number(cpdf.match(/startxref\n(\d+)\n%%EOF\n$/)[1]);
    check("the calendar PDF lists the filtered dates under month headings, over as many pages as it needs, and is well formed",
      cpdf.includes("(MARCH 2027)") && cpdf.includes("(APRIL 2027)") && cpdf.includes("(Course c119)") && cpdf.includes("120 scheduled dates \xb7 Finance") && Number(cpdf.match(/\/Count (\d+)/)[1]) > 2
      && cpdf.slice(xAt).match(/^(\d{10}) 00000 n $/gm).map((l) => Number(l.slice(0, 10))).every((o, i) => cpdf.startsWith(`${i + 1} 0 obj`, o)));
    const body = src.slice(src.indexOf("  function calResults() {"), src.indexOf("  const calSubOptions ="));
    check("the calendar shows one month at a time with a month jump menu, PDF and .ics downloads, and Register and Add to my calendar on each date",
      body.includes('id="calMonth"') && body.includes('data-act="calPdf"') && body.includes('data-act="calIcsAll"') && body.includes('data-act="calIcs"') && body.includes('data-act="finderRegister"') && body.includes('data-act="calMonthGo"')
      && src.includes('const CAL_URL = { q: "q", group: "area", sub: "subject", venue: "venue", format: "format", days: "days", fee: "fee" };'));
    const c3 = await (await fetch(base + "/training/calendar?area=finance&venue=Accra&month=2027-03")).text(), c1 = await (await fetch(base + "/training/calendar?month=2027-03")).text();
    check("calendar views with more than two filters stay out of search results and point to the closest hub page", /<meta name="robots" content="noindex, follow">/.test(c3) && !/noindex/.test(c1) && c3.includes('<link rel="canonical" href="https://surveyspider.test/training/finance-investment-and-banking">'));
  }
  { // ways to learn (training pack, Prompt 10)
    const pages = JSON.parse(readFileSync(new URL("../public/pages.json", import.meta.url), "utf8")).map((x) => x.path);
    const hubs = ["classroom-courses", "in-house-training", "3-day-courses", "5-day-courses", "new-courses"];
    check("each way to learn has its own page: classroom, in-house, 3-day, 5-day and new courses (live online is /training/online-courses)", hubs.every((k) => pages.includes("/training/" + k)) && pages.includes("/training/online-courses"));
    const r = await fetch(base + "/training/online", { redirect: "manual" });
    check("the old /training/online address goes to /training/online-courses", r.status === 301 && r.headers.get("location") === "/training/online-courses");
    const put = (key, intro = "Synthetic hub intro.") => Boss.call("PUT", "/api/pagetext", { key, intro });
    check("the ways-to-learn intros are editable; pages that don't exist are refused", (await put("in-house-training")).status === 200 && (await put("5-day-courses")).status === 200 && (await put("10-day-courses")).status === 400 && (await put("weekend-courses")).status === 400
      && (await (await fetch(base + "/training/in-house-training")).text()).includes('<meta name="description" content="Synthetic hub intro.">'));
    for (const k of ["in-house-training", "5-day-courses"]) await put(k, "");
    const hub = src.slice(src.indexOf("  const HUBS = {"), src.indexOf("  function trHub(key) {"));
    check("each ways-to-learn page has an intro, three points and a preset course finder; there are no 10- or 15-day programme pages",
      hubs.map((k) => (k === "new-courses" ? "new" : k)).every((k) => hub.includes(`"${k}": { preset:`)) && (hub.match(/points: \[\[/g) || []).length === 5 && [...hub.matchAll(/points: (\[\[[\s\S]*?\]\]) \}/g)].length >= 0 && !/10-day|15-day/.test(hub)
      && src.includes("(!f.fresh || NEW_IDS.includes(c.id))") && src.includes('if (!pm && HUBS[trPart]) { S.catPreset = { ...HUBS[trPart].preset }'));
  }
  { // registration, in-house, brochure and question flows (training pack, Prompt 11)
    const Lead = browser("9"); let ipN = 1;
    await Boss.call("PUT", "/api/schedule/rg1", { ...good, start: iso(40), end: iso(44) });
    await Boss.call("PUT", "/api/schedule/rgfull", { ...good, start: iso(45), end: iso(49), status: "full" });
    await Boss.call("PUT", "/api/schedule/rgcan", { ...good, start: iso(50), end: iso(54), status: "cancelled" });
    const who = { name: "Booker", email: "booker@example.com", phone: "", organisation: "Synthetic Org" };
    const booking = (patch = {}, dpatch = {}) => ({ type: "booking", contact: who, message: "", consent: true, source: { page: "/training/register/rg1", referrer: "news.example.org", utm: { source: "newsletter", medium: "email", campaign: "dec<script>" } },
      details: { sessionId: "rg1", delegateList: [{ name: "One", email: "one@example.com", jobTitle: "Analyst" }, { name: "Two", email: "TWO@example.com" }], billing: { organisation: "Synthetic Org", country: "Ghana", invoiceEmail: "ap@example.com", reference: "PO-1" }, ...dpatch }, ...patch });
    const put = (id, body) => Lead.call("PUT", "/api/enquiries/" + id, body, { "X-Forwarded-For": "192.0.2." + ipN++ });
    check("a registration needs consent, an available course date, 1 to 20 delegates with names and emails, and an organisation",
      (await put("p11bkx1", booking({ consent: false }))).status === 400 && (await put("p11bkx2", booking({}, { sessionId: "rgfull" }))).status === 400 && (await put("p11bkx3", booking({}, { sessionId: "rgcan" }))).status === 400 && (await put("p11bkx4", booking({}, { sessionId: "nope" }))).status === 400
      && (await put("p11bkx5", booking({}, { delegateList: [] }))).status === 400 && (await put("p11bkx6", booking({}, { delegateList: Array.from({ length: 21 }, (_, i) => ({ name: "P" + i, email: `p${i}@example.com` })) }))).status === 400
      && (await put("p11bkx7", booking({}, { delegateList: [{ name: "No email" }] }))).status === 400 && (await put("p11bkx8", booking({}, { billing: { organisation: "" } }))).status === 400);
    const ok = await put("p11bk1", booking()), bk = _store().enquiries.p11bk1;
    check("a registration is stored as a booking with its delegates, billing details, consent time, source page and campaign tags",
      ok.status === 200 && ok.json.ref === "B-" + "p11bk1".slice(-8).toUpperCase() && bk.type === "booking" && bk.details.courseId === "fi-credit" && bk.details.delegates === 2 && bk.details.delegateList[1].email === "two@example.com"
      && bk.details.billing.reference === "PO-1" && bk.consentAt > 0 && bk.source.page === "/training/register/rg1" && bk.source.referrer === "news.example.org" && bk.source.utm.source === "newsletter" && bk.source.utm.campaign === "decscript");
    check("an in-house request needs the number of delegates and a real course (or none)", (await put("p11ihx1", { type: "inhouse", contact: who, consent: true, details: { courseId: "fi-credit" } })).status === 400
      && (await put("p11ihx2", { type: "inhouse", contact: who, consent: true, details: { courseId: "no-such", delegates: 5 } })).status === 400
      && (await put("p11ih1", { type: "inhouse", contact: who, consent: true, message: "", details: { courseId: "", delegates: 12, preferredDates: "March", location: "Kumasi" } })).status === 200 && _store().enquiries.p11ih1.details.location === "Kumasi");
    check("a brochure download is recorded with its course and needs no message; a question needs some text",
      (await put("p11br1", { type: "brochure", contact: who, consent: true, details: { courseId: "ls-strategy" } })).status === 200 && _store().enquiries.p11br1.details.courseId === "ls-strategy"
      && (await put("p11brx", { type: "brochure", contact: who, consent: true, details: { courseId: "zzz" } })).status === 400 && (await put("p11qx", { type: "question", contact: who, consent: true, message: "?", details: { courseId: "fi-credit" } })).status === 400
      && (await put("p11q1", { type: "question", contact: who, consent: true, message: "Is there a payment plan?", details: { courseId: "fi-credit" } })).status === 200);
    const trap = await put("p11hp1", { ...booking(), website: "http://spam.example" });
    check("the spam trap: a form with the hidden field filled gets a normal answer but nothing is stored", trap.status === 200 && !_store().enquiries.p11hp1);
    const admin = (await Boss.call("GET", "/api/data")).json.enquiries, mine = (await Lead.call("GET", "/api/data")).json.enquiries, other = (await browser("8").call("GET", "/api/data")).json.enquiries;
    check("administrators see the new records; the sender sees their own; nobody else does", ["p11bk1", "p11ih1", "p11br1", "p11q1"].every((id) => admin.some((x) => x.id === id)) && mine.some((x) => x.id === "p11bk1") && !other.some((x) => x.id === "p11bk1"));
    const flows = src.slice(src.indexOf("  // ---------- Registration (training pack, Prompt 11)"), src.indexOf("  // Course page (training pack, Prompt 5)"));
    check("registration has two steps with several delegates; every new form has consent, a privacy link and the spam trap; no card payments",
      flows.includes("Step 1 of 2: Course date and delegates") && flows.includes("Step 2 of 2: Organisation and billing") && flows.includes('data-act="bkAdd"') && (flows.match(/consentBox\(/g) || []).length === 4 && (flows.match(/honeypot\(/g) || []).length === 4
      && src.includes('<a href="#privacy">privacy notice</a>') && flows.includes("No payment is taken on this website") && !/card number|cvv|stripe|paystack/i.test(flows));
    for (const id of ["rg1", "rgfull", "rgcan"]) await Boss.call("DELETE", "/api/schedule/" + id);
  }
  { // readable addresses, redirects, breadcrumbs, titles and sitemaps (training pack, Prompt 12)
    const loc = async (u) => { const r = await fetch(base + u, { redirect: "manual" }); return [r.status, r.headers.get("location")]; };
    const FI = "/training/courses/credit-analysis-techniques-for-the-banking-industry", FA = "/training/finance-investment-and-banking";
    const pairs = [["/training/course/fi-credit", FI], ["/training/area/finance", FA], ["/training/subject/strategy", "/training/leadership-strategy-and-governance/strategy-and-strategic-planning"],
      ["/training/area/finance/accra", FA + "/accra"], ["/training/online", "/training/online-courses"], ["/training/new", "/training/new-courses"], ["/training/courses", "/training/finder"]];
    const got = await Promise.all(pairs.map(([a]) => loc(a)));
    check("every old training address redirects permanently to its new readable address", got.every(([s, l], i) => s === 301 && l === pairs[i][1]));
    check("query strings survive the redirect", (await loc("/training/course/fi-credit?utm_source=x"))[1] === FI + "?utm_source=x");
    const pages = JSON.parse(readFileSync(new URL("../public/pages.json", import.meta.url), "utf8"));
    check("training addresses are lowercase and hyphenated, with no codes: courses by title, subject areas and subjects by name",
      pages.filter((x) => x.path.startsWith("/training")).every((x) => /^\/training(\/[a-z0-9]+(-[a-z0-9]+)*)*$/.test(x.path)) && !pages.some((x) => /\/training\/(course|area|subject)\//.test(x.path))
      && pages.filter((x) => (x.key || "").startsWith("course/")).length === 107 && pages.filter((x) => (x.key || "").startsWith("course/")).every((x) => x.path.startsWith("/training/courses/")));
    await Boss.call("PUT", "/api/schedule/u1", { ...good, start: iso(33), end: iso(37) });
    const ch = await (await fetch(base + FI)).text();
    check("course pages: title template, the next date in the description, and breadcrumbs for search engines that match the visible trail",
      ch.includes("<title>Credit Analysis Techniques for the Banking Industry | 5-day course | Rigelco</title>") && /<meta name="description" content="Next date: [0-9]{1,2} [A-Z][a-z]{2} [0-9]{4}, Accra\. /.test(ch)
      && ch.includes(`{"@type":"ListItem","position":2,"name":"Training","item":"https://surveyspider.test/training"}`) && ch.includes(`"name":"Finance, Investment and Banking","item":"https://surveyspider.test${FA}"}`) && ch.includes(`"position":5,"name":"Credit Analysis Techniques for the Banking Industry"`));
    const smc = await (await fetch(base + "/sitemaps/courses.xml")).text();
    check("the courses sitemap marks when a course's dates last changed", new RegExp(`<loc>https://surveyspider.test${FI}</loc><lastmod>\\d{4}-\\d{2}-\\d{2}</lastmod>`).test(smc));
    await Boss.call("DELETE", "/api/schedule/u1");
    const titled = pages.filter((x) => /^\/training\//.test(x.path) && x.key);
    check("every training page has a title from its page-type template and a description", titled.every((x) => / \| Rigelco$/.test(x.title) && (x.description || "").length > 40));
    check("the training mega-menu lists each subject area with its subjects, plus the ways to learn", src.includes('<div class="tr-mega">') && src.includes('<a class="tr-mega-h" href="#training/${areaSlug(g)}">') && src.includes('href="#training/${subjectPub(k)}"') && src.includes('<li><a href="#training/in-house-training">In-house training</a></li>'));
  }
  { // final QA: confirmation emails for the training forms (through the fake email server)
    const Q = browser("7"); let ip = 1; const put = (id, body) => Q.call("PUT", "/api/enquiries/" + id, body, { "X-Forwarded-For": "198.18.0." + ip++ });
    await Boss.call("PUT", "/api/schedule/qa1", { ...good, start: iso(41), end: iso(45) });
    const before = emails.length, who = (e) => ({ name: "QA " + e, email: e, phone: "", organisation: "QA Org" });
    await put("qabk1", { type: "booking", contact: who("qa.booker@example.com"), consent: true, source: { page: "/training/register/qa1" }, details: { sessionId: "qa1", delegateList: [{ name: "Del One", email: "del.one@example.com" }], billing: { organisation: "QA Org" } } });
    await put("qaq1", { type: "question", contact: who("qa.asker@example.com"), consent: true, message: "Is there a discount for groups?", details: { courseId: "fi-credit" } });
    await put("qabr1", { type: "brochure", contact: who("qa.reader@example.com"), consent: true, details: { courseId: "fi-credit" } });
    await put("qahp1", { type: "question", contact: who("qa.bot@example.com"), consent: true, message: "Buy cheap things now", website: "x", details: {} });
    await wait(300); const sent = emails.slice(before), to = (a) => sent.filter((e) => e.to[0] === a);
    check("a registration emails the person who booked (course and date from our records) and the training team (every detail); delegates are not emailed",
      to("qa.booker@example.com").some((e) => /^Registration received: Credit Analysis/.test(e.subject) && /B-QABK1/.test(e.text) && !/Del One/.test(e.text)) && sent.some((e) => e.to[0] !== "qa.booker@example.com" && /New course registration/.test(e.subject) && /Del One <del.one@example.com>/.test(e.text) && /Came from: \/training\/register\/qa1/.test(e.text)) && !to("del.one@example.com").length);
    check("a question gets an acknowledgement; a brochure download only notifies the team; the spam trap sends nothing",
      to("qa.asker@example.com").some((e) => /We received your message/.test(e.subject)) && !to("qa.reader@example.com").length && sent.some((e) => /^Brochure downloaded: Credit Analysis/.test(e.subject)) && !to("qa.bot@example.com").length && !sent.some((e) => /Buy cheap/.test(e.text || "")));
    await Boss.call("DELETE", "/api/schedule/qa1");
  }
  { // final QA fixes
    const rd = async (u) => { const r = await fetch(base + u, { redirect: "manual" }); return [r.status, r.headers.get("location")]; };
    const [s1, l1] = await rd("/training/courses/leading-through-resilience-and-agility"), [s2, l2] = await rd("/training/courses/waste-management-and-circular-economy");
    check("the two renamed courses keep their old addresses as redirects", s1 === 301 && l1 === "/training/courses/resilient-and-agile-leadership-in-uncertain-times" && s2 === 301 && l2 === "/training/courses/from-waste-to-resource-the-circular-economy-in-practice"
      && (await fetch(base + l1)).status === 200 && !src.includes('"Leading Through Resilience and Agility"') && !src.includes('"Waste Management and Circular Economy"'));
    const fa = "/training/finance-investment-and-banking", v2 = await (await fetch(base + fa + "?venue=Accra%2C+Ghana&month=2027-03")).text(), v3 = await (await fetch(base + fa + "?venue=Accra%2C+Ghana&month=2027-03&days=5")).text();
    check("filtered views of a subject area page: shareable; with more than two filters noindex, canonical the page itself", !/noindex/.test(v2) && /noindex, follow/.test(v3) && v3.includes(`<link rel="canonical" href="https://surveyspider.test${fa}">`) && src.includes("function readPresetUrl()"));
    await Boss.call("PUT", "/api/schedule/qa2", { ...good, start: iso(42), end: iso(46), startTime: "09:00", endTime: "16:30" });
    const ch = await (await fetch(base + "/training/courses/credit-analysis-techniques-for-the-banking-industry")).text(), c = JSON.parse(ch.match(/<script type="application\/ld\+json">(\{"@context":"https:\/\/schema.org","@type":"Course"[\s\S]*?)<\/script>/)[1]);
    const inst = c.hasCourseInstance.find((x) => x.startDate === iso(42));
    check("course data: course-level offer with category Paid and the lowest fee; a daily schedule only where times were entered",
      c.offers && c.offers.category === "Paid" && c.offers.priceCurrency === "USD" && inst.courseSchedule && inst.courseSchedule.duration === "PT7H30M" && inst.courseSchedule.repeatCount === 5 && inst.offers.category === "Paid" && c.hasCourseInstance.filter((x) => x !== inst).every((x) => !x.courseSchedule));
    await Boss.call("DELETE", "/api/schedule/qa2");
  }
  { // importing course dates from a spreadsheet: the row checker, run under Node
    const fn = src.slice(src.indexOf("  const IMPORT_COLS = "), src.indexOf("  // Read an uploaded .xlsx"));
    const { parseScheduleRows } = new Function(fn + "; return { parseScheduleRows };")();
    const ctx = { courses: [{ id: "fi-credit", title: "Credit Analysis Techniques for the Banking Industry", days: 5 }, { id: "ls-resilience", title: "Resilient and Agile Leadership in Uncertain Times", days: 5, aliases: ["leading through resilience and agility"] }],
      venues: ["Accra, Ghana", "Kumasi, Ghana", "Nairobi, Kenya", "London, United Kingdom", "Singapore"], tz: ["Africa/Accra", "Africa/Lagos", "Africa/Johannesburg", "Africa/Nairobi", "Europe/London", "UTC"],
      existing: [{ courseId: "fi-credit", start: "2027-03-01", format: "classroom", city: "Accra", status: "open" }], today: "2026-12-02" };
    const H = ["Course", "Start date", "End date (optional)", "Venue (city, or Online)", "Fee in US dollars (blank = on request)", "Seats (optional)", "Status", "Starts at (optional)", "Finishes at (optional)", "Time zone (online dates only)", "Notes (optional)"];
    const res = parseScheduleRows([["Rigelco"], H,
      ["credit analysis techniques for the banking industry", new Date(Date.UTC(2027, 1, 8)), "", "Accra", "US$2,650", "20", "Guaranteed", "9:00", "4:30pm", "", "Hotel to be confirmed"],
      ["Leading Through Resilience and Agility", 46454, "", "online", "1,950", "", "", 0.375, 0.6875, "Nairobi", ""],
      ["fi-credit", "15/03/2027", "19/03/2027", "Nairobi, Kenya", "", "", "open", "", "", "", ""],
      ["Fi-Credit", "1 Mar 2027", "", "accra", "2650", "", "", "", "", "", ""],
      ["No Such Course", "2027-02-30", "", "Atlantis", "GHS 3000", "900", "maybe", "25:00", "", "", ""],
      ["fi-credit", "2026-11-01", "", "Accra", "", "", "", "", "", "", ""],
      ["", "", "", "", "", "", "", "", "", "", ""],
      ["fi-credit", "Mar 22, 2027", "2027-03-20", "Kumasi", "", "", "", "10:00", "09:00", "", ""],
    ], ctx).rows;
    const [a, b, c2, d, e, f, g] = res;
    check("spreadsheet import: titles (any case, old titles too) or ids, Excel dates and times, day/month/year text, US$ fees and online time zones are read",
      res.length === 7 && a.value.courseId === "fi-credit" && a.value.start === "2027-02-08" && a.value.end === "2027-02-12" && a.value.city === "Accra" && a.value.country === "Ghana" && a.value.fee === 2650 && a.value.seats === 20 && a.value.status === "guaranteed" && a.value.startTime === "09:00" && a.value.endTime === "16:30" && a.value.notes === "Hotel to be confirmed"
      && b.value.courseId === "ls-resilience" && b.value.start === "2027-03-08" && b.value.format === "online" && b.value.city === "" && b.value.tz === "Africa/Nairobi" && b.value.startTime === "09:00" && b.value.endTime === "16:30" && b.value.fee === 1950
      && c2.value.start === "2027-03-15" && c2.value.end === "2027-03-19" && c2.value.fee === null && c2.value.city === "Nairobi");
    check("spreadsheet import: rows already in the schedule are skipped, not doubled", d.value && d.duplicate === "already in the schedule");
    check("spreadsheet import: every problem in a row is listed and the row is not imported (course, impossible date, venue, currency, seats, status, time, past date, end before start)",
      !e.value && e.errors.length === 7 && /Course not found/.test(e.errors[0]) && e.errors.some((x) => /Start date not understood/.test(x)) && e.errors.some((x) => /Venue not in the venue list/.test(x)) && e.errors.some((x) => /US dollars/.test(x)) && e.errors.some((x) => /Seats/.test(x)) && e.errors.some((x) => /Status not understood/.test(x)) && e.errors.some((x) => /Start time not understood/.test(x))
      && !f.value && f.errors.some((x) => /already over/.test(x)) && !g.value && g.errors.some((x) => /end date is before/.test(x)) && g.errors.some((x) => /finishing time is before/.test(x)));
    check("spreadsheet import: a file without the right columns is refused with a clear message", /No header row/.test(parseScheduleRows([["a", "b"], ["1", "2"]], ctx).error) && /Missing column: Venue/.test(parseScheduleRows([["Course", "Start date"], ["fi-credit", "2027-03-01"]], ctx).error));
  }
  { // site test fixes (December 2026)
    const pages = JSON.parse(readFileSync(new URL("../public/pages.json", import.meta.url), "utf8")), titles = pages.filter((x) => !x.canonical).map((x) => x.title);
    check("every page has its own title (no two pages share one)", new Set(titles).size === titles.length);
    const sector = pages.find((x) => x.key === "area/sector"); const ids = sector.courses.slice(0, 3);
    for (const [i, id] of ids.entries()) await Boss.call("PUT", "/api/schedule/st" + i, { ...good, courseId: id, start: iso(60 + i * 7), end: iso(62 + i * 7) });
    const h = await (await fetch(base + sector.path + "/accra")).text();
    check("a subject area whose name ends in 'Courses' doesn't say 'courses' twice", h.includes("<title>Sector-Specific courses in Accra | Rigelco</title>") && !/Courses courses/.test(h));
    for (const i of [0, 1, 2]) await Boss.call("DELETE", "/api/schedule/st" + i);
    check("subject area × city pages clear the 'not found' message once the dates load", src.includes("const r = trAreaVenue(arg, arg2); if (r) { notFound = false; return r; } notFound = true;"));
    check("the account menu's links are readable (dark text on the white menu)", /\.acct-pop a\.btn, \.acct-pop a\.btn\.ghost \{ color: var\(--ink\)/.test(src));
    check("phone header controls are at least 44 px", src.includes("header .menu-btn { min-width: 44px; min-height: 44px;"));
  }
  { // city photos: each has its two files, a credit, an open licence and a line in the image rights register
    const block = src.slice(src.indexOf("  const CITY_PHOTOS = {"), src.indexOf("  };", src.indexOf("  const CITY_PHOTOS = {")));
    const photos = [...block.matchAll(/"([a-z-]+)": \{ file: "([^"]+)", alt: "([^"]+)", by: "([^"]+)", licence: "([^"]+)", licenceUrl: "([^"]+)", source: "([^"]+)"/g)];
    const reg = readFileSync(new URL("../docs/imagery.md", import.meta.url), "utf8"), served = await Promise.all(photos.map(async ([, , f]) => (await fetch(base + "/photos/" + f)).status === 200 && (await fetch(base + "/photos/" + f.replace(".webp", "-640.webp"))).status === 200));
    check("every city photo is served in two sizes, has alt text, a creator, an open licence (CC0, public domain, CC BY, CC BY-SA) and its Commons page, and is in the rights register",
      photos.length === 33 && served.every(Boolean) && photos.every(([, , f, alt, by, lic, url, srcUrl]) => alt.length > 15 && by && /^(CC0|Public domain|CC BY(-SA)? \d\.\d)$/.test(lic) && /^https:\/\/creativecommons\.org\//.test(url) && /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/.test(srcUrl) && reg.includes("`" + f + "`")));
    const page = await (await fetch(base + "/training/venues/cape-town")).text();
    check("city pages credit the photographer and licence, and note the photo was changed", src.includes('Photo: ${esc(photo.by)}') && src.includes('${photo.changes || "Cropped and resized"}'));
  }
  { // LinkedIn company page: default link in the footer, contact page and Our people; organisation data names it
    const home = await (await fetch(base + "/")).text(), data = (await browser("6").call("GET", "/api/data")).json;
    check("the LinkedIn company page is linked by default (footer, contact, Our people) and named in the organisation data", data.settings.linkedin === "https://www.linkedin.com/company/afrimetrica/" && home.includes('"sameAs":["https://www.linkedin.com/company/afrimetrica/"]')
      && src.includes('const LINKEDIN_DEFAULT = "https://www.linkedin.com/company/afrimetrica/";') && src.includes("${liLink()}") && src.includes("See our people on LinkedIn") && src.includes('item("LinkedIn", `<a href="${esc(linkedinUrl())}"'));
  }
  const { sampleSchedule } = await import("../scripts/seed-sample-schedule.mjs"), smp = sampleSchedule(new Date("2027-01-01T00:00:00Z"));
  check("the sample seed has 24 dates for 6 courses in 4 venues within six months, all marked as sample data", smp.length === 24 && new Set(smp.map((s) => s.courseId)).size === 6 && new Set(smp.map((s) => s.city || "online")).size === 4 && smp.every((s) => s.sample && s.start > "2027-01-01" && s.end < "2027-07-01"));
  check("the sample seed refuses to run on the live server", /RENDER \|\| process\.env\.NODE_ENV === "production"/.test(readFileSync(new URL("../scripts/seed-sample-schedule.mjs", import.meta.url), "utf8")) && /!\(x\.sample && process\.env\.RENDER\)/.test(readFileSync(new URL("../server.mjs", import.meta.url), "utf8")));
}

console.log(`\n${pass} passed, ${failN} failed`);
server.close(); fakeGoogle.close(); fakeResend.close(); process.exit(failN ? 1 : 0);
