# TrustGO — Project Progress Tracker

**Date:** 25 December 2026  
**Reference:** `TrustGO_Project_Proposal.docx`  
**Repository State:** Commit `3a5b8ba` + current working tree (`app/admin/drivers/page.tsx`, `app/api/driver/rides/route.ts`, `app/api/driver/rides/accept/route.ts`, `tests/backend.test.mjs`)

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

6. **Test Suite Repair**
   - Fixed 6 pre-existing `next/server` `connection()` test failures in `tests/backend.test.mjs` via `loadAuthApi` mock, restoring a 100% passing unit test suite.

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
| `app/api/driver/rides/accept/route.ts` | Blocked unapproved drivers from accepting rides at the API layer. |
| `.env.example` & `README.md` | Documented server-only `SUPABASE_SERVICE_ROLE_KEY` and migration `008` bucket requirement. |
| `tests/backend.test.mjs` | Fixed `connection()` mock for `lib/api/auth.ts` tests and added tests for document uploads, storage error mapping, admin gender verification, and unapproved driver blocking. |

---

## 3. Automated Check Results

| Check | Command | Result | Notes |
|---|---|---|---|
| Unit / API Tests | `npm test` (`node --test`) | **39 passed, 0 failed** | Uses mocked Supabase clients; does not test live DB/RLS/Storage. |
| TypeScript | `npx --no-install tsc --noEmit` | **Passed (0 errors)** | Clean across all app and lib files. |
| Linter | `npm run lint` | **Passed (0 errors, 1 warning)** | Pre-existing unused `unstable_rethrow` import in `app/admin/page.tsx`. |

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
| **FR6** | SOS, trusted contacts, and journey sharing | **Not implemented** | Proposed in proposal; no schema, APIs, or UI exist yet. |
| **NFR1** | Security: least-privilege access to personal and ride data | **Partially completed** | Server RBAC, RLS, private bucket, and safe error responses implemented; API rate limiting, general admin audit log, and E2EE chat are not implemented. |
| **NFR2** | Reliability: one active ride per driver; no double acceptance | **Requires live Supabase verification** | Unique index (`idx_rides_one_active_per_driver`) and advisory lock in `005` + API checks implemented; needs live DB verification. |
| **NFR3** | Usability: responsive layouts and accessible controls | **Partially completed** | Responsive Tailwind layouts implemented; formal accessibility/contrast/keyboard audit not yet performed. |
| **NFR4** | Maintainability: versioned migrations and automated tests | **Partially completed** | 36 unit tests and migrations `000`–`008` exist; a baseline schema migration (`users`, `vehicles`, `rides` creation) is missing, and integration/E2E tests are pending. |
| **NFR5** | Availability and performance targets | **Not implemented** | Targets not defined or load-tested; public OSRM/Nominatim endpoints are unsuited for production scale. |

### Other Proposal Deliverables & Controls
- **Enterprise Dashboard (`3.1`):** Admin overview, user status management, ride monitoring, driver review, and gender verification are **Partially completed** (needs live Supabase verification); **General Admin Audit Log** is **Not implemented**.
- **Mobile Layer (`3.4`):** React Native + Expo Passenger and Driver apps are **Not implemented** (backend Bearer-token auth is ready).
- **Safety & Messaging (`5`, `8`):** Ride start PIN, live photo/selfie liveness, route-deviation/stop detection, push notifications, payment gateway processing, and E2EE private chat are **Not implemented**.
- **Explainer Video (`11`):** 90–120s Adobe After Effects presentation deliverable is **Not implemented**.

---

## 5. Missing Features & Dependencies
- **Environment & Live DB Dependencies:** `SUPABASE_SERVICE_ROLE_KEY` must be set in `.env.local`; migrations `000`–`008` must be verified/applied on live Supabase; a **baseline schema migration** is needed to rebuild `users`, `vehicles`, and `rides` from scratch.
- **Reliability & Security Gaps:** API rate limiting, configurable/hosted OSRM & Nominatim instances, general admin audit log table, and decoupling vehicle saves from gender updates in `app/driver/page.tsx`.
- **Unbuilt Scope:** Mobile apps (React Native + Expo), SOS/trusted contacts/journey sharing, ride PIN, anomaly monitoring, push notifications, payment gateway, E2EE chat, and explainer video.

---

## 6. Ordered Development Roadmap
1. **Live Supabase & Environment Verification:** Configure `SUPABASE_SERVICE_ROLE_KEY` in `.env.local`, verify migrations `000`–`008` and private bucket `trustgo-driver-verification` on live Supabase, and run end-to-end manual/integration tests for Auth, booking, driver verification, and ride lifecycle.
2. **Baseline Schema & Web Hardening:** Add a baseline schema migration (`users`, `vehicles`, `rides`), decouple vehicle setup from gender updates in `app/driver/page.tsx`, make OSRM URL configurable, and remove/gate `app/supabase-test/page.tsx`.
3. **Security & Enterprise Completion:** Add API rate limiting, implement the admin audit log, complete gender-matching preferences, and run accessibility/responsive QA.
4. **Mobile Platform (React Native + Expo):** Build Passenger and Driver mobile apps reusing existing Bearer-token APIs.
5. **Safety System & Notifications:** Implement ride start PIN, trusted contacts, SOS workflow, journey sharing, route/stop monitoring, and push notifications.
6. **System Testing, Deployment & Presentation:** Execute full system/UAT/OWASP ASVS testing, production deployment, monitoring setup, and produce the explainer video.
