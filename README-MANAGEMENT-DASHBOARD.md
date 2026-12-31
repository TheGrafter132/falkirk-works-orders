# Falkirk Works Orders – Management Dashboard & Search Update

This is an additive front-end update to the existing Falkirk Works Orders project.

## Added
- Compact management dashboard showing total jobs, open jobs, overdue jobs and jobs due today.
- Quick filters for all jobs, overdue, due today, next 7 days and open jobs.
- Advanced search across address, postcode, council reference/work order, description, area, team, category and status.
- Category and status filters, plus category quick-filter chips.
- Results are loaded from the existing `bulky_jobs` collection in the existing D1 database.

## Data and deployment safety
- No database schema changes or migrations are required.
- No new D1 database is created.
- Existing Worker name, D1 binding, authentication and application workflows are retained.
- Dashboard reads saved jobs only; it does not edit or delete them.
- Overdue calculations exclude Closed jobs and use scheduled date first, then collection date, then start date/due date when available.

## Deploy
From this folder in PowerShell:

```powershell
npm install
npm run deploy
```

Do not run `npm run db:create` or database migrations.
