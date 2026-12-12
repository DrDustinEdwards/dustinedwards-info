---
path: /privacy
title: "Privacy"
seo_title: "Privacy | {{identity.name}}"
description: "What this site collects, who else handles it, how long it is kept and what you can ask for."
schema_type: WebPage
---

## Who runs this site

This is Dustin Edwards's site (dustinedwards.info). Write to [privacy@dustinedwards.info](mailto:privacy@dustinedwards.info) with any question about your information.

## What every visit leaves

- Cloudflare, which serves this site, keeps a log of each request for 7 days. A log entry holds the page address, your IP address, the headers your browser sent and any cookies it sent with them. One request in ten also gets a trace, a record of the steps the server took to answer and how long each took. The site's owner reads these logs to find what went wrong. They go to no one else, and the site does not use them to count or follow readers.
- Cloudflare Web Analytics counts page views and how fast pages load. It sets no cookie, and Cloudflare says it does not collect visitors' personal data.
- When the server hits an error, a report goes to Sentry. It says what failed and which page, by path, and carries no IP address, cookie, email address or anything else that identifies you. No Sentry script runs in your browser.
- When someone asks for a page that does not exist, the site counts it by its path (nothing after a question mark), the site that linked to it and the day. The count holds no IP address and no browser name, and it is deleted after 90 days.
- Your browser may report to this site that it blocked something a page tried to load, and how long its slowest click or key press took. A report names the page and the element involved and carries no IP address, cookie or identifier. It is written to the same log as above and stored nowhere else.

## Asking a question

The search page has an optional Ask feature. Using it sends your question to a language model running on Cloudflare's network, together with passages from this site that matched it, and the answer is written from those passages.

Answers are cached for 7 days, keyed by a hash of the question. The cache holds that hash, the answer and which passages it drew on, and does not hold who asked.

Classic search never reaches the model, and a page you do not search sends nothing.

## Empty searches

When a search finds nothing, the site keeps the words searched for, how often they were searched and when. It holds no IP address, cookie or anything else that identifies who searched, and deletes the words 90 days after the last search for them.

## Mentions from other sites

Another site can tell this one that it linked to a post here. The site then fetches the page named and stores its address, which post it linked to, an author name if the page publishes one, and a short excerpt of the text around the link. It does not store the IP address of whoever sent it. Nothing shows until the site's owner approves it by hand.

## The lab workspace

Signing in is only for the site's owner and the members of the lab workspace, through Cloudflare Access. The workspace keeps a list of its members: email address, name, title, start and end dates and status, with every change to a member, who made it and the row before and after. The list is not public.

## Playing the podcast

If you play the episode on the home page, your browser loads the audio from the Germomics podcast's host, by way of OP3, the download counter the show uses.

## Pictures the owner uploads

When the site's owner asks for suggested tags and alt text for a picture uploaded to the media library, the picture goes to Anthropic. Nothing a visitor does or sends goes to Anthropic.

## The owner's tool address

`admin-mcp.dustinedwards.info` is not a page for readers. A test request there keeps its method, the names of its headers, the software name and version a connecting program announces, and the time, for 14 days. It keeps no IP address, no User-Agent and no credential.

## Cookies and what your browser keeps

- `theme` (cookie): your light or dark choice, set only if you use the theme button. Kept a year.
- `cap-theme` (local storage): the same choice, so a private page of this site can read it. Kept until you clear your browser's data.
- `CF_Authorization`, `__Host-admin-seen`, `__Host-lab-seen` (cookie): the owner's and lab members' sign-in and when they last made a request, so an hour idle signs them out; you have none of these unless you sign in. Kept the sign-in session.
- Nothing else is stored on your device.

There are no advertising cookies and no cross-site tracking.

## Who else handles your information

- Cloudflare runs the site: the servers, the database, the file storage, the logs and the page counts above.
- Sentry receives the error reports above.
- Amazon Web Services stores a nightly backup copy of the site's database and files, encrypted, in a private storage bucket. Its [privacy notice](https://aws.amazon.com/privacy/) covers what it keeps.
- Anthropic suggests tags and alt text for the pictures above. Its [privacy policy](https://www.anthropic.com/legal/privacy) covers what it keeps.
- OP3 counts downloads of the podcast audio. Its [privacy policy](https://op3.dev/privacy) covers what it keeps.

## How long it is kept

- Cloudflare's logs and traces: 7 days.
- The missing-page count: 90 days.
- Ask answers: 7 days. Empty searches: 90 days after the last search. Owner tool requests: 14 days.
- Backup copies: 14 days for each night's, 56 days for the first of each week and about six months for the first of each month. Deleting something from the site does not change a backup already made.

## Your choices

You can ask what this site holds about you, ask to correct it, or ask to delete it. Write to [privacy@dustinedwards.info](mailto:privacy@dustinedwards.info).

This site does not sell your information and does not share it for advertising. It does not follow you from site to site, so a Do Not Track or Global Privacy Control signal changes nothing: there is nothing to turn off.

This site is not meant for children under 13, and it does not knowingly collect their information.

## Changes to this page

The date at the top shows when this page last changed. A change to what the site collects or who receives it is made here.
