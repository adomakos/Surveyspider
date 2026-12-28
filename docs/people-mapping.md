# Our People: person-by-person mapping

Page: `/about/team` (URL unchanged), titled **Our people**. Data: `PEOPLE` and `LEADERSHIP` in `public/index.html` (the site's content model; field guide in the comment above `PEOPLE`).

Rules applied: current confirmed titles stay on the site until a recommendation is confirmed. No seniority, employment status, ownership or authority is inferred from a biography. Managing Partner, Partner, Associate Partner, Director and Principal are used only for roles Afrimetrica has named (below). Equity arrangements are not shown.

## People

| Person | Existing title (on the site) | Recommended title | Practice (proposed) | Affiliation type | Rationale | Confirmation status |
|---|---|---|---|---|---|---|
| Veselina Stoyanova, PhD | Corporate Strategy | Affiliated Expert, Corporate Strategy | Strategy & Advisory | Project-based (Expert Network) | External academic (University of Birmingham) engaged per project; bio centres on strategy, organisational capabilities and sustainability | Affiliation confirmed ("ad hoc consultants"). Title kept by owner on 28 Nov; recommendation and practice **not confirmed** |
| Hayford Amegbe, PhD | Marketing Analytics | Affiliated Expert, Marketing Analytics | Data & Intelligence | Project-based | Academic (Rabat Business School); marketing analytics, customer loyalty, branding | As above |
| Samuel Adomako, PhD | Data Analytics & Insights | Affiliated Expert, Data Analytics (or Research Fellow) | Data & Intelligence | Project-based | Academic (University of Birmingham) with a strong publication record; Research Fellow fits if his role is mainly research and publications | As above; **confirm whether he holds any leadership role** (not inferred) |
| Irene Chu, PhD | Corporate ESG & Sustainability | Affiliated Expert, ESG and Sustainability; Associate Faculty | Strategy & Advisory; Executive Education | Project-based | Advises and trains corporate clients on ESG, sustainability and ethics (confirmed by owner) | As above |
| Mujtaba Ahsan, PhD | AI & Data Science | Affiliated Expert, AI and Data Science | Data & Intelligence | Project-based | Academic (San Diego State University); entrepreneurship, international business, innovation | As above; "San Diego State University" added by us, confirm |
| Emmanuel Amoah, MBA, FCCA | Director, Data & Market Research (owner's decision, 23 December 2026) | As confirmed | Data & Intelligence | Not stated | 20+ years in multinationals incl. Coca-Cola Beverages Africa and Promasidor; has trained 1,000+ delegates (confirmed by owner) | Portrait added (black and white); shown under Leadership & Partners |
| Stephen Kehinde Medase, PhD | Market Intelligence | Analyst, Market Intelligence (already discipline-specific) | Data & Intelligence; Research & Evaluation | Project-based (owner: "just like others") | Researcher (University of Johannesburg); market intelligence | Title and affiliation confirmed; practice **not confirmed** |
| George Obeng Dankwah, PhD | Emerging Market Strategy (owner's decision, 2 December 2026) | As confirmed | Strategy & Advisory (proposed) | Project-based (Expert Network) | UK-based academic and business strategy lecturer, FHEA; Bottom of the Pyramid strategy; PhD, Aston Business School; founder of Supreme Property Group Ltd, UK. Portrait supplied by Afrimetrica | Title confirmed by owner; practice to confirm |

Recommended titles follow the report: external specialists are Affiliated Experts; trainers are (Associate) Faculty; academic contributors are Research Fellows. Permanent staff would use the discipline tracks (for example Senior Researcher, Data Scientist, Consultant, Analyst).

## Leadership roles (approved titles, no confirmed appointments)

| Role | Group | Status |
|---|---|---|
| Managing Partner | Leadership & Partners | Title approved 28 Nov; no name confirmed; shown as a role card |
| Partner, Data & Intelligence | Leadership & Partners | As above |
| Partner, Research & Evaluation | Leadership & Partners | As above |
| Partner, Strategy & Advisory | Leadership & Partners | Nana Yaw Kesse, MBA, MCIM, MCIMG (owner's decision, 30 November 2026): 15+ years' marketing communications in Ghanaian banking (GCB Bank, Capital Bank Ghana, First Capital Plus); studying cybersecurity (Trebas Institute, Toronto) |
| Director, Executive Education | Practice Directors | As above |
| Director, Digital Solutions | Practice Directors | As above |

**Conflict to resolve:** the brief says to show only categories with confirmed members and to use partner titles only for confirmed appointments. The owner's decision of 28 November was to show the partner titles. Both are supported: `SHOW_VACANT_ROLES = true` (current) shows the role cards; setting it to `false` hides every role without a confirmed name.

## Maintaining profiles

- Add or edit a person in `PEOPLE`: `name`, `title`, `group`, `affiliation`, `practices`, `photo`, `bio`. Keep bios in the third person, around 50 to 60 words: role at Afrimetrica and current appointment; specialism; qualifications or publications.
- Fill a leadership role by adding `name`, `photo` and `bio` to its entry in `LEADERSHIP` (and `affiliation` once confirmed).
- `practices` drives the filter on Our people. It appears automatically once confirmed practices cover at least two practices.
- Photos go in `public/photos/` as `team-<id>.webp`, black and white, at least 300 × 300 pixels. Alt text is generated as "Portrait of <name>".
- Run `npm test` before publishing.


Titles, 30 November 2026 (owner's decision): Expert Network titles name the area of expertise only, without "Consultant" or "Analyst"; bios call each person an expert at Afrimetrica. Nadia Zahoor: Global Strategy in Emerging Markets. Roshan Boojihawon: Corporate Sustainability and Governance.

Added 23 December 2026 (owner's request): Robert O. Nyabongoye, PhD, Subject experts, now "Academic Associates" (network, project). Title "Public Policy, Strategy & Governance" from his own bio heading (Policy • Strategy • Governance • Development Research); 60-word bio summarised from the bio he supplied. Photo supplied by Rigelco, cropped to a square (his company's logo in the original's corner is cropped out); keep his written permission on file.

Changed 23 December 2026 (owner's request): the page is organised as a research and training company. Leadership shows only named partners as cards (no organisation chart; vacant roles are hidden, with `SHOW_VACANT_ROLES = false`, and mentioned under Join us). "Subject experts" became "Academic Associates" and the "Project-based expert" label became "Academic Associate"; the relationship (project basis) is unchanged. Partner titles are unchanged until the owner approves new ones.

Changed 23 December 2026 (owner's request, owner asked Claude to choose): partner titles are now "Partner, Market Research & Training" (Emmanuel Amoah: market data, route-to-market strategy, 1,000+ delegates trained, from his bio) and "Partner, Strategy & Communications" (Nana Yaw Kesse: brand strategy and corporate communications, from his bio). Academic Associates are split by stated expertise, not by who teaches: "Market Research & Analytics" (Amegbe, Adomako, Ahsan, Medase; `group: "research"`) and "Strategy, Sustainability & Policy" (the other six; `group: "network"`). No one is described as teaching a course unless their bio says so.

Changed 23 December 2026 (owner's request): the organisation chart is back, without consulting labels. Top: "Chief Executive Officer" (vacant, initials box until a name is confirmed; was "Managing Partner"). Below: the two partners. Then "Director, Professional Training" (vacant; was "Director, Executive Education"). Academic Associate groups unchanged.

Changed 23 December 2026 (owner's decision): Emmanuel Amoah is "Director, Data & Market Research" and Nana Yaw Kesse is "Director, Strategy & Communications" (both were Partner titles). They sit in one row under the Chief Executive Officer, with the Director, Professional Training (vacant) beside them.

Added 23 December 2026 (owner's request): one open role reporting to each director, shown as role cards below them (`REPORT_ROLES`): Research Manager, Surveys & Fieldwork (to the Director, Data & Market Research); Marketing & Client Relations Manager (to the Director, Strategy & Communications); Training Programmes Manager (to the Director, Professional Training). They are open positions, so no names are shown. The old business-unit badges on the two directors' cards were removed.

Added 23 December 2026 (owner's request): Albert Danso, PhD, Academic Associate (network, project), group "Strategy, Sustainability & Policy". Title "Corporate Finance & Governance" chosen from his supplied profile (Associate Professor and Lead of the Finance Subject Group, De Montfort University). 60-word bio from that profile; photo supplied by the owner, cropped square.

Added 23 December 2026 (owner's request): Francis Donbesuur, PhD, Academic Associate (network, project), group "Strategy, Sustainability & Policy". Title "Entrepreneurship & Innovation" from his supplied university profile (Associate Professor in Entrepreneurship, University of Leicester School of Business). 60-word bio from that profile (his email is not published); photo supplied by the owner.
Changed the same day (owner's decision): Francis Donbesuur's title is "Data Strategy & Decision-Making" and he moved to "Market Research & Analytics" (`group: "research"`). The rest of his bio is unchanged.

Added 24 December 2026 (owner's request): Prasanna Kumar, MSc, PMP, in a new "Industry Associates" group (`group: "industry"`, `affiliation: "industry"`, label "Industry Associate"), because he is a practitioner, not an academic. Title "Project Planning & Risk Management" and 60-word bio from the LinkedIn profile the owner supplied (Strategy Director at AgixCyber; planning and project controls for Shell, Chevron and Eni; MSc Management, New England College; PMP and PMI-RMP). Photo supplied by the owner.

Added 24 December 2026 (owner's request): a "LinkedIn profile" link on profile cards (`linkedin` field). Set only where the address is certain: Francis Donbesuur and Prasanna Kumar (supplied by the owner), Nadia Zahoor and Roshan Boojihawon (search results matching name and current employer), Samuel Adomako, Albert Danso, George Obeng Dankwah, Veselina Stoyanova (the veselinastoyanovaphd profile), Irene Chu, Stephen Kehinde Medase and Emmanuel Amoah (supplied by the owner), Nana Yaw Kesse (search result confirmed by the owner), Hayford Amegbe (supplied by the owner). Others wait for the owner to confirm the right profile; never guess between same-name profiles.
Corrected 24 December 2026 (owner): Francis Donbesuur's LinkedIn address is linkedin.com/in/francis-kwaku-donbesuur-9567b3a6/.

Added 28 December 2026 (owner's request): Margaret Worgbah, BSc, MPhil, appointed Marketing & Client Relations Manager (reporting to the Director, Strategy & Communications). Name, title and qualifications as the owner supplied them ("WORGBAH MARGARET", surname first). 60-word bio rewritten from her supplied profile plus what the role covers at Rigelco; no employers or years invented. Photo supplied by the owner, cropped to head and shoulders.
Updated 28 December 2026 (owner): Margaret Worgbah's bio adds over eight years' combined experience in market research and work with many multinational marketing companies across Africa (facts supplied by the owner).
LinkedIn link for Margaret Worgbah supplied by the owner (28 December 2026).
