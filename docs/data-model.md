# Data model

## Phase 1 (store.json collections)
| Collection | Key fields | Who can read |
| --- | --- | --- |
| users | id, email, name, passHash, google, verified | server only |
| sessions, resets, verifies | token hash → user, expiry | server only |
| studies | id, ownerId, title, status (draft/live/closed), questions, screen, reward, target, library | owner; non-drafts listed publicly |
| responses | id, studyId, participantId, ownerId, answers, status, reward | survey owner and participant; admins get a stub with no answers |
| actions | id, studyId, ownerId, title, status, kpi | owner, admins |
| profiles | uid → age, gender, country, occupation | the person |
| fieldwork | id, requesterId, contact, inputs, quote, status | requester, admins |
| courses | id, title, status, level, format, duration, summary, description, outcomes[], audience, certificate, sessions[{id,start,end,location,seats,fee,currency}] | published: everyone; drafts: admins |
| enrollments | id, userId, courseId, sessionId, status, name, email, phone, organisation, notes | the person, admins |
| enquiries | id, type, requesterId, contact, subject, message, details, status | sender, admins |
| settings | email, phone, whatsapp, address, hours, linkedin | everyone (admins write) |
| schedule | id, courseId, start, end, format (classroom/online), city, country, fee (USD or null = on request), currency, seats, status (open/guaranteed/full/cancelled), notes, sample | everyone sees upcoming, not-cancelled dates; admins see all and write |

## Training catalogue: courses and their dates (Prompt 2 of the training-course pack)
Course content is written once; each run of a course is a dated record in `schedule`.

| Entity | Where it lives | Fields (required in bold) |
| --- | --- | --- |
| Course | `CATALOGUE` in `public/index.html` (107 courses) or `courses` (added in Admin) | **id**, **title**, **subject (category)**, summary, **days**, level, objectives[], audience, outline by day; teaching method and certificate are shared text |
| Session (course date) | `schedule` in store.json | **courseId** (must be a catalogue or Admin course), **start**, end (≥ start; filled from the course length), **format** (classroom/online), city + country (**required for classroom**), fee in USD (blank = "Fee on request"), seats, **status**, notes, startTime/endTime (HH:MM, optional), tz (online dates only: one of `ONLINE_TZ`) |
| Category / sub-category | `GROUPS` (11 subject areas) and `SUBJECTS` | name, slug; intro in `pagetext` |
| Page intro | `pagetext` in store.json, keyed `area/<slug>`, `subject/<slug>`, `venues/<city>` (why train here), `venues/<city>/travel`, `online` or `online/<platform|timetable|materials|attendance>` | **intro** (plain text, up to 700 characters), updatedAt; empty = default text |
| Venue | `VENUES` (19 African countries, 6 countries elsewhere, 36 cities) plus "Live online" | country, cities, region; time zone in `COUNTRY_TZ`; city photo in `CITY_PHOTOS` (none yet) |
| Accreditation | none held | certificates are certificates of completion; no accreditation data or badges |
| Enquiry / booking | `enquiries` | contact, message, consentAt, source {page, referrer, utm}, details by type: **booking** (sessionId of an available date, courseId, delegates, delegateList [{name, email, jobTitle}] 1–20, billing {organisation, address, country, invoiceEmail, reference}); **inhouse** (courseId or blank, delegates 1–500, preferredDates, location); **brochure** and **question** (courseId); training (service, sessionId, delegates) |

Relationships: Course 1 → many Sessions; Session → one Venue (or online); Enquiry → optional Session.

Rules
- Past dates (end before today) and cancelled dates are filtered out by the server for visitors, so they never appear; administrators still see them (Admin > Course dates > "Show past and cancelled").
- A course with no upcoming dates keeps "Request dates and fees" and the enquiry form.
- Course pages send schema.org `Course` with one `CourseInstance` per upcoming date (dates, place or online, price); every page sends a `BreadcrumbList`.
- Dates and fees are entered by administrators only; none are invented.
- Subject area × venue pages (`/training/<area>/<city>` or `/training/<area>/online`) exist only while the area's courses have at least 3 upcoming, not-cancelled dates there (`AREA_VENUE_MIN`, same value in `server.mjs` and the page). Otherwise the address answers 404 and is left out of the sitemap. Each has its own title, description and heading built from the area, the city and the dates. The server knows each area's courses from `courses` in `public/pages.json`, written by `scripts/build-pages.mjs`.
- Subject area and subject pages show their intro (Admin > Page intros, else a default built from the catalogue), subject chips, the course finder preset to that area or subject, and a short FAQ with answers true of every course. An edited intro is also the page's description for search engines.

Admin workflow (Admin > Course dates): choose the course, the start date (the end date fills in from the course length), the venue or Live online, the fee (optional), seats and status, then **Save date** or **Save and add another** (keeps course, venue and fee). Edit, Copy and Delete sit on each row. A course's content is edited in code (catalogue) or in Admin > Courses (courses added there).

Sample data: `node scripts/seed-sample-schedule.mjs <DATA_DIR>` adds 24 sample dates (6 courses, 4 venues, 3 subject areas, next six months) for local testing; `--remove` takes them out. It refuses to run on Render or with NODE_ENV=production, and the server never shows sample records on Render.

