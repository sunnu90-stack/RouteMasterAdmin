# RouteMaster Admin: internal console for NavGati ("Master Control")

This is the separate dashboard repo, used only by NavGati developers, project managers and management. It's built the same way as the MITRA dashboard:

| Part | Where it runs | Folder |
|---|---|---|
| **API server** (Node.js + Express + Firebase Admin SDK) | Google **Cloud Run**, Mumbai (`asia-south1`). Shuts down to zero when nobody uses it | `server.js`, `lib/`, `routes/` |
| **Web console** (plain HTML/JS, no build step) | **Firebase Hosting**, site `navgati-admin`. Hosting forwards `/api/**` to Cloud Run | `public/` |
| **Data** | The app's own Firestore (`liquid-logistics`, Mumbai) | — |

Staff sign in with **email + password**. Every action is checked against the staff member's role and written to `auditLog`. The console is dark green by default; the **Light mode** button in the top bar switches.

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
| **DPDP compliance, Audit log, AI usage, Reports, System health, Staff & roles** | As named |

## Cost guardrails (so the MITRA ₹60k bill can't happen here)
- **No database server (Cloud SQL) and no scheduler** in this repo.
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

### Step 4: Deploy the API to Cloud Run
```
gcloud run deploy routemaster-admin-api --source . --region asia-south1 --service-account routemaster-admin@liquid-logistics.iam.gserviceaccount.com --allow-unauthenticated --min-instances 0 --max-instances 2 --memory 512Mi --set-env-vars GOOGLE_CLOUD_PROJECT=liquid-logistics --set-secrets SUREPASS_TOKEN=SUREPASS_TOKEN:latest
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
firebase deploy --only functions:autoVerifyVehicle,functions:autoVerifyDriver,functions:autoVerifyProfile,functions:autoVerifyParty,functions:verifyAadhaarStart,functions:verifyAadhaarSubmit,functions:verifyLookup --project liquid-logistics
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
