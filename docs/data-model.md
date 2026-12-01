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
- Subject area × venue pages (`/training/area/<area>/<city>` or `/online`) exist only while the area's courses have at least 3 upcoming, not-cancelled dates there (`AREA_VENUE_MIN`, same value in `server.mjs` and the page). Otherwise the address answers 404 and is left out of the sitemap. Each has its own title, description and heading built from the area, the city and the dates. The server knows each area's courses from `courses` in `public/pages.json`, written by `scripts/build-pages.mjs`.
- Subject area and subject pages show their intro (Admin > Page intros, else a default built from the catalogue), subject chips, the course finder preset to that area or subject, and a short FAQ with answers true of every course. An edited intro is also the page's description for search engines.

Admin workflow (Admin > Course dates): choose the course, the start date (the end date fills in from the course length), the venue or Live online, the fee (optional), seats and status, then **Save date** or **Save and add another** (keeps course, venue and fee). Edit, Copy and Delete sit on each row. A course's content is edited in code (catalogue) or in Admin > Courses (courses added there).

Sample data: `node scripts/seed-sample-schedule.mjs <DATA_DIR>` adds 24 sample dates (6 courses, 4 venues, 3 subject areas, next six months) for local testing; `--remove` takes them out. It refuses to run on Render or with NODE_ENV=production, and the server never shows sample records on Render.

## Phase 2 target (PostgreSQL via Prisma)
User, Organisation, Membership(role) · Course, CourseSession, Enrollment · Survey, SurveyVersion (immutable once published), Question · Response, Answer, ConsentRecord · ConsultancyEnquiry, AnalyticsEnquiry · AuditEvent · Subscription, Payment (later).
Responses reference a SurveyVersion, never a mutable Survey.
- Venue pages (`/training/venues/<city>`) and the live online page (`/training/online`): classroom dates and times are in the venue's own time zone and labelled with it ("Nairobi time (GMT+3)"); online dates carry the time zone they run in, and the page also shows the visitor's own time. Dates without times show the date only.
- Training calendar (`/training/calendar`): every upcoming date, one month per page (month jump menu, previous and next), filtered like the course finder; the filters and month are kept in the address, and views with more than two of them are `noindex`. Each date has Register and "Add to my calendar" (.ics); the filtered calendar downloads as a PDF or one .ics file. Calendar files use UTC times converted from the venue's (or online) time zone, repeating daily for the course length; dates without times are all-day events. Open dates are TENTATIVE, guaranteed dates CONFIRMED.
- Ways to learn (`HUBS` in `public/index.html`): `/training/classroom-courses`, `/training/in-house-training`, `/training/3-day-courses`, `/training/5-day-courses` and `/training/new`, each with an intro edited in Admin > Page intros, three points that hold for every course of that kind, and the course finder preset to the format, length or new courses (`NEW_IDS`). Live online is `/training/online`; `/training/online-courses` redirects there. There are no 7-day (one course), 10-day or 15-day pages: no such programmes exist.
- Registration (`/training/register/<date id>`, then `/done`): step 1 the course date (pre-selected, changeable) and 1–20 delegates; step 2 organisation, billing and the contact person. Stored as a `booking`; the contact gets an acknowledgement naming the course and date from our records (never text they typed), and the training team gets every detail. Delegates are not emailed automatically. No card payments: invoices are issued by email.
- In-house requests (`/training/in-house-request[/<course>]` and the in-house page), brochure downloads (name and email first, remembered for the visit) and course questions (a short form on every course page) are stored the same way.
- Every enquiry form has a hidden spam trap (filled in: answered normally, nothing stored or sent), the limit of 10 enquiries an hour per connection, a consent box (required by the server for the new types) and a link to the privacy notice. Campaign tags (utm_*) and the referring site are kept for the visit and sent with any enquiry.
