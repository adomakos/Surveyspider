// Rigelco server for Render (or any Node 20+ host). Operated by Regelco International Ltd.
// Serves the single-page app, stores shared data in a JSON file, enforces who may change what,
// and calls Claude for the AI features with the server's own ANTHROPIC_API_KEY.
import http from "node:http";
import { readFileSync, existsSync, mkdirSync, writeFileSync, renameSync, readdirSync, copyFileSync, unlinkSync, statSync } from "node:fs";
import { createHash, createHmac, timingSafeEqual, randomBytes, scrypt as scryptCb } from "node:crypto";
import { promisify } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 10000;
const DATA_DIR = process.env.DATA_DIR || path.join(here, "data");
const ADMIN_CODE = process.env.ADMIN_CODE || "";
const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";
const AI_LIMIT = Number(process.env.AI_REQUESTS_PER_HOUR) || 40; // per visitor
const client = process.env.ANTHROPIC_API_KEY ? new Anthropic() : null;
// When Anthropic rejects the key, AI is switched off on the pages (me.ai = false) until a check succeeds.
// The check lists models, which costs nothing; it runs at start and every hour.
let aiKeyBadAt = 0;
const aiReady = () => !!client && !aiKeyBadAt;
async function checkAIKey() {
  if (!client) return;
  try { await client.models.list({ limit: 1 }); aiKeyBadAt = 0; }
  catch (e) { if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) { if (!aiKeyBadAt) console.error("Anthropic API key rejected: AI features are hidden until it is replaced."); aiKeyBadAt = Date.now(); } }
}
const scrypt = promisify(scryptCb);
// Sign-in. Google is optional: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to turn it on.
const GOOGLE_ID = process.env.GOOGLE_CLIENT_ID || "", GOOGLE_SECRET = process.env.GOOGLE_CLIENT_SECRET || "";
const GOOGLE_AUTH_URL = process.env.GOOGLE_AUTH_URL || "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = process.env.GOOGLE_TOKEN_URL || "https://oauth2.googleapis.com/token";
const PUBLIC_URL = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || "").replace(/\/+$/, "");
// When PUBLIC_URL is set (e.g. https://www.surveyspider.com), visitors on any other address
// (surveyspider.onrender.com, the bare domain) are sent there, so everyone uses one address.
const CANONICAL = (() => { try { return process.env.PUBLIC_URL ? new URL(process.env.PUBLIC_URL) : null; } catch (e) { return null; } })();
const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
const SESSION_DAYS = 30;
// Password-reset emails through Resend (https://resend.com). Off until RESEND_API_KEY is set.
const RESEND_KEY = process.env.RESEND_API_KEY || "";
const RESEND_URL = process.env.RESEND_API_URL || "https://api.resend.com/emails";
const EMAIL_FROM = process.env.EMAIL_FROM || "Rigelco <onboarding@resend.dev>";
const RESET_MINUTES = 60;
// The public contact address. Admin > Settings can override it; this is what shows until then.
const CONTACT_EMAIL = (process.env.CONTACT_EMAIL || "info@therigelco.com").trim();
const LINKEDIN_DEFAULT = "https://www.linkedin.com/company/afrimetrica/";
const publicSettings = () => ({ ...(db.settings || {}), email: (db.settings && db.settings.email) || CONTACT_EMAIL, linkedin: (db.settings && db.settings.linkedin) || LINKEDIN_DEFAULT });
// Online payments are not connected. Until PAYMENTS=on, responses record no reward and the site shows no prices.
const PAYMENTS = process.env.PAYMENTS === "on";
// Share-link limits per connection (IP address) per hour. Offices, campuses and mobile networks put many people
// behind one address, so these are generous; the bot check below stops scripted floods instead.
const LINK_PER_IP = Number(process.env.LINK_RESPONSES_PER_IP_HOUR) || 600;
const LINK_PER_IP_SURVEY = Number(process.env.LINK_RESPONSES_PER_IP_SURVEY_HOUR) || 300;
const LINK_MIN_SECONDS = Number(process.env.LINK_MIN_SECONDS) || 3; // a form sent sooner than this after it was opened is treated as a bot
const BACKUP_KEEP = Number(process.env.BACKUP_KEEP_DAYS) || 14;

