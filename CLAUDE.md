# Rigelco (formerly Afrimetrica) — working notes for Claude

Rigelco Analytics (formerly Afrimetrica; Centre for Research Methods and Analytics, operated by Regelco International Ltd, Ghana) runs training (Academy), survey software (Surveys), data analysis (Analytics), consultancy (Consulting) and a Knowledge Hub.

## Focus
Rigelco is positioned as a pan-African data services company (brand guides, December 2026): four services, face-to-face surveys, online surveys, data analytics and data training (`SERVICES` in `index.html`, page `/services`). Home headline "Data for decisions across Africa." Menus: About Us, Services, Training Courses, Training Calendar, Training Venues, In-House Training, Contact; header button "Discuss your project". The survey app, consultancy practices, analytics workspace, Insights/resources, pricing and Paper Survey stay hidden, not deleted: `HIDDEN_SECTIONS` in `server.mjs` 301-redirects them to `/training` (survey share links `/s/<id>` still work) and they are out of the sitemap; signed-in survey owners still see My surveys. Avoid implying a proprietary platform. Brand palette: midnight navy #061132, sunburst gold #F5B51B (main buttons gold with a navy label; no gold body text on white), white; Montserrat for headings, DM Sans for body. Logo: gold sunburst with white RIGELCO on navy, tagline "Surveys • Data Analytics • Training": `public/photos/logo-rigelco-navy2-header.webp` (header, without the tagline, which is real text under the name) and `logo-rigelco-navy2-full.webp` (footer); navy header with a gold line.

## Current phase
Phase 1: a single Node.js service (`server.mjs`) plus a single-page front end (`public/index.html`), deployed on Render (service name `surveyspider`, auto-deploys from `main`). Phase 2 (Next.js, TypeScript, PostgreSQL, Prisma) is planned in `docs/phase-2-prompts.md`. Do not start Phase 2 unless asked.

## Rules
- Keep the navy-and-gold design and the existing survey, analysis, auth and Paper Survey features working. Make incremental changes and add tests.
- Never invent data or statistical results. AI output must be grounded in the user's data.
- Administrators must not read other people's survey answers: `/api/data` returns `adminStub` (no answers, hashed participant id) to admins for surveys they don't own.
- Published survey answers are only visible to the survey's owner, the participant who gave them and, for surveys the owner shares with their team (`study.teamId`), that team's members. Access checks go through `canManage` in `server.mjs`.
- Plans: `PLAN_DEFS` in `server.mjs`. Limits are enforced only when an administrator switches them on (Admin → Plans, `db.planLimits`); they stay off while the plans page says everything is free during the launch.
- No secrets in the repo. API keys go in Render → Environment only.
- Never claim courses are accredited: certificates are "certificates of completion".
- Do not deploy with real respondent data until the privacy and security checks in `docs/security.md` are done.
- Brand: Rigelco Analytics (renamed from Afrimetrica in December 2026 because another firm uses that name); products are "Rigelco Surveys" and "Rigelco Executive Education". The site's address is www.therigelco.com (`PUBLIC_URL` in `render.yaml` and in Render → Environment); www.afrimetrica.com still reaches the same Render service and its visitors are 301-redirected to the same page on www.therigelco.com. The contact email is info@therigelco.com; the LinkedIn address is unchanged. The new name is not yet legally cleared either. `PUBLIC_URL` turns on a site-wide redirect, so only change it to an address that already reaches Render. Calendar event ids keep `@afrimetrica.com` so events people already saved are updated, not duplicated.

## Layout
- `public/index.html`: hash-routed SPA. `TOPNAV`, `SURVEY_NAV`, `ROUTES` define navigation. Three storage backends behind `backend.*`: own server (`API`), claude.ai artifact database (`DB`), demo (`localStorage`).
- The statistics library sits between `/*STAT-START*/` and `/*STAT-END*/` and is tested against SciPy (`tests/stats.test.mjs`).
- `server.mjs` sends the page's one `<script>` and one `<style>` as `/app.<hash>.js` and `/app.<hash>.css` (cached a year) and adds ETags to pages; pages carry `<meta name="afrimetrica-server">` so a bad connection shows an offline notice instead of demo mode. Keep `index.html` to one inline script and one style block.
- `server.mjs`: JSON store at `DATA_DIR/store.json`; routes under `/api/*`; auth (email+password, Google), Resend emails, rate limits, same-origin checks.

