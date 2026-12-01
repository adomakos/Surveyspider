# Training section: final QA (training-course pack, final check)

Date: 1 December 2026. Tested on a local copy with 498 synthetic sample dates (plus a past, a cancelled and a "ends today" date), Chromium (desktop 1440 px; phones 320, 375 and 412 px), and the API test suite (467 checks). Sample data never reaches the live site.

| # | Check | Result | Evidence | Fixed in this round |
|---|---|---|---|---|
| 1 | Every course, category, venue and format page renders from data; no hard-coded sessions | **Pass** | 21 page types rendered from the catalogue and `schedule`; no date literals in the training code; course page shows exactly the 6 stored future dates for its course | — |
| 2 | Past sessions never appear; courses without dates show the enquiry state | **Pass** | Past and cancelled test dates absent from the course page, calendar (all 12 months), finder and Course data; the date ending today still shows; a course with no dates shows "No dates scheduled yet" and the request form | — |
| 3 | Filters update the URL and survive refresh and back/forward | **Fail → Pass** | Finder and calendar already did. Subject area, subject, city and ways-to-learn pages did not: their filters now go into the address (only the filters beyond the page's own), and survive reload and Back/Forward (4 pages tested) | Yes |
| 4 | Course pages output valid schema.org Course + CourseInstance | **Pass (locally)** | name, description, provider, offers (category Paid, price, currency), hasCourseInstance with courseMode, dates, place, offers; courseSchedule wherever times are entered; BreadcrumbList with 5 ordered items. Google's Rich Results Test can't be reached from the build machine: run it on a live course page once dates are entered | Course-level offer, offer category and daily schedule added |
| 5 | Mobile: tables become cards; tap targets ≥ 44 px; no horizontal scroll | **Fail → Pass** | No sideways scroll on any page at 320 or 375 px. The landing page's "next dates" table didn't become cards; 40–165 controls per page were under 44 px (dropdowns 42 px, small buttons 35 px, chips 42 px, title links in cards, venue links 17 px, page numbers 27 px wide). Now 0 on every page at both widths | Yes |
| 6 | Accessibility: keyboard, visible focus, labelled fields, contrast AA | **Pass** | axe (WCAG 2.0/2.1/2.2 A and AA): 0 issues on 21 pages, desktop and phone; 40 real Tab presses on a course page all show a focus ring; every focusable control on the course page, finder and calendar has a visible focus style | — |
| 7 | Performance: LCP < 2.5 s, CLS < 0.1 on the Course Finder with 500 sessions | **Pass** | Median of 3 on a 412 px phone: finder LCP 0.18 s (no throttling), 0.55 s (CPU 4× slower), 1.64 s (CPU 4× + slow 4G); CLS 0.000 / 0.000 / 0.052. Slowest page tested: landing, 2.01 s on CPU 4× + slow 4G | — |
| 8 | Forms: validation, spam protection, confirmation emails, records stored with source page | **Pass** | Field-level validation with error summary on every form; server checks every field; hidden spam trap (nothing stored or sent) and 10 per hour per connection; registration emails the booker and the team, a question gets an acknowledgement, brochure downloads notify the team; every record stores page, referrer and utm tags (API tests with a fake email server) | Email tests added |
| 9 | No text, images, course titles or logos copied from other providers | **Fail → Pass** | Compared our 107 titles with the 2,048 course titles in GLOMACS's sitemap: 2 were identical. Our text on the 8 closest matches shares no 8-word run with their pages. No GLOMACS images, logos or links in the site | Renamed "Waste Management and Circular Economy" → "From Waste to Resource: The Circular Economy in Practice" and "Leading Through Resilience and Agility" → "Resilient and Agile Leadership in Uncertain Times"; old addresses redirect |

About 10 further titles share most key words with a GLOMACS title (for example "Contract Management", "Customer Service Excellence"). They are generic names for the subject and were left as they are.

## Still to do on the live site (needs the owner)
- Enter real course dates and fees (Admin → Course dates). Until then the site correctly shows "No dates scheduled yet" and the request forms.
- Then run Google's Rich Results Test on one course page: https://search.google.com/test/rich-results
- Send one test enquiry to confirm the emails arrive at info@afrimetrica.com and at the sender's address; delete it afterwards in Admin → Enquiries.
- Resubmit `https://www.afrimetrica.com/sitemap.xml` in Google Search Console.
- City photos: download the chosen Wikimedia Commons originals (list supplied) so they can be added with credits.

## How to repeat these checks
`npm test` (467 checks, including the email, schema, redirect and filter checks). The browser checks are scripted with Playwright against a local server seeded with `scripts/seed-sample-schedule.mjs`.
