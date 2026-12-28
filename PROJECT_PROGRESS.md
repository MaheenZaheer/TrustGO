# TrustGO — Project Progress Tracker

**Date:** 25 December 2026  
**Reference:** `TrustGO_Project_Proposal.docx`  
**Repository State:** Prior work described below plus pending working-tree backend hardening for fare administration, privileged ride booking, PIN protection, and journey sharing.

> **Verification Note:** All automated checks below run against mocked Supabase clients in `tests/backend.test.mjs`. Live end-to-end behavior against a deployed Supabase project has **not** been executed or verified in this environment.

## Current Working-Tree Update

- Added `0000_core_schema.sql` as a fresh-project bootstrap for `users`, `vehicles`, and `rides`.
- Added `011_secure_booking_and_fare_admin.sql`: authenticated clients can no longer insert rides directly; the booking API uses the server-only service role and a validating database function. Admin fare changes use a bounded, audit-logged RPC.
- Added an admin fare configuration API and page, and changed fare loading to use persisted active rates.
- Added `012_pin_share_and_location_hardening.sql`: stores bcrypt-hashed ride PINs, serializes verification attempts with a 5-attempt/15-minute lockout, expires share links after 24 hours with passenger revocation, and limits journey location inserts to the assigned driver.
- Ride monitoring now evaluates the stored OSRM route geometry and rejects passenger-submitted journey points.
- These migrations have **not** been applied to a live database. SQL execution, RLS behavior, and live OSRM/Supabase interactions remain unverified.

---

## 1. Major Completed Changes

1. **Authentication & Role-Based Access Control (RBAC)**
   - Cookie-session (`createClient`) and Bearer-token (`createBearerClient`) verification in `lib/api/auth.ts`.
   - Persisted `public.users` lookup (`role`, `is_active`) for `passenger`, `driver`, and `admin`; signup metadata cannot grant `admin` (`006_auth_user_profiles.sql`).
   - Protected `/admin` layout (`app/admin/layout.tsx`) and server-side role checks across all `/api/rides/*`, `/api/driver/*`, and `/api/admin/*` routes.

2. **Route Calculation, Fare Integrity & Ride Lifecycle**
   - Server-side OSRM route calculation (`POST /api/rides/book`) with 5s timeout, Haversine lower-bound validation, and rejection on invalid/unavailable routes (`502 ROUTE_UNAVAILABLE`).
   - Authoritative server-side distance-based fare calculation (`lib/pricing.ts`, `GET /api/rides/config`, `ride_fare_configs` in `004_reconcile_passenger_fare_config.sql`) for `Standard`, `Women Driver`, `Premium`, and `SUV`.
   - Controlled ride transitions (`pending` → `accepted` → `ongoing` → `completed`, plus role-scoped cancellations) and atomic single-active-ride-per-driver enforcement (`005_driver_portal_workflow.sql`).

3. **Driver Verification & Private Document Storage**
   - Fixed `driver_verifications` → `driver_verification_applications` table mismatch in `POST /api/driver/verification/documents` so applications and document records match migration `008_driver_verification_workflow.sql`.
   - Hardened `lib/supabase/driver-verification-storage.ts` (`server-only`, path-traversal rejection, `createSignedUrl` only—never `getPublicUrl`, and clear `503`/`400` error mapping for missing env vars, missing `trustgo-driver-verification` bucket, or invalid credentials).
   - Updated `.env.example` and `README.md` to document server-only `SUPABASE_SERVICE_ROLE_KEY`.

4. **Admin Driver Verification, Gender Verification & Ride Eligibility**
   - Expanded `GET /api/admin/drivers` and `app/admin/drivers/page.tsx` with driver contact info (`email`, `phone`), `gender`, `gender_verified`, vehicle `registration_number`, and application status filters.
   - Added `PATCH /api/admin/drivers/gender-verification` (`requireAdmin`) to update only `users.gender_verified` for driver accounts with a set gender, supporting `Women Driver` eligibility (`005` / `008`).
   - Enforced API-level `driver_verification_applications` (`status = 'approved'`) + verified vehicle checks in `GET /api/driver/rides` and `POST /api/driver/rides/accept` alongside migration `008` RLS/triggers.