## Phase 2 target (PostgreSQL via Prisma)
User, Organisation, Membership(role) · Course, CourseSession, Enrollment · Survey, SurveyVersion (immutable once published), Question · Response, Answer, ConsentRecord · ConsultancyEnquiry, AnalyticsEnquiry · AuditEvent · Subscription, Payment (later).
Responses reference a SurveyVersion, never a mutable Survey.
- Venue pages (`/training/venues/<city>`) and the live online page (`/training/online`): classroom dates and times are in the venue's own time zone and labelled with it ("Nairobi time (GMT+3)"); online dates carry the time zone they run in, and the page also shows the visitor's own time. Dates without times show the date only.
- Training calendar (`/training/calendar`): every upcoming date, one month per page (month jump menu, previous and next), filtered like the course finder; the filters and month are kept in the address, and views with more than two of them are `noindex`. Each date has Register and "Add to my calendar" (.ics); the filtered calendar downloads as a PDF or one .ics file. Calendar files use UTC times converted from the venue's (or online) time zone, repeating daily for the course length; dates without times are all-day events. Open dates are TENTATIVE, guaranteed dates CONFIRMED.
- Ways to learn (`HUBS` in `public/index.html`): `/training/classroom-courses`, `/training/in-house-training`, `/training/3-day-courses`, `/training/5-day-courses` and `/training/new-courses`, each with an intro edited in Admin > Page intros, three points that hold for every course of that kind, and the course finder preset to the format, length or new courses (`NEW_IDS`). Live online is `/training/online-courses` (the old `/training/online` redirects there). There are no 7-day (one course), 10-day or 15-day pages: no such programmes exist.
- Registration (`/training/register/<date id>`, then `/done`): step 1 the course date (pre-selected, changeable) and 1–20 delegates; step 2 organisation, billing and the contact person. Stored as a `booking`; the contact gets an acknowledgement naming the course and date from our records (never text they typed), and the training team gets every detail. Delegates are not emailed automatically. No card payments: invoices are issued by email.
- In-house requests (`/training/in-house-request[/<course>]` and the in-house page), brochure downloads (name and email first, remembered for the visit) and course questions (a short form on every course page) are stored the same way.
- Every enquiry form has a hidden spam trap (filled in: answered normally, nothing stored or sent), the limit of 10 enquiries an hour per connection, a consent box (required by the server for the new types) and a link to the privacy notice. Campaign tags (utm_*) and the referring site are kept for the visit and sent with any enquiry.

## Addresses, menus and search engines (Prompt 12)
All training pages live under `/training`, lowercase and hyphenated, with names instead of codes:

| Page | Address | Old address (301 redirect) |
| --- | --- | --- |
| Course | `/training/courses/<course title>` | `/training/course/<id>` |
| Subject area (category) | `/training/<area name>` | `/training/area/<id>` |
| Subject (sub-category) | `/training/<area name>/<subject name>` (a subject in two areas lives under the first) | `/training/subject/<id>` |
| Subject area × city | `/training/<area name>/<city>` (3+ dates only) | `/training/area/<id>/<city>` |
| City, country | `/training/venues/<city>`, `/training/venue/<country>` | unchanged |
| Ways to learn | `/training/online-courses`, `/training/classroom-courses`, `/training/in-house-training`, `/training/3-day-courses`, `/training/5-day-courses`, `/training/new-courses` | `/training/online`, `/training/new` |
| Finder, calendar | `/training/finder`, `/training/calendar` (`/training/courses` redirects to the finder) | unchanged |

Inside the code pages keep short ids (`course/fi-credit`, `area/finance`, `subject/strategy`); `trResolve()` in `public/index.html` maps between ids and addresses, and each page records its id as `key` in `public/pages.json` (with its visible breadcrumb trail as `crumbs`). The server builds its redirects, intros, Course data and sitemaps from those keys.
- Titles follow one template per page type (course: "Title | 5-day course | Afrimetrica"; subject area and subject: "… training courses | Afrimetrica"; city: "Training courses in City, Country | Afrimetrica"; …). Course descriptions start with the next date when there is one.
- BreadcrumbList data on every page matches the trail shown on the page.
- Course finder and calendar views with more than two filters are `noindex, follow` and name the closest hub page as canonical: the subject, the subject area (or subject area × city), the live online page, the city, the format or the length page; otherwise the finder.
- `/sitemap.xml` is an index of `/sitemaps/courses.xml` (with the date each course's dates last changed), `categories.xml` (subject areas, subjects and the current subject area × city pages), `venues.xml` and `pages.xml`, built on each request from the live dates.
- Training menu: "Courses" opens a mega-menu with every subject area and its subjects in columns, plus the ways to learn.
- Spreadsheet import (Admin > Course dates > Import from a spreadsheet): download the Excel template (Course dates sheet with dropdowns, plus Courses, Venues, Lists and Read me sheets), fill one row per date and upload it as .xlsx or .csv (comma, semicolon or tab separated). `parseScheduleRows()` checks every row like the single-date form: course by title (any case, old titles too) or id; dates as Excel dates, 14/12/2026 (day/month/year), 2026-12-14 or 14 Dec 2026; end date from the course length if blank; venue from the venue list or Online; fee in US dollars (blank = on request); status, times and online time zone. The preview lists each row as ready, skipped (already in the schedule or repeated in the file) or not imported with every problem; only ready rows are saved, through the same admin API as single dates.

Per-course extras (December 2026): `COURSE_EXTRA` in `public/index.html`, keyed by course id, optionally sets `formats` (when a course is not offered in all three), `formatNote`, `before` (prerequisites and what to bring), `tools`, `toolsNote` and `faqs`. The course page adds "Before you attend" and "FAQs" sections and the brochure includes them. First used for Python for Data Analysis (face to face only).
