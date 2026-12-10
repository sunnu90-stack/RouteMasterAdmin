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

## Added in v3 (old Master Control features + Surepass)

| What the console writes | Where | The app reads it as |
|---|---|---|
| Plan, add-ons, extra users / vehicle blocks | `users/{uid}.subscription.{tier, expiryDate, addOns[], extraUsers, extraVehicleBlocks}` | `SubscriptionInfo` (add-on ids = `kAlaCarteFeatures`) |
| Broadcast audience and type | `broadcasts/{id}.target` (`all_users` / `paid_tier`) and `.data.type` | FCM topic + inbox (paid-only hidden from Free accounts) |
| Driver blacklist, badge, trust | `users/{uid}/drivers/{id}.{isBlacklisted, blacklistReason, isVerifiedBadge, trustPoints, violations}` | `Driver` model; blacklisted drivers greyed out |
| Complaint decision + points | `complaints/{id}.{status, adminNote, appliedPoints}`; points on the driver or `partyTrust/{owner}_{Name}` | same rules as `FirebaseService.resolveComplaint` |
| Party blacklist by name | `partyTrust/global_{Name}` | consignor blacklist check |
| Load edits / removal | `marketLoads/{id}.{targetPrice, status (BidStatus index), materialType, weightTons}` | `MarketLoad` |
| KredX decision | `kredxApplications/{id}.{status (KredXStatus index), approvedAmount}` | `KredXApplication` |
| Trip correction (super admin) | `users/{uid}/ledgers/{id}.{tripPhase, isInTransit, freightBilled, paymentReceived, vehicleNo, adminEdit}` | `TripLedger` |
| Manual payments | `adminPayments/{id}` | not read by the app |

### Surepass document checks
| Collection | Written by | Read by |
|---|---|---|
| `verifications/{type}__{uid}__{subjectId}` | app Cloud Functions + this server | the company (own results), NavGati admins, this console |
| `verifyCache`, `verifySessions`, `verifyRate`, `verifyUsage`, `verifySettings` | server only | nobody from the app (rules: closed) |

`subjectId` is `fleet_{vehicleId}`, `driver_{driverId}`, `profile` or `party_{partyTrustId}`.
New app field: `users/{uid}/drivers/{id}.dob` (yyyy-mm-dd), needed for the licence check.

## Added in v4 (console ↔ app links)