5. **Gender-Aware Ride Matching**
   - Added `009_gender_aware_matching.sql` (`users.accept_male_passengers` defaulting to `false`, `rides.driver_gender_preference`, `driver_matches_ride_gender` RLS/triggers, and updated `get_nearby_approved_available_drivers_for_category`).
   - Added `GET/PUT /api/passenger/profile` and passenger gender + driver preference UI (`app/passenger/page.tsx`) with server-side enforcement in `GET /api/rides/nearby` and `POST /api/rides/book` rejecting forged preferences (`403`).
   - Added female driver `accept_male_passengers` opt-in in `GET/PUT /api/driver/profile` and `app/driver/page.tsx`, plus matching checks in `GET /api/driver/rides` and `POST /api/driver/rides/accept`.

6. **Journey Safety, Ride PIN, Live Sharing & Notifications**
   - Added `010_journey_safety_and_audit.sql` (`trusted_contacts`, `ride_pins`, `verify_ride_pin`, `sos_incidents`, `safety_alerts`, `ride_location_points`, `notifications`, `admin_audit_logs`, `rides.share_token`, `get_shared_journey` RPC, and Realtime publication).
   - Added `lib/safety.ts` (4-digit PIN generator/validator, route-corridor distance calculation, route deviation & unusual stop detection).
   - Added APIs: `/api/passenger/trusted-contacts`, `/api/rides/pin`, `/api/rides/share`, `/api/share/[token]` (+ public `/share/[token]` page), `/api/safety/sos`, `/api/safety/monitor`, and `/api/notifications`.
   - Enforced 4-digit Ride PIN verification in `PATCH /api/driver/rides/status` before transitioning `accepted` → `ongoing`, and added lifecycle/safety notifications.
   - Integrated SOS button (confirming server delivery), Ride PIN display/input, Trusted Contacts, Live Share, safety alerts, and notifications into `app/passenger/page.tsx` and `app/driver/page.tsx`.

7. **Passenger Role Detection, Fare Diagnostics & Verification Portal Redesign**
   - Added `GET /api/auth/me` and updated `app/passenger/page.tsx` and `app/passenger/rides/page.tsx` to verify the persisted `public.users.role` before firing passenger-only APIs, preventing misleading `"Only passenger accounts can use this service."` errors and offering direct navigation to `/driver` or `/admin`.
   - Improved `GET /api/rides/config` error diagnostics (explicitly referencing `004_reconcile_passenger_fare_config.sql`) and added a retry control in `app/passenger/page.tsx`.
   - Decoupled profile gender updates from vehicle saves in `app/driver/page.tsx` and added a clear verification onboarding banner showing missing documents and why availability is locked until approval.
   - Redesigned `app/driver/verification/page.tsx` with drag-and-drop upload cards, real XHR upload progress, file size/name feedback, required/optional/missing badges, document replacement support, and private 60-second signed URL viewing.

8. **Admin Safety, Audit Log & UI Consistency**
   - Added `GET/PATCH /api/admin/safety`, `GET /api/admin/audit`, `lib/api/audit.ts`, `/admin/safety` (with Realtime updates), `/admin/audit`, and SOS/alert counters in `/api/admin/overview` & `/admin`.
   - Recorded admin audit logs across user status toggles, driver application decisions, gender verification, and SOS/alert resolution.
   - Harmonized TrustGO typography, `#078879` / `#f7fbf9` / `#dcece5` palette, and responsive layouts across admin, passenger, and driver portals.

9. **Test Suite Repair & End-to-End Workflow Coverage**
   - Fixed 6 pre-existing `next/server` `connection()` test failures in `tests/backend.test.mjs` and added automated tests for `/api/auth/me`, `/api/rides/config`, safety utilities, Ride PIN enforcement, SOS authorization/confirmation, route deviation monitoring, trusted contacts, live sharing, admin safety/audit logging, and the full end-to-end verification → approval → booking → PIN → SOS → completion workflow.

---

## 2. Files Changed (Recent Commits & Working Tree)

