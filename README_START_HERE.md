# RouteMaster Admin: internal console for NavGati

This is the separate dashboard repo, used only by NavGati developers, project managers and management. It's built the same way as the MITRA dashboard:

| Part | Where it runs | Folder |
|---|---|---|
| **API server** (Node.js + Express + Firebase Admin SDK) | Google **Cloud Run**, Mumbai (`asia-south1`). It scales to zero, so it costs almost nothing at your size | `server.js`, `lib/`, `routes/` |
| **Web console** (plain HTML/JS, no build step) | **Firebase Hosting**, site `navgati-admin`. Hosting forwards `/api/**` to Cloud Run | `public/` |
| **Data** | The app's own Firestore (`liquid-logistics`, Mumbai) | — |

Staff sign in with **email + password**. Every action is checked against the staff member's role and written to `auditLog`.

---

## Roles

| | Super admin | Developer | Project manager | Management |
|---|:-:|:-:|:-:|:-:|
| Overview, reports | ✔ | ✔ | ✔ | ✔ |
| Download reports (CSV/Excel) | ✔ | — | ✔ | ✔ |
| App control (features, maintenance, banner, versions, Grievance Officer) | ✔ edit | ✔ edit | view | view |
| Broadcasts | ✔ send | ✔ send | ✔ send | view |
| Companies: view | ✔ | ✔ | ✔ | ✔ |
| Companies: change plan, put on hold, per-company features | ✔ | — | ✔ | — |
| See full phone/email of users | ✔ | — | — | — |
| Delete an account (verified request) | ✔ | — | — | — |
| Operations (complaints, KredX, loads, party trust) | ✔ edit | view | ✔ edit | view |
| Fleet & tracking, AI usage | ✔ | ✔ | ✔ | ✔ |
| DPDP registers (incidents, data requests, grievances) | ✔ edit | view | ✔ edit | view |
| Audit log | ✔ | ✔ | — | ✔ |
| Staff & roles | ✔ | — | — | — |

To change these, edit `lib/roles.js`. Nothing else needs to change.

---

## One-time setup (about 30 minutes)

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
The test ends with **"All API smoke tests passed."** It uses fake data and doesn't touch your real database.

### Step 3: Google Cloud (copy each line, one at a time)
```
gcloud config set project liquid-logistics
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com
gcloud iam service-accounts create routemaster-admin --display-name="RouteMaster Admin API"
gcloud projects add-iam-policy-binding liquid-logistics --member="serviceAccount:routemaster-admin@liquid-logistics.iam.gserviceaccount.com" --role="roles/datastore.user"
gcloud projects add-iam-policy-binding liquid-logistics --member="serviceAccount:routemaster-admin@liquid-logistics.iam.gserviceaccount.com" --role="roles/firebaseauth.admin"
gcloud projects add-iam-policy-binding liquid-logistics --member="serviceAccount:routemaster-admin@liquid-logistics.iam.gserviceaccount.com" --role="roles/firebasecloudmessaging.admin"
```
These give the server permission to read/write Firestore, manage staff logins and send push notifications. Nothing more.

### Step 4: Deploy the API to Cloud Run
```
gcloud run deploy routemaster-admin-api --source . --region asia-south1 --service-account routemaster-admin@liquid-logistics.iam.gserviceaccount.com --allow-unauthenticated --min-instances 0 --max-instances 3 --memory 512Mi --set-env-vars GOOGLE_CLOUD_PROJECT=liquid-logistics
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
lib/catalog.js         list of app features the console can switch off
lib/mask.js            hides personal data the viewer doesn't need (DPDP)
routes/*.js            one file per console section
public/                the web console (index.html, css, js)
test/                  smoke test with fake data (npm test)
docs/APP_CONTROL_CONTRACT.md   exactly what the app reads
firebase.json          Hosting: security headers + /api → Cloud Run
Dockerfile, cloudbuild.yaml    Cloud Run image (cloudbuild is optional)
```

## Security notes
- No passwords or keys are stored in this repo. On Cloud Run the server uses its own service account, and the web console gets the public Firebase settings from Hosting (`/__/firebase/init.js`).
- Keep the repo **private**. It's an internal tool.
- Staff that are turned off lose access straight away (their sessions are revoked).
- Users' full phone/email are shown only to super admins. Bank account and PAN numbers are never shown in full.
- The audit log is kept for 3 years by the app's nightly clean-up job.