// ---------- page ----------
// Google Search Console ownership check: paste only the code from Google's "HTML tag" method into
// Render → Environment as GOOGLE_SITE_VERIFICATION (it isn't secret; Google shows it in the page).
const GOOGLE_VERIFY = (process.env.GOOGLE_SITE_VERIFICATION || "").trim().replace(/^.*content="([^"]+)".*$/s, "$1");
// Bing Webmaster Tools works the same way (BING_SITE_VERIFICATION); Bing also feeds DuckDuckGo and Yahoo.
const BING_VERIFY = (process.env.BING_SITE_VERIFICATION || "").trim().replace(/^.*content="([^"]+)".*$/s, "$1");
const SITE_VERIFY = (/^[A-Za-z0-9_-]{10,100}$/.test(GOOGLE_VERIFY) ? `<meta name="google-site-verification" content="${GOOGLE_VERIFY}">` : "") + (/^[A-Za-z0-9]{10,100}$/.test(BING_VERIFY) ? `<meta name="msvalidate.01" content="${BING_VERIFY}">` : "");
const SHELL_HEAD = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="afrimetrica-server" content="1"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="description" content="Plan face-to-face and online surveys, compare results and train your team to use data for decisions across Africa. Discuss your project with Rigelco."><link rel="icon" type="image/svg+xml" href="/icon.svg">${SITE_VERIFY}<style>:root{color-scheme:light;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}body{margin:0;font:14px system-ui,-apple-system,"Segoe UI",sans-serif}img{max-width:100%}[hidden]{display:none!important}</style></head><body>`;
const INDEX_HTML = readFileSync(path.join(here, "public", "index.html"), "utf8");
// The page's one script and one stylesheet are sent as separate files named by their content (app.<hash>.js/.css) and
// cached for a year, so after the first visit a page load is only its HTML (about 20 KB instead of 786 KB).
const ASSETS = new Map();
const assetName = (body, ext) => `app.${createHash("sha256").update(body).digest("hex").slice(0, 16)}.${ext}`;
const SHELL_BODY = INDEX_HTML
  .replace(/<style>([\s\S]*?)<\/style>/, (_, css) => { const n = assetName(css, "css"); ASSETS.set(n, { type: "text/css; charset=utf-8", body: Buffer.from(css) }); return `<link rel="stylesheet" href="/${n}">`; })
  .replace(/<script>([\s\S]*?)<\/script>/, (_, js) => { const n = assetName(js, "js"); ASSETS.set(n, { type: "text/javascript; charset=utf-8", body: Buffer.from(js) }); return `<script src="/${n}" defer></script>`; });
const PAGE = SHELL_HEAD + SHELL_BODY + "</body></html>";
// Pages carry an ETag, so a browser that already has an unchanged page gets a short "not modified" answer.
function sendPage(req, res, status, html) {
  const tag = `W/"${createHash("sha1").update(html).digest("base64url").slice(0, 22)}"`;
  if (status === 200 && req.headers["if-none-match"] === tag) { res.writeHead(304, { ETag: tag, "Cache-Control": "no-cache" }); return res.end(); }
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache", ETag: tag }); return res.end(html);
}
const ICON = readFileSync(path.join(here, "public", "icon.svg"));
// Browser libraries served from this site rather than a CDN (see public/vendor/README.md). Only these exact names.
// Brand fonts (public/fonts): only these exact file names are served.
const FONT_DIR = path.join(here, "public", "fonts");
const FONTS = new Map(existsSync(FONT_DIR) ? readdirSync(FONT_DIR).filter((f) => /^[a-z0-9-]+\.woff2$/.test(f)).map((f) => [f, readFileSync(path.join(FONT_DIR, f))]) : []);
const VENDOR_DIR = path.join(here, "public", "vendor");
const VENDOR = new Map(existsSync(VENDOR_DIR) ? readdirSync(VENDOR_DIR).filter((f) => /^[a-z0-9.-]+\.js$/.test(f)).map((f) => [f, readFileSync(path.join(VENDOR_DIR, f))]) : []);
// Public pages with real addresses, for search engines (written by scripts/build-pages.mjs; see that file).
const PAGES = new Map((existsSync(path.join(here, "public", "pages.json")) ? JSON.parse(readFileSync(path.join(here, "public", "pages.json"), "utf8")) : [{ path: "/" }]).map((p) => [p.path, p]));
// Training pages carry a key (course/<id>, area/<id>, subject/<id>, venues/<city>, online, ...) written by
// scripts/build-pages.mjs, so the server can find a page by what it shows rather than by its address.
const KEY_PATH = new Map([...PAGES.values()].filter((p) => p.key).map((p) => [p.key, p.path]));
const COURSE_PAGES = new Map([...PAGES.values()].filter((p) => (p.key || "").startsWith("course/")).map((p) => [p.key.slice(7), p]));
// Old training addresses (before the readable ones) → the page that replaced them; 301.
const OLD_TRAINING = new Map([...KEY_PATH].flatMap(([k, path]) => { const [a, b] = k.split("/");
  return a === "course" ? [[`/training/course/${b}`, path]] : a === "area" ? [[`/training/area/${b}`, path]] : a === "subject" ? [[`/training/subject/${b}`, path]] : k === "online" ? [["/training/online", path]] : k === "new" ? [["/training/new", path]] : []; }));
function oldTrainingRedirect(pathname) {
  if (OLD_TRAINING.has(pathname)) return OLD_TRAINING.get(pathname);
  const m = pathname.match(/^\/training\/area\/([a-z0-9-]+)\/([a-z0-9-]+)$/); return m && KEY_PATH.has("area/" + m[1]) ? `${KEY_PATH.get("area/" + m[1])}/${m[2]}` : null;
}
// Each public page's main content as the browser renders it (written with pages.json by scripts/build-pages.mjs), sent in
// the HTML so search engines and slow phones see the page before the script runs; the script then draws it as usual.
// Used only while they were made from this exact index.html, so an out-of-date snapshot is never shown.
const SNAPSHOTS = (() => {
  try {
    const s = JSON.parse(readFileSync(path.join(here, "public", "snapshots.json"), "utf8"));
    if (s.hash === createHash("sha256").update(INDEX_HTML).digest("hex")) return new Map(Object.entries(s.pages || {}));
    console.warn("public/snapshots.json is out of date: run scripts/build-pages.mjs. Pages are sent without it.");
  } catch {}
  return new Map();
})();
const PUBLIC_SECTIONS = /^\/(about|services|practices|training|surveys|analytics|consultancy|resources|contact|privacy|terms|pricing|paper-survey)(\/[a-z0-9-]+)*$/;
// NOINDEX=1 marks a staging copy: robots.txt blocks everything and every page says noindex. Read per request.
const staging = () => process.env.NOINDEX === "1";
// Merged pages (see docs/navigation-audit.md): old address → the page that replaced it.
const HIDDEN_SECTIONS = /^\/(practices|analytics|consultancy|resources|paper-survey|paper-to-pen|library)(\/.*)?$/;
const MERGED_PAGES = { "/analytics": "/practices/data-intelligence", "/resources/articles": "/resources", "/resources/case-studies": "/resources", "/resources/videos": "/resources",
  // Folded into the About overview; testimonials return to the menu once there are real ones.
  "/about/mission": "/about", "/about/vision": "/about", "/about/organisation": "/about", "/resources/testimonials": "/resources",
  // One Monitoring and evaluation service (under Research & Evaluation); units with their own top menu.
  "/analytics/service/mel": "/consultancy/service/mel", "/consultancy/service/evaluations": "/consultancy/service/mel",
  "/practices/executive-education": "/training", "/practices/digital-solutions": "/surveys",
  // /training/courses/<course> has no list page of its own: the course finder is the list.
  "/training/courses": "/training/finder",
  // Courses renamed in the final QA (their old titles matched another provider's course names).
  "/training/courses/waste-management-and-circular-economy": "/training/courses/from-waste-to-resource-the-circular-economy-in-practice",
  "/training/courses/leading-through-resilience-and-agility": "/training/courses/resilient-and-agile-leadership-in-uncertain-times" };
const SOCIAL = existsSync(path.join(here, "public", "social.jpg")) ? readFileSync(path.join(here, "public", "social.jpg")) : null;
const DEFAULT_TITLE = "Rigelco — Professional Training & Executive Development";
const DEFAULT_DESC = "Plan face-to-face and online surveys, compare results and train your team to use data for decisions across Africa. Discuss your project with Rigelco.";
const attr = (x) => String(x).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const shorten = (t, n = 160) => { t = String(t || "").replace(/\s+/g, " ").trim(); if (t.length <= n) return t; const cut = t.slice(0, n - 1); return cut.slice(0, cut.lastIndexOf(" ") > 80 ? cut.lastIndexOf(" ") : cut.length).replace(/[,;:.\s]+$/, "") + "…"; };
// The page with its own title, description, canonical address, social preview and structured data.
// schema.org CourseInstance for each upcoming, not-cancelled date of a catalogue course.
function courseInstances(courseId) {
  const today = todayIso(), list = Object.values(db.schedule || {}).filter((x) => !(x.sample && process.env.RENDER) && x.courseId === courseId && x.status !== "cancelled" && (x.end || x.start) >= today).sort((a, b) => a.start.localeCompare(b.start));
  if (!list.length) return {};
  const days = (x) => Math.round((Date.parse((x.end || x.start) + "T12:00:00Z") - Date.parse(x.start + "T12:00:00Z")) / 864e5) + 1;
  // A daily schedule only where the start and finishing times were entered; nothing is guessed.
  const schedule = (x) => { if (!x.startTime || !x.endTime) return {}; const m = (+x.endTime.slice(0, 2) * 60 + +x.endTime.slice(3, 5)) - (+x.startTime.slice(0, 2) * 60 + +x.startTime.slice(3, 5));
    return m > 0 ? { courseSchedule: { "@type": "Schedule", duration: `PT${Math.floor(m / 60)}H${m % 60 ? (m % 60) + "M" : ""}`, repeatFrequency: "Daily", repeatCount: days(x), startDate: x.start, endDate: x.end || x.start } } : {}; };
  const fees = list.filter((x) => x.fee !== null && x.fee !== undefined).map((x) => x.fee);
  return { ...(fees.length ? { offers: { "@type": "Offer", category: "Paid", price: Math.min(...fees), priceCurrency: "USD" } } : {}),
    hasCourseInstance: list.map((x) => ({ "@type": "CourseInstance", startDate: x.start, endDate: x.end, courseMode: x.format === "online" ? "online" : "onsite", ...schedule(x),
    ...(x.format === "online" ? {} : { location: { "@type": "Place", name: x.city, address: { "@type": "PostalAddress", addressLocality: x.city, ...(x.country ? { addressCountry: x.country } : {}) } } }),
    ...(x.fee !== null ? { offers: { "@type": "Offer", category: "Paid", price: x.fee, priceCurrency: "USD", availability: x.status === "full" ? "https://schema.org/SoldOut" : "https://schema.org/InStock" } } : {}) })) };
}
// BreadcrumbList: home, then each listed parent page, then this page.
function breadcrumbLd(info, base) {
  if (!info.path || info.path === "/" || !info.h1) return null;
  const parts = info.path.split("/").filter(Boolean), items = [{ name: "Home", item: base + "/" }];
  if (Array.isArray(info.crumbs) && info.crumbs.length) { for (const [name, href] of info.crumbs) if (/^\/[a-z0-9/-]*$/.test(href) && href !== info.path) items.push({ name, item: base + href }); }
  else for (let i = 1; i < parts.length; i++) { const pth = "/" + parts.slice(0, i).join("/"), pg = PAGES.get(pth); if (pg && pg.h1 && !pg.canonical) items.push({ name: pg.h1, item: base + pth }); }
  items.push({ name: info.h1, item: base + info.path });
  return { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: items.map((x, i) => ({ "@type": "ListItem", position: i + 1, name: x.name, item: x.item })) };
}
// Subject-area × venue pages (/training/area/<area>/<venue>): they exist only while at least AREA_VENUE_MIN upcoming
// dates of that area's courses are scheduled in that city (or live online), so there are never thin or empty pages.
export const AREA_VENUE_MIN = 3;
const slugify = (t) => String(t).toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const venueSlug = (x) => (x.format === "online" ? "online" : slugify(x.city || ""));
function areaVenues(areaPath) {
  const area = PAGES.get(areaPath); if (!area || !Array.isArray(area.courses)) return new Map();
  const ids = new Set(area.courses), today = todayIso(), out = new Map();
  for (const x of Object.values(db.schedule || {})) {
    if ((x.sample && process.env.RENDER) || x.status === "cancelled" || (x.end || x.start) < today || !ids.has(x.courseId)) continue;
    const k = venueSlug(x); if (!k) continue;
    const v = out.get(k) || { slug: k, city: x.format === "online" ? "" : x.city, country: x.format === "online" ? "" : x.country, dates: [] }; v.dates.push(x); out.set(k, v);
  }
  for (const [k, v] of out) if (v.dates.length < AREA_VENUE_MIN) out.delete(k); else v.dates.sort((a, b) => a.start.localeCompare(b.start));
  return out;
}
function areaVenuePage(pathname) {
  const m = pathname.match(/^\/training\/([a-z0-9-]+)\/([a-z0-9-]+)$/); if (!m || PAGES.has(pathname)) return null;
  const areaPath = `/training/${m[1]}`, area = PAGES.get(areaPath); if (!area || !(area.key || "").startsWith("area/")) return null;
  const v = areaVenues(areaPath).get(m[2]); if (!v) return null;
  const name = area.h1, where = v.slug === "online" ? "live online" : `in ${v.city}`, place = v.slug === "online" ? "live online with a trainer" : `in ${v.city}${v.country && v.country !== v.city ? ", " + v.country : ""}`;
  const fmt = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const courses = / courses$/i.test(name) ? name.replace(/ courses$/i, " courses") : `${name} courses`; // "Sector-Specific Courses" → "Sector-Specific courses", not "… Courses courses"
  return { path: pathname, h1: `${courses} ${where}`, title: `${courses} ${where} | Rigelco`, crumbs: [["Training", "/training"], [name, areaPath]],
    description: `${v.dates.length} scheduled dates for ${courses} ${place}, from ${fmt(v.dates[0].start)}. Register, or ask about in-house training.` };
}
const areaVenuePaths = () => [...KEY_PATH].filter(([k]) => k.startsWith("area/")).flatMap(([, p]) => [...areaVenues(p).keys()].map((k) => `${p}/${k}`));
// City pages (/training/venues/<city>) differ from each other only in the city's name until they have something of their own:
// upcoming classroom dates in that city, or a "why train here" text written in Admin → Page intros. Until then they stay open
// for visitors but are kept out of the sitemap and marked noindex, so search engines don't treat them as copies of each other.
function cityListed(key) {
  const slug = key.slice(7), own = db.pagetext && db.pagetext[key]; if (own && own.intro) return true;
  const today = todayIso();
  return Object.values(db.schedule || {}).some((x) => !(x.sample && process.env.RENDER) && x.status !== "cancelled" && x.format !== "online" && (x.end || x.start) >= today && venueSlug(x) === slug);
}
const thinCity = (p) => !!p && /^venues\/[a-z0-9-]+$/.test(p.key || "") && !cityListed(p.key);
// An intro edited in Admin → Page intros replaces the description of its subject-area or subject page.
const withPageText = (info) => { const x = info && info.key && db.pagetext && db.pagetext[info.key]; return x && x.intro ? { ...info, description: x.intro } : info; };
// Course pages: the description says when and where the next date is, from the live course dates.
function withNextDate(info) {
  if (!info || !(info.key || "").startsWith("course/")) return info;
  const today = todayIso(), x = Object.values(db.schedule || {}).filter((s) => s.courseId === info.key.slice(7) && !(s.sample && process.env.RENDER) && s.status !== "cancelled" && s.status !== "full" && (s.end || s.start) >= today).sort((a, b) => a.start.localeCompare(b.start))[0];
  if (!x) return info;
  const day = new Date(x.start + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return { ...info, description: `Next date: ${day}, ${x.format === "online" ? "live online" : x.city}. ${info.description || ""}` };
}
// Filtered course finder and calendar views with more than two filters point search engines to the closest hub page.
function closestHub(sp) {
  const at = (k) => KEY_PATH.get(k), sub = sp.get("subject"), area = sp.get("area"), venue = String(sp.get("venue") || ""), city = venue && slugify(venue.split(",")[0]), fmt = sp.get("format"), days = sp.get("days");
  if (sub && at("subject/" + sub)) return at("subject/" + sub);
  if (area && at("area/" + area)) { const p = at("area/" + area), v = venue === "Live online" ? "online" : city; return v && areaVenues(p).has(v) ? `${p}/${v}` : p; }
  if (venue === "Live online" || fmt === "Live online") return at("online") || "/training/finder";
  if (city && at("venues/" + city)) return at("venues/" + city);
  if (fmt === "Classroom" && at("classroom-courses")) return at("classroom-courses");
  if (fmt === "In-house" && at("in-house-training")) return at("in-house-training");
  if (days && at(`${days}-day-courses`)) return at(`${days}-day-courses`);
  return null;
}
function pageHtml(info, base, known) {
  const url = base + info.path, title = info.title || DEFAULT_TITLE;
  const desc = shorten(info.description && info.description !== DEFAULT_DESC ? info.description : info.h1 && info.path !== "/" ? `${info.h1}. ${DEFAULT_DESC}` : DEFAULT_DESC);
  const org = { "@type": "Organization", name: "Rigelco", url: base + "/", sameAs: [publicSettings().linkedin], logo: base + "/photos/logo-rigelco-sun3-full.webp", description: DEFAULT_DESC, email: (db.settings && db.settings.email) || CONTACT_EMAIL, contactPoint: { "@type": "ContactPoint", contactType: "customer service", email: (db.settings && db.settings.email) || CONTACT_EMAIL } };
  const ld = info.path === "/" ? { "@context": "https://schema.org", "@graph": [org, { "@type": "WebSite", name: "Rigelco", url: base + "/" }] }
    : (info.key || "").startsWith("course/") ? { "@context": "https://schema.org", "@type": "Course", name: info.h1 || title, description: desc, url, provider: org, ...courseInstances(info.key.slice(7)) } : null;
  const crumbs = breadcrumbLd(info, base);
  const head = (staging() ? `<meta name="robots" content="noindex, nofollow">` : info.noindex ? `<meta name="robots" content="noindex, follow">` : "") + (known ? `<link rel="canonical" href="${attr(info.canonical ? base + info.canonical : url)}">` : `<meta name="robots" content="noindex"><meta name="afrimetrica-status" content="not-found">`) +
    `<meta property="og:type" content="website"><meta property="og:site_name" content="Rigelco"><meta property="og:title" content="${attr(title)}"><meta property="og:description" content="${attr(desc)}"><meta property="og:url" content="${attr(url)}">` +
    (SOCIAL ? `<meta property="og:image" content="${attr(base)}/social.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image">` : "") +
    (ld ? `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>` : "") +
    (crumbs ? `<script type="application/ld+json">${JSON.stringify(crumbs).replace(/</g, "\\u003c")}</script>` : "");
  return PAGE.replace(`<meta name="description" content="${DEFAULT_DESC}">`, `<meta name="description" content="${attr(desc)}">${head}`).replace(`<title>${attr(DEFAULT_TITLE)}</title>`, `<title>${attr(title)}</title>`)
    .replace(`<main class="gutter" id="main"></main>`, () => `<main class="gutter" id="main">${(known && !info.canonical && SNAPSHOTS.get(info.path)) || ""}</main>`);
}
// Photos for the public pages: every .webp in public/photos, read once at start. Only these exact names are served.
const PHOTO_DIR = path.join(here, "public", "photos");
const PHOTOS = new Map(existsSync(PHOTO_DIR) ? readdirSync(PHOTO_DIR).filter((f) => /^[a-z0-9-]+\.webp$/.test(f)).map((f) => [f, readFileSync(path.join(PHOTO_DIR, f))]) : []);

// ---------- storage ----------
mkdirSync(DATA_DIR, { recursive: true });
const FILE = path.join(DATA_DIR, "store.json");
let db = { studies: {}, responses: {}, actions: {}, profiles: {}, fieldwork: {}, users: {}, sessions: {}, resets: {}, verifies: {}, courses: {}, enrollments: {}, enquiries: {}, settings: {}, schedule: {}, teams: {}, pagetext: {}, testimonials: {} };
if (existsSync(FILE)) { try { db = { ...db, ...JSON.parse(readFileSync(FILE, "utf8")) }; } catch (e) { console.error("Could not read store.json; starting empty.", e); } }
// Sample testimonials supplied by Rigelco for building the page (December 2026). They are stored once as hidden
// drafts marked "sample": they never reach visitors and can't be shown until replaced with real, permitted feedback.
const SAMPLE_TESTIMONIALS = [
  ["Executive leadership and strategy", "The programme challenged me to rethink my approach to leadership and strategic planning. The case studies and practical discussions were particularly relevant to the challenges I face as a senior manager.", "Director of Strategy and Planning", "Public Sector"],
  ["Monitoring and evaluation", "The training gave me practical tools to strengthen programme monitoring, measure results and improve reporting. I particularly appreciated the use of real-world examples from the development sector.", "Monitoring and Evaluation Manager", "International NGO"],
  ["Finance and procurement", "Rigelco's approach goes beyond theoretical knowledge. The facilitators demonstrated how financial management and procurement principles can be applied to everyday organisational challenges.", "Head of Finance and Administration", ""],
  ["Data analytics and research", "The course strengthened my analytical skills and confidence in interpreting data. Working through practical exercises made complex concepts easier to understand and apply in my professional role.", "Research and Data Analyst", ""],
  ["In-house corporate training", "Rigelco tailored the programme to our organisational needs and operational context. The sessions addressed real challenges facing our team, making the training immediately relevant to our work.", "Human Resources Director", ""],
  ["Engineering and project management", "The combination of technical expertise, practical exercises and industry-relevant case studies made this an extremely valuable professional development experience.", "Senior Engineer and Project Manager", ""],
  ["University and academic professionals", "The facilitators combined academic rigour with substantial professional experience. The programme offered a refreshing balance between established theory and practical application.", "Senior Lecturer", "Higher Education Institution"],
  ["International training experience", "Learning alongside professionals from different countries and sectors was one of the highlights of the programme. The exchange of perspectives was just as valuable as the course content itself.", "Senior Programme Officer", ""],
  ["Online learning", "The live online sessions were interactive, well structured and professionally delivered. Despite attending remotely, I had ample opportunities to engage with the trainers and fellow delegates.", "Management Consultant", ""],
  ["Overall training experience", "What sets Rigelco apart is its emphasis on applying knowledge rather than simply acquiring it. I returned to work with practical ideas, useful tools and a clearer understanding of how to improve my performance.", "Senior Operations Manager", ""],
];
if (!db.testimonialSamplesAdded) {
  db.testimonials = db.testimonials || {};
  SAMPLE_TESTIMONIALS.forEach(([course, quote, role, org], i) => { const id = "sample-" + (i + 1); if (!db.testimonials[id]) db.testimonials[id] = { id, quote, name: "", role, org, course, year: "", consent: false, sample: true, published: false, order: 100 + i, createdAt: Date.now() + i, updatedAt: Date.now() }; });
  db.testimonialSamplesAdded = true;
}
let saveTimer = null;
function flush() { const tmp = FILE + ".tmp"; writeFileSync(tmp, JSON.stringify(db)); renameSync(tmp, FILE); }
let dataVersion = Date.now(); // starts fresh on each restart; goes up on every change, so /api/data can answer "nothing new" (304) cheaply
function persist() { dataVersion++; clearTimeout(saveTimer); saveTimer = setTimeout(() => { flush(); snapshot(); }, 250); }
// Daily copies of the store in DATA_DIR/backups (kept BACKUP_KEEP_DAYS days). They guard against a bad write or a
// mistaken deletion; they live on the same disk, so an off-site copy is still needed (see docs/backups.md).
const BACKUP_DIR = path.join(DATA_DIR, "backups");
function snapshot() {
  try {
    if (!existsSync(FILE)) return;
    mkdirSync(BACKUP_DIR, { recursive: true });
    const name = `store-${new Date().toISOString().slice(0, 10)}.json`, dest = path.join(BACKUP_DIR, name);
    if (!existsSync(dest)) copyFileSync(FILE, dest);
    const old = readdirSync(BACKUP_DIR).filter((f) => /^store-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().reverse().slice(BACKUP_KEEP);
    for (const f of old) unlinkSync(path.join(BACKUP_DIR, f));
  } catch (e) { console.error("Daily backup failed:", e.message); }
}
snapshot();
// Secret for the share-link form tokens; kept in the store so a restart doesn't break forms people have open.
if (!db.linkKey) { db.linkKey = randomBytes(32).toString("hex"); flush(); }
const linkSig = (sid, uid, ts) => createHmac("sha256", db.linkKey).update(`${sid}|${uid}|${ts}`).digest("hex").slice(0, 32);
const linkToken = (sid, uid) => { const ts = Date.now(); return `${ts}.${linkSig(sid, uid, ts)}`; };
// "ok", "fast" (sent too soon after opening) or "bad" (missing, forged or older than two days).
function linkTokenCheck(tok, sid, uid) {
  const [ts, sig] = String(tok || "").split(".");
  if (!/^\d{13}$/.test(ts || "") || !/^[0-9a-f]{32}$/.test(sig || "")) return "bad";
  if (!timingSafeEqual(Buffer.from(sig), Buffer.from(linkSig(sid, uid, ts)))) return "bad";
  const age = Date.now() - Number(ts);
  if (age > 2 * 864e5 || age < -60e3) return "bad";
  return age < LINK_MIN_SECONDS * 1000 ? "fast" : "ok";
}
for (const [k, v] of Object.entries(db.sessions)) if (v.expires < Date.now()) delete db.sessions[k];
for (const [k, v] of Object.entries(db.resets)) if (v.expires < Date.now()) delete db.resets[k];
for (const [k, v] of Object.entries(db.verifies)) if (v.expires < Date.now()) delete db.verifies[k];
// Accounts created before email verification existed count as confirmed, so nobody gets locked out.
for (const u of Object.values(db.users)) if (u.emailVerified === undefined) u.emailVerified = true;
const VERIFY_HOURS = 48;
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { clearTimeout(saveTimer); try { flush(); } catch (e) {} process.exit(0); });

// ---------- identity ----------
const sha = (s) => createHash("sha256").update(s).digest("hex");
function cookies(req) {
  const out = {};
  String(req.headers.cookie || "").split(";").forEach((p) => { const i = p.indexOf("="); if (i > 0) { try { out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); } catch (e) {} } });
  return out;
}
const isHttps = (req) => String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https";
function addCookie(res, c) { const cur = res.getHeader("Set-Cookie"); res.setHeader("Set-Cookie", cur ? [].concat(cur, c) : [c]); }
const cookieStr = (req, name, val, maxAge, p = "/") => `${name}=${val}; Path=${p}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isHttps(req) ? "; Secure" : ""}`;
function sessionUser(req) {
  const t = cookies(req).ss_session;
  if (!t || !/^[0-9a-f]{64}$/.test(t)) return null;
  const sess = db.sessions[sha(t)];
  if (!sess || sess.expires < Date.now()) return null;
  return db.users[sess.userId] || null;
}
function startSession(req, res, user) {
  const tok = randomBytes(32).toString("hex");
  db.sessions[sha(tok)] = { userId: user.id, createdAt: Date.now(), expires: Date.now() + SESSION_DAYS * 864e5 };
  user.lastLogin = Date.now(); persist();
  addCookie(res, cookieStr(req, "ss_session", tok, SESSION_DAYS * 86400));
}
const publicUser = (u) => (u ? { id: u.id, email: u.email, name: u.name || "", google: !!u.googleSub, password: !!u.passHash, verified: u.emailVerified !== false } : null);
const findByEmail = (email) => Object.values(db.users).find((u) => u.email === email) || null;
function who(req) {
  const user = sessionUser(req);
  const t = String(req.headers["x-client-token"] || "");
  const anon = /^[0-9a-f]{48}$/.test(t) ? "c_" + sha(t).slice(0, 24) : null;
  const code = String(req.headers["x-admin-code"] || "");
  let codeOk = false;
  if (code && ADMIN_CODE) {
    // Wrong codes are counted per visitor; after 20 in an hour even the right code is refused for a while.
    const key = "admin-code|" + clientIp(req), now = Date.now(), recent = (tries.get(key) || []).filter((t) => now - t < 3600e3);
    codeOk = recent.length < 20 && code.length === ADMIN_CODE.length && timingSafeEqual(Buffer.from(code), Buffer.from(ADMIN_CODE));
    if (!codeOk) tries.set(key, [...recent, now]);
  }
  return { uid: user ? user.id : anon, user, anon, isAdmin: codeOk || (!!user && ADMIN_EMAILS.includes(user.email)) };
}
// ---------- plans and teams ----------
// What each plan allows. Plan limits apply only once an administrator switches them on (db.planLimits), so that
// everything stays free during the launch. Team members use their team's plan.
const PLAN_DEFS = {
  basic: { name: "Basic", maxQuestions: 10, types: ["single", "multi", "rating", "text"], perSurvey: 60, ai: ["draft"], aiMaxQuestions: 10 },
  standard: { name: "Standard", perMonth: 1000, ai: ["draft"] },
  advantage: { name: "Advantage", perYear: 15000, ai: ["draft", "check", "analyse"] },
  premier: { name: "Premier", perYear: 40000, ai: ["draft", "check", "analyse"] },
  team: { name: "Team Standard", perYear: 50000, ai: ["draft", "check"], team: true },
  "team-premier": { name: "Team Premier", perYear: 100000, ai: ["draft", "check", "analyse"], team: true },
  enterprise: { name: "Enterprise", perYear: 0, ai: ["draft", "check", "analyse"], team: true },
};
const INDIVIDUAL_PLANS = ["basic", "standard", "advantage", "premier"], TEAM_PLANS = ["team", "team-premier", "enterprise"];
const TYPE_NAMES = { single: "single choice", multi: "multiple choice", rating: "rating", text: "open text", likert: "likert", number: "number", ranking: "ranking", slider: "slider", date: "date" };
const teamOf = (userId) => (userId ? Object.values(db.teams).find((tm) => tm.members.some((x) => x.userId === userId)) || null : null);
const roleIn = (tm, userId) => (tm ? (tm.members.find((x) => x.userId === userId) || {}).role || null : null);
// The plan that applies to an account (null while limits are off).
function planFor(userId) {
  if (!db.planLimits) return null;
  const tm = teamOf(userId);
  const key = tm ? (TEAM_PLANS.includes(tm.plan) ? tm.plan : "team") : ((db.users[userId] || {}).plan || "basic");
  return { key, ...PLAN_DEFS[key], team: tm };
}
// Can this account see and change this survey? Its owner can, and so can the owner's team once it is shared.
const canManage = (st, userId) => !!st && !!userId && (st.ownerId === userId || (!!st.teamId && (teamOf(userId) || {}).id === st.teamId));
// Responses that count against an owner's plan allowance (test runs by the owner don't count).
function usageFor(userId, since) {
  const plan = planFor(userId), tm = plan && plan.team, owners = new Set(tm ? tm.members.map((x) => x.userId) : [userId]);
  let n = 0;
  for (const r of Object.values(db.responses)) if (owners.has(r.ownerId) && !r.test && (r.createdAt || 0) >= since) n++;
  return n;
}
const monthStart = () => { const d = new Date(); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); };
// Whether a survey may take one more response under its owner's plan.
function acceptsResponse(st) {
  const plan = planFor(st.ownerId);
  if (!plan) return true;
  if (plan.perSurvey && Object.values(db.responses).filter((r) => r.studyId === st.id && !r.test).length >= plan.perSurvey) return false;
  if (plan.perMonth && usageFor(st.ownerId, monthStart()) >= plan.perMonth) return false;
  const yearly = plan.key === "enterprise" ? Number((plan.team || {}).responseLimit) || 0 : plan.perYear;
  if (yearly && usageFor(st.ownerId, Date.now() - 365 * 864e5) >= yearly) return false;
  return true;
}
// Checks a survey's questions against a plan. Returns a message, or "" when they fit.
function questionsProblem(plan, questions) {
  if (!plan) return "";
  if (plan.maxQuestions && questions.length > plan.maxQuestions) return `Your ${plan.name} plan allows up to ${plan.maxQuestions} questions per survey. Remove ${questions.length - plan.maxQuestions} or upgrade your plan.`;
  if (plan.types) {
    const bad = [...new Set(questions.map((q) => (isObj(q) ? q.type : "")).filter((ty) => !plan.types.includes(ty)))];
    if (bad.length) return `Your ${plan.name} plan includes ${plan.types.map((x) => TYPE_NAMES[x]).join(", ")} questions. Change or remove the ${bad.map((x) => TYPE_NAMES[x] || x).join(", ")} questions, or upgrade your plan.`;
  }
  return "";
}
// What the page needs to know about the account's plan and team.
function planInfo(userId) {
  const plan = planFor(userId), tm = teamOf(userId), role = roleIn(tm, userId);
  const info = { limitsOn: !!db.planLimits, plan: null, team: null, chosen: ((db.users[userId] || {}).plan) || "basic" };
  if (plan) {
    const yearly = plan.key === "enterprise" ? Number((tm || {}).responseLimit) || 0 : plan.perYear || 0;
    info.plan = { key: plan.key, name: plan.name, maxQuestions: plan.maxQuestions || 0, types: plan.types || null, perSurvey: plan.perSurvey || 0, perMonth: plan.perMonth || 0, perYear: yearly, ai: plan.ai, aiMaxQuestions: plan.aiMaxQuestions || 120,
      used: plan.perMonth ? usageFor(userId, monthStart()) : yearly ? usageFor(userId, Date.now() - 365 * 864e5) : 0 };
  }
  if (tm) info.team = { id: tm.id, name: tm.name, role, plan: tm.plan || "team", createdAt: tm.createdAt,
    members: tm.members.map((x) => { const u = db.users[x.userId] || {}; return { id: x.userId, name: u.name || "", email: u.email || "", role: x.role }; }),
    invites: role === "admin" ? (tm.invites || []).filter((v) => v.expires > Date.now()).map((v) => ({ email: v.email, role: v.role, createdAt: v.createdAt })) : [] };
  return info;
}
// Someone leaving a team (or deleting their account): their surveys stop being shared with it, the team keeps
// an administrator, and an empty team is removed.
function leaveTeam(tm, userId) {
  tm.members = tm.members.filter((x) => x.userId !== userId);
  for (const s of Object.values(db.studies)) if (s.ownerId === userId && s.teamId === tm.id) delete s.teamId;
  if (!tm.members.length) { for (const s of Object.values(db.studies)) if (s.teamId === tm.id) delete s.teamId; delete db.teams[tm.id]; return; }
  if (!tm.members.some((x) => x.role === "admin")) tm.members[0].role = "admin";
}
const MAX_TEAM = 50;

// Deleting a survey also deletes its answers and its action items, so nothing is left behind.
function deleteStudy(sid) {
  for (const [k, r] of Object.entries(db.responses)) if (r.studyId === sid) delete db.responses[k];
  for (const [k, a] of Object.entries(db.actions)) if (a.studyId === sid) delete db.actions[k];
  delete db.studies[sid];
}
// Answers left behind by surveys deleted before this rule existed are removed once, at start-up.
{
  let n = 0;
  for (const [k, r] of Object.entries(db.responses)) if (!db.studies[r.studyId]) { delete db.responses[k]; n++; }
  for (const [k, a] of Object.entries(db.actions)) if (a.studyId && !db.studies[a.studyId]) { delete db.actions[k]; n++; }
  if (n) { console.log(`Removed ${n} answers and action items belonging to deleted surveys.`); flush(); }
}
// Everything stored about one account, for "Download my data".
function accountExport(user) {
  const uid = user.id, mine = Object.values(db.studies).filter((s) => s.ownerId === uid), ids = new Set(mine.map((s) => s.id));
  return {
    exportedAt: new Date().toISOString(),
    account: { email: user.email, name: user.name || "", createdAt: user.createdAt ? new Date(user.createdAt).toISOString() : null, signInWithGoogle: !!user.googleSub, password: !!user.passHash, emailConfirmed: user.emailVerified !== false },
    participantProfile: db.profiles[uid] || null,
    yourSurveys: mine,
    responsesToYourSurveys: Object.values(db.responses).filter((r) => ids.has(r.studyId)),
    yourAnswersToOtherSurveys: Object.values(db.responses).filter((r) => r.participantId === uid && !ids.has(r.studyId)),
    actionItems: Object.values(db.actions).filter((a) => a.ownerId === uid),
    enquiries: Object.values(db.enquiries).filter((x) => x.requesterId === uid),
    courseRegistrations: Object.values(db.enrollments).filter((x) => x.userId === uid),
    paperSurveyRequests: Object.values(db.fieldwork).filter((x) => x.requesterId === uid),
    team: (() => { const tm = teamOf(uid); return tm ? { name: tm.name, role: roleIn(tm, uid) } : null; })(),
  };
}
// Erase an account and everything tied to it. Returns how many records went.
function eraseAccount(user) {
  const uid = user.id; let n = 0;
  const tm = teamOf(uid); if (tm) leaveTeam(tm, uid);
  for (const x of Object.values(db.teams)) x.invites = (x.invites || []).filter((v) => v.email !== user.email);
  for (const s of Object.values(db.studies)) if (s.ownerId === uid) { deleteStudy(s.id); n++; }
  const drop = (coll, test) => { for (const [k, v] of Object.entries(db[coll])) if (test(v)) { delete db[coll][k]; n++; } };
  drop("responses", (r) => r.participantId === uid);
  drop("actions", (a) => a.ownerId === uid);
  drop("enquiries", (x) => x.requesterId === uid);
  drop("enrollments", (x) => x.userId === uid);
  drop("fieldwork", (x) => x.requesterId === uid);
  drop("sessions", (x) => x.userId === uid);
  drop("resets", (x) => x.userId === uid);
  drop("verifies", (x) => x.userId === uid);
  if (db.profiles[uid]) { delete db.profiles[uid]; n++; }
  delete db.users[uid];
  return n + 1;
}
// Move anything a visitor made before signing in into their account.
function claim(anon, uid) {
  if (!anon || !uid || anon === uid) return 0;
  let n = 0;
  for (const x of Object.values(db.studies)) if (x.ownerId === anon) { x.ownerId = uid; n++; }
  for (const x of Object.values(db.responses)) { if (x.participantId === anon) { x.participantId = uid; n++; } if (x.ownerId === anon) x.ownerId = uid; }
  for (const x of Object.values(db.actions)) if (x.ownerId === anon) { x.ownerId = uid; n++; }
  for (const x of Object.values(db.fieldwork)) if (x.requesterId === anon) { x.requesterId = uid; n++; }
  for (const x of Object.values(db.enquiries)) if (x.requesterId === anon) { x.requesterId = uid; n++; }
  if (db.profiles[anon]) { if (!db.profiles[uid]) db.profiles[uid] = db.profiles[anon]; delete db.profiles[anon]; n++; }
  if (n) persist();
  return n;
}
const tries = new Map();
// Forget old attempts so the list can't grow without limit.
setInterval(() => { const now = Date.now(); for (const [k, list] of tries) if (!list.some((t) => now - t < 3600e3)) tries.delete(k); }, 10 * 60e3).unref();
// The visitor's address, for rate limits. Cloudflare's CF-Connecting-IP can't be faked by a visitor, so it is used
// when present. Otherwise the first X-Forwarded-For entry, which a visitor can fake: that is why sign-in also has a
// per-email limit that doesn't depend on the address.
function clientIp(req) {
  const cf = String(req.headers["cf-connecting-ip"] || "").trim();
  if (/^[0-9a-fA-F:.]{3,45}$/.test(cf)) return cf;
  return String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
}
function tooMany(key, max = 10, windowMs = 15 * 60e3) {
  const now = Date.now(), list = (tries.get(key) || []).filter((t) => now - t < windowMs);
  list.push(now); tries.set(key, list); return list.length > max;
}
const EMAIL_RX = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
async function hashPassword(pw, salt) { return (await scrypt(pw, salt, 64)).toString("hex"); }
async function handleAuth(req, res, me, action) {
  if (action === "logout") {
    const t = cookies(req).ss_session; if (t) delete db.sessions[sha(t)];
    addCookie(res, cookieStr(req, "ss_session", "", 0)); persist(); return send(res, 200, { ok: true });
  }
  if (action === "claim") { if (!me.user) return fail(res, 401, "auth_required", "Sign in first."); return send(res, 200, { claimed: claim(me.anon, me.user.id) }); }
  const ip = clientIp(req);
  if (action === "forgot") return forgotPassword(req, res, ip);
  if (action === "reset") return resetPassword(req, res, me, ip);
  if (action === "verify") return confirmEmail(req, res, ip);
  if (action === "resend-verification") return resendVerification(req, res, me);
  const b = await readBody(req, 10_000);
  const email = String((b && b.email) || "").trim().toLowerCase(), pw = String((b && b.password) || "");
  if (!EMAIL_RX.test(email) || email.length > 160) return fail(res, 400, "invalid_argument", "Enter a valid email address.");
  // Per visitor and email, and per email from anywhere (so changing address doesn't allow more guesses).
  if (tooMany(ip + "|" + email) || tooMany("email|" + email, 30)) return fail(res, 429, "rate_limited", "Too many attempts. Wait 15 minutes and try again.");
  const existing = findByEmail(email);
  if (action === "signup") {
    if (pw.length < 8 || pw.length > 200) return fail(res, 400, "invalid_argument", "Use a password of at least 8 characters.");
    if (existing) return fail(res, 409, "invalid_argument", existing.passHash ? "An account with this email already exists. Sign in instead." : "This email signs in with Google. Use Continue with Google.");
    const salt = randomBytes(16).toString("hex");
    const user = { id: "u_" + randomBytes(12).toString("hex"), email, name: String((b && b.name) || "").trim().slice(0, 80), salt, passHash: await hashPassword(pw, salt), createdAt: Date.now() };
    user.emailVerified = false;
    if (!queueVerification(req, user)) user.emailVerified = true; // no email service yet: don't block new users
    db.users[user.id] = user; startSession(req, res, user); claim(me.anon, user.id);
    return send(res, 200, { user: publicUser(user) });
  }
  if (action === "login") {
    if (existing && !existing.passHash) return fail(res, 401, "invalid_argument", "This email signs in with Google. Use Continue with Google.");
    const ok = existing && timingSafeEqual(Buffer.from(await hashPassword(pw, existing.salt), "hex"), Buffer.from(existing.passHash, "hex"));
    if (!ok) return fail(res, 401, "invalid_argument", "Wrong email or password.");
    startSession(req, res, existing); claim(me.anon, existing.id);
    return send(res, 200, { user: publicUser(existing) });
  }
  return fail(res, 404, "not_found", "Unknown sign-in route.");
}
// ---------- forgot password (email via Resend) ----------
const escHtml = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// Reset links must point at the real site. On Render, RENDER_EXTERNAL_URL is set automatically; locally we allow localhost.
function trustedBase(req) {
  if (PUBLIC_URL) return PUBLIC_URL;
  const host = String(req.headers.host || "");
  return /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? `http://${host}` : null;
}
// The last email result is kept (Admin → Contact details shows it), so a refused or failed email doesn't go unnoticed
// in the server log. Only the time and Resend's own error message are stored; never the email's contents.
function mailResult(ok, err) {
  db.mail = db.mail || {};
  if (ok) db.mail.lastOkAt = Date.now(); else { db.mail.lastErrorAt = Date.now(); db.mail.lastError = String(err || "").slice(0, 300); }
  persist();
}
async function sendEmail(to, subject, html, text, replyTo) {
  try { await sendEmailRaw(to, subject, html, text, replyTo); mailResult(true); }
  catch (e) { mailResult(false, e && e.message); throw e; }
}
async function sendEmailRaw(to, subject, html, text, replyTo) {
  const r = await fetch(RESEND_URL, { method: "POST", headers: { Authorization: `Bearer ${RESEND_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ from: EMAIL_FROM, to: [to], subject, html, text, ...(replyTo && EMAIL_RX.test(replyTo) ? { reply_to: replyTo } : {}) }) });
  if (!r.ok) throw new Error(`Resend ${r.status}: ${(await r.text()).slice(0, 300)}`);
}
// One branded layout for every Rigelco email (HTML plus a plain-text version).
function brandEmail(user, { paragraphs, button, link, footer }) {
  const first = user.name ? user.name.trim().split(/\s+/)[0] : "";
  const L = escHtml(link), hi = first ? "Hi " + first + "," : "Hi,";
  const html = `<!doctype html><html><body style="margin:0;background:#f5f6f9;font-family:Arial,Helvetica,sans-serif;color:#0e1d3a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f6f9;padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #dde2ec;border-radius:12px">
<tr><td style="padding:28px 32px 0;font-size:22px;font-weight:800"><span style="color:#0e1d3a">Rigelco</span></td></tr>
<tr><td style="padding:20px 32px 6px;font-size:15px;line-height:1.6">
<p style="margin:0 0 14px">${escHtml(hi)}</p>
${paragraphs.map((x) => `<p style="margin:0 0 14px">${escHtml(x)}</p>`).join("")}</td></tr>
<tr><td style="padding:6px 32px 22px"><a href="${L}" style="display:inline-block;background:#10285a;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:8px">${escHtml(button)}</a></td></tr>
<tr><td style="padding:0 32px 28px;font-size:13px;line-height:1.6;color:#56627a">
<p style="margin:0 0 10px">If the button doesn't work, copy this link into your browser:<br><a href="${L}" style="color:#10285a;word-break:break-all">${L}</a></p>
<p style="margin:0">${escHtml(footer)}</p></td></tr>
</table></td></tr></table></body></html>`;
  const text = `${hi}\n\n${paragraphs.join("\n\n")}\n\n${button}:\n${link}\n\n${footer}\n`;
  return { html, text };
}
const resetEmail = (user, link) => brandEmail(user, {
  paragraphs: [`We received a request to reset the password for your Rigelco account (${user.email}). Click the button to choose a new one. The link works for ${RESET_MINUTES} minutes and can be used once.`],
  button: "Choose a new password", link, footer: "If you didn't ask for this, you can ignore this email. Your password won't change." });
const verifyEmailMsg = (user, link) => brandEmail(user, {
  paragraphs: [`Welcome to Rigelco! Please confirm that ${user.email} is your email address.`, `Once it's confirmed you can launch surveys, take part in studies and use the AI features. The link works for ${VERIFY_HOURS} hours.`],
  button: "Confirm my email", link, footer: "If you didn't create a Rigelco account, you can ignore this email." });
// Create a confirmation link and email it in the background. Returns false if no email can be sent.
function queueVerification(req, user) {
  const base = trustedBase(req);
  if (!RESEND_KEY || !base) return false;
  for (const [k, v] of Object.entries(db.verifies)) if (v.userId === user.id) delete db.verifies[k];
  const tok = randomBytes(32).toString("hex");
  db.verifies[sha(tok)] = { userId: user.id, createdAt: Date.now(), expires: Date.now() + VERIFY_HOURS * 3600e3 };
  persist();
  const m = verifyEmailMsg(user, `${base}/?verify=${tok}#studies`);
  sendEmail(user.email, "Confirm your email for Rigelco", m.html, m.text).catch((e) => console.error("Verification email failed:", e.message));
  return true;
}
const needsVerify = (u) => !!u && u.emailVerified === false && !!RESEND_KEY;
async function confirmEmail(req, res, ip) {
  const b = await readBody(req, 5_000);
  if (tooMany("verify-ip|" + ip, 30, 3600e3)) return fail(res, 429, "rate_limited", "Too many attempts. Try again in an hour.");
  const tok = String((b && b.token) || ""), key = /^[0-9a-f]{64}$/.test(tok) ? sha(tok) : null, v = key ? db.verifies[key] : null, user = v ? db.users[v.userId] : null;
  if (!v || v.expires < Date.now() || !user) { if (key) delete db.verifies[key]; return fail(res, 400, "invalid_argument", "This confirmation link has expired or has already been used. Sign in and we'll send you a new one."); }
  for (const [k, x] of Object.entries(db.verifies)) if (x.userId === user.id) delete db.verifies[k];
  user.emailVerified = true; user.verifiedAt = Date.now(); persist();
  return send(res, 200, { ok: true, email: user.email });
}
function resendVerification(req, res, me) {
  if (!me.user) return fail(res, 401, "auth_required", "Sign in first.");
  if (!needsVerify(me.user)) return send(res, 200, { ok: true, already: true });
  if (tooMany("verify-send|" + me.user.id, 3, 3600e3)) return fail(res, 429, "rate_limited", "We've already sent several emails. Check your spam folder, or try again in an hour.");
  if (!queueVerification(req, me.user)) return fail(res, 503, "unavailable", "Confirmation emails can't be sent right now.");
  return send(res, 200, { ok: true });
}
async function forgotPassword(req, res, ip) {
  const b = await readBody(req, 5_000);
  const email = String((b && b.email) || "").trim().toLowerCase();
  if (!EMAIL_RX.test(email) || email.length > 160) return fail(res, 400, "invalid_argument", "Enter a valid email address.");
  if (!RESEND_KEY) return fail(res, 503, "unavailable", "Password reset emails aren't switched on yet. Use Continue with Google, or contact the site owner.");
  const base = trustedBase(req);
  if (!base) return fail(res, 503, "unavailable", "Password reset isn't configured on this server (set PUBLIC_URL).");
  if (tooMany("forgot-ip|" + ip, 10, 3600e3)) return fail(res, 429, "rate_limited", "Too many reset requests. Try again in an hour.");
  const user = findByEmail(email);
  // Same answer whether or not the account exists, and the email is sent in the background,
  // so this form can't be used to discover who has an account.
  if (user && !tooMany("forgot|" + email, 3, 3600e3)) {
    for (const [k, v] of Object.entries(db.resets)) if (v.userId === user.id) delete db.resets[k];
    const tok = randomBytes(32).toString("hex");
    db.resets[sha(tok)] = { userId: user.id, createdAt: Date.now(), expires: Date.now() + RESET_MINUTES * 60e3 };
    persist();
    const m = resetEmail(user, `${base}/?reset=${tok}#signin`);
    sendEmail(user.email, "Reset your Rigelco password", m.html, m.text).catch((e) => console.error("Password reset email failed:", e.message));
  }
  return send(res, 200, { ok: true });
}
async function resetPassword(req, res, me, ip) {
  const b = await readBody(req, 5_000);
  if (tooMany("reset-ip|" + ip, 20, 3600e3)) return fail(res, 429, "rate_limited", "Too many attempts. Try again in an hour.");
  const tok = String((b && b.token) || ""), pw = String((b && b.password) || "");
  const key = /^[0-9a-f]{64}$/.test(tok) ? sha(tok) : null, r = key ? db.resets[key] : null, user = r ? db.users[r.userId] : null;
  if (!r || r.expires < Date.now() || !user) { if (key) delete db.resets[key]; return fail(res, 400, "invalid_argument", "This reset link has expired or has already been used. Ask for a new one."); }
  if (pw.length < 8 || pw.length > 200) return fail(res, 400, "invalid_argument", "Use a password of at least 8 characters.");
  delete db.resets[key];
  user.emailVerified = true; // the reset link proved they own the address
  user.salt = randomBytes(16).toString("hex"); user.passHash = await hashPassword(pw, user.salt); user.passwordChangedAt = Date.now();
  for (const [k, v] of Object.entries(db.sessions)) if (v.userId === user.id) delete db.sessions[k]; // sign out everywhere else
  startSession(req, res, user); claim(me.anon, user.id);
  return send(res, 200, { user: publicUser(user) });
}

// ---------- Google sign-in (OAuth 2.0 authorization code flow) ----------
const oauthStates = new Map();
const baseUrl = (req) => PUBLIC_URL || `${isHttps(req) ? "https" : "http"}://${req.headers.host}`;
const redirect = (res, to) => { res.writeHead(302, { Location: to, "Cache-Control": "no-store" }); res.end(); };
function googleStart(req, res, url) {
  if (!GOOGLE_ID || !GOOGLE_SECRET) return redirect(res, "/?auth_error=google_off#signin");
  const state = randomBytes(16).toString("hex"), nxt = /^[a-z-]{1,30}$/.test(url.searchParams.get("next") || "") ? url.searchParams.get("next") : "studies";
  oauthStates.set(state, { next: nxt, exp: Date.now() + 10 * 60e3 });
  for (const [k, v] of oauthStates) if (v.exp < Date.now()) oauthStates.delete(k);
  addCookie(res, cookieStr(req, "ss_oauth", state, 600, "/auth"));
  const q = new URLSearchParams({ client_id: GOOGLE_ID, redirect_uri: baseUrl(req) + "/auth/google/callback", response_type: "code", scope: "openid email profile", state, prompt: "select_account" });
  return redirect(res, `${GOOGLE_AUTH_URL}?${q}`);
}
async function googleCallback(req, res, url) {
  const state = url.searchParams.get("state") || "", code = url.searchParams.get("code") || "", saved = oauthStates.get(state);
  if (!saved || saved.exp < Date.now() || cookies(req).ss_oauth !== state || !code) return redirect(res, "/?auth_error=google_failed#signin");
  oauthStates.delete(state);
  addCookie(res, cookieStr(req, "ss_oauth", "", 0, "/auth"));
  try {
    const r = await fetch(GOOGLE_TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ code, client_id: GOOGLE_ID, client_secret: GOOGLE_SECRET, redirect_uri: baseUrl(req) + "/auth/google/callback", grant_type: "authorization_code" }) });
    const tok = await r.json();
    if (!r.ok || !tok.id_token) throw new Error("token exchange failed: " + r.status);
    // The ID token came straight from Google's token endpoint over HTTPS with our client secret, so its claims can be read directly.
    const claims = JSON.parse(Buffer.from(String(tok.id_token).split(".")[1], "base64url").toString("utf8"));
    if (!["https://accounts.google.com", "accounts.google.com"].includes(claims.iss) || claims.aud !== GOOGLE_ID || claims.exp * 1000 < Date.now()) throw new Error("bad id token");
    if (claims.email_verified !== true && claims.email_verified !== "true") return redirect(res, "/?auth_error=google_email#signin");
    const email = String(claims.email || "").toLowerCase();
    let user = Object.values(db.users).find((u) => u.googleSub === claims.sub) || findByEmail(email);
    if (user) { user.googleSub = claims.sub; user.emailVerified = true; if (!user.name && claims.name) user.name = String(claims.name).slice(0, 80); }
    else { user = { id: "u_" + randomBytes(12).toString("hex"), email, name: String(claims.name || "").slice(0, 80), googleSub: claims.sub, emailVerified: true, createdAt: Date.now() }; db.users[user.id] = user; }
    startSession(req, res, user);
    return redirect(res, `/?auth=google#${saved.next}`);
  } catch (e) {
    console.error("Google sign-in error", e.message);
    return redirect(res, "/?auth_error=google_failed#signin");
  }
}