| File | Purpose |
|---|---|
| `app/api/driver/verification/documents/route.ts` | Fixed `driver_verification_applications` table name; added `describeDriverDocumentStorageError` handling and `DRIVER_DOCUMENT_SIGNED_URL_SECONDS`. |
| `lib/supabase/driver-verification-storage.ts` | Added `assertValidStoragePath`, `describeDriverDocumentStorageError`, and explicit missing-env checks (`NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`). |
| `app/api/admin/drivers/document-url/route.ts` | Mapped private storage signed-URL errors cleanly via `describeDriverDocumentStorageError`. |
| `app/api/admin/drivers/route.ts` | Included `email`, `phone`, `gender`, `gender_verified` on drivers and `registration_number` on vehicles. |
| `app/api/admin/drivers/gender-verification/route.ts` | New admin-only `PATCH` endpoint to manage `users.gender_verified`. |
| `app/admin/drivers/page.tsx` | Added driver contact/gender/plate display, status filter tabs, and gender verification toggle UI. |
| `app/api/driver/rides/route.ts` | Blocked unapproved drivers from receiving `pendingRides` at the API layer. |
| `app/api/driver/rides/accept/route.ts` | Blocked unapproved drivers from accepting rides at the API layer and sent acceptance notification. |
| `app/api/driver/rides/status/route.ts` | Required 4-digit Ride PIN via `verify_ride_pin` before starting a ride and sent lifecycle notifications. |
| `supabase/migrations/009_gender_aware_matching.sql` | Added `accept_male_passengers`, `driver_gender_preference`, RLS/triggers, and gender-aware nearby RPC. |
| `supabase/migrations/010_journey_safety_and_audit.sql` | Added safety tables (`trusted_contacts`, `ride_pins`, `sos_incidents`, `safety_alerts`, `ride_location_points`, `notifications`), `admin_audit_logs`, and `get_shared_journey`. |
| `lib/safety.ts` & `lib/api/audit.ts` | Implemented PIN helpers, route deviation/unusual stop evaluation, and admin audit logging. |
| `app/api/passenger/trusted-contacts/route.ts`, `app/api/rides/pin/route.ts`, `app/api/rides/share/route.ts`, `app/api/share/[token]/route.ts`, `app/api/safety/sos/route.ts`, `app/api/safety/monitor/route.ts`, `app/api/notifications/route.ts` | Implemented backend APIs for trusted contacts, Ride PIN, live journey sharing, SOS incidents, journey monitoring, and notifications. |
| `app/api/admin/safety/route.ts`, `app/api/admin/audit/route.ts`, `app/admin/safety/page.tsx`, `app/admin/audit/page.tsx` | Added admin SOS/alert response workflow, live Realtime incident feed, and admin audit history. |
| `app/passenger/page.tsx`, `app/driver/page.tsx`, `app/share/[token]/page.tsx`, `app/admin/*` | Integrated safety toolkit, Ride PIN flow, notifications, `<Suspense>`-wrapped public share viewer, and consistent TrustGO styling. |
| `.env.example` & `README.md` | Documented server-only `SUPABASE_SERVICE_ROLE_KEY` and migration `008` bucket requirement. |
| `app/api/auth/me/route.ts` | Returns authenticated user's persisted `public.users` profile and role before portal-specific calls. |
| `app/api/rides/config/route.ts` | Added explicit `schema("public")` and actionable fare-config migration diagnostics. |
| `app/driver/verification/page.tsx` | Redesigned with drag-and-drop upload cards, real upload progress, required/missing badges, replacement flow, and 60s signed URLs. |
| `app/passenger/rides/page.tsx` | Added persisted role check before calling passenger-only APIs. |
| `supabase/migrations/0000_core_schema.sql` | Added a fresh-project core schema bootstrap for users, vehicles, and rides. |
| `supabase/migrations/011_secure_booking_and_fare_admin.sql` | Restricted direct ride inserts and added service-role booking and audited admin fare update RPCs. |
| `supabase/migrations/012_pin_share_and_location_hardening.sql` | Added bcrypt PIN storage/attempt limits, expiring/revocable share links, and assigned-driver-only location inserts. |
| `app/api/admin/fare-config/route.ts`, `app/admin/fare-config/page.tsx` | Added admin fare read/update API and settings UI. |
| `app/api/rides/book/route.ts`, `app/api/rides/pin/route.ts`, `app/api/rides/share/route.ts`, `app/api/safety/monitor/route.ts`, `lib/safety.ts` | Routed booking/PIN/share through hardened database operations, used road geometry for deviation checks, and rejected passenger-sourced journey points. |
| `tests/backend.test.mjs` | Expanded to 52 passing unit/workflow tests covering fare updates, booking RPC boundaries, PIN/share safeguards, and location ownership. |

---

## 3. Automated Check Results

