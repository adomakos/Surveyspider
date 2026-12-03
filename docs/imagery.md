# Website imagery: placement manifest

Implements the *Afrimetrica Claude Final Placement Guide* (P01–P19 embedded images, R01–R20 stock register) on the live site (`public/index.html`). Every image is a local WebP in `public/photos/`, listed in `PHOTO` with its rights status. The server serves only the files in that folder (`tests/api.test.mjs` checks each listed photo is served and that P08 and P10 never are).

Rules followed:
- Real photography first. AI illustrations only where the guide names them as fallbacks, no longer captioned on the page (owner's decision, November 2026); they are never presented as Afrimetrica staff, clients or projects.
- About uses real photography only.
- No image shows or implies Afrimetrica staff, clients, participants, projects or offices. No alt text names anyone.
- Each image appears on one page, except P05, which is used on two pages of the same practice (Research & Evaluation and its Fieldwork service).
- Desktop: text and image side by side, about 50/50, 4:3 images. Under 860 px: text first, then the image (16:10).
- Slideshows (owner's request): every image slot on the public pages cycles through its photos every 5 seconds, starting with that section's own picture. There is a Pause button; it starts paused for people who ask for reduced motion; only the photo on show is downloaded with the page. About and Contact cycle through real photos only. Screenshots (Digital Solutions, Surveys) stay still. No overlays.

## Current state (28 November 2026): photos with unconfirmed rights removed

At the owner's request, every photo whose source or licence was not confirmed was deleted from the site (audit item CONT-04). The site now uses only:

| Kind | Files | Rights |
|---|---|---|
| AI illustrations | P01, P03, P04, P05, P06, P08, P09, P10; `home`, `training`, `surveys`, `analytics`, `consultancy`, `fieldwork-team` | Generated for Afrimetrica; no third-party photographer |
| Product screenshots | `screen-builder`, `screen-results` | Afrimetrica's own software, sample data only |
| Logos | `logo-full`, `logo-header`, `logo-sun` | Afrimetrica |
| Team portraits | `team-*.webp` | Supplied by Afrimetrica with each person's agreement. Copyright normally sits with the photographer: get written permission from the person (and photographer, if known) and keep it on file |

Removed (files deleted): `about-memorial-park`, `venues-city`, `training-executive`, `analytics-team`, `consultancy-workshop`, P02, P07, P11–P18, `org-presentation`, `org-meeting`, `org-discussion`, `org-laptop`, `mission-meeting`, `mission-training`, `mission-speaker`, `mission-audience`. Every slideshow that used them now cycles through the images above (`SLIDE_SETS` in `public/index.html`).

To bring a photo back, first record its creator, source URL and licence (or a written release if Afrimetrica took it), then follow "Swapping in the real photos" below. The tables that follow are the earlier placement history.

## Manifest

| Page (route) | Component / section | Asset | Source / licence | Status |
|---|---|---|---|---|
| `/` | Home hero, right of headline | `p01-homepage-collaboration.webp` (P01) | Placement guide, embedded image | AI illustration; fallback until R05 is licensed |
| `/about` | About overview, beside opening copy | `about-memorial-park.webp` (Kwame Nkrumah Memorial Park, Accra) | Supplied by Afrimetrica | Real photo; licence to confirm; 460 px wide, so a larger original would look sharper |
| `/about/vision` | Vision | none (photo removed) | n/a | Text-led, as the guide requires |
| `/about/mission` | Mission | none | n/a | Text-led, unchanged |
| `/about/approach` | Our approach | none | n/a | R20 not licensed; text-led, unchanged |
| `/about/team` | Leadership and consultants | existing portraits only | Supplied by Afrimetrica | Unchanged; P10 not used |
| `/practices/data-intelligence` | Practice intro | `p04-data-analytics.webp` (P04) | Placement guide | AI illustration; fallback until R11 is licensed |
| `/practices/data-intelligence` | How we work | `analytics-team.webp` | Supplied by Afrimetrica | Real photo; licence to confirm (unchanged) |
| `/practices/research-evaluation` | Practice intro | `p05-field-research.webp` (P05) | Placement guide | AI illustration; fallback until R13 and R16 are licensed |
| `/consultancy/service/fieldwork` | Fieldwork quote block | `p05-field-research.webp` (P05) | Placement guide | AI illustration; replaces the older AI fieldwork image |
| `/practices/strategy-advisory` | Practice intro | `p06-strategic-advisory.webp` (P06) | Placement guide | AI illustration; fallback until R06 is licensed |
| `/practices/executive-education` | Practice intro | `p03-executive-education.webp` (P03) | Placement guide | AI illustration; fallback until R10 is licensed |
| `/practices/digital-solutions` | Practice intro | `screen-builder.webp` | Screenshot of Afrimetrica Surveys with sample data | Real product screenshot |
| `/surveys` | Below the hero (was slideshow) | `screen-results.webp` | Screenshot of Afrimetrica Surveys with sample data | Real product screenshot |
| `/training` | Executive and in-house training | `training-executive.webp` | Supplied by Afrimetrica | Real photo; licence to confirm (unchanged; slideshow removed) |
| `/contact` | Contact intro (slideshow, real photos only) | `venues-city.webp` (Kwame Nkrumah Memorial Park, Accra) first | Supplied by Afrimetrica | Real photo; licence to confirm; also on Training venues, at the owner's request |
| `/training/venues` | Venues intro | `venues-city.webp` | Supplied by Afrimetrica | Real photo; licence to confirm (unchanged) |
| `/consultancy` | Sectors | `consultancy-workshop.webp` | Supplied by Afrimetrica | Real photo; licence to confirm (slideshow and card photo removed) |

The screenshots were taken from a local copy of the site with a throwaway account, a sample questionnaire (`apps/web/tests/fixtures/customer-feedback.docx`) and 48 generated responses. They contain no real people or real data.

## Removed

- P19 (high-rise buildings with a company's branding) was taken out of all slideshows at the owner's request, and its files deleted.
- The earlier AI photos (home, training, surveys, analytics, consultancy, fieldwork-team) were brought back at the owner's request: on the Home slideshow and in their own sections' slideshows (Executive Education tab, Data & Intelligence, Research & Evaluation, Fieldwork, Strategy & Advisory).


| File | Was used on | Why |
|---|---|---|
| `home.webp`, `training.webp`, `surveys.webp`, `consultancy.webp`, `analytics.webp` | Slideshows on Home, About, Training, Surveys, Analytics, Research & Advisory | AI images repeated on every page in autoplay slideshows; replaced by one image per section |
| `about.webp` (aerial view of a town) | About overview | Replaced at the owner's request by the Memorial Park photo |
| `fieldwork-team.webp` | Fieldwork service, Research & Advisory card | Replaced by P05 (the guide's research illustration) |
| `vision-city.webp` | Our vision | Guide: Mission and Vision stay text-led |
| About our certificates | mission-training, training-executive, mission-speaker, P12 (photos already on the site; owner's request) |

## All guide pictures in use (owner's request)

The owner asked for all 20 pictures (P01–P19 and the Memorial Park photo) to be used, and for every picture to be a slideshow. Each slideshow is a set in `SLIDE_SETS` (`public/index.html`); each has its own Pause button and starts paused for people who ask for reduced motion.

| Slideshow (page, place) | Photos, in order |
|---|---|
| Home, hero | P01, then the earlier AI photos (home, training, surveys, analytics, consultancy), P02, P08, P07 |
| About Us, opening | Memorial Park (drummers), P13, P18, Memorial Park (monument) |
| Contact, opening | Memorial Park (monument), P07, P18, Memorial Park (drummers) |
| Executive Education tab, opening | P03, P11, P12, P13 |
| Executive Education tab, in-house training | training-executive, P16, P02 |
| Training venues | Memorial Park (monument), P18, P07 |
| Executive Education practice | P03, P11, P12, training-executive |
| Data & Intelligence, opening / how we work | P04, P14, P09 / analytics-team, P17, P15 |
| Research & Evaluation | P05, P15, consultancy-workshop |
| Fieldwork service | P05, consultancy-workshop, P15 |
| Research & Advisory hub, sectors | consultancy-workshop, P06, P05, P16 |
| Strategy & Advisory | P06, P16, P17, P10 |
| Digital Solutions | builder screenshot, results screenshot, P09 |
| Surveys | results screenshot, builder screenshot |
| Our approach (About Us and Research & Advisory) | AI photos: home, fieldwork-team, surveys, analytics, consultancy (owner's request) |
| Insights overview | AI photos: P04, analytics, P09, training (owner's request) |
| How we're organised | Supplied photos: org-discussion, org-presentation, org-meeting, org-laptop (licence to confirm; org-presentation shows a coworking brand on the mugs) |
| Our mission | Supplied photos: mission-meeting and mission-training (appear AI-generated), mission-speaker (appears to be a stock photo), mission-audience (conference event; licence to confirm) |
| Our vision | P18, mission-meeting, P07, P08 (photos already on the site; owner's request) |

Notes:
- P08 and P10 were marked "do not publish" in the guide; they are used at the owner's request, no longer captioned, and P10 never appears on Our People or beside profiles.
- About and Contact show real photographs only.
- P02, P07 and P11–P19 still have **unconfirmed source and licence**; the guide notes some may be stock photos that need a licence. P02 shows third-party signage and P19 a building's branding.

`tests/api.test.mjs` fails if any photo in `public/photos` is not used.

## Not used

| Asset | Reason |
|---|---|
| R01–R20 stock photos | Not downloaded or verified (see below). Pexels licence allows free commercial use; Unsplash licence likewise, but Unsplash+ photos are paid |
| African Context section | The site has no such section; the city photos (P07, P18, P19) appear in the Home, About and Contact slideshows instead |

## Swapping in the real photos

When an R photo (or a cleared P photo) is available:
1. Save the original file outside the repository. Record its URL, creator and licence, and check it matches the guide's preview.
2. Make `name.webp` (1200 px wide) and `name-640.webp` (640 px) with sharp, quality about 78.
3. Point the `PHOTO` entry at the new file, write the alt text, set the rights status (e.g. "Pexels licence: Name, URL"), and remove "AI illustration" so the caption disappears.
4. Run `npm test`.

## City photos on the training venue pages (December 2026)

Openly licensed photos from Wikimedia Commons, one per city, chosen by eye: each shows the named city, with no prominent identifiable people and no company branding (the Accra and Lagos photos with shop and bank signs were rejected). Each was cropped to 1600×900 and 640×360 WebP; every city page credits the creator, licence and source and notes that it was cropped and resized, as the CC BY and CC BY-SA licences require. They sit in `CITY_PHOTOS` in `public/index.html`. A second search (December 2026) added 14 more; Sunyani, Port Louis and Lilongwe keep the plain banner (their only photos showed a political billboard, recognisable people including children, or litter).

| City | File | Original | Creator | Licence | Source |
| --- | --- | --- | --- | --- | --- |
| Accra (also brightened and given more contrast) | `city-accra.webp` (+ `-640`) | Ghana College of Physicians and Surgeons over-looking the skyline of Accra - panoramio.jpg | Simon Ontoyin | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | [Commons page](https://commons.wikimedia.org/wiki/File:Ghana_College_of_Physicians_and_Surgeons_over-looking_the_skyline_of_Accra_-_panoramio.jpg) |
| Abuja | `city-abuja.webp` (+ `-640`) | Abuja Skyline.jpg | AdastralNg22 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | [Commons page](https://commons.wikimedia.org/wiki/File:Abuja_Skyline.jpg) |
| Nairobi | `city-nairobi.webp` (+ `-640`) | Nairobi skyline P1000020.jpg | Lmwangi | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | [Commons page](https://commons.wikimedia.org/wiki/File:Nairobi_skyline_P1000020.jpg) |
| Kampala | `city-kampala.webp` (+ `-640`) | Kampala skyline.jpg | Todd Huffman | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0) | [Commons page](https://commons.wikimedia.org/wiki/File:Kampala_skyline.jpg) |
| Dar es Salaam | `city-dar-es-salaam.webp` (+ `-640`) | Dar es Salaam Skyline.jpg | Ali Damji | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | [Commons page](https://commons.wikimedia.org/wiki/File:Dar_es_Salaam_Skyline.jpg) |
| Kigali | `city-kigali.webp` (+ `-640`) | Kigali skyline.jpg | Honeybarger | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | [Commons page](https://commons.wikimedia.org/wiki/File:Kigali_skyline.jpg) |
| Johannesburg | `city-johannesburg.webp` (+ `-640`) | Johannesburg CBD.jpg | Evan Bench | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0) | [Commons page](https://commons.wikimedia.org/wiki/File:Johannesburg_CBD.jpg) |
| Cape Town | `city-cape-town.webp` (+ `-640`) | Cape Town - Le Cap - Kaapstad - iKapa - كيب تاون photo1.jpg | Sami Mlouhi | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | [Commons page](https://commons.wikimedia.org/wiki/File:Cape_Town_-_Le_Cap_-_Kaapstad_-_iKapa_-_%D9%83%D9%8A%D8%A8_%D8%AA%D8%A7%D9%88%D9%86_photo1.jpg) |
| Gaborone | `city-gaborone.webp` (+ `-640`) | Gaborone skyline (cropped).JPG | Njengabenngugi | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | [Commons page](https://commons.wikimedia.org/wiki/File:Gaborone_skyline_(cropped).JPG) |
| Windhoek | `city-windhoek.webp` (+ `-640`) | Christ Church in Windhoek, Namibia.jpg | Christoph Strässler | [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0) | [Commons page](https://commons.wikimedia.org/wiki/File:Christ_Church_in_Windhoek,_Namibia.jpg) |
| Banjul | `city-banjul.webp` (+ `-640`) | Banjul Gambia skyline.jpg | Isaac Turay | [CC0](https://creativecommons.org/publicdomain/zero/1.0/deed.en) | [Commons page](https://commons.wikimedia.org/wiki/File:Banjul_Gambia_skyline.jpg) |
| London | `city-london.webp` (+ `-640`) | City of London skyline from London City Hall - Sept 2015 - Crop Aligned.jpg | Colin and Kim Hansen | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | [Commons page](https://commons.wikimedia.org/wiki/File:City_of_London_skyline_from_London_City_Hall_-_Sept_2015_-_Crop_Aligned.jpg) |
| Birmingham | `city-birmingham.webp` (+ `-640`) | Birmingham-Skyline-from-the-West.jpg | JimmyGuano | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | [Commons page](https://commons.wikimedia.org/wiki/File:Birmingham-Skyline-from-the-West.jpg) |
| Leeds | `city-leeds.webp` (+ `-640`) | Skyline Apartments, Leeds, West Yorkshire..jpg | 3chordboy | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0) | [Commons page](https://commons.wikimedia.org/wiki/File:Skyline_Apartments,_Leeds,_West_Yorkshire..jpg) |
| Belfast | `city-belfast.webp` (+ `-640`) | A Belfast skyline (30515008923).jpg | Conall | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0) | [Commons page](https://commons.wikimedia.org/wiki/File:A_Belfast_skyline_(30515008923).jpg) |
| Dublin | `city-dublin.webp` (+ `-640`) | Dublin Skyline Banner.jpg | Giuseppe Milo (derivative work by Lkcl) | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0) | [Commons page](https://commons.wikimedia.org/wiki/File:Dublin_Skyline_Banner.jpg) |
| Paris | `city-paris.webp` (+ `-640`) | Paris Skyline (34377052424).jpg | Nan Palmero | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0) | [Commons page](https://commons.wikimedia.org/wiki/File:Paris_Skyline_(34377052424).jpg) |
| San Diego, California | `city-san-diego-california.webp` (+ `-640`) | San Diego Skyline Day JD111107.jpg | J. Drewes | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | [Commons page](https://commons.wikimedia.org/wiki/File:San_Diego_Skyline_Day_JD111107.jpg) |
| Singapore | `city-singapore.webp` (+ `-640`) | 1 Singapore city skyline 2010 day panorama.jpg | chensiyuan | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | [Commons page](https://commons.wikimedia.org/wiki/File:1_Singapore_city_skyline_2010_day_panorama.jpg) |
| Lagos | `city-lagos.webp` (+ `-640`) | Lagos-centre-from-executive-lounge-Continental-hotel-2026-IMG 7970.jpg | FrankvEck | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | [Commons page](https://commons.wikimedia.org/wiki/File:Lagos-centre-from-executive-lounge-Continental-hotel-2026-IMG_7970.jpg) |
| Mombasa | `city-mombasa.webp` (+ `-640`) | 2015 07 31 Mombasa Port JPEG RESIZED 0015.jpg | Kenya Ministry of East African Affairs, Commerce and Tourism | [Public domain](https://creativecommons.org/publicdomain/mark/1.0/) | [Commons page](https://commons.wikimedia.org/wiki/File:2015_07_31_Mombasa_Port_JPEG_RESIZED_0015.jpg) |
| Amsterdam | `city-amsterdam.webp` (+ `-640`) | Amsterdam Skyline View.jpg | pxhere | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) | [Commons page](https://commons.wikimedia.org/wiki/File:Amsterdam_Skyline_View.jpg) |
| Kumasi | `city-kumasi.webp` (+ `-640`) | Kronum Kumasi 2018-11-08 (130246).jpg | Maven Egote | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | [Commons page](https://commons.wikimedia.org/wiki/File:Kronum_Kumasi_2018-11-08_(130246).jpg) |
| Tamale | `city-tamale.webp` (+ `-640`) | Tamale Airport.jpg | Celestinesucess | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | [Commons page](https://commons.wikimedia.org/wiki/File:Tamale_Airport.jpg) |
| Takoradi | `city-takoradi.webp` (+ `-640`) | Storey buildings in Sekondi Takoradi.jpg | Kwameghana | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | [Commons page](https://commons.wikimedia.org/wiki/File:Storey_buildings_in_Sekondi_Takoradi.jpg) |
| Arusha | `city-arusha.webp` (+ `-640`) | Arusha City view.jpg | Halidtz | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | [Commons page](https://commons.wikimedia.org/wiki/File:Arusha_City_view.jpg) |
| Lusaka | `city-lusaka.webp` (+ `-640`) | Lusaka, capital city of Zambia.jpg | Alex Mukuka | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | [Commons page](https://commons.wikimedia.org/wiki/File:Lusaka,_capital_city_of_Zambia.jpg) |
| Harare | `city-harare.webp` (+ `-640`) | Harare movers and shakers.jpg | Brandon Mushori | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | [Commons page](https://commons.wikimedia.org/wiki/File:Harare_movers_and_shakers.jpg) |
| Freetown | `city-freetown.webp` (+ `-640`) | Freetown-aerialview.jpg | David Hond | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0) | [Commons page](https://commons.wikimedia.org/wiki/File:Freetown-aerialview.jpg) |
| Monrovia | `city-monrovia.webp` (+ `-640`) | Downtown, Monrovia, Liberia - panoramio.jpg | blk24ga | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0) | [Commons page](https://commons.wikimedia.org/wiki/File:Downtown,_Monrovia,_Liberia_-_panoramio.jpg) |
| Mbabane | `city-mbabane.webp` (+ `-640`) | Mbabane (6035476964).jpg | Athena Lao | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0) | [Commons page](https://commons.wikimedia.org/wiki/File:Mbabane_(6035476964).jpg) |
| Maseru | `city-maseru.webp` (+ `-640`) | Maseru night.jpg | Galak76 | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) | [Commons page](https://commons.wikimedia.org/wiki/File:Maseru_night.jpg) |
| Juba | `city-juba.webp` (+ `-640`) | Juba (8184843425).jpg | Flavio Alagia | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0) | [Commons page](https://commons.wikimedia.org/wiki/File:Juba_(8184843425).jpg) |

## Added 3 December 2026 (owner's request)

| File | Shown in slideshows | Source / rights |
| --- | --- | --- |
| `office-team.webp` (+ `-640`) | Home, About, Contact, Executive Education (intro, side, practice), Data & Intelligence (intro, side), Research & Evaluation, Strategy & Advisory (practice, Research & Advisory side) | Afrimetrica's own image, confirmed by the owner. Shows colleagues at work; not presented as Afrimetrica staff and no alt text names anyone |
| `boats-sunset.webp` | Home, About, Contact | Afrimetrica's own photo, confirmed by the owner. The original is small (340×600), used as it is at the owner's request |
| `palm-beach.webp` (+ `-640`) | Home, About, Contact, Executive Education (intro, side, practice), Training venues | Afrimetrica's own photo, supplied by the owner (727×447) and added at their request |