// ---------- helpers ----------
const send = (res, status, body, headers = {}) => {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
  res.end(body === undefined ? "" : JSON.stringify(body));
};
const fail = (res, status, code, message, extra = {}) => send(res, status, { code, message, ...extra });
function readBody(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", (c) => { size += c.length; if (size > limit) { reject(Object.assign(new Error("too large"), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { if (!chunks.length) return resolve(undefined); try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); } catch (e) { reject(Object.assign(new Error("bad json"), { status: 400 })); } });
    req.on("error", reject);
  });
}
const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
const okId = (s) => typeof s === "string" && /^[A-Za-z0-9_.~:@+-]{1,120}$/.test(s);
const usedSlots = (sid) => Object.values(db.responses).filter((r) => r.studyId === sid && r.status !== "rejected" && r.source !== "link").length;
// Share links: a survey's owner can open a link anyone can answer without an account (one response per browser).
// Link responses are unpaid, don't use the paid panel's places, and are capped per survey.
const LINK_CAP = 5000;
// Soft launch (docs/security.md): until an administrator opens surveys to everyone (db.surveysOpen), only accounts an
// administrator has approved (user.surveyApproved) or listed in ADMIN_EMAILS can launch surveys to real respondents.
const canCollect = (userId) => { if (db.surveysOpen) return true; const u = db.users[userId]; return !!(u && (u.surveyApproved || ADMIN_EMAILS.includes(String(u.email || "").toLowerCase()))); };
// Answers to the ranking, slider and date questions must have their own shape: every option ranked once, a number
// within the slider's range, a real calendar date.
function answerFits(q, v) {
  if (!isObj(q)) return false;
  const opts = Array.isArray(q.options) ? q.options.map(String) : [];
  if (q.type === "ranking") return Array.isArray(v) && v.length === opts.length && new Set(v).size === v.length && v.every((x) => opts.includes(x));
  if (q.type === "slider") { const s = isObj(q.slider) ? q.slider : {}, lo = Number.isFinite(+s.min) ? +s.min : 0, hi = Number.isFinite(+s.max) && +s.max > lo ? +s.max : Math.max(lo + 1, 100); return typeof v === "number" && v >= lo && v <= hi; }
  if (q.type === "date") return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v + "T00:00:00Z"));
  return true;
}
const linkOpen = (st) => !!(st && st.status === "live" && st.link && st.link.on && canCollect(st.ownerId));
const linkCount = (sid) => Object.values(db.responses).filter((r) => r.studyId === sid && r.source === "link").length;
const stub = (r) => ({ id: "h" + sha(r.id).slice(0, 16), studyId: r.studyId, status: r.status, ...(r.source === "link" ? { source: "link" } : {}) });
// What a site administrator sees of other people's responses: counts, rewards and dates for the business view,
// never the answers, demographics or the participant's account id.
// Response counts per survey, worked out once per change rather than on every request. Visitors who don't own a
// survey get these numbers instead of one entry per response: the page needs them for places left, link totals,
// the library and the home page figures, and nothing more.
let countsCache = { v: 0 };
function responseCounts() {
  if (countsCache.v === dataVersion) return countsCache;
  const per = {}, people = new Set(); let total = 0, paid = 0;
  for (const r of Object.values(db.responses)) {
    const c = per[r.studyId] || (per[r.studyId] = { panel: 0, link: 0, approved: 0 });
    if (r.source === "link") c.link++; else if (r.status !== "rejected") c.panel++;
    if (r.status === "approved") c.approved++;
    total++; people.add(r.participantId);
    if (r.status === "approved" && !r.test) paid += Number(r.reward) || 0;
  }
  countsCache = { v: dataVersion, per, totals: { responses: total, participants: people.size, paid: PAYMENTS ? Math.round(paid * 100) / 100 : 0 } };
  return countsCache;
}
const publicStudy = (s) => { if (s.library) return { ...s, ownerId: "" }; const { questions, ...rest } = s; return { ...rest, ownerId: "", qn: Array.isArray(questions) ? questions.length : 0 }; };
const adminStub = (r) => ({ ...stub(r), reward: r.reward, test: !!r.test, createdAt: r.createdAt, participantId: "p_" + sha(String(r.participantId)).slice(0, 12) });
const clip = (v, n) => String(v == null ? "" : v).slice(0, n);
const ENQUIRY_TYPES = ["analytics", "consultancy", "contact", "training", "mailing", "booking", "inhouse", "brochure", "question"];
// Training leads (training pack, Prompt 11): booking = registration for a course date (one record per booking, with its
// delegates); inhouse = in-house request; brochure = brochure download; question = a question from a course page.
const LEAD_TYPES = ["booking", "inhouse", "brochure", "question"];
const isCatalogueCourse = (id) => typeof id === "string" && /^[a-z0-9-]{2,60}$/.test(id) && (COURSE_PAGES.has(id) || !!(db.courses && db.courses[id]));
// Where an enquiry came from: the page path, the referring site and any utm_* campaign tags of the visit.
function cleanSource(s) {
  if (!isObj(s)) return null;
  const page = /^\/[^\s]{0,200}$/.test(String(s.page || "")) ? String(s.page) : "", u = isObj(s.utm) ? s.utm : {};
  const utm = Object.fromEntries(["source", "medium", "campaign", "term", "content"].map((k) => [k, clip(String(u[k] || "").replace(/[^\w .,:/+@-]/g, ""), 100)]).filter(([, v]) => v));
  const referrer = clip(String(s.referrer || "").replace(/[^a-z0-9.-]/gi, ""), 120);
  return page || referrer || Object.keys(utm).length ? { page, ...(referrer ? { referrer } : {}), ...(Object.keys(utm).length ? { utm } : {}) } : null;
}
// A registration's delegates, organisation and billing details; returns { error } or { value }.
function cleanBooking(d) {
  const x = db.schedule && db.schedule[d.sessionId], today = todayIso();
  if (!x || x.status === "cancelled" || (x.end || x.start) < today || (x.sample && process.env.RENDER)) return { error: "That course date is no longer available. Please choose another date." };
  if (x.status === "full") return { error: "Sorry, that course date is full. Please choose another date." };
  const list = Array.isArray(d.delegateList) ? d.delegateList : [];
  if (!list.length || list.length > 20) return { error: "Add between 1 and 20 delegates." };
  const delegateList = [];
  for (const p of list) {
    const name = clip(String((isObj(p) && p.name) || "").trim(), 80), email = String((isObj(p) && p.email) || "").trim().toLowerCase();
    if (!name || !EMAIL_RX.test(email)) return { error: "Each delegate needs a name and a valid email address." };
    delegateList.push({ name, email: clip(email, 160), jobTitle: clip(String(p.jobTitle || "").trim(), 100) });
  }
  const b = isObj(d.billing) ? d.billing : {}, org = clip(String(b.organisation || "").trim(), 120), inv = String(b.invoiceEmail || "").trim().toLowerCase();
  if (!org) return { error: "Add the organisation's name." };
  if (inv && !EMAIL_RX.test(inv)) return { error: "The invoice email address doesn't look right." };
  return { value: { sessionId: d.sessionId, courseId: x.courseId, delegates: delegateList.length, delegateList,
    billing: { organisation: org, address: clip(String(b.address || "").trim(), 400), country: clip(String(b.country || "").trim(), 80), invoiceEmail: clip(inv, 160), reference: clip(String(b.reference || "").trim(), 80) } } };
}
const ENQUIRY_STATUS = ["new", "contacted", "in_progress", "won", "closed", "subscribed", "unsubscribed"];
// Course dates: when and where a catalogue course (page /training/course/<id>) runs. Entered by administrators;
// never invented. Past and cancelled dates are not shown to visitors.
const SCHEDULE_STATUS = ["open", "guaranteed", "full", "cancelled"];
const SCHEDULE_FORMATS = ["classroom", "online"];
// Live online dates name the time zone their times are in; classroom dates use the venue's own time zone.
export const ONLINE_TZ = ["Africa/Accra", "Africa/Lagos", "Africa/Johannesburg", "Africa/Nairobi", "Europe/London", "UTC"];
const hhmm = (v) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || "")) ? String(v) : "");
const isoDay = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) && !isNaN(Date.parse(v)) ? String(v) : "");
const todayIso = () => new Date().toISOString().slice(0, 10);
function cleanSchedule(b, id) {
  const start = isoDay(b.start), end = isoDay(b.end) || start;
  if (!/^[a-z0-9-]{2,60}$/.test(String(b.courseId || ""))) return { error: "Choose a course." };
  if (!start) return { error: "Add a start date." };
  if (end < start) return { error: "The end date is before the start date." };
  const format = SCHEDULE_FORMATS.includes(b.format) ? b.format : "classroom";
  const city = String(b.city || "").trim().slice(0, 80);
  if (format === "classroom" && !city) return { error: "Add the city for a classroom course." };
  const fee = b.fee === null || b.fee === "" || b.fee === undefined ? null : Number(b.fee);
  if (fee !== null && !(Number.isFinite(fee) && fee >= 0 && fee <= 1e6)) return { error: "Enter the fee as a number of US dollars, or leave it blank." };
  const seats = Math.max(0, Math.min(500, Math.round(Number(b.seats) || 0)));
  const startTime = hhmm(b.startTime), endTime = startTime ? hhmm(b.endTime) : "";
  if ((b.startTime && !startTime) || (b.endTime && startTime && !endTime)) return { error: "Enter times as hours and minutes, for example 09:00." };
  if (endTime && endTime <= startTime) return { error: "The finishing time is before the starting time." };
  const tz = format === "online" && startTime ? (ONLINE_TZ.includes(b.tz) ? b.tz : "Africa/Accra") : "";
  return { value: { id, courseId: String(b.courseId), start, end, format, city: format === "online" ? "" : city, country: format === "online" ? "" : String(b.country || "").trim().slice(0, 60),
    fee, currency: "USD", seats, startTime, endTime, tz, status: SCHEDULE_STATUS.includes(b.status) ? b.status : "open", notes: String(b.notes || "").trim().slice(0, 300), updatedAt: Date.now() } };
}
const ENROL_STATUS = ["registered", "interest", "confirmed", "attended", "completed", "cancelled"];
// Email the site owners (ADMIN_EMAILS) about new enquiries and registrations, when Resend is configured.
// New enquiries, requests and registrations go to the public contact address (info@therigelco.com unless Admin >
// Settings sets another) and to everyone in ADMIN_EMAILS. Replying goes straight to the person who wrote.
const notifyList = () => [...new Set([String(publicSettings().email || "").toLowerCase(), ...ADMIN_EMAILS].filter((x) => EMAIL_RX.test(x)))];
function notifyAdmins(req, subject, paragraphs, replyTo) {
  const base = trustedBase(req);
  const to = notifyList();
  if (!RESEND_KEY || !to.length || !base) return;
  const m = brandEmail({ name: "" }, { paragraphs, button: "Open the admin area", link: `${base}/#business`, footer: replyTo ? "Reply to this email to answer the sender directly." : "Sent by the Rigelco website." });
  for (const addr of to) sendEmail(addr, subject, m.html, m.text, replyTo).catch((e) => console.error("Admin notification failed:", e.message));
}
// Tell the person who sent an enquiry or request that it arrived. Nothing they typed is repeated in the email, so the
// form can't be used to send someone else a message, and each address gets at most 3 of these a day.
const unsubSig = (id) => createHmac("sha256", db.linkKey).update("unsub|" + id).digest("hex").slice(0, 24);
function ackSender(req, email, what, ref, subId) {
  const base = trustedBase(req);
  if (!RESEND_KEY || !base || tooMany("ack|" + email, 3, 864e5)) return;
  if (subId) {
    const link = `${base}/unsubscribe?id=${encodeURIComponent(subId)}&t=${unsubSig(subId)}`;
    const m = brandEmail({ name: "" }, { paragraphs: ["Thank you for joining the Rigelco mailing list. We'll email you about new courses and dates, guides and events, and nothing else.", "You can leave the list at any time with the link below."], button: "Leave the mailing list", link, footer: "If you didn't sign up, use the link above and we won't email you again." });
    sendEmail(email, "You're on the Rigelco mailing list", m.html, m.text, publicSettings().email).catch((e) => console.error("Mailing-list confirmation failed:", e.message));
    return;
  }
  const m = brandEmail({ name: "" }, { paragraphs: [`Thank you for contacting Rigelco. We have received your ${what} and will reply within two working days.`, `Your reference is ${ref}. Please quote it if you write to us about this.`],
    button: "Visit Rigelco", link: `${base}/`, footer: "If you didn't send this, you can ignore this email. We won't contact you again about it." });
  sendEmail(email, "We received your message - Rigelco", m.html, m.text, publicSettings().email).catch((e) => console.error("Acknowledgement email failed:", e.message));
}
// Registration received: to the person who booked. It names the course and date from our own records and the number of
// delegates, never text the visitor typed, so the form can't be used to send messages to others. Delegates are not
// emailed automatically; the training team confirms each place.
function bookingAck(req, q, ref, title, when) {
  const base = trustedBase(req);
  if (!RESEND_KEY || !base || tooMany("ack|" + q.contact.email, 3, 864e5)) return;
  const n = q.details.delegates;
  const m = brandEmail({ name: "" }, { paragraphs: [`Thank you. We have received your registration for ${title} (${when}) for ${n} delegate${n === 1 ? "" : "s"}.`,
    "We'll be in touch within two working days to confirm the place" + (n === 1 ? "" : "s") + " and send an invoice. No payment is taken on the website.", `Your reference is ${ref}. Please quote it if you write to us about this registration.`],
    button: "Visit Rigelco", link: `${base}/training`, footer: "If you didn't make this registration, reply to this email and we'll cancel it." });
  sendEmail(q.contact.email, `Registration received: ${title} - Rigelco`, m.html, m.text, publicSettings().email).catch((e) => console.error("Registration acknowledgement failed:", e.message));
}
function cleanCourse(b, id, cur) {
  const sessions = (Array.isArray(b.sessions) ? b.sessions : []).slice(0, 50).map((x) => ({
    id: okId(x && x.id) ? x.id : "ss" + randomBytes(5).toString("hex"),
    start: /^\d{4}-\d{2}-\d{2}$/.test((x && x.start) || "") ? x.start : "", end: /^\d{4}-\d{2}-\d{2}$/.test((x && x.end) || "") ? x.end : "",
    location: clip(x && x.location, 120), seats: Math.max(0, Math.min(10000, Math.floor(+(x && x.seats) || 0))),
    fee: Math.max(0, Math.min(1e7, +(x && x.fee) || 0)), currency: ["USD", "GHS", "GBP", "EUR"].includes(x && x.currency) ? x.currency : "USD",
  }));
  return { id, title: clip(b.title, 150), status: b.status === "published" ? "published" : "draft", level: clip(b.level, 40), format: clip(b.format, 40),
    duration: clip(b.duration, 80), summary: clip(b.summary, 400), description: clip(b.description, 6000), audience: clip(b.audience, 400),
    outcomes: (Array.isArray(b.outcomes) ? b.outcomes : []).slice(0, 20).map((o) => clip(o, 200)).filter(Boolean), certificate: !!b.certificate,
    sessions, createdAt: cur ? cur.createdAt : Date.now(), updatedAt: Date.now() };
}