| Check | Command | Result | Notes |
|---|---|---|---|
| Production Build | `npm run build` | **Passed (0 errors)** | Compiled and generated all 55 routes cleanly with `cacheComponents: true` (after initial `experimental.agentUpgrade` security nudge stop). |
| Unit / API Tests | `npm test` (`node --test`) | **52 passed, 0 failed** | Uses mocked Supabase clients; includes fare/booking, PIN/share hardening, location ownership, and mocked workflow tests. |
| TypeScript | `npx next typegen` then `npx --no-install tsc --noEmit` | **Passed (0 errors)** | Route types generated with the installed Next.js CLI before checking. |
| Linter | `npm run lint` | **Passed (0 errors)** | Clean across all project files. |
| Production Build | `npm run build` | **Passed with placeholder public Supabase configuration** | Build requires non-empty public Supabase URL/key during prerender; no live credentials were used. |
| Database integration | Not available | **Not run** | Docker, Supabase CLI, and local PostgreSQL tooling are unavailable; no live credentials were configured. |

---

## 4. Proposal Requirements Comparison

### Functional & Non-Functional Requirements (`TrustGO_Project_Proposal.docx` Table 1)

| ID | Requirement | Status | Notes / Evidence |
|---|---|---|---|
| **FR1** | Register, sign in, and enforce passenger, driver, and admin roles | **Requires live Supabase verification** | Code & migrations (`006`) implemented and unit-tested; live Auth/trigger flow not tested against Supabase. |
| **FR2** | Calculate road route and distance-based fare on the server | **Requires live Supabase verification** | OSRM + `lib/pricing.ts` + `004` implemented and unit-tested; relies on public `router.project-osrm.org` demo server. |
| **FR3** | Book, accept, cancel, and complete rides with controlled state changes | **Requires live Supabase verification** | APIs, `ride-transitions.ts`, and DB triggers (`001`, `005`) implemented; needs live end-to-end verification. |
| **FR4** | Upload driver documents; admin approves or rejects | **Requires live Supabase verification** | Table mismatch & private storage fixed in code; requires `SUPABASE_SERVICE_ROLE_KEY` in `.env.local` and migration `008` in Supabase. |
| **FR5** | Gender-aware matching preferences | **Requires live Supabase verification** | `009_gender_aware_matching.sql`, passenger/driver APIs, UI, and unit tests implemented; needs live DB verification. |
| **FR6** | SOS, trusted contacts, and journey sharing | **Requires live Supabase verification** | `010_journey_safety_and_audit.sql`, APIs, `/share/[token]`, passenger/driver safety UIs, and unit tests implemented; needs live DB/Realtime verification. |
| **NFR1** | Security: least-privilege access to personal and ride data | **Partially completed** | Server RBAC, RLS, private bucket, admin audit log, and safe error responses implemented; API rate limiting and E2EE chat are not implemented. |
| **NFR2** | Reliability: one active ride per driver; no double acceptance | **Requires live Supabase verification** | Unique index (`idx_rides_one_active_per_driver`) and advisory lock in `005` + API checks implemented; needs live DB verification. |
| **NFR3** | Usability: responsive layouts and accessible controls | **Partially completed** | Consistent TrustGO responsive Tailwind layouts implemented across portals; formal accessibility/contrast/keyboard audit not yet performed. |
| **NFR4** | Maintainability: versioned migrations and automated tests | **Partially completed** | 52 mocked unit/workflow tests and migrations `000`–`012` exist, including a core bootstrap; database integration tests and live migration verification are pending. |
| **NFR5** | Availability and performance targets | **Not implemented** | Targets not defined or load-tested; public OSRM/Nominatim endpoints are unsuited for production scale. |

### Other Proposal Deliverables & Controls
- **Enterprise Dashboard (`3.1`):** Admin overview, user status management, ride monitoring, driver/gender verification, safety/SOS incident management, and admin audit log are implemented (**Requires live Supabase verification**).
- **Mobile Layer (`3.4`):** React Native + Expo Passenger and Driver apps are **Not implemented** (backend Bearer-token auth is ready).
- **Safety & Messaging (`5`, `8`):** Ride start PIN, route-deviation/unusual-stop detection, and in-app notifications are implemented (**Requires live Supabase verification**). Live photo/selfie liveness, push notifications (FCM/APNs), payment gateway processing, and E2EE private chat are **Not implemented**.
- **Explainer Video (`11`):** 90–120s Adobe After Effects presentation deliverable is **Not implemented**.

---