- Images: `PHOTO` in `public/index.html` (file, alt, crop, rights status); manifest and licence rules in `docs/imagery.md`. Never publish reference-only or unlicensed images; AI images carry a visible "AI-generated illustration" caption (brand guide) and must never be presented as real staff, clients or projects; keep them out of the About and African context sections. P08 (business district) and P10 (group portrait) were removed; reference photos R01–R20 are not cleared and must not be published.

- Survey share links: owner opens a link in My surveys › Share (`study.link.on`); respondents answer at `/s/<id>` via `GET/POST /api/public/<id>` without an account (one per browser, consent required, rate-limited, unpaid, `source: "link"`). Link responses never count toward paid places (`usedSlots`). Tests in `tests/api.test.mjs` ("share links").

- Questionnaire upload: the reader is between `/*IMPORT-START*/` and `/*IMPORT-END*/` in `public/index.html` (rated statements ending in scale numbers, sections, legends, contact blocks, gaps as `\t`), tested in `tests/import.test.mjs` with synthetic fixtures. Questions can carry `section: {title, text, sub}`; consecutive rating/likert questions on the same scale are shown as a grid (`qList`/`qGrid`); `display: "dropdown"` shows a single choice as a list. Analysis ignores these display fields.

- Word uploads: every version from Word 97 is read in the browser. `.docx/.docm/.dotx/.dotm` via mammoth (table rows stay one line, cells separated by `\t`); `.doc/.dot` (Word 97–2003 binary) and `.rtf` by `wordBinaryToLines`/`rtfToLines` between `/*DOC-START*/` and `/*DOC-END*/`; the file's bytes decide the reader. Tested in `tests/word.test.mjs` with files in `tests/fixtures/word/` (synthetic content).

## Commands
- `npm test` — 20 statistics, 46 reader, 18 Word and 417 API checks. Must pass before pushing.
- Payments are off (`PAYMENTS = false` in the page, env `PAYMENTS` unset on the server): no prices, rewards or earnings are shown or recorded. Turn both on together only once a payment provider is live.
- `npm start` — runs on port 10000.
- `node scripts/seed-sample-schedule.mjs <DATA_DIR>` — sample course dates for local testing only (refuses on Render). Course dates live in `schedule`; see docs/data-model.md.
- `npm run pages` (with `npm start` running) — re-lists the public pages in `public/pages.json` for the sitemap and each page's title, description and social preview. It also writes `public/snapshots.json` (each page's rendered content, sent in the HTML for search engines). Run it after any change to `public/index.html`: snapshots made from an older page are ignored, and `npm test` fails until they are rebuilt.
- Design system: tokens, components, accessibility patterns and the photo rights register are in `docs/design-system.md`. Fonts are self-hosted in `public/fonts` (no Google Fonts); keep pages free of third-party requests. Keep axe at zero WCAG 2.2 AA violations.
- Our people (`/about/team`): profile data is `PEOPLE` and `LEADERSHIP` in `index.html` (fields explained above `PEOPLE`); mapping and confirmation status in `docs/people-mapping.md`. Never infer seniority, employment, ownership or authority from a bio; keep confirmed titles until a change is approved.
- Testimonials: Admin → Testimonials (`db.testimonials`, `PUT/DELETE /api/testimonials/<id>`, admins only; consent required). `/api/data` sends visitors only published ones; the home page shows up to three and hides the section when there are none. Ten sample testimonials supplied by Rigelco (`SAMPLE_TESTIMONIALS` in `server.mjs`) are stored once as hidden drafts marked `sample`; they never reach visitors and can only be shown after being replaced with real feedback and consent ticked. Never add invented testimonials or present samples as real.
- City pages (`/training/venues/<city>`) are noindex and left out of the sitemap until the city has an upcoming classroom date or a "why train here" text (Admin → Page intros), so search engines don't see 36 near-identical pages (`thinCity` in `server.mjs`).
- Public pages have real addresses (`/training/course/x`); app pages keep `#addresses`. `CLEAN` in `index.html` and `PUBLIC_SECTIONS` in `server.mjs` list the public sections: change both together.