// ---------- AI ----------
const hits = new Map();
function allowAI(key) {
  const now = Date.now(), list = (hits.get(key) || []).filter((t) => now - t < 3600e3);
  if (list.length >= AI_LIMIT) { hits.set(key, list); return false; }
  list.push(now); hits.set(key, list); return true;
}
function toMessages(input) {
  const raw = typeof input === "string" ? [{ role: "user", content: input }] : Array.isArray(input) ? input : [];
  const out = [];
  for (const m of raw) {
    if (!m || (m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string" || !m.content.trim()) continue;
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content += "\n\n" + m.content; else out.push({ role: m.role, content: m.content });
  }
  while (out.length && out[0].role !== "user") out.shift();
  return out.length && out[out.length - 1].role === "user" ? out : null;
}
function parseJsonLoose(text) {
  try { return { ok: true, value: JSON.parse(text) }; } catch (e) {}
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) { try { return { ok: true, value: JSON.parse(fence[1]) }; } catch (e) {} }
  const a = text.search(/[\[{]/), b = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
  if (a >= 0 && b > a) { try { return { ok: true, value: JSON.parse(text.slice(a, b + 1)) }; } catch (e) {} }
  return { ok: false };
}
async function runClaude(params, signal) {
  // Server-side refusal fallback is on by default; if this account or SDK version rejects it, retry once without.
  try {
    return await client.beta.messages.stream({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }, { signal }).finalMessage();
  } catch (e) {
    if (e instanceof Anthropic.BadRequestError && /fallback/i.test(String(e.message))) return await client.messages.stream(params, { signal }).finalMessage();
    throw e;
  }
}
async function handleAI(req, res, me) {
  if (!me.user) return fail(res, 401, "auth_required", "Sign in to use the AI features.");
  if (needsVerify(me.user)) return fail(res, 403, "verify_required", `Confirm your email address first. We sent a link to ${me.user.email}.`);
  const body = await readBody(req, 600_000);
  // The account's plan decides which AI features it may use: drafting, the question checker, or analysis.
  const plan = planFor(me.user.id), purpose = isObj(body) && ["draft", "check", "analyse"].includes(body.purpose) ? body.purpose : "analyse";
  if (plan && !plan.ai.includes(purpose)) return fail(res, 403, "invalid_argument", `This AI feature isn't included in your ${plan.name} plan. Upgrade to use it.`);
  if (!client) return fail(res, 503, "sampling_disabled", "AI is not configured on this server.");
  if (aiKeyBadAt) return fail(res, 503, "sampling_disabled", "The server's Anthropic API key was rejected.");
  if (!allowAI(me.uid || req.socket.remoteAddress)) return fail(res, 429, "rate_limited", "Too many AI requests. Try again later.");
  const messages = toMessages(body && body.input);
  if (!messages) return fail(res, 400, "invalid_request", "Send a prompt string or a list of turns ending with a user turn.");
  const json = body.mode === "json";
  const effort = { quick: "low", default: "medium", complex: "high" }[body.tier] || "medium";
  const ctl = new AbortController();
  res.on("close", () => { if (!res.writableEnded) ctl.abort(); });
  try {
    const msg = await runClaude({
      model: MODEL, max_tokens: 32000,
      output_config: { effort },
      system: "You are the AI assistant inside Rigelco, a research methods, surveys and analytics platform. Follow the instructions in the user's message exactly." + (json ? " Reply with only valid JSON and no other text." : ""),
      messages,
    }, ctl.signal);
    if (msg.stop_reason === "refusal") return fail(res, 422, "refused", "Claude declined this request.");
    const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
    if (!text) return fail(res, 502, "empty_completion", "No answer was produced.");
    if (!json) return send(res, 200, { text, truncated: msg.stop_reason === "max_tokens" });
    const parsed = parseJsonLoose(text);
    return parsed.ok ? send(res, 200, { value: parsed.value }) : fail(res, 422, "invalid_json", "The answer was not valid JSON.", { text });
  } catch (e) {
    if (ctl.signal.aborted) return;
    if (e instanceof Anthropic.RateLimitError) return fail(res, 429, "rate_limited", "The AI service is busy. Try again shortly.");
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) { aiKeyBadAt = Date.now(); return fail(res, 503, "sampling_disabled", "The server's Anthropic API key was rejected."); }
    if (e instanceof Anthropic.BadRequestError) return fail(res, 400, "invalid_request", "The AI request was not accepted.");
    console.error("AI error", e);
    return fail(res, 502, "upstream_error", "The AI service could not be reached.");
  }
}

// ---------- API routes ----------
// ---- Paid survey plans through Paystack (docs/payments.md) ----
// BILLING=off (default): every plan is free and accounts choose their own. BILLING=test: only accounts in ADMIN_EMAILS
// go through checkout (use Paystack test keys), everyone else still chooses free. BILLING=on: paid plans are bought
// at checkout. Card and mobile money details stay with Paystack; the site keeps only the plan, status and references.
const PAYSTACK_KEY = process.env.PAYSTACK_SECRET_KEY || "";
const PAYSTACK_URL = (process.env.PAYSTACK_API_URL || "https://api.paystack.co").replace(/\/+$/, "");
const BILLING = PAYSTACK_KEY && ["test", "on"].includes(process.env.BILLING) ? process.env.BILLING : "off";
const PAYSTACK_PLANS = { standard: process.env.PAYSTACK_PLAN_STANDARD || "", advantage: process.env.PAYSTACK_PLAN_ADVANTAGE || "", premier: process.env.PAYSTACK_PLAN_PREMIER || "" };
const billsUser = (u) => !!u && BILLING !== "off" && (BILLING === "on" || ADMIN_EMAILS.includes(String(u.email || "").toLowerCase()));
async function paystack(method, pathname, body) {
  const r = await fetch(PAYSTACK_URL + pathname, { method, headers: { Authorization: `Bearer ${PAYSTACK_KEY}`, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.status === false) throw new Error(`Paystack ${r.status}: ${String(j.message || "request failed").slice(0, 200)}`);
  return j.data;
}
const planOfCode = (code) => Object.keys(PAYSTACK_PLANS).find((k) => PAYSTACK_PLANS[k] && PAYSTACK_PLANS[k] === code) || null;
const userByCustomer = (cust, email) => Object.values(db.users).find((u) => cust && u.billing && u.billing.customerCode === cust)
  || (email ? Object.values(db.users).find((u) => String(u.email || "").toLowerCase() === String(email).toLowerCase()) : null) || null;
// A successful charge: the first payment at checkout (its metadata names the account) or a renewal (matched by the
// Paystack customer). Each reference is applied once, and only for a charge on one of our plans.
function applyCharge(d) {
  if (!isObj(d) || d.status !== "success" || !d.reference) return null;
  const code = isObj(d.plan) ? d.plan.plan_code : typeof d.plan === "string" ? d.plan : isObj(d.plan_object) ? d.plan_object.plan_code : "";
  const plan = planOfCode(code); if (!plan) return null;
  let meta = d.metadata; if (typeof meta === "string") { try { meta = JSON.parse(meta); } catch (e) { meta = {}; } }
  const cust = isObj(d.customer) ? d.customer : {};
  const u = (isObj(meta) && meta.userId && db.users[meta.userId]) || userByCustomer(cust.customer_code, cust.email);
  if (!u) return null;
  db.payments = db.payments || {};
  const ref = String(d.reference).slice(0, 120);
  if (db.payments[ref]) return u;
  const paidAt = Date.parse(d.paid_at || d.paidAt || "") || Date.now();
  db.payments[ref] = { ref, userId: u.id, plan, amount: Number(d.amount) || 0, currency: String(d.currency || "").slice(0, 8), paidAt };
  u.plan = plan;
  u.billing = { ...(u.billing || {}), plan, status: "active", customerCode: cust.customer_code || (u.billing || {}).customerCode || "", lastPaidAt: paidAt };
  persist(); return u;
}
// Subscription news from Paystack's webhook: renewals, failed payments, cancellations.
function paystackEvent(ev) {
  if (!isObj(ev) || !isObj(ev.data)) return;
  const d = ev.data;
  if (ev.event === "charge.success") { applyCharge(d); return; }
  const cust = isObj(d.customer) ? d.customer : {}, u = userByCustomer(cust.customer_code, cust.email);
  if (!u) return;
  const b = u.billing = u.billing || {};
  if (ev.event === "subscription.create") {
    const plan = planOfCode(isObj(d.plan) ? d.plan.plan_code : "");
    Object.assign(b, { subscriptionCode: String(d.subscription_code || "").slice(0, 80), emailToken: String(d.email_token || "").slice(0, 80), nextPaymentAt: Date.parse(d.next_payment_date || "") || 0, customerCode: cust.customer_code || b.customerCode || "" }, plan ? { plan } : {});
  } else if (ev.event === "invoice.payment_failed") b.status = "past_due";
  else if (ev.event === "subscription.not_renew") b.status = "cancelling";
  else if (ev.event === "subscription.disable") { if (!b.subscriptionCode || !d.subscription_code || d.subscription_code === b.subscriptionCode) { b.status = "cancelled"; u.plan = "basic"; } }
  else return;
  persist();
}
// What the page shows about the account's billing.
function billingInfo(u) {
  const b = (u && u.billing) || {};
  return { mode: billsUser(u) ? BILLING : "off", open: BILLING === "on", plans: Object.keys(PAYSTACK_PLANS).filter((k) => PAYSTACK_PLANS[k]),
    plan: b.plan || "", status: b.status || "", nextPaymentAt: b.nextPaymentAt || 0, lastPaidAt: b.lastPaidAt || 0, canManage: !!b.subscriptionCode };
}
async function handleApi(req, res, url) {
  const me = who(req), seg = url.pathname.split("/").filter(Boolean).map(decodeURIComponent); // ["api", kind, id?]
  const kind = seg[1], id = seg[2], m = req.method;
  if (kind === "ai" && m === "POST") return handleAI(req, res, me);
  if (kind === "auth" && m === "POST") return handleAuth(req, res, me, id);
  if (!me.uid) return fail(res, 401, "invalid_argument", "Missing or malformed client token.");
  const needUser = () => fail(res, 401, "auth_required", "Sign in or create a free account to continue.");
  const uid = me.uid;

  if (kind === "me" && m === "GET") return send(res, 200, { uid, user: publicUser(me.user), isAdmin: me.isAdmin, billing: billingInfo(me.user), canLaunch: !!me.user && canCollect(me.user.id), surveysOpen: !!db.surveysOpen, ai: aiReady(), aiKeyRejected: !!(me.isAdmin && aiKeyBadAt), google: !!(GOOGLE_ID && GOOGLE_SECRET), emailReset: !!RESEND_KEY, ...(me.user ? planInfo(me.user.id) : {}), notify: me.isAdmin ? !!(RESEND_KEY && ADMIN_EMAILS.length) : undefined, mail: me.isAdmin ? { configured: !!RESEND_KEY, from: EMAIL_FROM, to: notifyList(), lastOkAt: (db.mail || {}).lastOkAt || 0, lastErrorAt: (db.mail || {}).lastErrorAt || 0, lastError: (db.mail || {}).lastError || "" } : undefined });

  if (kind === "data" && m === "GET") {
    // Pages poll this. If nothing has changed since this visitor's last copy, say so without rebuilding it.
    const etag = `"d${dataVersion}-${sha(uid + "|" + (me.isAdmin ? 1 : 0) + "|" + (me.user ? me.user.id + (me.user.emailVerified === false ? "u" : "v") : "")).slice(0, 16)}"`;
    // Cloudflare may hand the tag back in its "weak" form (W/"…"), and a request may list several.
    if (String(req.headers["if-none-match"] || "").split(",").some((x) => x.trim().replace(/^W\//, "") === etag)) { res.writeHead(304, { ETag: etag, "Cache-Control": "no-store" }); return res.end(); }
    // Other people's surveys come without their owner's account id (administrators still see it) and, unless
    // published to the library, without their questions: the page loads those when someone opens the survey.
    // Surveys shared with the visitor's team come in full, with who created them.
    const ownerName = (s) => (db.users[s.ownerId] || {}).name || (db.users[s.ownerId] || {}).email || "";
    const studies = Object.values(db.studies).filter((s) => s.status !== "draft" || canManage(s, uid) || me.isAdmin)
      .map((s) => (s.ownerId === uid || me.isAdmin ? s : canManage(s, uid) ? { ...s, ownerName: ownerName(s) } : publicStudy(s)));
    const mine = new Set(Object.values(db.studies).filter((s) => canManage(s, uid)).map((s) => s.id));
    // Full answers only for the visitor's own surveys and their own responses; administrators also get the
    // answer-free business view of everything else. Everyone else gets counts.
    const responses = [];
    for (const r of Object.values(db.responses)) {
      if (mine.has(r.studyId) || r.participantId === uid) responses.push(r);
      else if (me.isAdmin) responses.push(adminStub(r));
    }
    const { per, totals } = responseCounts(), counts = {};
    for (const s of studies) if (per[s.id]) counts[s.id] = per[s.id];
    const actions = Object.values(db.actions).filter((a) => me.isAdmin || a.ownerId === uid || mine.has(a.studyId));
    const fieldwork = Object.values(db.fieldwork).filter((f) => me.isAdmin || f.requesterId === uid);
    const live = Object.values(db.enrollments).filter((e) => e.status !== "cancelled");
    const courses = Object.values(db.courses).filter((c) => c.status === "published" || me.isAdmin)
      .map((c) => ({ ...c, sessions: (c.sessions || []).map((s) => ({ ...s, taken: live.filter((e) => e.courseId === c.id && e.sessionId === s.id).length })) }));
    const enrollments = Object.values(db.enrollments).filter((x) => me.isAdmin || x.userId === uid);
    const enquiries = Object.values(db.enquiries).filter((x) => me.isAdmin || x.requesterId === uid);
    const today = todayIso(), schedule = Object.values(db.schedule || {}).filter((x) => !(x.sample && process.env.RENDER) && (me.isAdmin || (x.status !== "cancelled" && (x.end || x.start) >= today)));
    return send(res, 200, { studies, responses, counts, totals, actions, fieldwork, courses, enrollments, enquiries, schedule, pagetext: db.pagetext || {}, testimonials: Object.values(db.testimonials || {}).filter((x) => me.isAdmin || (x.published && x.consent && !x.sample)).sort((a, b) => a.order - b.order || a.createdAt - b.createdAt), settings: publicSettings(), profile: db.profiles[uid] || null, ai: aiReady() }, { ETag: etag });
  }

  if (kind === "public" && okId(id)) {
    const st = db.studies[id], uidDone = () => !!db.responses[`${id}-${uid}`];
    if (m === "GET") {
      if (!linkOpen(st)) return fail(res, st && st.status !== "draft" ? 410 : 404, "not_found", st && st.status !== "draft" ? "This survey is no longer taking responses." : "We couldn't find this survey. Check the link you were sent.");
      return send(res, 200, { survey: { id, title: st.title, description: st.description || "", minutes: st.minutes, attention: !!st.attention, questions: st.questions }, done: uidDone(), t: linkToken(id, uid) });
    }
    if (m === "POST") {
      const ip = clientIp(req);
      if (tooMany("link-ip|" + ip, LINK_PER_IP, 3600e3) || tooMany("link-ip-survey|" + ip + "|" + id, LINK_PER_IP_SURVEY, 3600e3)) return fail(res, 429, "rate_limited", "Too many responses from this connection. Please try again later.");
      const b = await readBody(req, 100_000);
      if (!linkOpen(st)) return fail(res, 409, "invalid_argument", "This survey is no longer taking responses.");
      if (!isObj(b) || !isObj(b.answers) || b.consent !== true) return fail(res, 400, "invalid_argument", "That isn't a valid response.");
      if (uidDone()) return fail(res, 409, "invalid_argument", "You have already answered this survey. Thank you.");
      if (linkCount(id) >= LINK_CAP || (st.ownerId !== uid && !acceptsResponse(st))) return fail(res, 409, "invalid_argument", "This survey has reached its response limit.");
      // Bot check: a hidden field people never see ("hp") must be empty, and the form must come from this page,
      // opened at least a few seconds earlier. Filled hidden fields get a normal reply so bots learn nothing.
      if (isObj(b) && typeof b.hp === "string" && b.hp.trim()) return send(res, 200, { ok: true });
      const tk = linkTokenCheck(isObj(b) ? b.t : "", id, uid);
      if (tk === "bad") return fail(res, 400, "invalid_argument", "This page has expired. Reload the page and answer again.");
      if (tk === "fast") return fail(res, 400, "invalid_argument", "That was sent too quickly. Please check your answers and send them again.");
      // Keep only answers to this survey's questions, in the expected shapes and lengths.
      const qs = new Map(st.questions.filter(isObj).map((q) => [q.id, q])), answers = {};
      for (const [k, v] of Object.entries(b.answers)) {
        if (!qs.has(k)) continue;
        if (typeof v === "string" && v.trim()) answers[k] = v.slice(0, 2000);
        else if (typeof v === "number" && Number.isFinite(v)) answers[k] = v;
        else if (Array.isArray(v)) { const a = v.filter((x) => typeof x === "string").slice(0, 50).map((x) => x.slice(0, 500)); if (a.length) answers[k] = a; }
        if (answers[k] !== undefined && !answerFits(qs.get(k), answers[k])) delete answers[k];
      }
      const missing = [...qs.values()].filter((q) => q.required && answers[q.id] === undefined);
      if (missing.length) return fail(res, 400, "invalid_argument", "Please answer all the required questions.");
      const dur = Math.max(0, Math.min(86400, Number(b.durationSec) || 0));
      const passed = !st.attention || b.attention === "Purple", speeder = dur < (Number(st.minutes) || 1) * 60 * 0.3;
      const rid = `${id}-${uid}`, now = Date.now();
      db.responses[rid] = { id: rid, studyId: id, ownerId: st.ownerId, participantId: uid, answers, passedAttention: passed, speeder, status: passed && !speeder ? "approved" : "flagged",
        reward: 0, durationSec: Math.round(dur), source: "link", consentAt: now, test: st.ownerId === uid, createdAt: now };
      persist(); return send(res, 200, { ok: true });
    }
  }

  if (kind === "studies" && okId(id)) {
    if (!me.user && !me.isAdmin) return needUser();
    const cur = db.studies[id];
    // One survey in full, for taking it. Drafts only for their owner.
    if (m === "GET") {
      if (!cur || (cur.status === "draft" && !canManage(cur, uid) && !me.isAdmin)) return fail(res, 404, "not_found", "We couldn't find this survey.");
      return send(res, 200, { study: canManage(cur, uid) || me.isAdmin ? cur : { ...cur, ownerId: "" } });
    }
    if (cur && !canManage(cur, uid) && !me.isAdmin) return fail(res, 403, "invalid_argument", "Only the survey's owner or their team can change it.");
    const myTeam = teamOf(uid), teamAdmin = !!cur && !!cur.teamId && (myTeam || {}).id === cur.teamId && roleIn(myTeam, uid) === "admin";
    if (m === "DELETE") {
      if (cur && cur.ownerId !== uid && !teamAdmin && !me.isAdmin) return fail(res, 403, "invalid_argument", "Only the survey's owner or a team administrator can delete it.");
      deleteStudy(id); persist(); return send(res, 204);
    }
    if (m === "PUT") {
      const b = await readBody(req, 400_000);
      if (!isObj(b) || !Array.isArray(b.questions) || b.questions.length > 300 || typeof b.title !== "string") return fail(res, 400, "invalid_argument", "That isn't a valid survey.");
      // Someone else saved this survey since this copy was opened: refuse rather than overwrite their changes.
      if (cur && b._base !== undefined && b._base !== null && b._base !== cur.updatedAt) return fail(res, 409, "invalid_argument", "Someone else changed this survey after you opened it. Reload it to see their changes, then make yours again.", { conflict: true });
      // The same limits the builder applies, so a survey can't be saved broken by bypassing the page.
      const tooLong = b.title.length > 200 ? "The title is too long (200 characters at most)." : String(b.description || "").length > 20000 ? "The description is too long (20,000 characters at most)."
        : b.questions.some((q) => !isObj(q) || String(q.text || "").length > 1000 || (isObj(q.section) && String(q.section.text || "").length > 5000) || (Array.isArray(q.options) && (q.options.length > 100 || q.options.some((o) => String(o).length > 300)))) ? "A question or answer option is too long." : "";
      if (tooLong) return fail(res, 400, "invalid_argument", tooLong);
      if (b.status === "live" && (!b.title.trim() || !b.questions.length)) return fail(res, 400, "invalid_argument", "Give the survey a title and at least one question before launching it.");
      if (b.status === "live" && (!cur || cur.status !== "live") && needsVerify(me.user)) return fail(res, 403, "verify_required", `Confirm your email address before launching. We sent a link to ${me.user.email}.`);
      // A draft made while signed out with only the admin code belongs to that browser, not to an account, so nobody
      // could ever approve it. When a signed-in administrator saves such a draft, it becomes theirs.
      if (cur && me.user && me.isAdmin && !db.users[cur.ownerId]) cur.ownerId = me.user.id;
      if (b.status === "live" && (!cur || cur.status !== "live") && !canCollect(cur ? cur.ownerId : uid)) {
        const ownerAcct = cur && cur.ownerId !== uid ? db.users[cur.ownerId] : null;
        if (ownerAcct) return fail(res, 403, "approval_required", `This survey belongs to ${me.isAdmin ? ownerAcct.email : "another account"}, which isn't approved to launch surveys yet. ${me.isAdmin ? "Approve that account in Admin → Plans, then launch again." : "Ask the survey's owner to contact info@therigelco.com."}`);
        return fail(res, 403, "approval_required", "Rigelco Surveys is in a soft launch, so we approve accounts before surveys go live to respondents. Your survey is saved as a draft: preview and test it as much as you like, and ask us at info@therigelco.com to approve your account.");
      }
      // Plan limits on questions apply when the questions change.
      const owner = cur ? cur.ownerId : uid;
      if (!cur || JSON.stringify(cur.questions) !== JSON.stringify(b.questions)) {
        const why = questionsProblem(planFor(owner), b.questions);
        if (why) return fail(res, 403, "invalid_argument", why);
      }
      // Sharing with a team: only the owner or a team administrator can switch it, and only to the owner's own team.
      let teamId = cur ? cur.teamId : undefined;
      if (!cur || cur.ownerId === uid || teamAdmin) { const ot = teamOf(owner); teamId = b.teamId && ot && b.teamId === ot.id ? ot.id : undefined; }
      const { teamId: _drop, ownerName: _n, _base: _b, ...rest } = b;
      const now = Math.max(Date.now(), cur && cur.updatedAt ? cur.updatedAt + 1 : 0);
      db.studies[id] = { ...rest, id, ownerId: owner, updatedAt: now, ...(teamId ? { teamId } : {}) };
      persist(); return send(res, 200, { ok: true, updatedAt: now });
    }
  }

  if (kind === "responses" && okId(id)) {
    if (!me.user && !me.isAdmin) return needUser();
    const cur = db.responses[id];
    if (m === "PUT") {
      const b = await readBody(req, 200_000), st = isObj(b) ? db.studies[b.studyId] : null;
      if (needsVerify(me.user)) return fail(res, 403, "verify_required", `Confirm your email address before taking surveys. We sent a link to ${me.user.email}.`);
      if (!st || id !== `${st.id}-${uid}` || !isObj(b.answers)) return fail(res, 400, "invalid_argument", "That isn't a valid response.");
      if (cur || Object.values(db.responses).some((r) => r.studyId === st.id && r.participantId === uid)) return fail(res, 409, "invalid_argument", "You have already taken this survey.");
      if (st.status !== "live") return fail(res, 409, "invalid_argument", "This survey is closed.");
      if (usedSlots(st.id) >= st.target) return fail(res, 409, "invalid_argument", "This survey is full.");
      if (st.ownerId !== uid && !acceptsResponse(st)) return fail(res, 409, "invalid_argument", "This survey isn't taking more responses right now.");
      const status = b.passedAttention !== false && !b.speeder ? "approved" : "flagged";
      db.responses[id] = { ...b, id, participantId: uid, ownerId: st.ownerId, reward: PAYMENTS ? st.reward : 0, status, test: st.ownerId === uid, createdAt: Date.now() };
      persist(); return send(res, 200, { ok: true });
    }
    if (m === "PATCH") {
      const b = await readBody(req, 10_000);
      if (!cur) return fail(res, 404, "invalid_argument", "Response not found.");
      const st = db.studies[cur.studyId];
      if (!me.isAdmin && !canManage(st, uid)) return fail(res, 403, "invalid_argument", "Only the survey's owner or their team can review responses.");
      if (!isObj(b) || !["approved", "rejected", "flagged"].includes(b.status)) return fail(res, 400, "invalid_argument", "Status must be approved, rejected or flagged.");
      cur.status = b.status; persist(); return send(res, 200, { ok: true });
    }
  }

  if (kind === "actions" && okId(id)) {
    if (!me.user && !me.isAdmin) return needUser();
    const cur = db.actions[id];
    if (cur && cur.ownerId !== uid && !canManage(db.studies[cur.studyId], uid) && !me.isAdmin) return fail(res, 403, "invalid_argument", "Only the survey's owner or their team can change its actions.");
    if (m === "DELETE") { delete db.actions[id]; persist(); return send(res, 204); }
    if (m === "PUT") {
      const b = await readBody(req, 50_000), st = isObj(b) ? db.studies[b.studyId] : null;
      if (!st || (!canManage(st, uid) && !me.isAdmin) || typeof b.title !== "string") return fail(res, 400, "invalid_argument", "Actions can only be added to your own or your team's surveys.");
      db.actions[id] = { ...b, id, ownerId: cur ? cur.ownerId : uid, updatedAt: Date.now() };
      persist(); return send(res, 200, { ok: true });
    }
  }

  if (kind === "fieldwork" && okId(id)) {
    const cur = db.fieldwork[id];
    if (m === "PUT") {
      if (cur) return fail(res, 409, "invalid_argument", "This request was already sent.");
      const b = await readBody(req, 200_000), c = isObj(b) ? b.contact : null;
      if (!isObj(c) || typeof c.name !== "string" || !c.name.trim() || typeof c.email !== "string" || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.email) || !isObj(b.quote) || !isObj(b.inputs)) return fail(res, 400, "invalid_argument", "Add your name, a valid email address and a quote.");
      const mine = Object.values(db.fieldwork).filter((f) => f.requesterId === uid && Date.now() - f.createdAt < 864e5).length;
      if (mine >= 20) return fail(res, 429, "rate_limited", "Too many requests today. Please contact us directly.");
      const clip = (v, n) => String(v || "").slice(0, n);
      db.fieldwork[id] = { id, ref: clip(b.ref, 20), requesterId: uid, status: "new", createdAt: Date.now(),
        contact: { name: clip(c.name, 80), org: clip(c.org, 120), email: clip(c.email, 160), phone: clip(c.phone, 40), start: clip(c.start, 10), notes: clip(c.notes, 1200) },
        inputs: b.inputs, survey: isObj(b.survey) ? b.survey : null, quote: b.quote };
      persist();
      ackSender(req, db.fieldwork[id].contact.email.trim().toLowerCase(), "paper survey request", db.fieldwork[id].ref || id.slice(-8).toUpperCase());
      notifyAdmins(req, `New paper survey request from ${db.fieldwork[id].contact.name}`, [`From: ${db.fieldwork[id].contact.name} <${db.fieldwork[id].contact.email}>${db.fieldwork[id].contact.phone ? ", " + db.fieldwork[id].contact.phone : ""}`, `${db.fieldwork[id].contact.name} (${db.fieldwork[id].contact.email}) requested fieldwork. Quote ${db.fieldwork[id].ref}: US$${Math.round(+(b.quote && b.quote.total) || 0).toLocaleString("en-US")}.`, ...(db.fieldwork[id].contact.notes ? [`Notes: ${db.fieldwork[id].contact.notes}`] : [])], db.fieldwork[id].contact.email);
      return send(res, 200, { ok: true });
    }
    if (m === "PATCH") {
      if (!me.isAdmin) return fail(res, 403, "invalid_argument", "Only the site owner can update requests.");
      if (!cur) return fail(res, 404, "invalid_argument", "Request not found.");
      const b = await readBody(req, 5_000);
      if (!isObj(b) || !["new", "contacted", "quoted", "won", "lost"].includes(b.status)) return fail(res, 400, "invalid_argument", "Unknown status.");
      cur.status = b.status; persist(); return send(res, 200, { ok: true });
    }
  }

  // ---- Rigelco Academy: courses (site owners manage) and registrations ----
  if (kind === "courses" && okId(id)) {
    if (!me.isAdmin) return fail(res, 403, "invalid_argument", "Only site administrators can manage courses.");
    if (m === "DELETE") { delete db.courses[id]; persist(); return send(res, 204); }
    if (m === "PUT") {
      const b = await readBody(req, 100_000);
      if (!isObj(b) || !String(b.title || "").trim()) return fail(res, 400, "invalid_argument", "Give the course a title.");
      db.courses[id] = cleanCourse(b, id, db.courses[id]); persist(); return send(res, 200, { ok: true });
    }
  }
  if (kind === "schedule" && okId(id)) {
    if (!me.isAdmin) return fail(res, 403, "invalid_argument", "Only site administrators can manage course dates.");
    if (m === "DELETE") { delete db.schedule[id]; persist(); return send(res, 204); }
    if (m === "PUT") {
      const b = await readBody(req, 10_000); if (!isObj(b)) return fail(res, 400, "invalid_argument", "Invalid course date.");
      const r = cleanSchedule(b, id); if (r.error) return fail(res, 400, "invalid_argument", r.error);
      if (!isCatalogueCourse(r.value.courseId)) return fail(res, 400, "invalid_argument", "That course isn't in the catalogue.");
      db.schedule[id] = { ...r.value, createdAt: (db.schedule[id] && db.schedule[id].createdAt) || Date.now() }; persist(); return send(res, 200, { ok: true });
    }
  }
  if (kind === "enrollments" && okId(id)) {
    const cur = db.enrollments[id];
    if (m === "PUT") {
      if (!me.user) return needUser();
      if (needsVerify(me.user)) return fail(res, 403, "verify_required", `Confirm your email address before registering. We sent a link to ${me.user.email}.`);
      if (cur) return fail(res, 409, "invalid_argument", "This registration already exists.");
      const b = await readBody(req, 20_000), course = isObj(b) ? db.courses[b.courseId] : null;
      if (!course || course.status !== "published") return fail(res, 400, "invalid_argument", "That course isn't open for registration.");
      const session = b.sessionId ? course.sessions.find((x) => x.id === b.sessionId) : null;
      if (b.sessionId && !session) return fail(res, 400, "invalid_argument", "That session no longer exists.");
      if (Object.values(db.enrollments).some((x) => x.userId === uid && x.courseId === course.id && (x.sessionId || "") === (b.sessionId || "") && x.status !== "cancelled")) return fail(res, 409, "invalid_argument", "You're already registered for this.");
      if (session && session.seats > 0 && Object.values(db.enrollments).filter((x) => x.sessionId === session.id && x.status !== "cancelled").length >= session.seats) return fail(res, 409, "invalid_argument", "Sorry, this session is full.");
      db.enrollments[id] = { id, userId: uid, courseId: course.id, sessionId: session ? session.id : "", status: session ? "registered" : "interest",
        name: clip(b.name || me.user.name, 80), email: me.user.email, phone: clip(b.phone, 40), organisation: clip(b.organisation, 120), notes: clip(b.notes, 1000), createdAt: Date.now() };
      persist();
      { const base = trustedBase(req), en = db.enrollments[id];
        if (RESEND_KEY && base) {
          const when = session ? `${session.start}${session.end && session.end !== session.start ? " to " + session.end : ""}${session.location ? ", " + session.location : ""}` : "";
          const m = brandEmail(me.user, { paragraphs: session ? [`You're registered for ${course.title} (${when}).`, "We'll email you the payment details to confirm your place. You can see or cancel your registration in My Account."] : [`Thank you for your interest in ${course.title}.`, "We'll let you know when new dates are set. You can see your registrations in My Account."], button: "Open My Account", link: `${base}/#account`, footer: `Reference R-${id.slice(-8).toUpperCase()}. If you didn't register, reply to this email.` });
          sendEmail(en.email, session ? `Registration received: ${course.title}` : `Interest registered: ${course.title}`, m.html, m.text).catch((e) => console.error("Registration confirmation failed:", e.message));
        } }
      notifyAdmins(req, `New ${session ? "course registration" : "course interest"}: ${course.title}`, [`${db.enrollments[id].name || me.user.email} (${me.user.email}) ${session ? `registered for ${course.title}, session starting ${session.start || "date to be confirmed"}` : `registered interest in ${course.title}`}.`, ...(db.enrollments[id].phone ? [`Phone: ${db.enrollments[id].phone}`] : [])], me.user.email);
      return send(res, 200, { ok: true });
    }
    if (m === "PATCH") {
      if (!cur) return fail(res, 404, "invalid_argument", "Registration not found.");
      const b = await readBody(req, 5_000), st = isObj(b) ? b.status : "";
      if (!ENROL_STATUS.includes(st)) return fail(res, 400, "invalid_argument", "Unknown status.");
      if (!me.isAdmin && !(cur.userId === uid && st === "cancelled")) return fail(res, 403, "invalid_argument", "You can only cancel your own registration.");
      cur.status = st; cur.updatedAt = Date.now(); persist(); return send(res, 200, { ok: true });
    }
  }
  // ---- Analytics, consultancy, training and general enquiries (no account needed) ----
  if (kind === "enquiries" && okId(id)) {
    const cur = db.enquiries[id];
    if (m === "PUT") {
      if (cur) return fail(res, 409, "invalid_argument", "This enquiry was already sent.");
      const ip = clientIp(req);
      if (tooMany("enquiry-ip|" + ip, 10, 3600e3)) return fail(res, 429, "rate_limited", "Too many enquiries from this connection. Please try again later.");
      const b = await readBody(req, 50_000), c = isObj(b) ? b.contact : null;
      // Spam trap: a field people never see. Bots that fill it get a normal answer and nothing is stored or sent.
      if (isObj(b) && String(b.website || "").trim()) return send(res, 200, { ok: true });
      if (!isObj(c) || !String(c.name || "").trim() || !EMAIL_RX.test(String(c.email || "").trim())) return fail(res, 400, "invalid_argument", "Add your name and a valid email address.");
      const lead = LEAD_TYPES.includes(b.type);
      if (!ENQUIRY_TYPES.includes(b.type) || (!["booking", "inhouse", "brochure"].includes(b.type) && String(b.message || "").trim().length < 5)) return fail(res, 400, "invalid_argument", "Tell us a little about what you need.");
      if (lead && b.consent !== true) return fail(res, 400, "invalid_argument", "Tick the box so we can contact you about this.");
      const d = isObj(b.details) ? b.details : {};
      let extra = {};
      if (b.type === "booking") { const r = cleanBooking(d); if (r.error) return fail(res, 400, "invalid_argument", r.error); extra = r.value; }
      if (b.type === "inhouse") {
        const n = Math.round(Number(d.delegates));
        if (!(n >= 1 && n <= 500)) return fail(res, 400, "invalid_argument", "Tell us roughly how many delegates (1 to 500).");
        if (d.courseId && !isCatalogueCourse(d.courseId)) return fail(res, 400, "invalid_argument", "That course isn't in the catalogue.");
        extra = { courseId: d.courseId || "", delegates: n, preferredDates: clip(String(d.preferredDates || "").trim(), 160), location: clip(String(d.location || "").trim(), 160) };
      }
      if (b.type === "brochure" || (b.type === "question" && d.courseId)) { if (!isCatalogueCourse(d.courseId)) return fail(res, 400, "invalid_argument", "That course isn't in the catalogue."); extra = { courseId: d.courseId }; }
      db.enquiries[id] = { id, type: b.type, requesterId: uid, status: "new", createdAt: Date.now(),
        contact: { name: clip(c.name, 80), email: clip(String(c.email).trim().toLowerCase(), 160), phone: clip(c.phone, 40), organisation: clip(c.organisation, 120) },
        subject: clip(b.subject, 160), message: clip(b.message, 4000), details: { service: clip(d.service, 120), timeline: clip(d.timeline, 80), budget: clip(d.budget, 80),
          ...(db.schedule && db.schedule[d.sessionId] ? { sessionId: d.sessionId } : {}), ...(Number(d.delegates) >= 1 ? { delegates: Math.min(500, Math.round(Number(d.delegates))) } : {}), ...extra },
        ...(lead ? { consentAt: Date.now() } : {}), ...(cleanSource(b.source) ? { source: cleanSource(b.source) } : {}) };
      persist();
      const q = db.enquiries[id];
      if (q.type === "mailing") { q.status = "subscribed"; q.consentAt = Date.now(); persist(); }
      const ref = (q.type === "booking" ? "B-" : "E-") + id.slice(-8).toUpperCase(), courseTitle = (cid) => ((COURSE_PAGES.get(cid) || {}).h1 || (db.courses[cid] || {}).title || cid);
      const when = (x) => `${x.start}${x.end && x.end !== x.start ? " to " + x.end : ""}${x.startTime ? ", " + x.startTime + (x.endTime ? "-" + x.endTime : "") : ""}, ${x.format === "online" ? "live online" : x.city + (x.country && x.country !== x.city ? ", " + x.country : "")}`;
      if (q.type === "booking") bookingAck(req, q, ref, courseTitle(q.details.courseId), when(db.schedule[q.details.sessionId]));
      else if (q.type !== "brochure") ackSender(req, q.contact.email, q.type === "inhouse" ? "in-house training request" : q.type === "question" ? "question" : "enquiry", ref, q.type === "mailing" ? id : null);
      const kind = { contact: "message", mailing: "mailing-list sign-up", analytics: "data analysis enquiry", consultancy: "research and advisory enquiry", training: "training enquiry",
        booking: "course registration", inhouse: "in-house training request", brochure: "brochure download", question: "course question" }[q.type] || "enquiry";
      const dd = q.details, x = dd.sessionId ? db.schedule[dd.sessionId] : null;
      const leadLines = q.type === "booking" ? [`Course: ${courseTitle(dd.courseId)}`, `Date: ${when(x)}`, `Fee: ${x.fee !== null ? "US$" + x.fee + " per delegate" : "on request"}`, `Delegates (${dd.delegates}):`,
          ...dd.delegateList.map((p, i) => `  ${i + 1}. ${p.name} <${p.email}>${p.jobTitle ? ", " + p.jobTitle : ""}`), `Organisation: ${dd.billing.organisation}`, ...(dd.billing.country ? [`Country: ${dd.billing.country}`] : []),
          ...(dd.billing.address ? [`Billing address: ${dd.billing.address}`] : []), ...(dd.billing.invoiceEmail ? [`Send the invoice to: ${dd.billing.invoiceEmail}`] : []), ...(dd.billing.reference ? [`Purchase order or reference: ${dd.billing.reference}`] : [])]
        : q.type === "inhouse" ? [`Course: ${dd.courseId ? courseTitle(dd.courseId) : "several courses or not sure yet"}`, `Delegates: ${dd.delegates}`, ...(dd.preferredDates ? [`Preferred dates: ${dd.preferredDates}`] : []), ...(dd.location ? [`Location: ${dd.location}`] : [])]
        : dd.courseId ? [`Course: ${courseTitle(dd.courseId)}`] : [];
      const srcLines = q.source ? [`Came from: ${q.source.page || "(unknown page)"}${q.source.referrer ? " via " + q.source.referrer : ""}${q.source.utm ? " · " + Object.entries(q.source.utm).map(([k, v]) => k + "=" + v).join(", ") : ""}`] : [];
      if (q.type === "brochure") { notifyAdmins(req, `Brochure downloaded: ${courseTitle(dd.courseId)}`, [`${q.contact.name} <${q.contact.email}>${q.contact.organisation ? ", " + q.contact.organisation : ""} downloaded the brochure.`, ...leadLines, ...srcLines, `Reference: ${ref}`], q.contact.email); return send(res, 200, { ok: true, ref }); }
      notifyAdmins(req, `New ${kind} from ${q.contact.name}${q.subject ? ": " + q.subject.slice(0, 80) : ""}`, [
        `From: ${q.contact.name} <${q.contact.email}>`,
        ...(q.contact.phone ? [`Phone: ${q.contact.phone}`] : []), ...(q.contact.organisation ? [`Organisation: ${q.contact.organisation}`] : []),
        ...(q.subject ? [`Subject: ${q.subject}`] : []), ...(q.details.service ? [`Service: ${q.details.service}`] : []),
        ...(q.details.timeline ? [`Timeline: ${q.details.timeline}`] : []), ...(q.details.budget ? [`Budget: ${q.details.budget}`] : []),
        ...(q.details.sessionId ? (() => { const x = db.schedule[q.details.sessionId]; return [`Course date: ${x.courseId}, ${x.start}${x.end !== x.start ? " to " + x.end : ""}, ${x.format === "online" ? "live online" : x.city}${x.fee !== null ? ", US$" + x.fee : ""}`]; })() : []),
        ...(q.details.delegates && !lead ? [`Delegates: ${q.details.delegates}`] : []), ...leadLines, ...srcLines,
        `Reference: ${ref}`, ...(q.message ? [q.message] : [])], q.contact.email);
      return send(res, 200, { ok: true, ref });
    }
    if (m === "PATCH") {
      if (!me.isAdmin) return fail(res, 403, "invalid_argument", "Only site administrators can update enquiries.");
      if (!cur) return fail(res, 404, "invalid_argument", "Enquiry not found.");
      const b = await readBody(req, 5_000);
      if (!isObj(b) || !ENQUIRY_STATUS.includes(b.status)) return fail(res, 400, "invalid_argument", "Unknown status.");
      cur.status = b.status; persist(); return send(res, 200, { ok: true });
    }
  }
  // ---- Intros of the subject-area and subject pages (Admin → Page intros); plain text, empty restores the default ----
  if (kind === "pagetext" && m === "PUT") {
    if (!me.isAdmin) return fail(res, 403, "invalid_argument", "Only site administrators can change page intros.");
    const b = await readBody(req, 10_000), key = isObj(b) ? String(b.key || "") : "";
    // area/<slug>, subject/<slug>, venues/<city> (why train here) and venues/<city>/travel, online and online/<section>
    // ...and the ways-to-learn pages: classroom-courses, in-house-training, 3-day-courses, 5-day-courses, new
    const km = key.match(/^((?:area|subject|venues)\/[a-z0-9-]{1,60}|online|classroom-courses|in-house-training|[0-9]{1,2}-day-courses|new)(?:\/(travel|platform|timetable|materials|attendance))?$/);
    if (!km || !KEY_PATH.has(km[1]) || (km[2] && !(km[2] === "travel" ? km[1].startsWith("venues/") : km[1] === "online"))) return fail(res, 400, "invalid_argument", "That page doesn't exist.");
    const intro = String(b.intro || "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim();
    if (intro.length > 700) return fail(res, 400, "invalid_argument", "Keep the intro under 700 characters (two or three sentences).");
    db.pagetext = db.pagetext || {};
    if (intro) db.pagetext[key] = { intro, updatedAt: Date.now() }; else delete db.pagetext[key];
    persist(); return send(res, 200, { ok: true });
  }
  // ---- Testimonials (Admin → Testimonials): administrators add real quotes, with the person's permission ----
  // Visitors only ever receive published ones (in /api/data); a quote can't be saved without confirmed consent.
  if (kind === "testimonials" && (m === "PUT" || m === "DELETE")) {
    if (!me.isAdmin) return fail(res, 403, "invalid_argument", "Only site administrators can change testimonials.");
    if (!/^[a-z0-9-]{1,40}$/.test(id || "")) return fail(res, 400, "invalid_argument", "Unknown testimonial.");
    db.testimonials = db.testimonials || {};
    if (m === "DELETE") { delete db.testimonials[id]; persist(); res.writeHead(204); return res.end(); }
    const b = await readBody(req, 10_000); if (!isObj(b)) return fail(res, 400, "invalid_argument", "Send the testimonial as JSON.");
    const txt = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
    const quote = txt(b.quote, 700), name = txt(b.name, 80), role = txt(b.role, 120), org = txt(b.org, 120), course = txt(b.course, 160), year = txt(b.year, 4);
    if (quote.length < 10) return fail(res, 400, "invalid_argument", "Enter the quote (at least a sentence).");
    if (String(b.quote || "").trim().length > 600) return fail(res, 400, "invalid_argument", "Keep the quote under 600 characters.");
    if (!name && !role) return fail(res, 400, "invalid_argument", "Enter the person's name or job title.");
    if (year && !/^(19|20)\d\d$/.test(year)) return fail(res, 400, "invalid_argument", "Enter the year as four digits, or leave it empty.");
    // A draft can be saved without consent; showing it needs the person's confirmed permission, and a sample never shows.
    const old = db.testimonials[id], consent = b.consent === true, sample = !consent && !!(old && old.sample);
    if (b.published === true && !consent) return fail(res, 400, "invalid_argument", "Confirm that the person agreed to their words being published before showing it.");
    db.testimonials[id] = { id, quote, name, role, org, course, year, consent, sample, published: b.published === true && consent, order: Number.isFinite(+b.order) ? Math.max(0, Math.min(999, Math.round(+b.order))) : 100, createdAt: (old && old.createdAt) || Date.now(), updatedAt: Date.now() };
    persist(); return send(res, 200, { ok: true });
  }
  // ---- Administrators: send a test email to every address that receives enquiry notifications ----
  // ---- An account chooses its own individual plan. Only while online payment is off: every plan is free during the
  // launch, so choosing one costs nothing. Team members use their team's plan, which an administrator sets.
  if (kind === "myplan" && m === "PUT") {
    if (!me.user) return needUser();
    if (PAYMENTS) return fail(res, 403, "invalid_argument", "Paid plans are chosen at checkout.");
    const b = await readBody(req, 1000);
    if (!isObj(b) || !INDIVIDUAL_PLANS.includes(b.plan)) return fail(res, 400, "invalid_argument", "Choose Basic, Standard, Advantage or Premier.");
    if (teamOf(me.user.id)) return fail(res, 409, "invalid_argument", "You're in a team, so your surveys use your team's plan.");
    const bu = db.users[me.user.id];
    if (billsUser(bu) && b.plan !== "basic") return fail(res, 402, "payment_required", "Paid plans are bought at checkout.");
    if (bu.billing && ["active", "past_due"].includes(bu.billing.status) && b.plan === "basic") return fail(res, 409, "invalid_argument", "Cancel your subscription under Billing in My Account first. You keep your plan until the end of the period you paid for.");
    bu.plan = b.plan; persist();
    return send(res, 200, { ok: true, plan: b.plan });
  }
  // ---- Checkout: Paystack's payment page for a paid plan, then back to /billing/return ----
  if (kind === "billing" && id === "checkout" && m === "POST") {
    if (!me.user) return needUser();
    const u = db.users[me.user.id];
    if (!billsUser(u)) return fail(res, 403, "invalid_argument", "Online payment isn't open yet. Every plan is free while we launch.");
    const b = await readBody(req, 1000), plan = isObj(b) ? b.plan : "";
    if (!PAYSTACK_PLANS[plan]) return fail(res, 400, "invalid_argument", "Choose Standard, Advantage or Premier.");
    if (teamOf(u.id)) return fail(res, 409, "invalid_argument", "You're in a team, so your surveys use your team's plan.");
    if (u.billing && u.billing.plan === plan && ["active", "past_due"].includes(u.billing.status)) return fail(res, 409, "invalid_argument", "You already have this plan.");
    if (u.billing && u.billing.subscriptionCode && ["active", "past_due"].includes(u.billing.status)) return fail(res, 409, "invalid_argument", "To change plan, cancel your current subscription under Billing in My Account, then choose the new plan.");
    if (tooMany("checkout|" + u.id, 10, 3600e3)) return fail(res, 429, "invalid_argument", "Too many checkout attempts. Try again in an hour.");
    const base = trustedBase(req); if (!base) return fail(res, 500, "invalid_argument", "The site's address isn't set (PUBLIC_URL).");
    try {
      const d = await paystack("POST", "/transaction/initialize", { email: u.email, amount: 100, plan: PAYSTACK_PLANS[plan], callback_url: `${base}/billing/return`, metadata: { userId: u.id, plan } });
      return send(res, 200, { url: d.authorization_url });
    } catch (e) { console.error("Paystack checkout failed:", e.message); return fail(res, 502, "invalid_argument", "We couldn't open the payment page. Please try again in a few minutes."); }
  }
  // ---- A link to Paystack's page where the subscriber updates their card or cancels ----
  if (kind === "billing" && id === "manage" && m === "POST") {
    if (!me.user) return needUser();
    const u = db.users[me.user.id], code = u.billing && u.billing.subscriptionCode;
    if (!PAYSTACK_KEY || !code) return fail(res, 404, "invalid_argument", "There's no subscription to manage.");
    try { const d = await paystack("GET", `/subscription/${encodeURIComponent(code)}/manage/link`); return send(res, 200, { url: d.link }); }
    catch (e) { console.error("Paystack manage link failed:", e.message); return fail(res, 502, "invalid_argument", "We couldn't open the subscription page. Please try again in a few minutes."); }
  }
  if (kind === "mailtest" && m === "POST") {
    if (!me.isAdmin) return fail(res, 403, "invalid_argument", "Only site administrators can send a test email.");
    if (!RESEND_KEY) return fail(res, 400, "invalid_argument", "Email sending is off: RESEND_API_KEY isn't set.");
    const base = trustedBase(req) || "", results = [];
    const mm = brandEmail({ name: "" }, { paragraphs: ["This is a test email from the Rigelco website.", "New enquiries, registrations and requests are sent to this address in the same way."], button: "Open the admin area", link: `${base}/#business`, footer: "Sent from Admin → Contact details." });
    for (const to of notifyList()) { try { await sendEmail(to, "Test email from the Rigelco website", mm.html, mm.text); results.push({ to, ok: true }); } catch (e) { results.push({ to, ok: false, error: String((e && e.message) || "failed").slice(0, 300) }); } }
    return send(res, 200, { from: EMAIL_FROM, results });
  }
  // ---- Site settings shown on the Contact page ----
  if (kind === "settings" && m === "PUT") {
    if (!me.isAdmin) return fail(res, 403, "invalid_argument", "Only site administrators can change settings.");
    const b = await readBody(req, 10_000);
    if (!isObj(b)) return fail(res, 400, "invalid_argument", "Invalid settings.");
    const web = String(b.linkedin || "").trim();
    db.settings = { email: clip(b.email, 160), phone: clip(b.phone, 40), whatsapp: clip(b.whatsapp, 40), address: clip(b.address, 400), hours: clip(b.hours, 160),
      linkedin: /^https:\/\/[^\s]+$/.test(web) ? clip(web, 300) : "", updatedAt: Date.now() };
    persist(); return send(res, 200, { ok: true });
  }

  // ---- Teams: create, invite, accept, change roles, remove, leave ----
  if (kind === "teams" && m === "POST") {
    if (!me.user) return needUser();
    const b = (await readBody(req, 5_000)) || {}, u = me.user, tm = teamOf(u.id), role = roleIn(tm, u.id);
    const name = clip(String((isObj(b) && b.name) || "").trim(), 80);
    if (id === "create") {
      if (tm) return fail(res, 409, "invalid_argument", "You're already in a team. Leave it first to start a new one.");
      if (name.length < 2) return fail(res, 400, "invalid_argument", "Give your team a name.");
      const tid = "t_" + randomBytes(9).toString("hex");
      db.teams[tid] = { id: tid, name, plan: "team", createdAt: Date.now(), members: [{ userId: u.id, role: "admin", addedAt: Date.now() }], invites: [] };
      persist(); return send(res, 200, { ok: true, id: tid });
    }
    if (id === "accept") {
      const tok = String((isObj(b) && b.token) || ""), key = /^[0-9a-f]{64}$/.test(tok) ? sha(tok) : null;
      const target = key && Object.values(db.teams).find((x) => (x.invites || []).some((v) => v.key === key && v.expires > Date.now()));
      if (!target) return fail(res, 404, "invalid_argument", "This invitation has expired or was cancelled. Ask your team administrator to invite you again.");
      const inv = target.invites.find((v) => v.key === key);
      if (inv.email !== u.email) return fail(res, 403, "invalid_argument", `This invitation was sent to ${inv.email}. Sign in with that address to accept it.`);
      if (tm && tm.id !== target.id) return fail(res, 409, "invalid_argument", "You're already in another team. Leave it first to join this one.");
      if (!tm) { if (target.members.length >= MAX_TEAM) return fail(res, 409, "invalid_argument", "This team is full."); target.members.push({ userId: u.id, role: inv.role, addedAt: Date.now() }); }
      target.invites = target.invites.filter((v) => v.key !== key);
      persist(); return send(res, 200, { ok: true, team: target.name });
    }
    if (!tm) return fail(res, 404, "invalid_argument", "You're not in a team.");
    if (id === "leave") {
      if (role === "admin" && tm.members.length > 1 && tm.members.filter((x) => x.role === "admin").length === 1) return fail(res, 409, "invalid_argument", "You're the team's only administrator. Make someone else an administrator first.");
      leaveTeam(tm, u.id); persist(); return send(res, 200, { ok: true });
    }
    if (role !== "admin") return fail(res, 403, "invalid_argument", "Only team administrators can do this.");
    if (id === "rename") { if (name.length < 2) return fail(res, 400, "invalid_argument", "Give your team a name."); tm.name = name; persist(); return send(res, 200, { ok: true }); }
    if (id === "invite") {
      const email = String((isObj(b) && b.email) || "").trim().toLowerCase(), r2 = b.role === "admin" ? "admin" : "member";
      if (!EMAIL_RX.test(email)) return fail(res, 400, "invalid_argument", "Enter a valid email address.");
      if (tm.members.some((x) => (db.users[x.userId] || {}).email === email)) return fail(res, 409, "invalid_argument", "That person is already in your team.");
      if (tm.members.length + (tm.invites || []).length >= MAX_TEAM) return fail(res, 409, "invalid_argument", `A team can have up to ${MAX_TEAM} people.`);
      if (tooMany("team-invite|" + tm.id, 30, 864e5)) return fail(res, 429, "rate_limited", "Too many invitations today. Try again tomorrow.");
      const tok = randomBytes(32).toString("hex");
      tm.invites = (tm.invites || []).filter((v) => v.email !== email);
      tm.invites.push({ email, role: r2, key: sha(tok), createdAt: Date.now(), expires: Date.now() + 14 * 864e5, by: u.id });
      persist();
      const base = trustedBase(req), link = base ? `${base}/?invite=${tok}#account` : "";
      let emailed = false;
      if (RESEND_KEY && link) {
        const mail = brandEmail({ name: "" }, { paragraphs: [`${u.name || u.email} has invited you to join the team "${tm.name}" on Rigelco Surveys, so you can work on surveys and results together.`, `Sign in or create a free account with ${email} to accept. The invitation works for 14 days.`], button: "Accept the invitation", link, footer: "If you weren't expecting this, you can ignore this email." });
        sendEmail(email, `Join ${tm.name} on Rigelco Surveys`, mail.html, mail.text).catch((e) => console.error("Team invitation email failed:", e.message));
        emailed = true;
      }
      return send(res, 200, { ok: true, emailed, link });
    }
    if (id === "cancel-invite") { const email = String((isObj(b) && b.email) || "").trim().toLowerCase(); tm.invites = (tm.invites || []).filter((v) => v.email !== email); persist(); return send(res, 200, { ok: true }); }
    if (id === "member") {
      const who = tm.members.find((x) => x.userId === (isObj(b) && b.userId));
      if (!who) return fail(res, 404, "invalid_argument", "That person isn't in your team.");
      const admins = tm.members.filter((x) => x.role === "admin").length;
      if (b.remove) {
        if (who.role === "admin" && admins === 1) return fail(res, 409, "invalid_argument", "A team needs at least one administrator.");
        leaveTeam(tm, who.userId); persist(); return send(res, 200, { ok: true });
      }
      const r2 = b.role === "admin" ? "admin" : "member";
      if (who.role === "admin" && r2 === "member" && admins === 1) return fail(res, 409, "invalid_argument", "A team needs at least one administrator.");
      who.role = r2; persist(); return send(res, 200, { ok: true });
    }
    return fail(res, 404, "not_found", "Unknown team action.");
  }

  // ---- Plans (site administrators): switch limits on or off, and set an account's or a team's plan ----
  if (kind === "plans") {
    if (!me.isAdmin) return fail(res, 403, "invalid_argument", "Only site administrators can manage plans.");
    if (m === "GET") return send(res, 200, { limitsOn: !!db.planLimits, surveysOpen: !!db.surveysOpen,
      users: Object.values(db.users).map((u) => ({ id: u.id, email: u.email, name: u.name || "", plan: u.plan || "basic", team: (teamOf(u.id) || {}).name || "", surveyApproved: !!u.surveyApproved, adminListed: ADMIN_EMAILS.includes(String(u.email || "").toLowerCase()) })),
      teams: Object.values(db.teams).map((x) => ({ id: x.id, name: x.name, plan: x.plan || "team", members: x.members.length, responseLimit: x.responseLimit || 0 })) });
    if (m === "PUT") {
      const b = await readBody(req, 5_000);
      if (!isObj(b)) return fail(res, 400, "invalid_argument", "Invalid request.");
      if (typeof b.limitsOn === "boolean") db.planLimits = b.limitsOn;
      if (typeof b.surveysOpen === "boolean") db.surveysOpen = b.surveysOpen;
      if (b.approveUserId) { const u = db.users[b.approveUserId]; if (!u || typeof b.approved !== "boolean") return fail(res, 400, "invalid_argument", "Unknown account."); u.surveyApproved = b.approved; persist(); return send(res, 200, { ok: true }); }
      if (b.userId) { const u = db.users[b.userId]; if (!u || !INDIVIDUAL_PLANS.includes(b.plan)) return fail(res, 400, "invalid_argument", "Unknown account or plan."); u.plan = b.plan; }
      if (b.teamId) { const x = db.teams[b.teamId]; if (!x || !TEAM_PLANS.includes(b.plan)) return fail(res, 400, "invalid_argument", "Unknown team or plan."); x.plan = b.plan; x.responseLimit = Math.max(0, Math.min(1e8, Math.floor(+b.responseLimit) || 0)); }
      persist(); return send(res, 200, { ok: true });
    }
  }

  // ---- Your data: download it, or delete the account and everything tied to it ----
  if (kind === "account" && id === "export" && m === "GET") {
    if (!me.user) return needUser();
    return send(res, 200, accountExport(me.user), { "Content-Disposition": `attachment; filename="afrimetrica-my-data-${new Date().toISOString().slice(0, 10)}.json"` });
  }
  if (kind === "account" && id === "delete" && m === "POST") {
    if (!me.user) return needUser();
    if (tooMany("account-delete|" + me.user.id, 5)) return fail(res, 429, "rate_limited", "Too many attempts. Wait 15 minutes and try again.");
    const b = await readBody(req, 5_000), u = me.user;
    // Confirm it's really the account holder: their password, or for Google-only accounts their email typed out.
    if (u.passHash) {
      const pw = String((isObj(b) && b.password) || "");
      const ok = pw && timingSafeEqual(Buffer.from(await hashPassword(pw, u.salt), "hex"), Buffer.from(u.passHash, "hex"));
      if (!ok) return fail(res, 403, "invalid_argument", "That password isn't right.");
    } else if (String((isObj(b) && b.confirm) || "").trim().toLowerCase() !== u.email) return fail(res, 403, "invalid_argument", "Type your email address to confirm.");
    const n = eraseAccount(u);
    addCookie(res, cookieStr(req, "ss_session", "", 0)); persist();
    console.log(`Account deleted at the holder's request (${n} records).`);
    return send(res, 200, { ok: true });
  }

  if (kind === "profile" && m === "PUT") {
    if (!me.user) return needUser();
    const b = await readBody(req, 5_000);
    if (!isObj(b) || !(b.age >= 18 && b.age <= 120)) return fail(res, 400, "invalid_argument", "That isn't a valid profile.");
    db.profiles[uid] = { age: Math.floor(b.age), gender: String(b.gender || "").slice(0, 40), country: String(b.country || "").slice(0, 60), occupation: String(b.occupation || "").slice(0, 60), updatedAt: Date.now() };
    persist(); return send(res, 200, { ok: true });
  }
  return fail(res, 404, "not_found", "Unknown API route.");
}

// ---------- server ----------
// Content Security Policy: scripts, styles, images and connections only from this site (plus Google Fonts).
// 'unsafe-inline' is needed because the page's own script and styles are inline; outside scripts still can't load.
const CSP = ["default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'", "font-src 'self'",
  "img-src 'self' data: blob:", "connect-src 'self'", "worker-src 'self' blob:", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'self'"].join("; ");
const SECURITY = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin", "X-Frame-Options": "SAMEORIGIN",
  "Content-Security-Policy": CSP, "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()", "Cross-Origin-Opener-Policy": "same-origin" };
// For tests: direct access to the store (never used by the running site).
export const _store = () => db;
export const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    for (const [k, v] of Object.entries(SECURITY)) res.setHeader(k, v);
    // Staging copies (NOINDEX=1) must never appear in search results.
    if (staging()) res.setHeader("X-Robots-Tag", "noindex, nofollow");
    // Browsers remember to use https only for a year (only sent over https, as browsers require).
    if (isHttps(req)) res.setHeader("Strict-Transport-Security", "max-age=31536000");
    const host = String(req.headers.host || "").toLowerCase();
    if (CANONICAL && host && host !== CANONICAL.host && url.pathname !== "/healthz" && !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) {
      res.writeHead(req.method === "GET" || req.method === "HEAD" ? 301 : 308, { Location: CANONICAL.origin + req.url });
      return res.end();
    }
    if (req.method !== "GET" && req.method !== "HEAD" && req.headers.origin) {
      let sameSite = false; try { sameSite = new URL(req.headers.origin).host === req.headers.host; } catch (e) {}
      if (!sameSite) return fail(res, 403, "invalid_argument", "Cross-site request refused.");
    }
    // Paystack's webhook: signed with our secret key (HMAC-SHA512 of the raw body); anything unsigned is refused.
    if (url.pathname === "/paystack/webhook" && req.method === "POST") {
      if (!PAYSTACK_KEY) return fail(res, 404, "not_found", "Not found.");
      const raw = await new Promise((resolve, reject) => { let n = 0; const c = []; req.on("data", (x) => { n += x.length; if (n > 200_000) { reject(Object.assign(new Error("too large"), { status: 413 })); req.destroy(); } else c.push(x); }); req.on("end", () => resolve(Buffer.concat(c))); req.on("error", reject); });
      const sig = Buffer.from(String(req.headers["x-paystack-signature"] || ""), "utf8"), want = Buffer.from(createHmac("sha512", PAYSTACK_KEY).update(raw).digest("hex"), "utf8");
      if (sig.length !== want.length || !timingSafeEqual(sig, want)) return fail(res, 401, "invalid_argument", "Bad signature.");
      let ev = null; try { ev = JSON.parse(raw.toString("utf8")); } catch (e) {}
      try { paystackEvent(ev); } catch (e) { console.error("Paystack event failed:", e.message); }
      return send(res, 200, { ok: true });
    }
    // Back from Paystack's payment page: check the payment with Paystack itself, never trust the address bar.
    if (url.pathname === "/billing/return" && req.method === "GET") {
      const ref = String(url.searchParams.get("reference") || url.searchParams.get("trxref") || "");
      let ok = false;
      if (PAYSTACK_KEY && /^[A-Za-z0-9_.=-]{1,120}$/.test(ref)) { try { ok = !!applyCharge(await paystack("GET", `/transaction/verify/${encodeURIComponent(ref)}`)); } catch (e) { console.error("Paystack verify failed:", e.message); } }
      res.writeHead(302, { Location: ok ? "/#account" : "/#pricing", "Cache-Control": "no-store" }); return res.end();
    }
    if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url);
    if (url.pathname === "/auth/google" && req.method === "GET") return googleStart(req, res, url);
    if (url.pathname === "/auth/google/callback" && req.method === "GET") return await googleCallback(req, res, url);
    if (url.pathname === "/healthz") return send(res, 200, { ok: true });
    if (url.pathname.startsWith("/photos/") && PHOTOS.has(url.pathname.slice(8))) { res.writeHead(200, { "Content-Type": "image/webp", "Cache-Control": "public, max-age=86400" }); return res.end(PHOTOS.get(url.pathname.slice(8))); }
    if (req.method === "GET" && url.pathname === "/robots.txt" && staging()) { res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-cache" }); return res.end("User-agent: *\nDisallow: /\n"); }
    if (req.method === "GET" && url.pathname === "/robots.txt") { res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" }); return res.end(`User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /auth/\n\nSitemap: ${baseUrl(req)}/sitemap.xml\n`); }
    // Sitemaps: an index and four lists, built on each request from the page list and the live course dates, so
    // subject-area × venue pages appear and disappear as dates change. Course pages carry the date their dates changed.
    if (req.method === "GET" && (url.pathname === "/sitemap.xml" || /^\/sitemaps\/(courses|categories|venues|pages)\.xml$/.test(url.pathname))) {
      const b = baseUrl(req), pages = [...PAGES.values()].filter((p) => !p.canonical && !thinCity(p)), group = (p) => { const k = p.key || ""; return k.startsWith("course/") ? "courses" : k.startsWith("area/") || k.startsWith("subject/") ? "categories" : k.startsWith("venues/") || k === "online" || p.path.startsWith("/training/venue") ? "venues" : "pages"; };
      const lastmod = (p) => { if (!(p.key || "").startsWith("course/")) return ""; const ts = Object.values(db.schedule || {}).filter((x) => x.courseId === p.key.slice(7) && !(x.sample && process.env.RENDER)).map((x) => x.updatedAt || x.createdAt || 0); const m = ts.length ? Math.max(...ts) : 0; return m ? `<lastmod>${new Date(m).toISOString().slice(0, 10)}</lastmod>` : ""; };
      res.writeHead(200, { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=300" });
      if (url.pathname === "/sitemap.xml") return res.end(`<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${["courses", "categories", "venues", "pages"].map((s) => `<sitemap><loc>${attr(b)}/sitemaps/${s}.xml</loc></sitemap>`).join("\n")}\n</sitemapindex>\n`);
      const which = url.pathname.slice(10, -4), list = pages.filter((p) => group(p) === which).map((p) => `<url><loc>${attr(b + p.path)}</loc>${lastmod(p)}</url>`);
      if (which === "categories") list.push(...areaVenuePaths().map((p) => `<url><loc>${attr(b + p)}</loc></url>`));
      return res.end(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${list.join("\n")}\n</urlset>\n`);
    }
    if (url.pathname === "/social.jpg" && SOCIAL) { res.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=86400" }); return res.end(SOCIAL); }
    if (url.pathname.startsWith("/fonts/") && FONTS.has(url.pathname.slice(7))) { res.writeHead(200, { "Content-Type": "font/woff2", "Cache-Control": "public, max-age=31536000, immutable" }); return res.end(FONTS.get(url.pathname.slice(7))); }
    if (url.pathname.startsWith("/vendor/") && VENDOR.has(url.pathname.slice(8))) { res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "public, max-age=86400" }); return res.end(VENDOR.get(url.pathname.slice(8))); }
    if (url.pathname === "/favicon.ico") { res.writeHead(301, { Location: "/icon.svg", "Cache-Control": "public, max-age=86400" }); return res.end(); }
    if (req.method === "GET" && url.pathname === "/unsubscribe") {
      const sid = url.searchParams.get("id") || "", x = db.enquiries[sid], ok = !!x && x.type === "mailing" && (url.searchParams.get("t") || "") === unsubSig(sid);
      if (ok) { x.status = "unsubscribed"; x.unsubscribedAt = Date.now(); persist(); }
      res.writeHead(ok ? 200 : 400, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" });
      return res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mailing list | Rigelco</title></head><body style="font-family:Arial,sans-serif;max-width:560px;margin:60px auto;padding:0 16px;color:#0e1d3a"><h1 style="font-size:1.5rem">${ok ? "You've left the mailing list" : "That link didn't work"}</h1><p>${ok ? "We won't email you about courses, guides or events again." : "The link may be incomplete. Copy the whole link from the email, or reply to the email and we'll remove you."}</p><p><a href="/">Go to afrimetrica.com</a></p></body></html>`);
    }
    if (/^\/app\.[0-9a-f]{16}\.(js|css)$/.test(url.pathname) && ASSETS.has(url.pathname.slice(1))) { const a = ASSETS.get(url.pathname.slice(1)); res.writeHead(200, { "Content-Type": a.type, "Cache-Control": "public, max-age=31536000, immutable" }); return res.end(a.body); }
    if (url.pathname === "/icon.svg") { res.writeHead(200, { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" }); return res.end(ICON); }
    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) return sendPage(req, res, 200, pageHtml(PAGES.get("/") || { path: "/" }, baseUrl(req), true));
    { const p = url.pathname.replace(/\/+$/, ""), to = (req.method === "GET" || req.method === "HEAD") && (p === "/about/approach" ? "/about" : HIDDEN_SECTIONS.test(p) ? "/training" : ""); if (to) { res.writeHead(301, { Location: to + url.search }); return res.end(); } }
    // Pages merged into others: permanent redirects, keeping any query string.
    // Old app addresses and capitalised paths go to the page people meant.
    { const ALIASES = { "/library": "/resources", "/paper-to-pen": "/paper-survey" };
      const low = url.pathname.toLowerCase().replace(/\/+$/, "") || "/";
      if ((req.method === "GET" || req.method === "HEAD") && ALIASES[low]) { res.writeHead(301, { Location: ALIASES[low] + url.search }); return res.end(); }
      if ((req.method === "GET" || req.method === "HEAD") && low !== url.pathname && (PAGES.has(low) || MERGED_PAGES[low])) { res.writeHead(301, { Location: (MERGED_PAGES[low] || low) + url.search }); return res.end(); } }
    { const to = (req.method === "GET" || req.method === "HEAD") && oldTrainingRedirect(url.pathname.replace(/\/+$/, "")); if (to) { res.writeHead(301, { Location: to + url.search }); return res.end(); } }
    // Training-only site: the survey, consultancy, data and Insights pages are hidden (code and data kept); their public addresses go to the training pages. Survey share links (/s/<id>) are not affected.
    if ((req.method === "GET" || req.method === "HEAD") && MERGED_PAGES[url.pathname.replace(/\/+$/, "")]) { res.writeHead(301, { Location: MERGED_PAGES[url.pathname.replace(/\/+$/, "")] + url.search }); return res.end(); }
    if (req.method === "GET" && url.pathname.length > 1 && url.pathname.endsWith("/") && PAGES.has(url.pathname.replace(/\/+$/, ""))) { res.writeHead(301, { Location: url.pathname.replace(/\/+$/, "") + url.search }); return res.end(); }
    if (req.method === "GET" && /^\/s\/[A-Za-z0-9_-]{1,120}$/.test(url.pathname)) {
      const st = db.studies[url.pathname.slice(3)], open = linkOpen(st);
      res.writeHead(open ? 200 : 404, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache", "X-Robots-Tag": "noindex" });
      return res.end(pageHtml(open ? { path: url.pathname, title: `${st.title} | Rigelco Surveys`, description: st.description && st.description.length > 300 ? st.description.slice(0, 297).replace(/\s+\S*$/, "") + "…" : st.description || "Please take a few minutes to answer this survey." } : { path: url.pathname, title: "Survey | Rigelco Surveys" }, baseUrl(req), false));
    }
    if (req.method === "GET" && PUBLIC_SECTIONS.test(url.pathname)) {
      // A public page: known ones are listed for search engines; others still open in the app but aren't indexed.
      // A course added in the admin area has its own address once it's published.
      const bk = url.pathname.match(/^\/training\/booking\/([a-z0-9_-]+)$/), bc = bk && db.courses[bk[1]] && db.courses[bk[1]].status === "published" ? db.courses[bk[1]] : null;
      if (bc) return sendPage(req, res, 200, pageHtml({ path: url.pathname, title: `${bc.title} | Rigelco`, description: bc.summary || DEFAULT_DESC, h1: bc.title }, baseUrl(req), true));
      // Registration pages for a course date, and in-house requests for a named course: real pages, kept out of search.
      { const rg = url.pathname.match(/^\/training\/register\/([A-Za-z0-9_.~:@+-]{1,120})(\/done)?$/), ih = url.pathname.match(/^\/training\/in-house-request\/([a-z0-9-]{2,60})$/);
        if (rg) return sendPage(req, res, 200, pageHtml({ path: url.pathname, title: rg[2] ? "Registration received | Rigelco" : "Register for a course | Rigelco", h1: "Register for a course", noindex: true }, baseUrl(req), true));
        if (url.pathname === "/training/in-house-request") return sendPage(req, res, 200, pageHtml({ path: url.pathname, title: "Request in-house training | Rigelco", canonical: "/training/in-house-training", noindex: true }, baseUrl(req), true));
        if (ih && isCatalogueCourse(ih[1])) return sendPage(req, res, 200, pageHtml({ path: url.pathname, title: `Request in-house training: ${(COURSE_PAGES.get(ih[1]) || {}).h1 || ih[1]} | Rigelco`, noindex: true, canonical: "/training/in-house-training" }, baseUrl(req), true)); }
      const av = areaVenuePage(url.pathname);
      if (av) return sendPage(req, res, 200, pageHtml(av, baseUrl(req), true));
      const known = PAGES.has(url.pathname);
      // Course finder views with more than two filters: shareable, but search engines index the main finder instead.
      // The same for the training calendar (its month menu counts as a filter).
      // ...and filtered views of the subject area, subject, city and ways-to-learn pages: canonical is the page itself.
      const filters = url.pathname.startsWith("/training/") ? ["q", "area", "subject", "venue", "format", "month", "days", "fee"].filter((k) => url.searchParams.get(k)).length : 0;
      const hub = filters > 2 && (url.pathname === "/training/finder" || url.pathname === "/training/calendar") ? closestHub(url.searchParams) : null;
      return sendPage(req, res, known ? 200 : 404, pageHtml(known ? { ...withNextDate(withPageText(PAGES.get(url.pathname))), ...(filters > 2 ? { noindex: true, ...(hub ? { canonical: hub } : {}) } : {}), ...(thinCity(PAGES.get(url.pathname)) ? { noindex: true } : {}) } : { path: url.pathname }, baseUrl(req), known));
    }
    // Anything else a browser asks for gets the site with a "page not found" message (still a 404).
    if (req.method === "GET" && !/\.[a-z0-9]{2,5}$/i.test(url.pathname) && !url.pathname.startsWith("/api/")) { res.writeHead(404, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" }); return res.end(pageHtml({ path: url.pathname }, baseUrl(req), false)); }
    res.writeHead(404, { "Content-Type": "text/plain" }); res.end("Not found");
  } catch (e) {
    if (e && e.status) return fail(res, e.status, e.status === 413 ? "quota_exceeded" : "invalid_argument", e.message);
    console.error(e); if (!res.headersSent) fail(res, 500, "unavailable", "Server error.");
  }
});
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  checkAIKey(); setInterval(checkAIKey, 3600e3).unref();
  server.listen(PORT, () => console.log(`Rigelco running on port ${PORT}. AI ${client ? "on (" + MODEL + ")" : "off: set ANTHROPIC_API_KEY"}. Google sign-in ${GOOGLE_ID && GOOGLE_SECRET ? "on" : "off"}. Reset emails ${RESEND_KEY ? "on (from " + EMAIL_FROM + ")" : "off: set RESEND_API_KEY"}. Data in ${DATA_DIR}.`));
}