## 5. Missing Features & Dependencies
- **Environment & Live DB Dependencies:** `SUPABASE_SERVICE_ROLE_KEY` must be set in `.env.local`; migrations `0000`–`012` must be reviewed against and verified on the target Supabase schema before application. The new core bootstrap is only a fresh-project starting point and does not reconcile arbitrary existing schemas.
- **External Service Dependencies:** Public OSRM (`router.project-osrm.org`) and Nominatim endpoints are suitable for development only; SMS/WhatsApp/push delivery to external phones requires an external provider (not configured).
- **Reliability & Security Gaps:** API rate limiting, E2EE chat, live selfie liveness, and payment gateway integration.
- **Unbuilt Scope:** Mobile apps (React Native + Expo) and explainer video.

---

## 6. Ordered Development Roadmap
1. **Migration & Live Supabase Verification:** Review the new schema bootstrap and migrations `011`–`012` against the deployed schema, configure required server-only credentials, then test Auth, booking, fare administration, PIN lockout, sharing, and RLS in a non-production project.
2. **Production Hardening:** Add API rate limiting, reliable notification/outbox delivery, configure managed OSRM & Nominatim, and gate/remove `app/supabase-test/page.tsx`.
3. **Mobile Platform (React Native + Expo):** Build Passenger and Driver mobile apps reusing existing Bearer-token APIs.
4. **External Notifications, Payments & E2EE Chat:** Integrate push/SMS notifications for SOS/trusted contacts, payment gateway processing, and MLS-based E2EE chat.
5. **System Testing, Deployment & Presentation:** Execute full system/UAT/OWASP ASVS testing, production deployment, monitoring setup, and produce the explainer video.

## 7. Follow-up Implementation — 27 December 2026

- Added passenger-only live position lookup for the assigned driver during accepted and ongoing rides. The database function returns coordinates only when the ride belongs to the authenticated passenger and the driver's last location is no more than two minutes old.
- The passenger map polls this endpoint every 10 seconds during an active assigned ride and shows a distinct driver marker with its update time. Location responses are private and not cached.
- The driver dashboard now watches browser GPS while online or assigned to an accepted/ongoing ride. It sends ride ID, coordinates, accuracy and GPS capture time every 10 seconds during active rides, with retry behavior, permission/error status, and a 15-second ride-status refresh fallback. Completed or unassigned rides stop ride-scoped updates.
- Active ride GPS samples are validated by `/api/safety/monitor`: the authenticated user must be the persisted assigned driver, ride status must be accepted or ongoing, coordinate/accuracy/capture time bounds are enforced, and no driver ID is accepted from the client. Points go into the existing `public.ride_location_points` table; nearby-driver locations remain a separate flow.
- Passenger lookup uses `/api/rides/driver/location` and `public.get_active_ride_driver_location(uuid)`. The RPC filters by `rides.passenger_id = auth.uid()`, active status, driver-recorded point and a two-minute freshness window. It returns nothing for stale points and cannot expose another passenger's ride.
- The passenger map keeps the driver marker and moves it smoothly as fixes arrive. It uses persisted ride route geometry and the active ride pickup/destination when available.
- The admin portal now has responsive navigation and shared heading/metric treatments. Admin tables have responsive filters, search and pagination; the landing page uses Next links. Global focus, reduced-motion, form, card and button styles were aligned across portals. Driver controls communicate GPS state accessibly and cannot toggle offline during an assigned active ride.
- `supabase/migrations/013_active_ride_driver_location.sql` defines only the scoped RPC over existing `ride_location_points`; it does not create or alter a location table. The project owner reports migration 013 has already been executed in Supabase. It was not executed from this workspace.
- Verification on this branch: `npm.cmd test` — **55 passed**; `npx.cmd --no-install next typegen` — **passed**; `npx.cmd --no-install tsc --noEmit` — **passed**; `npm.cmd run lint` — **passed**; `npm.cmd run build` — **passed**. Live Supabase behavior and real-device browser GPS remain unverified.

## 8. Follow-up Implementation — Non-Member-2 Workflows, Monitoring & Admin Polish

