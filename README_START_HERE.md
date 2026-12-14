# RouteMaster Admin: internal console for NavGati ("Master Control")

This is the separate dashboard repo, used only by NavGati developers, project managers and management. It's built the same way as the MITRA dashboard:

| Part | Where it runs | Folder |
|---|---|---|
| **API server** (Node.js + Express + Firebase Admin SDK) | Google **Cloud Run**, Mumbai (`asia-south1`). Shuts down to zero when nobody uses it | `server.js`, `lib/`, `routes/` |
| **Web console** (plain HTML/JS, no build step) | **Firebase Hosting**, site `navgati-admin`. Hosting forwards `/api/**` to Cloud Run | `public/` |
| **Data** | The app's own Firestore (`liquid-logistics`, Mumbai) | — |

Staff sign in with **email + password**, then a **6-digit code emailed** to that address (every sign-in; you're signed out after **6 hours**). Every action is checked against the staff member's role and written to `auditLog`. The console is dark green by default; the **Light mode** button in the top bar switches.

---

## What's in it

| Section | What you can do |
|---|---|
| **Overview** | Key numbers, est. monthly revenue, 14-day sign-ups, plan mix, newest accounts, what needs attention |
| **Live activity** | Dispatch events and the newest market loads |
| **App control** | Switch app features on/off for everyone, force/suggest updates, maintenance mode, banner, Grievance Officer |
| **Broadcasts** | Push to everyone or paid plans only; type info / promo / warning / app update |
| **Companies & plans** | Find accounts, plan + add-ons + extra users/vehicles, hold an account, switch features off per company, delete for a verified request, quick plan change by phone |
| **Payments & revenue** | Record UPI/bank/cash/cheque payments (optionally switching the plan), revenue by plan and add-on |
| **Operations** | Complaints (approving takes trust points off the driver/party, auto-blacklist at 0 points or 3 demerits), KredX approve/reject/disburse, load board edit/remove/purge old loads, party trust and blacklist by name |
| **Trips / Drivers / Vehicles** | Every company's records, 100 at a time. Trip corrections (super admin only, reason required). Driver blacklist, badge, trust points. Vehicle document expiry from the app and from the RTO (Surepass) |
| **Live tracking** | Vehicles sharing live, tracker alerts, vehicle status |
| **Document checks** | Surepass results, items needing review, re-checks, one-off lookups, monthly limit, automatic-check switches |
| **Payments → Requests / Expiring / Codes / Settings** | Approve or reject plan requests sent from the app (the app can no longer change its own plan), plans ending in 30 days, promo / free-trial codes, referral rewards, your UPI details, Razorpay placeholder (off) |
| **Trust & safety** | Duplicate / fraud alerts (same GSTIN, phone, vehicle or licence on several accounts; load bursts), loads from new posters waiting for approval |
| **App insights** | App version per company, feature usage, active users per day, app error reports, companies inactive for 30 days |
| **Loaded / in transit** | Every vehicle on a trip right now, by stage (Dispatched, Loaded, En route, Unloaded), time in stage, past-ETA flag, loading / unloading photos |
| **Trip stages** (app) | Owner moves a trip Created → Dispatched → Loaded → En route → Unloaded → Delivered from the trip screen; the driver can mark Loaded / En route / Unloaded (with photo) from the driver home screen. Switch: **App control → Trip stages** |
| **Tracking & GPS hub** | Live vehicles, all trackers, one company's GPS hub data (geofences, fuel, health alerts, driver scores, daily reports) |
| **Company pop-up** | App version, notes & follow-ups, team members (remove a staff login), GPS hub data |
| **Broadcasts** | Designer (background, text and accent colours, icon, bold / italic / underline) with a live preview of the collapsed banner, the expanded card / pop-up and the phone tray; promo pictures (JPG/PNG/WebP up to 1 MB, GIF up to 3 MB); "When tapped, open" (a load, load board, plans, codes, trips, documents, drivers, GPS hub, KredX, profile, inbox or a web page with a "leaving NavGati" notice); launch pop-ups for promos (times a day + last day); audience by plan, state, city or tick-box company list; **send now or schedule** (future only, up to 180 days); list with filters, Edit (new time / send now / cancel) and Stop pop-up |
| **Fleet Market** (v4.4) | Used-truck marketplace in the app. Tabs: **Review** (approve / ask to fix / take down / feature, edit price and photos), **Live ads**, **Reported**, **Tokens** (check the UPI UTR → mark held: truck reserved and both phone numbers shown in the chat; later release to seller or refund), **Services & reports** (Assured inspections, RC transfers, reports, sales to bill the success fee), **Wanted**, **Demo chats** (answer as the demo seller), **Settings & demo** (fees, ad limits per plan, interstate tax rates, demo mode, load or delete the 32 demo ads). App switch: **App control → Fleet Market** |
| **App languages** (v4.5) | The app's on-screen text in Hindi, Gujarati, Marathi, Punjabi, Tamil, Telugu, Kannada and Bengali. **Translate missing with Bhashini** fills a language; click any line to fix it by hand. Phones download a language when it changes. AI copilot answers in English are translated live by Bhashini |
| **Reports** | Consolidated Excel (all sheets in one file) on demand. The slide deck is designed later |
| **DPDP compliance, Audit log, AI usage, Reports, System health, Staff & roles** | As named |

## Cost guardrails (so the MITRA ₹60k bill can't happen here)
- **No database server (Cloud SQL) and no scheduler** in this repo. The app's backend already has **two daily jobs** (`dailyRetentionCleanup` 2:30 AM and `dailyExceptionReport`); v4 adds renewal reminders *inside* the first one, so no new job.
- Reports are made **only when you press the button** (no Monday auto-report).
- Cloud Run: **minimum 0** (shuts down when idle), **maximum 2** copies.
- **Nothing reloads by itself.** A page loads when you open it or press **Refresh**.
- Lists load **100 at a time**; counts use cheap `count()` queries.
- Surepass: a hard **monthly limit** (default **100 checks**), checked before every paid call. The same number is never paid for twice within 180 days, and badly typed numbers are rejected for free.
- Step 7 below sets a **₹500 budget alert**.

---

## Roles

| | Super admin | Developer | Project manager | Management |
|---|:-:|:-:|:-:|:-:|
| Overview, live activity, reports | ✔ | ✔ | ✔ | ✔ |
| Download reports (CSV/Excel) | ✔ | — | ✔ | ✔ |
| App control | ✔ edit | ✔ edit | view | view |
| Broadcasts | ✔ send | ✔ send | ✔ send | view |
| Companies: view | ✔ | ✔ | ✔ | ✔ |
| Companies: plan, add-ons, hold, per-company features | ✔ | — | ✔ | — |
| See full phone/email/licence numbers | ✔ | — | — | — |
| Delete an account (verified request) | ✔ | — | — | — |
| Payments & revenue | ✔ record | — | ✔ record | view |
| Operations (complaints, KredX, loads, trust) | ✔ edit | view | ✔ edit | view |
| Trips / drivers / vehicles: view | ✔ | ✔ | ✔ | ✔ |
| Driver blacklist, badge, trust points | ✔ | — | ✔ | — |
| **Correct a trip record** (reason required) | ✔ | — | — | — |
| Document checks: view | ✔ | ✔ | ✔ | ✔ |
| Document checks: run, review | ✔ | — | ✔ | — |
| Document checks: limit, mode, auto switches | ✔ | — | — | — |
| DPDP registers | ✔ edit | view | ✔ edit | view |
| Audit log | ✔ | ✔ | — | ✔ |
| System health | ✔ | ✔ | — | — |
| Staff & roles | ✔ | — | — | — |

To change these, edit `lib/roles.js`. Nothing else needs to change.

---

## One-time setup (about 40 minutes)

You need **Node.js 22**, the **gcloud** command and the **firebase** command. All three are already on your PC from the app work. Run everything in **PowerShell** or the **VS Code terminal**, inside this folder.

### Step 1: Put the code on GitHub (private)
1. On github.com click **New repository** → name it `RouteMasterAdmin` → choose **Private** → **Create** (leave README etc. unticked).
2. In this folder:
```
git init
git add .
git commit -m "RouteMaster Admin: first version"
git branch -M main
git remote add origin https://github.com/sunnu90-stack/RouteMasterAdmin.git
git push -u origin main
```

### Step 2: Install and test
```
npm install
npm test
```
The test ends with **"All API smoke tests passed."** It uses fake data (and a pretend Surepass) and doesn't touch your real database.

### Step 3: Google Cloud (copy each line, one at a time)
```
gcloud config set project liquid-logistics
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com
gcloud iam service-accounts create routemaster-admin --display-name="RouteMaster Admin API"
gcloud projects add-iam-policy-binding liquid-logistics --member="serviceAccount:routemaster-admin@liquid-logistics.iam.gserviceaccount.com" --role="roles/datastore.user"
gcloud projects add-iam-policy-binding liquid-logistics --member="serviceAccount:routemaster-admin@liquid-logistics.iam.gserviceaccount.com" --role="roles/firebaseauth.admin"
gcloud projects add-iam-policy-binding liquid-logistics --member="serviceAccount:routemaster-admin@liquid-logistics.iam.gserviceaccount.com" --role="roles/firebasecloudmessaging.admin"
```
Then create the **Surepass key slot** with a placeholder value, `NOT_SET`, so nothing is checked and nothing is charged until you have a key:
```
"NOT_SET" | gcloud secrets create SUREPASS_TOKEN --data-file=-
gcloud secrets add-iam-policy-binding SUREPASS_TOKEN --member="serviceAccount:routemaster-admin@liquid-logistics.iam.gserviceaccount.com" --role="roles/secretmanager.secretAccessor"
```
(If it says the secret already exists, that's fine. Carry on.)

Create the **email-code slots** the same way (filled in later, see "Sign-in codes by email"):
```
"NOT_SET" | gcloud secrets create GMAIL_USER --data-file=-
"NOT_SET" | gcloud secrets create GMAIL_APP_PASSWORD --data-file=-
gcloud secrets add-iam-policy-binding GMAIL_USER --member="serviceAccount:routemaster-admin@liquid-logistics.iam.gserviceaccount.com" --role="roles/secretmanager.secretAccessor"
gcloud secrets add-iam-policy-binding GMAIL_APP_PASSWORD --member="serviceAccount:routemaster-admin@liquid-logistics.iam.gserviceaccount.com" --role="roles/secretmanager.secretAccessor"
```

### Step 4: Deploy the API to Cloud Run
```
gcloud run deploy routemaster-admin-api --source . --region asia-south1 --service-account routemaster-admin@liquid-logistics.iam.gserviceaccount.com --allow-unauthenticated --min-instances 0 --max-instances 2 --memory 512Mi --set-env-vars GOOGLE_CLOUD_PROJECT=liquid-logistics --set-secrets SUREPASS_TOKEN=SUREPASS_TOKEN:latest,GMAIL_USER=GMAIL_USER:latest,GMAIL_APP_PASSWORD=GMAIL_APP_PASSWORD:latest
```
- If it asks to create an **Artifact Registry** repository, type **Y**.
- It ends with a **Service URL**. Open `<that URL>/healthz`: it should show `{"ok":true}`.
- "allow-unauthenticated" only means the server can be reached. Every `/api` call still needs a signed-in staff login.

### Step 5: Create the Hosting site and publish the console
```
firebase hosting:sites:create navgati-admin --project liquid-logistics
firebase deploy --only hosting:admin --project liquid-logistics
```
If the name `navgati-admin` is taken, pick another (for example `navgati-admin-ops`), then change it in `.firebaserc` and run the deploy again.

The console is now at **https://navgati-admin.web.app**.

### Step 6: Make yourself the first super admin (Firebase console)
1. **Authentication → Users**: copy the **User UID** of your email login (sunnu90@gmail.com).
2. **Firestore → Data → + Start collection** → Collection ID **`staff`** → **Next**.
3. **Document ID** = that UID, then add 4 fields:

| Field | Type | Value |
|---|---|---|
| `email` | string | sunnu90@gmail.com |
| `name` | string | your name |
| `role` | string | `superadmin` |
| `active` | **boolean** | `true` |

4. **Save**.

Open https://navgati-admin.web.app and sign in. Add everyone else from **Staff & roles**. The console gives you a one-time "set password" link to send them.

**Check once:** Authentication → **Settings → Authorized domains** should list `navgati-admin.web.app`. Add it if it's missing.

### Step 7: Budget alert (2 minutes, do it once)
Google Cloud console → **Billing → Budgets & alerts → Create budget** → project **liquid-logistics** → amount **₹500** per month → alerts at **50%, 90%, 100%** → your email. This only warns you; it doesn't switch anything off.

---

## Connect Surepass (when you have the API key)
Until then the **Document checks** page shows "Not connected" and nothing is charged.

1. Put the key into the slot from Step 3. Type it inside the quotes, in your own terminal. **Never paste it into chat, code or GitHub.**
```
"PASTE_YOUR_SUREPASS_TOKEN" | gcloud secrets versions add SUREPASS_TOKEN --data-file=-
```
2. Re-run the **Step 4** command (the console server picks up the key).
3. In the **app** folder, redeploy the functions that use the key:
```
firebase deploy --only functions:autoVerifyVehicle,functions:autoVerifyDriver,functions:autoVerifyProfile,functions:autoVerifyParty,functions:verifyAadhaarStart,functions:verifyAadhaarSubmit --project liquid-logistics
```
4. Console → **Document checks**: it should say **Connected · Sandbox (test) mode**. Try **Check a number** with a test vehicle number.
5. When test results look right, switch **Mode → Live** (super admin only) and save.

Surepass gives separate **sandbox** and **live** keys. Use the sandbox key with Sandbox mode, and the live key with Live mode.

The Surepass web addresses used are listed in `lib/surepass.js` (`path:` lines). If Surepass's own docs show a different address for any check, change it in **both** `lib/surepass.js` here and `functions/surepass.js` in the app repo. The two files must stay identical.

### How the automatic checks work
- The app's backend (Cloud Functions in the app repo) checks a **vehicle RC**, **driving licence** (needs the driver's date of birth), **company GSTIN / PAN / bank account** and a **party's GSTIN** when one is added or its number changes. Nothing runs on a timer.
- **Aadhaar** is checked only from the app (**Drivers → tap "Verify Aadhaar"**), with the driver's OTP and consent. NavGati keeps only the name, year of birth and last 4 digits.
- Anything odd goes to **Document checks → Needs review**: name mismatch, expired insurance or fitness, cancelled GST, missing date of birth, a number not found, the monthly limit reached. Everything else needs no one.

---

## Sign-in codes by email (Gmail app password)
Until this is set, the console lets staff in **without** the code and shows a red warning bar.
1. Use a Gmail account for NavGati (for example a new `navgati.alerts@gmail.com`). Turn on **2-Step Verification** for it (myaccount.google.com → Security).
2. Same page → search **App passwords** → name it `RouteMaster console` → **Create**. Google shows a 16-letter password once.
3. In **your own terminal** (never in chat or GitHub), type them inside the quotes:
```
"navgati.alerts@gmail.com" | gcloud secrets versions add GMAIL_USER --data-file=-
"the16letterpassword" | gcloud secrets versions add GMAIL_APP_PASSWORD --data-file=-
```
4. Re-run the **Step 4** command. Sign out and back in: a code should arrive by email (check Spam the first time).

Codes last 10 minutes, 5 wrong tries lock that code, and at most 6 codes an hour can be sent.

## Scheduled broadcasts (one-time setup)
A scheduled broadcast waits in `scheduledBroadcasts` (phones can't see it). One Google Cloud Tasks timer per broadcast calls the console back at the chosen minute; nothing repeats. Setup is done by `v4_scripts\07_broadcasts_update.bat`:
1. Turn on the Cloud Tasks API and create the queue `navgati-broadcasts` (asia-south1, 3 tries).
2. Let the console's account create / delete timers (`roles/cloudtasks.enqueuer`, `roles/cloudtasks.taskDeleter`) and sign them as itself (`roles/iam.serviceAccountUser` on itself).
3. Let the console's account store promo pictures (`roles/storage.objectAdmin` on `gs://liquid-logistics.firebasestorage.app`).
Cost: Cloud Tasks' first 1 million operations a month are free.

## Plans, codes and Razorpay
- The app now **sends a plan request**; the company pays by UPI to the ID you set in **Payments → Settings**; you approve it in **Payments → Requests** (method, amount, reference). The plan switches on and the company gets a notification.
- Every night the existing clean-up job sends **7-day and 1-day renewal reminders** and moves **ended plans to Free**.
- **Razorpay** is a placeholder and stays **off**. When you're ready, the secret key goes into Secret Manager (never into the console or the app).

## Changing the console later
- **Changed only files in `public/`** (the screens) → `firebase deploy --only hosting:admin --project liquid-logistics`
- **Changed `server.js`, `lib/` or `routes/`** → run `npm test`, then the Step 4 command again.
- Then commit and push to GitHub.

## Files
```
server.js              API entry (Express)
lib/roles.js           who can do what
lib/auth.js            checks the staff login on every call
lib/audit.js           writes every change to auditLog
lib/catalog.js         app features, plans, prices, add-ons, statuses (must match the app)
lib/surepass.js        Surepass engine (identical copy in the app repo: functions/surepass.js)
lib/mask.js            hides personal data the viewer doesn't need (DPDP)
routes/*.js            one file per console section
public/                the web console (index.html, css, js)
test/                  smoke test with fake data (npm test)
docs/APP_CONTROL_CONTRACT.md   exactly what the app reads
firebase.json          Hosting: security headers + /api → Cloud Run
Dockerfile, cloudbuild.yaml    Cloud Run image (cloudbuild is optional)
```

## Security notes
- No passwords or keys are stored in this repo. On Cloud Run the server uses its own service account. The Surepass key lives only in Secret Manager. The web console gets the public Firebase settings from Hosting (`/__/firebase/init.js`).
- Keep the repo **private**. It's an internal tool.
- Staff that are turned off lose access straight away (their sessions are revoked).
- Full phone/email/licence numbers are shown only to super admins. Bank account, PAN and Aadhaar numbers are never shown in full.
- Trip corrections need a written reason; the old and new values go into the audit log.
- The audit log is kept for 3 years by the app's nightly clean-up job.


## v4.3 (11 Dec 2026): Notification gallery and smaller uploads

- New page **App → Notification gallery**: a preview of every notification,
  broadcast, alert and app message NavGati sends, in the phone tray and inside
  the app. Nothing is sent from this page.
- Promo pictures are made smaller automatically before they are uploaded.
- Deploy: run `D:\Work\RouteMaster\v4_scripts\11_v43_console_deploy.bat`.


## Connect Bhashini (app languages)

1. Register at https://bhashini.gov.in (Bhashini / ULCA) and wait for approval.
2. Sign in › **My Profile**: copy the **User ID** and the **ULCA API key**. Never paste them in chat or into the code.
3. Run `D:\Work\RouteMaster\v4_scripts\set_bhashini_secrets.bat`. It asks for both values and stores them in Secret Manager.
4. Run `15_ai_languages.bat` again (it redeploys the dashboard and the app backend so they pick up the keys).
5. Dashboard › **App languages** › pick a language › **Translate missing with Bhashini**. Check the lines; fix any by clicking them.