New feature keys: `driverMode` (driver logins' screens) and `gpsHub` (GPS & Operations hub, opened from Profile).

| Collection / field | Written by | Read by |
|---|---|---|
| `users/{uid}.subscription` | **NavGati only** (console, Cloud Functions). The app may change only `tripsUsedThisMonth` (rules v9) | app (copies the whole plan), console |
| `upgradeRequests` | callable `requestUpgrade` (price worked out on the server) | the company (own), console approves |
| `appConfig/payments` | console (UPI ID, payee, instructions, Razorpay placeholder off) | app |
| `appConfig/moderation` | console (new-poster approval, loads per hour) | Cloud Functions |
| `promoCodes`, `promoRedemptions`, `promoSettings/referral`, `referralCodes`, `referrals` | console + callables `redeemCode`, `myReferralCode` | console |
| `grievances`, `dataRequests` | callables `submitGrievance`, `logDataRequest`; account deletion logs a completed `deletion` | console |
| `fraudAlerts` | Cloud Functions (profile, vehicle and driver saves; load bursts) | console |
| `marketLoads.moderation` (`pending`/`approved`/`rejected`), `posterStats` | Cloud Function `onMarketLoadWritten`, console | app hides `pending` loads from everyone but the poster |
| `marketLoads.isVerifiedPoster` | Cloud Function: true only if Surepass verified the poster's GSTIN | app |
| `users/{uid}/drivers/{id}.isVerifiedBadge` | Cloud Function: licence **and** Aadhaar verified | app, `driverReputation` |
| `users/{uid}.fcmTokens`, `users/{uid}.appInfo` | app (token on sign-in; version once a day) | console (targeted pushes, App insights) |
| `usageDaily/{day}_{uid}`, `appErrors/{day}_{hash}` | app | console (App insights) |
| `renewalNotices` | nightly clean-up job (7-day / 1-day reminders, ended plans → Free) | — |
| `companyNotes`, `targetedBroadcasts`, `staffCodes`, `staffSessions` | console only | console |

The in-app admin screen is retired: `admins` no longer gives any rights (`isAdmin()` is false in rules v9) and `verifyLookup` was removed.

## Added in v4.1 (trip stages, route calculator switch)

New feature keys: `dispatch` (trip stages Created → Dispatched → Loaded → En route → Unloaded → Delivered, on the trip screen and the driver home screen) and `routeCalc` (automatic route / distance / toll calculation in the trip form).

| Collection / field | Written by | Read by |
|---|---|---|
| `users/{uid}/ledgers/{id}.tripPhase` | app (owner), callable `driverTripStage` (driver: Loaded / En route / Unloaded only), console (super admin, with reason) | app, console |
| `users/{uid}/ledgers/{id}.phaseTimes` `{stage: ISO time}` | same as above | console "Loaded / in transit", trip timing report |
| `users/{uid}/ledgers/{id}.isInTransit` | true from Dispatched until Delivered | console count, in-transit list |
| `users/{uid}/tripPhotos/{tripId}_{stage}` `{b64, by, at}` | app (owner), `driverTripStage` (driver) | app, console (viewing is audited) |
| `loadingDocPath` / `unloadingLrPath` = `cloud:tripPhotos/...` | when a photo was taken | app, console |

Callables: `driverTrips` (driver's active trips from their owner, matched by the driver's phone in the owner's driver list) and `driverTripStage`. Indexes: collection-group `drivers.phone10` and `ledgers.isInTransit`.

## Added in v4.2 (designed broadcasts, scheduling, pop-ups, tap routing)

| Collection / field | Written by | Read by |
|---|---|---|
| `broadcasts/{id}` + `design`, `media`, `action` | console (send now / timer) | app banner, inbox |
| `users/{uid}/notifications/{id}` + `design`, `media`, `action`, `broadcastId` | console (chosen audiences) | app banner, inbox |
| `scheduledBroadcasts/{id}` `{msg, spec, status, version, sendAtMs, taskName}` | console only | console |
| `appPopups/{id}` `{active, audience all/paid/uids, perDay, startAtMs, endAtMs, design, media, action}` | console only | app at launch (signed-in read) |
| `users/{uid}/popups/{id}` | console (chosen audiences) | app at launch |
| Storage `promos/*` | console (JPG/PNG/WebP ≤ 1 MB, GIF ≤ 3 MB) | app, phone tray (download-token link) |

`design` = `{bg, fg, accent: "#RRGGBB", icon, tb, ti, tu, bb, bi, bu}` (title / body bold, italic, underline). `action` = `{kind, label, loadId?, url?}`; kinds: loadBoard, load, plans, codes, khata, documents, drivers, gpsHub, kredx, profile, inbox, url. Push data carries `action`, `loadId`, `url`, `broadcastId`. Notifications NavGati sends itself open by type (plan / upgrade / referral → plans, trip_stage → Khata, load_rejected → Post load). Web links show a "You are leaving NavGati" notice before opening.

## Added in v4.3 (notification gallery, smaller uploads)

- **Notification gallery** (console → App → Notification gallery, permission
  `broadcast.view`): every message NavGati sends, drawn the way phones show it
  (phone tray, in-app banner / inbox row, opened card, pop-up, GPS hub row,
  announcement bar, update box, maintenance screen). Texts come from
  `lib/notices.js` (`GET /api/broadcasts/catalog`, no database reads). Keep
  them in step with the code that sends each message (listed at the top of
  that file). Broadcast types have "Start a broadcast like this", which fills
  in the Broadcasts form.
- **Promo pictures are made smaller in the browser** before upload: longest
  side 1280 px, JPEG quality 82 (GIFs unchanged). Every phone that gets the
  push downloads the picture, so this cuts users' data and Storage download
  cost. Storage objects keep `Cache-Control: public, max-age=31536000`, so a
  phone downloads a picture once even when the pop-up shows many times.
- **App (patch on 5.0.4+9):** document photos are taken at most 1600 px /
  JPEG 75 (was 2048 px / 95, or full camera size); pictures picked as files
  are re-saved the same way before OCR, AI reading or upload
  (`lib/src/slim_upload.dart`); trip proof photos 1280 px / 40.
  GPS alert and daily-report pushes now open the GPS & Operations hub.
- **OTP:** test builds (`flutter run`) are signed with the release key, so
  every copy of the app has the same fingerprint. If Firebase still rejects
  the app, the OTP error shows `Ref: <code> · app key SHA-256 xx:xx…xx` so
  the missing fingerprint can be spotted. One automatic retry uses Firebase's
  browser check (reCAPTCHA) when Play Integrity fails.
