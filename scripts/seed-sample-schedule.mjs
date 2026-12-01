// SAMPLE course dates for local testing and demonstrations only: 3 subject areas, 4 venues, 6 courses and
// 24 dates over the next six months. The dates and fees are invented, so this script refuses to run on the live
// server (Render sets RENDER) or with NODE_ENV=production, and every record is marked as sample data.
//   node scripts/seed-sample-schedule.mjs <DATA_DIR>      adds the sample dates to <DATA_DIR>/store.json
//   node scripts/seed-sample-schedule.mjs <DATA_DIR> --remove   removes them again
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";

export const SAMPLE_COURSES = [
  // [catalogue course id, length in days, sample fee in US dollars]
  ["ls-strategy", 5, 2450], ["ls-resilience", 5, 2450], // Leadership, Strategy and Governance
  ["fi-credit", 5, 2650], ["fi-budgeting", 5, 2450],    // Finance, Investment and Banking
  ["me-fundamentals", 5, 1950], ["rd-applied", 5, 1950], // Research, Monitoring and Evaluation
];
export const SAMPLE_VENUES = [["classroom", "Accra", "Ghana"], ["classroom", "Nairobi", "Kenya"], ["classroom", "Kigali", "Rwanda"], ["online", "", ""]];

const iso = (d) => d.toISOString().slice(0, 10);
const nextMonday = (d) => { const x = new Date(d); x.setUTCDate(x.getUTCDate() + ((8 - x.getUTCDay()) % 7 || 7)); return x; };

// 24 dates: each course runs four times, once in each venue, spread across the next six months.
export function sampleSchedule(from = new Date()) {
  const out = []; let n = 0;
  SAMPLE_COURSES.forEach(([courseId, days, fee], ci) => {
    SAMPLE_VENUES.forEach(([format, city, country], vi) => {
      const start = nextMonday(new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate() + 7 + (vi * 6 + ci) * 7)));
      const end = new Date(start); end.setUTCDate(end.getUTCDate() + days - 1);
      const id = `sample-${String(++n).padStart(2, "0")}`;
      out.push({ id, courseId, start: iso(start), end: iso(end), format, city, country, fee: format === "online" ? Math.round(fee * 0.7) : fee, currency: "USD",
        seats: 20, status: n % 7 === 0 ? "guaranteed" : n % 11 === 0 ? "full" : "open", notes: "SAMPLE DATA: not a real course date", sample: true, createdAt: Date.now(), updatedAt: Date.now() });
    });
  });
  return out;
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  if (process.env.RENDER || process.env.NODE_ENV === "production") { console.error("Refusing to add sample course dates on a live server."); process.exit(1); }
  const dir = process.argv[2];
  if (!dir) { console.error("Usage: node scripts/seed-sample-schedule.mjs <DATA_DIR> [--remove]"); process.exit(1); }
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "store.json"), db = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  db.schedule = Object.fromEntries(Object.entries(db.schedule || {}).filter(([, x]) => !x.sample));
  if (!process.argv.includes("--remove")) for (const x of sampleSchedule()) db.schedule[x.id] = x;
  writeFileSync(file, JSON.stringify(db));
  console.log(process.argv.includes("--remove") ? "Sample course dates removed." : `${Object.keys(db.schedule).length} course dates in ${file} (sample data, local use only).`);
}
