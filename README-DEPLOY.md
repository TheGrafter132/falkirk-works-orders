# Falkirk Works Orders – Flexible Parser Update

This update builds on the Compact Desktop version. It improves recognition of council job wording and date formats while retaining the existing Cloudflare Worker, D1 database binding and ID, password configuration, saved records, layout, email workflow and WhatsApp workflow.

## Falkirk job-type dictionary update

The parser has been checked against the attached Falkirk SLA workbook: 7,366 work orders and 52 distinct official `Work Order Type` values. The complete source-derived type list and volumes are included in `FALKIRK-JOB-TYPE-DICTIONARY.md`.

The app now has separate views for:
- Bulky Collections
- Homeless
- General Void Jobs
- Specialist Jobs (including body-fluid removal, flea/bed-bug fumigation and needle sweeps)
- Void Deep Cleans (preserves bedroom/property subtype)
- Sparkle Cleans (preserves bedroom/property subtype)
- Void Clearouts (preserves load quantity)
- General Cleaning (bio hazard, general cleaning, property/kitchen/bathroom deep clean, fumigation, garden item removal, guano, after-bonfire and clear-out)
- Site Visits & TR19 (general visits, deep-clean/clearance visits and staircase additional jobs)

## Parser improvements

- Normalises case, whitespace, typographic apostrophes and dash variations before category matching.
- Maps all 52 distinct Work Order Type labels in the supplied Falkirk workbook to a recognised app category; retains official subtype detail such as bed size and clearout load count.
- Keeps Sparkle, Specialist, Homeless, Void Deep Clean, Void Clearout, General Cleaning and Site Visit work separate from General Voids and the General Void email workflow.
- Recognises dates written with slashes, hyphens, dots, ISO-style year-first dates and day-month-name-year wording.
- Recognises date labels including Collection Date, Collect by, Due Date, Required by, Booked for, Scheduled for and Appointment Date.
- Flags Falkirk/Fife council jobs whose wording falls into the generic Other category for manual category review.
- Existing Needs Check safeguards remain in place; uncertain records are not silently treated as fully verified.

## Deployment

Extract this ZIP, open PowerShell in the extracted folder, then run:

```powershell
npm install
npm run deploy
```

Confirm Wrangler shows the existing `env.DB (falkirk-works-orders-db)` binding.

**Do not run `npm run db:create`, do not create a new database, and do not run database migrations.** This is an application/parser-only update; it does not alter the D1 schema or saved records.

## Data protection, duplicate checks and parser learning

- Duplicate protection is enforced by the Worker for new `bulky_jobs` records using the council system/works-order ID first and the job reference as a fallback. The existing import-level duplicate checks remain in place.
- The floating **Data safety & parser rules** control provides a full JSON backup download and a merge restore. Restore does not delete records absent from the backup. Keep downloaded backups in a secure location because they contain operational and council job data.
- Parser learning stores approved phrase-to-category rules in the existing D1 `records` table (`parser_rules` collection). Rules are loaded when the page opens and apply to subsequent parsing. Refresh the page after saving a rule.
- No new D1 database, binding, schema migration or destructive database operation is required.
