# CLAUDE.md - dustinedwards.info

Dustin Edwards's personal site, https://dustinedwards.info: React Router 8 on Workers, D1, R2. Content is written through Carrel.

## Rules for this repo

- **Privacy.** The site stores no visitor data: no IP address, cookie, identifier or third-party tracker (Cloudflare Web Analytics is the one outside script); a logged search keeps only its query and date; traces stay off. Anything new it records is named on the privacy page.
- **Production.** Never deploy, tag, release or run production DDL from a session, except a table drop Dustin approved on a card with row counts; a merge deploys. Back up and restore D1 only with d1-dump.

## Commands

- `npm run check:changed` picks the gates the diff needs; `npm run check` is the offline tier.