- **Unusual-Stop & Route Deviation Monitoring (`lib/safety.ts`, `app/api/admin/overview/route.ts`, `app/api/admin/safety/route.ts`):**
  - Updated `evaluateJourneySafety` to inspect the newest contiguous stationary streak within `UNUSUAL_STOP_RADIUS_KM` (`0.08 km`) rather than failing when earlier points in the 45-sample window moved.
  - Fixed live-schema mismatches on `safety_alerts` in `GET /api/admin/overview` (`.is("acknowledged_at", null)`) and the alerts queries/updates in `GET/PATCH /api/admin/safety` (`acknowledged_at`, `acknowledged_by`, omitting nonexistent `acknowledged`/`latitude`/`longitude`), without modifying SOS incident workflows.
  - Added live **Journey Monitoring** corridor/stop feedback inside the driver's ongoing ride view (`app/driver/page.tsx`) and alert timestamps on `app/passenger/page.tsx`.
- **Gender-Based Matching & Eligibility (`app/api/driver/rides/route.ts`, `app/driver/page.tsx`, `app/passenger/page.tsx`):**
  - Filtered driver `pendingRides` in `GET /api/driver/rides` using both `isDriverGenderMatchForRide` and `isVehicleEligibleForRide` (matching the driver's approved `vehicle_type`), so approved Standard drivers do not see Premium/SUV requests.
  - Displayed `driver_gender_preference` badges on driver pending ride cards, validated vehicle/gender setup inputs, and required passenger gender selection before booking so female passengers are not silently defaulted.
- **Admin Oversight, Passenger/Driver History & Mobile Prep:**
  - Included `driver_gender_preference`, `payment_method`, and `cancellation_reason` in `/api/admin/rides` and `/admin/rides`.
  - Added `<PageHeading>`, alert status filters (`All`, `Open`, `Acknowledged`), and `<PaginationControls>` on `/admin/safety` alerts, plus search/pagination on `/admin/audit`, `/passenger/rides`, and `/driver` ride history.
  - Included `registration_number` in `GET /api/driver/verification` and `/driver/verification`, and documented Bearer-token Mobile API readiness in `README.md`.
- **Checks after final edit:** `npm.cmd test` — **57 passed, 0 failed** (mocked Supabase); `npx.cmd --no-install next typegen` — **passed**; `npx.cmd --no-install tsc --noEmit` — **passed**; `npm.cmd run lint` — **passed**; `npm.cmd run build` — **passed (58/58 routes)**.

## 9. Passenger & Driver Workflow Completion — 27 December 2026

- **Driver verification now has an explicit draft and submission step.** Document uploads create a private draft; all six required document types are counted distinctly. A driver must open and confirm **Submit Application for Review** before the application transitions to pending. The server RPC rechecks persisted active driver role, draft ownership and all six document types. Repeated or incomplete submissions are rejected. The existing `notifications` table is used to notify active admins when configured.
- **Migration 014** (`supabase/migrations/014_driver_verification_draft_submission.sql`) adds `draft` to the existing application state flow and updates its guards/policies. Existing pending, approved and rejected records are preserved. This migration was created locally and **has not been executed**.
- Driver and admin verification pages now preview images and PDFs in an in-app dialog using short-lived private signed URLs. A distinct user action requests an attachment/download URL. No permanent public URL or storage path is returned.
- Passenger ride history presents the persisted base fare, persisted distance fare and final/estimated stored fare without recalculating from current pricing. Payment method selection is described as recorded preference; card and wallet processing are explicitly unavailable.
- Passenger navigation no longer links a passenger-role account directly to the driver-only dashboard. The driver dashboard checks `/api/auth/me` before driver-only APIs and explains the persisted `public.users.role` when the signed-in account is not a driver. The server authorization checks remain unchanged.
- **Checks after this update:** `npm.cmd test` — **60 passed, 0 failed** (mocked Supabase); `npx.cmd --no-install next typegen`, `npx.cmd --no-install tsc --noEmit`, `npm.cmd run lint`, `npm.cmd run build` (**59/59 pages**) and `git diff --check` — **passed**. Live Supabase workflow, notification delivery, and browser document/GPS preview behavior remain unverified.

## 2026-12-27 UI/UX Identity and Portal Pass

- Applied the TrustGO forest, mint, pale grey-green, charcoal, white, and muted-blue palette across the existing public, passenger, driver, admin, authentication, verification, ride-history, and shared-journey screens. Added shared focus, card, button, map-frame, and navigation tokens in `app/globals.css` without changing API contracts or database structures.
- Reworked passenger navigation into a persistent desktop sidebar and safe-area-aware six-action mobile bottom bar. Its links target the existing booking, ride history, safety toolkit, trusted-contact controls, and gender/profile preference sections; logout remains available on mobile. Enlarged the existing live Leaflet map responsively without replacing its real GPS, pickup, destination, route, driver, or tracking data.
- Added a responsive in-page driver workspace navigation that targets existing overview, ride requests, active ride, vehicle/profile, and ride history sections. Existing availability checks, gender matching, six-document verification, acceptance, PIN, ride lifecycle, GPS, and earnings data remain connected to their existing handlers and APIs.
- Updated shared admin navigation and all admin data views to the same design tokens. No SOS backend/API, emergency schema, or database migration was changed as part of this design pass.
- Added admin ride lifecycle and driver application status bars computed only from the existing live overview counts; empty states remain explicit and no time-series or sample values were introduced.
- **Checks after this pass:** `npm.cmd test` — **60 passed, 0 failed**; `npx.cmd --no-install tsc --noEmit` — **passed**; `npm.cmd run lint` — **passed**; `npx.cmd --no-install next build` — **passed (59/59 pages)**; `git diff --check` — **passed**. Live Supabase and browser-device verification were not performed.

## 2026-12-28 Reference-led Layout Pass

- Reworked the passenger workspace composition: a scrollable sticky booking panel sits beside a wider live map on desktop, while the map moves ahead of booking controls on narrow screens. Added a top account/notification bar, icon-led passenger navigation, blue-accent ride category selection, and retained the existing live booking, safety, notification, trusted contact, and journey controls.
- Rebuilt the driver shell around a forest-green workspace sidebar and icon-led navigation. Added an active-ride Leaflet map using the assigned ride's stored pickup, destination and route coordinates plus the driver's current GPS position. Existing PIN, SOS, monitoring and lifecycle controls remain in the active ride panel.
- Reworked admin navigation into a dark forest operations sidebar with icons and a stronger live overview header. The charts and metrics continue to use the existing admin overview response.
- Added shared inline SVG portal icons; no dependency or schema changes were made.
- The production server returned HTTP 200 for `/`, `/login`, `/signup`, `/passenger`, `/driver`, `/driver/verification`, and `/admin` in local route smoke checks. Headless browser/screenshot tooling is not installed in this workspace, so pixel-level desktop/mobile screenshot review could not be performed.
- **Checks after this pass:** recorded after final validation below.
- **Final validation:** `npm.cmd test` — 60 passed, 0 failed; `npm.cmd run lint` — passed; `npx.cmd --no-install tsc --noEmit` — passed; `npx.cmd --no-install next build` — passed (59/59 pages); production route smoke check — all seven sampled pages returned HTTP 200; `git diff --check` — passed.

## 2026-12-28 Passenger and Driver Expo Applications

- Added independent Expo SDK 58 app projects at `apps/passenger-mobile` and `apps/driver-mobile`, using the existing Supabase Auth project, secure session storage, role-protected Bearer API routes and existing database workflows.
- Passenger workflows cover sign-in/signup/password reset, server-backed fare estimate and booking, map location selection, ride tracking/status, driver information, Ride PIN, history, trusted contacts, journey sharing, inbox notifications and recorded SOS.
- Driver workflows cover sign-in/signup/password reset, gender/vehicle setup, private verification document upload and application submission, eligibility-gated availability, foreground location updates, request accept/dismiss, passenger details, PIN validation, ride completion/cancellation, history, earnings and inbox notifications.
- Added `POST /api/rides/estimate` and shared `lib/route-metrics.ts`, so estimate and booking both use the same OSRM response parsing and coordinate validation. Added migration 015 to reject concurrent duplicate active passenger bookings; it stops for manual review if existing duplicate rows are present.
- Added mobile contributor and backend configuration instructions in `docs/MOBILE_APPS.md`. Mobile builds require Supabase environment values, the Android Maps API key, Supabase redirect allowlists, and migrations 013, 014 and 015 as documented. Migration 014 is not recorded as applied in the configured Supabase project, and this workspace did not connect to real devices or an emulator.
- **Verification status:** root backend tests pass (62), root lint/typecheck/production build pass, both mobile apps pass Expo dependency checks and TypeScript checks, and both apps export Android and iOS JavaScript bundles. Expo config still needs real Supabase values and an Android Maps key for device builds. Live Supabase integration, real push delivery, background location, and device/emulator behavior are not claimed.
