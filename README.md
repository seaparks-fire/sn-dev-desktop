# SN Dev Desktop

A personal desktop app for ServiceNow dev work: environment tabs with SN Utils, Bitwarden logins, your synced jobs, a Today planner, code search, dev tools, and Outlook/Teams/Claude tabs.

## Install (Windows 11)

**Option A: build the installer yourself**

1. Install [Node.js LTS](https://nodejs.org).
2. In this folder: `npm install`, then `npm run dist`.
3. Run `release\SN Dev Desktop Setup x.y.z.exe`. It isn't code-signed, so SmartScreen will warn you: choose **More info › Run anyway**.

**Option B: run from source** with `npm install`, then `npm start`.

**Option C:** push to GitHub. `.github/workflows/build.yml` runs the tests and builds the installer as a downloadable artifact.

## First-time setup

### 1. Bitwarden CLI

- Install it: `winget install Bitwarden.CLI` (gives you `bw.exe`). If `bw` isn't on your PATH, set `bwPath` in the config to its full path.
- In your vault, create one **login item per instance**, with your username and password (and the TOTP key if that instance uses MFA). Name them to match the config, e.g. `ServiceNow DEV`.
- In the app: **Settings › Bitwarden API key**. Paste the `client_id` and `client_secret` from the Bitwarden web vault (Settings › Security › Keys › View API key). It's stored encrypted by Windows.
- Click **Unlock** in the sidebar and enter your master password. The password is never stored. The vault locks when Windows locks, or after `autoLockMinutes` idle.

### 2. Config file

On first run, the app creates `%APPDATA%\sn-dev-desktop\config.json`. Open it from **Settings › Open config file**, edit it, and restart the app.

| Setting | What it does |
|---|---|
| `envs` | One per instance: `id`, `url`, `color`, `bitwardenItem`. Add `"prod": true` to PROD. |
| `snUtilsPath` | Folder holding a **copy** of SN Utils (see below). Use `\\` in paths. |
| `workEnv` | Where My work syncs from (read-only). Default `PROD`. |
| `syncMinutes` | How often My work syncs. Default 5. |
| `codeSearchEnv` | Default instance for code search and dev tools. Default `DEV`. |
| `claudeProjectUrl` | The URL of your **SN Requirements** Claude Project (open it in a browser and copy the address). |
| `presenceIdleMinutes` | Teams stays active while you've used the PC within this many minutes. Default 15. |
| `autoLockMinutes` | Bitwarden locks after this long idle. Default 30. |

### 3. SN Utils

1. In Edge or Chrome, go to `edge://extensions` (or `chrome://extensions`), turn on Developer mode, and note SN Utils' **ID**.
2. Its files are in `%LOCALAPPDATA%\Microsoft\Edge\User Data\Default\Extensions\<ID>\<version>` (Chrome: `...\Google\Chrome\User Data\...`).
3. Copy that version folder to somewhere stable, e.g. `C:\Tools\sn-utils`, and set `snUtilsPath` to it. To update SN Utils, copy the new version over.

## What's in it

**Browser:** a tab for each environment, each with its own session and SN Utils.
- Bitwarden fills `login.do` for you. If a login fails, it pauses for 30 seconds rather than retrying, so your account doesn't get locked.
- The **MFA code** button copies the TOTP code.
- **F12** opens DevTools for the page.
- **PROD:** a red banner, and saving through classic forms or lists asks you to confirm first.

**My work:** your active `sc_task` and incidents from PROD, read-only.
- Each job shows its catalog variables, the latest notes and attachment names.
- **Group queue** shows unassigned tickets in your groups.
- On each job: star it to focus, start/stop a timer, add private notes, or add a linked to-do.
- **Analyse with Claude** redacts names, emails and phone numbers, opens a new chat in your Project and pastes the ticket in. You press Send.
- **Notifications:** new jobs, priority changes, updates by other people, and due or overdue jobs (once a day).

**Today:** your 3 focus items, jobs due and overdue, and to-dos.
- **Ctrl+Shift+Space** adds a to-do from anywhere.
- It also shows the timer, time logged today, any upcoming clone warnings, and **Standup / End-of-day wrap / Week timesheet** text you can copy.
- When a job closes, its to-dos tick off and its timer stops.

**Code search:** searches script includes, business rules, client and catalog client scripts, UI actions and policies, widgets and scripted REST. Click a result to open it.

**Dev tools:**
- **What I changed:** your `sys_update_xml` changes, grouped by update set. Anything in Default is listed first.
- **Log tail:** live `syslog`, with a filter.
- **Update set pre-flight:**
  - flags records in your set that someone else has changed since
  - flags your recent changes sitting in Default
  - **Release notes with Claude** drafts release notes from the set
- **REST tester:** sends requests using that environment's Bitwarden login. Requests can be saved. PROD is GET-only.
- **Accessibility check:** runs axe-core WCAG A/AA rules on the page open in the Browser.
- **ATF runner:** runs a test suite through the CI/CD API and notifies you when it's done. Blocked on PROD.
- **Compare record:** diffs a script record's code between two environments.
- **Snippets, Release checklist, Clone tracker:** stored locally. The clone tracker warns you on Today 14 days ahead.

**Outlook / Teams / Claude:** the web apps in their own signed-in sessions.
- Teams presence follows real activity: while you've used the PC in the last 15 min, the app nudges Teams. Once you're idle or the PC is locked, it stops, and Teams goes Away as normal.
- The presence toggle is in the Teams header.

## Data and safety

- **Instance data:** nothing is written to any instance apart from what you do yourself in the Browser, REST tester POST/PUT/PATCH/DELETE (not on PROD), and ATF runs (not on PROD).
- **Local files** (in `%APPDATA%\sn-dev-desktop`):
  - `jobs.json`: synced job cache
  - `local.json`: to-dos, notes, time, snippets
  - `bw-apikey.bin`: the Bitwarden API key, encrypted
- **Claude:** only receives what you paste and send yourself.
- **Before using this with work data:** check ACT Gov policy on gov instances from a personal PC, presence tools, and sending ticket text to an external AI service.

## Test it on real instances

Start on TempDev. Tell me what works and what doesn't:

- [ ] SN Utils shows "loaded", and `/tn`, `/code`, `/bg` and your other slash commands work
- [ ] Bitwarden unlock and auto-login work on each environment
- [ ] MFA: does the **MFA code** button work with your instances' MFA page?
- [ ] My work counts match your "Assigned to me" lists in PROD
- [ ] Group queue shows the right tickets
- [ ] The PROD save guard asks before Update on a classic form
- [ ] Outlook and Teams sign in. (If they don't, ACT Gov's conditional access may be blocking non-managed devices.)
- [ ] Teams stays Available while you work in other tabs, and goes Away after 15 min idle
- [ ] Analyse with Claude pastes into your Project chat
- [ ] Each dev tool on DEV

## Known gaps

- **Tested against a fake ServiceNow and a fake Bitwarden only.** None of it has run against real instances or real SN Utils yet.
- **Basic auth:** if your instances block REST basic auth for your account, sync and the dev tools will get 401s. OAuth would be the fix.
- **Reference catalog variables** show as sys_ids, not display names.
- **The PROD save guard** covers classic forms and lists (`gsftSubmit`). Workspace and portal saves aren't guarded.
- **Update set pre-flight** doesn't check dependencies.
- **Code search** uses LIKE queries, which can be slow on big instances.
- **Auto-paste into Claude** depends on claude.ai's page layout. If that changes, it falls back to the clipboard.
- **The SN Utils toolbar popup** isn't available. Slash commands are the way in.

## Developing

- `npm test`: build, 8 unit tests, then a 33-check end-to-end test against `test/fake-sn.js` and `test/fake-bw.js`. It needs a display (`xvfb-run` on Linux).
- `npm start`: run from source.
- The code is in `src/`:
  - `main.ts`: windows, views, IPC
  - `renderer/`: the UI
  - pure modules (`work`, `codesearch`, `devtools`, `today`, `claudeprompt`, `store`): no Electron imports
