# TrustGO — Project Progress Tracker

**Date:** 25 December 2026  
**Reference:** `TrustGO_Project_Proposal.docx`  
**Repository State:** Commit `3a5b8ba` + Passenger/Driver/Verification UX fixes, `GET /api/auth/me`, Journey Safety (`010_journey_safety_and_audit.sql`), Admin Safety & Audit logs, Next.js production build fix (`/share/[token]`), and 47 automated tests.

> **Verification Note:** All automated checks below run against mocked Supabase clients in `tests/backend.test.mjs`. Live end-to-end behavior against a deployed Supabase project has **not** been executed or verified in this environment.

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
| `tests/backend.test.mjs` | Fixed `connection()` mock and expanded suite to 47 passing unit/workflow tests covering auth/me, fare config, safety, matching, storage, and admin audit flows. |

---

## 3. Automated Check Results

| Check | Command | Result | Notes |
|---|---|---|---|
| Production Build | `npm run build` | **Passed (0 errors)** | Compiled and generated all 55 routes cleanly with `cacheComponents: true` (after initial `experimental.agentUpgrade` security nudge stop). |
| Unit / API Tests | `npm test` (`node --test`) | **47 passed, 0 failed** | Uses mocked Supabase clients; covers full mocked workflow end-to-end. |
| TypeScript | `npx --no-install tsc --noEmit` | **Passed (0 errors)** | Clean across all app and lib files. |
| Linter | `npm run lint` | **Passed (0 errors)** | Clean across all project files. |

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
| **NFR4** | Maintainability: versioned migrations and automated tests | **Partially completed** | 47 unit/workflow tests and migrations `000`–`010` exist; a baseline schema migration (`users`, `vehicles`, `rides` creation) is missing, and integration/E2E tests are pending. |
| **NFR5** | Availability and performance targets | **Not implemented** | Targets not defined or load-tested; public OSRM/Nominatim endpoints are unsuited for production scale. |

### Other Proposal Deliverables & Controls
- **Enterprise Dashboard (`3.1`):** Admin overview, user status management, ride monitoring, driver/gender verification, safety/SOS incident management, and admin audit log are implemented (**Requires live Supabase verification**).
- **Mobile Layer (`3.4`):** React Native + Expo Passenger and Driver apps are **Not implemented** (backend Bearer-token auth is ready).
- **Safety & Messaging (`5`, `8`):** Ride start PIN, route-deviation/unusual-stop detection, and in-app notifications are implemented (**Requires live Supabase verification**). Live photo/selfie liveness, push notifications (FCM/APNs), payment gateway processing, and E2EE private chat are **Not implemented**.
- **Explainer Video (`11`):** 90–120s Adobe After Effects presentation deliverable is **Not implemented**.

---

## 5. Missing Features & Dependencies
- **Environment & Live DB Dependencies:** `SUPABASE_SERVICE_ROLE_KEY` must be set in `.env.local`; migrations `000`–`010` must be verified/applied on live Supabase; a **baseline schema migration** is needed to rebuild `users`, `vehicles`, and `rides` from scratch.
- **External Service Dependencies:** Public OSRM (`router.project-osrm.org`) and Nominatim endpoints are suitable for development only; SMS/WhatsApp/push delivery to external phones requires an external provider (not configured).
- **Reliability & Security Gaps:** API rate limiting, E2EE chat, live selfie liveness, and payment gateway integration.
- **Unbuilt Scope:** Mobile apps (React Native + Expo) and explainer video.

---

## 6. Ordered Development Roadmap
1. **Live Supabase & Environment Verification:** Configure `SUPABASE_SERVICE_ROLE_KEY` in `.env.local`, apply/verify migrations `000`–`010` and private bucket `trustgo-driver-verification` on live Supabase, and verify Auth, booking, matching, safety, and admin flows end-to-end.
2. **Baseline Schema & Production Hardening:** Add a baseline schema migration (`users`, `vehicles`, `rides`), configure self-hosted/managed OSRM & Nominatim, add API rate limiting, and gate/remove `app/supabase-test/page.tsx`.
3. **Mobile Platform (React Native + Expo):** Build Passenger and Driver mobile apps reusing existing Bearer-token APIs.
4. **External Notifications, Payments & E2EE Chat:** Integrate push/SMS notifications for SOS/trusted contacts, payment gateway processing, and MLS-based E2EE chat.
5. **System Testing, Deployment & Presentation:** Execute full system/UAT/OWASP ASVS testing, production deployment, monitoring setup, and produce the explainer video.
