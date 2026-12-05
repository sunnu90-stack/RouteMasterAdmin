# How the dashboard controls the app

The app never talks to this console directly. The console writes a few Firestore documents and the app **listens** to them, so every change reaches phones within seconds, with no app update needed. MITRA works the same way.

On the app side, the code that reads these documents is `lib/src/remote_control.dart` in the RouteMaster app repo.

| Firestore document | Written by (console page) | What the app does |
|---|---|---|
| `appConfig/features` → `flags.{key}` | App control → Features | A feature set to `false` shows a "switched off" page, for everyone |
| `accountControl/{uid}` → `features.{key}` | Companies → Account control | The same, for one company and its staff only |
| `accountControl/{uid}` → `status: "suspended"`, `reason` | Companies → Put on hold | A full-screen "Account on hold" message showing the reason |
| `appConfig/android` → `maintenance`, `maintenanceMessage` | App control → Maintenance | A full-screen maintenance message (NavGati admins in `admins/` still get in) |
| `appConfig/android` → `minBuild`, `latestBuild`, `updateUrl`, `message` | App control → Updates | Force update / suggest update (already in the app) |
| `appConfig/announcement` → `active`, `title`, `body`, `level` | App control → Banner | A thin banner at the top of the app |
| `appConfig/legal` → `grievanceName`, `grievanceEmail`, `grievanceAddress` | App control → Grievance Officer | Shown on the app's Grievance screen |
| `users/{uid}.subscription.tier` | Companies → Plan | The plan changes in the app instantly |
| `broadcasts/{id}` + FCM topic `all_users` | Broadcasts | Push notification plus the in-app inbox |
| `kredxApplications/{id}.status` | Operations → KredX | The user sees the new status |
| `complaints/{id}.status` | Operations → Complaints | The complaint is shown as approved or rejected |
| `partyTrust/{id}` | Operations → Party trust | Verified / blacklisted flag |

## Feature keys
These must be the same in **both** repos: `lib/catalog.js` here, and `RemoteControl.features` in the app.

| Key | In the app |
|---|---|
| `findLoad` | Find Load tab |
| `postLoad` | Dispatch / Post Load tab |
| `khata` | Khata tab |
| `fleet` | Fleet tab |
| `drivers` | Drivers tab |
| `green` | Green Impact tab |
| `aiAssistant` | AI Control Tower |
| `tallyExport` | Tally Export |
| `bankImport` | Bank Statement Import |
| `liveTracking` | Live Tracking |
| `notifications` | Notifications Inbox |
| `kredx` | KredX Invoice Finance |
| `subscriptions` | Plans & Subscription screen |

**Adding a new switch:**
1. Add the key in both places.
2. In the app, open the screen through `RemoteControl.gate('newKey', () => TheScreen(...))`. This is Dart-only, so it ships as a Shorebird patch.
3. Deploy this console.

## Who can write these documents
- `appConfig/*` can be read by anyone. Only NavGati admins (`admins/{uid}`) or this console's server can write it.
- `accountControl/{uid}` can be read by that account and its staff. **Nobody** can write it from the app; only this console's server (Admin SDK) can.
- `staff`, `incidents`, `dataRequests` and `grievances` are server-only. The app's security rules deny them by default.
