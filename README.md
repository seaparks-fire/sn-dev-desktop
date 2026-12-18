# SN Dev Desktop

A personal Windows app for ServiceNow development: your environments in tabs with SN Utils and Bitwarden logins, your synced jobs, a Today planner, code search, dev tools, and Outlook, Teams and Claude in a slide-out side panel.

## Install

**From GitHub (easiest):** every push to `main` builds the installer. Go to the repo's **Actions** tab › latest **build** run › download **SN-Dev-Desktop-Setup** › unzip › run the `.exe`. It isn't code-signed, so Windows SmartScreen will warn you: **More info › Run anyway**.

**Build it yourself:** install [Node.js LTS](https://nodejs.org), then in this folder run `npm install` and `npm run dist`. The installer lands in `release\`.

**Run from source:** `npm install`, then `npm start`.

## First run

1. **Bitwarden CLI:** `winget install Bitwarden.CLI`. The app finds each instance's login the way the browser extension does, by the website saved on the item, so a login with the instance's address just works. The password and the passkey can be in different items (say one shared password item, and a passkey item per instance). If an item has no website, put its name in Options › Environments.
2. Open the app. Today shows a **Finish setting up** card until the basics are done. Each item links to the right Options page:
   - **Options › Environments:** instance addresses, colours, which is PROD, and (optionally) each one's Bitwarden item name
   - **Options › Browser › SN Utils folder:** a *copy* of the SN Utils extension folder. In Edge go to `edge://extensions`, turn on Developer mode, note SN Utils' ID, then copy `%LOCALAPPDATA%\Microsoft\Edge\User Data\Default\Extensions\<ID>\<version>` somewhere stable like `C:\Tools\sn-utils`.
   - **Options › Claude:** your SN Requirements Project's address
   - **Options › Bitwarden API key:** only needed if the CLI is logged out
3. **Unlock Bitwarden** (it asks at startup), then **Options › Self-test**. It checks Bitwarden, each instance's login, REST access, tables, roles, the code search index and SN Utils, and tells you exactly what's wrong.

## What's in it

**Today:** a morning briefing.
- What's overdue, due today, unread mail and chats, and **one job to start with**
- Focus slots (3 by default, adjustable), to-dos (drag to reorder, double-click to edit)
- The timer, and **Resume** for the job you were on before your meeting
- Standup / end-of-day / timesheet text, clone warnings

**Meetings and email on Today:**
- Today's meetings, read from what Outlook's calendar shows you, or from a published `.ics` calendar link if your organisation allows it (that handles recurring meetings best)
- Next meeting with a countdown, meeting load, and **dev time left**
- A reminder before each meeting
- Your job timer **pauses when a meeting starts** and offers **Resume** when it ends
- Focus sessions end before meetings
- Your unread email, read from Outlook's message list
- A **Messages** feed of every Teams and email alert
- Read-only and kept on your PC. It never uses Outlook's or Teams' sign-in tokens. If Microsoft changes the page layout, the cards say so rather than showing wrong data.

**Focus sessions** (25 or 50 min, both adjustable): start the timer on a job, silence alerts, count down in the sidebar, and chime when done.

**Your day, start to finish:**
- **☕ Start my day:** unlocks Bitwarden, syncs your jobs and signs in to every environment (PROD included) in the background. Next to it, the job you were last on and your last note on it, with a button to pick it up.
- **Running timer in the sidebar**, whatever page you're on, with a stop button.
- **Away check:** if the timer kept running while you were away (15 min by default), it asks when you're back: keep the time, remove it, or remove it and stop.
- **Wrap up:** at your finishing time on a day you logged time, one nudge to stop the timer and grab the day's summary.
- **Undo:** deleting a to-do, snippet, saved request or release checklist shows an Undo button for 10 seconds.

**My work:** your requested items (RITMs), `sc_task` and incidents from PROD, read-only. Variables show their display values (references, choices, lists); multi-row sets show as a table; SLAs count down with a heads-up before a breach. Group queue tickets load their details when you open one.

**Browser extras:** update set + scope chip per environment (amber in Default), clone warning from PROD's clone history, split view, History (Ctrl+H), readable tab titles with page icons, a red frame on PROD.

**Notes:** formatted notes (checklists, code blocks, tables) on jobs and on their own; archive, restore, and copy for a ServiceNow work note.

**Meetings:** Now and Next in the sidebar; click to open the event in Outlook; Join opens the meeting in its own window.
- Each job shows its catalog variables, notes and attachments, plus your private notes
- The **group queue**
- Claude buttons: **Analyse**, **Draft test steps**, **Draft update**

**Browser:** a tab per environment, each with its own login and SN Utils.
- Several tabs per environment, tab **groups with colours**, pinned tabs, drag to reorder, and reopen closed tabs
- Unused tabs go to sleep after 30 min and wake instantly, still logged in
- **Address bar:** takes a path, `incident.list`, a ticket number, a sys_id, or search words
- **Bookmarks** (with folders) work in every environment, unless you limit one to a single environment
- Also: history, **Open this page in** another environment, find in page, zoom, print, downloads, a right-click menu with spell check, and F12 DevTools
- **PROD:** a red banner, and saving through classic forms and lists asks you to confirm
- Links to other sites open in your normal browser

**Side panel:** Outlook, Teams and Claude slide out on the left or right. On a narrow window the panel floats over the page instead of squashing it, and clicking the page closes it.
- Drag the edge to resize. **Ctrl+Shift+1/2/3** toggles it. **⤢** opens full width.
- **Notifications:** new mail and Teams messages become desktop alerts, with your choice of sound per app, and unread badges in the sidebar. Clicking an alert opens the panel on that chat or email.
- **Mute** for 1 hour or until tomorrow, quiet hours outside work time, and no alerts for the app you're already looking at
- **Teams presence:** stays Available while you're actually using the PC, and goes Away after 15 min idle

**Command palette (Ctrl+K):** type a ticket number, sys_id, path, job, tab, bookmark, snippet, history item or command, then press Enter. It also has actions for the job you have selected.

**Code search:** uses ServiceNow's code search index when available, otherwise scans the script tables.

**Dev tools**, grouped:
- **Build:**
  - **What runs on save:** every business rule, client script, UI and data policy, flow and workflow on a table, in run order, including what's inherited from parent tables
  - **Catalog item inspector:** variables (with sets and multi-row sets), UI policies, client scripts and fulfilment on one page, as a Markdown spec or a Claude ATF draft
  - **Widget usage:** pages, embedding widgets, dependencies
  - **ACL viewer:** with a check of whether a user's roles meet each ACL
  - **Encoded query:** plain English, match count and samples, and GlideRecord code in both directions
  - **Snippets**
- **Debug:**
  - **Log tail**
  - **Record history:** sys_audit, across environments
  - **Email & events:** why a notification did or didn't send
  - **Slow transactions**
  - **REST tester:** PROD is GET-only
  - **Accessibility check:** axe-core on the open page
- **Compare:** a record's scripts across environments, and **system properties** (secrets are never shown)
- **Release:**
  - **What I changed:** anything in Default listed first
  - **Update set tracker:** status in every environment, fills in the release checklist, and backs up your in-progress sets as XML before a clone
  - **Pre-flight**, plus Claude release notes
  - **ATF runner**, **Release checklist**, **Clone tracker**
- **Review with Claude:** on code search results, compared records, the execution map, catalog scripts and widgets

**Options:** every setting in the app, searchable, applied as you change it. It covers:
- theme, accent colour, interface size, density, and the sidebar's order (collapse it to icons with the arrow or Ctrl+\\)
- environments
- every keyboard shortcut (click and press keys)
- sounds, quiet hours, focus length, panel side and width
- start with Windows and close to tray
- backup and restore of your data

## Safety

- **Your account:**
  - If an instance refuses your login, background requests to it **pause** until you fix the Bitwarden item and run Self-test, so the app can't lock your account by retrying every few minutes.
  - A failed auto-login also stops after **one** attempt.
- **What the app can change:** PROD is read-only, apart from what you do yourself in the browser. The REST tester is GET-only on PROD, and ATF runs are blocked there.
- **Logins and navigation:** auto-login only ever fills your instance's own login page. **Passkeys:** when a ServiceNow page asks for a passkey (sign-in or MFA), the app answers from your Bitwarden vault. If the MFA page starts on an email code, auto-login takes "Try another way" and picks Biometric/FIDO2 for you, as the Bitwarden extension does in Chrome, instead of the Windows security key prompt. It only signs for the page's own address, only after you or auto-login press the button, and the private key never leaves your PC. Sign-ins always go through `[instance]/login.do`: if ServiceNow tries to send a tab to single sign-on, it goes to login.do instead, then on to the page you wanted. Tabs can't navigate to other sites.
- **Claude:** only receives what you paste and send. Names, emails and phone numbers are redacted first (each can be turned off).
- **Local data** (`%APPDATA%\sn-dev-desktop`): settings in `config.json`, to-dos, notes and so on in `local.json`, and the Bitwarden API key encrypted by Windows. Your master password is never stored.

## Known limits

- **Tested against a fake ServiceNow, a fake Bitwarden and fake Outlook/Teams pages only.** It hasn't run against your real instances, SN Utils or Microsoft 365 yet.
- **Unconfirmed against the real services:**
  - REST basic auth must be allowed for your account
  - the code search API's exact response shape (there's a fallback)
  - Teams/Outlook sign-in on a personal device, which conditional access may block
  - whether Teams presence and notifications behave as they do on the fakes
- **Not covered:** the PROD guard covers classic forms only, not Workspace or portal saves. Reference catalog variables show as sys_ids. Pre-flight doesn't check dependencies. There's no calendar.
- **Auto-update:** the app checks this repo's Releases every 6 hours, downloads new versions in the background and installs them when you quit (or from the sidebar's Restart to update). Releases are made by pushing a `v*` tag.

## Developing

- `npm test`: build, a syntax check of the page scripts, 23 unit tests, then **137 end-to-end checks** against `test/fake-sn.js` and `test/fake-bw.js`. It needs a display (`xvfb-run` on Linux). Set `SNDD_VERBOSE=1` for full results; screenshots are saved for each run.
- **Code layout:**
  - `src/main.ts`: windows, layout, IPC
  - `src/tabs.ts`: browser tabs
  - `src/settings.ts`: every option, with defaults and validation
  - `src/renderer/`: the UI (plain JS, no framework)
  - the pure modules (`work`, `codesearch`, `devtools`, `today`, `claudeprompt`, `address`, `backup`, `store`) have no Electron imports
- **Releases:** push a tag like `v0.2.0` and the workflow attaches the installer to a GitHub release.
