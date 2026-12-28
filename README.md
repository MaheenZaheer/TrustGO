# TrustGO — Women-Centred Ride-Hailing Platform

**TrustGO** is a women-centred ride-hailing platform designed to make transportation safer, more reliable and more accessible. It connects passengers with drivers through a shared cloud backend, with particular attention to women's safety, driver verification, secure ride management and real-time journey monitoring.

The project aims to provide three connected platforms:

1. **Cloud Platform:** Centralised authentication, database, APIs, ride management and safety services.
2. **Enterprise Platform:** Web-based administration and management dashboard.
3. **Mobile Platform:** Passenger and driver mobile applications.

All platforms are designed to use the same backend and database rather than maintaining separate systems.

---

## 1. Project Objectives

The main objectives of TrustGO are:

- Provide a reliable ride-booking service.
- Give female passengers the option to select male or female drivers.
- Introduce a dedicated Women Driver ride category.
- Verify drivers before allowing them to receive rides.
- Provide secure ride booking and fare calculation.
- Monitor journeys and support emergency response.
- Allow administrators to manage users, drivers and rides.
- Connect web and mobile platforms through a centralised backend.

## 2. Technology Stack

| Component | Technology |
|---|---|
| Frontend | Next.js, React, TypeScript |
| Styling | Tailwind CSS |
| Backend | Next.js API Routes |
| Database | Supabase PostgreSQL |
| Authentication | Supabase Auth |
| Database security | Row Level Security (RLS) |
| File storage | Supabase Storage |
| Maps | React Leaflet |
| Route calculation | OSRM |
| Runtime | Node.js |
| Package manager | npm |
| Version control | Git and GitHub |
| Planned mobile framework | React Native + Expo |

## 3. System Architecture

TrustGO follows a three-platform architecture.

### A. Cloud Platform

The cloud platform acts as the central backend for the entire system.

Responsibilities:

- User authentication and authorisation.
- Passenger and driver profiles.
- Ride booking and management.
- Driver matching and eligibility.
- Fare calculation.
- Driver location management.
- Database operations.
- Secure document storage.
- Safety-related services.

Supabase provides the central database, authentication and storage services.

### B. Enterprise Platform

The enterprise platform is the web-based management system.

Planned responsibilities:

- Admin dashboard.
- Passenger management.
- Driver management.
- Driver document verification.
- Ride monitoring.
- Account management.
- Platform activity monitoring.
- Administrative audit records.

### C. Mobile Platform

A separate React Native + Expo application is planned for passengers and drivers.

Planned functionality:

- Passenger registration and login.
- Driver registration and login.
- Ride booking.
- Driver availability.
- Live location updates.
- Ride tracking.
- Emergency safety features.
- Notifications and journey updates.

The mobile application will connect to the existing Supabase backend.

---

## 4. User Roles

TrustGO has three main user roles.

| Role | Responsibilities |
|---|---|
| Passenger | Book rides, select ride categories and manage journeys. |
| Driver | Manage availability, receive requests and complete rides. |
| Admin | Manage users, review drivers and monitor platform activity. |

Role-based access is enforced through server-side authentication and authorisation.

## 5. Ride Categories and Pricing

TrustGO provides four ride categories.

| Category | Base Fare | Per KM |
|---|---:|---:|
| Standard | PKR 100 | PKR 35 |
| Women Driver | PKR 100 | PKR 35 |
| Premium | PKR 250 | PKR 60 |
| SUV | PKR 500 | PKR 80 |

### Fare Calculation

All categories use distance-based pricing.

**Fare Formula:**

`Total Fare = Base Fare + (Distance in KM × Rate per KM)`

The system uses OSRM to calculate road-route distance instead of relying on straight-line distance.

Fare calculation is performed on the server to prevent passengers from manipulating the submitted fare or distance.

If route calculation fails or returns invalid information, the booking should be rejected rather than using an unreliable fallback.

## 6. Passenger Features

The passenger platform includes the following functionality:

- Passenger registration and login.
- Authenticated passenger dashboard.
- Pickup and destination selection.
- Map-based location selection.
- Road-route calculation.
- Ride category selection.
- Fare estimation.
- Ride booking.
- Ride history.
- Ride cancellation.
- Ride status updates.

### Planned Passenger Safety Features

- Driver gender preference.
- Live photo verification.
- Ride start PIN.
- SOS emergency button.
- Trusted contacts.
- Live journey sharing.
- Route deviation alerts.
- Unexpected stop detection.

## 7. Driver Features

The driver platform provides the foundation for driver operations.

Existing functionality includes:

- Driver registration and authentication.
- Driver profile management.
- Vehicle information.
- Driver availability.
- Location updates.
- Ride request viewing.
- Ride acceptance and rejection.
- Ride status management.
- Earnings-related functionality.

### Planned Driver Verification

Drivers will be required to submit relevant verification information, including:

- CNIC front and back.
- Driving licence.
- Vehicle registration.
- Vehicle photographs.
- Driver profile photograph.
- Live selfie where required.

Administrators will review applications and approve or reject drivers.

Only approved and otherwise eligible drivers should be allowed to receive ride requests.

Sensitive documents must be stored in private Supabase Storage with restricted access.

## 8. Driver Matching Rules

TrustGO is designed around gender-aware driver matching.

The intended rules are:

- Female passengers can choose male drivers, female drivers or either.
- Male passengers normally receive male drivers.
- Female drivers can accept male passengers only when they explicitly enable this permission.
- This permission must be disabled by default.
- Women Driver rides must be assigned only to eligible female drivers.
- Drivers must have an active account and an eligible vehicle.
- Driver location must be sufficiently recent.
- Premium and SUV rides must enforce their vehicle requirements.

These rules must be enforced on the backend and database, not only in the user interface.

Some matching preferences still require additional database support and verification.

## 9. Ride Management

The ride management system handles the complete journey lifecycle.

Expected journey:

1. Passenger selects pickup and destination.
2. System calculates the road route.
3. Server calculates the estimated fare.
4. Passenger submits a booking request.
5. Eligible drivers receive the request.
6. A driver accepts the ride.
7. The ride starts after required checks.
8. Driver completes the journey.
9. Ride information is saved in the database.

The backend uses ownership checks and ride-status validation to prevent unauthorised updates.

Concurrent ride acceptance must also be protected so that one ride cannot be assigned to multiple drivers.

## 10. Safety and Security

Passenger safety is a central requirement of TrustGO.

The planned safety system includes:

| Feature | Purpose |
|---|---|
| SOS | Send emergency alerts and share location. |
| Trusted Contacts | Share journey information with selected contacts. |
| Ride PIN | Confirm the correct ride before starting. |
| Live Photo Verification | Compare participant photographs during a journey. |
| Route Monitoring | Detect unexpected route deviations. |
| Stop Monitoring | Identify unusually long stops. |
| Driver Verification | Ensure drivers complete the required approval process. |

Security principles:

- Server-side role verification.
- Supabase Row Level Security.
- Secure authentication.
- Private document storage.
- Restricted access to sensitive information.
- Server-side fare calculation.
- Passenger and driver ownership checks.
- No service-role credentials in frontend code.

A normal selfie must not be treated as proof of legal identity or liveness.

## 11. Database

TrustGO uses Supabase PostgreSQL as its central database.

Important existing database entities include:

- `users`
- `vehicles`
- `rides`
- `ride_fare_configs`

The project also includes database functions, triggers, constraints and Row Level Security policies for ride operations and driver eligibility. Migrations `0000` through `012` provide the core schema bootstrap, feature schema, booking/fare hardening, and PIN/share/location safeguards.

Additional database structures may be required for:

- Driver applications.
- Driver document metadata.
- Verification decision history.
- Trusted contacts.
- SOS incidents.
- Ride PINs.
- Safety alerts.
- Journey monitoring.

Ride booking uses a server-only service-role client to call a restricted database function. The service-role key must never be exposed to browser code.

The core bootstrap is `0000_core_schema.sql`; migrations `011` and `012` contain the latest booking/fare and safety hardening. Review the existing Supabase schema and migration history before applying any migration. Do not apply these files to production without an explicit deployment review and backup.

**Important:** Local migration files and the live Supabase schema must be checked before applying database changes.

## 12. Project Structure

The project follows the Next.js App Router structure.

```text
TrustGO/
│
├── app/
│   ├── admin/
│   ├── api/
│   │   ├── rides/
│   │   └── driver/
│   ├── auth/
│   ├── login/
│   ├── signup/
│   ├── passenger/
│   ├── driver/
│   └── ...
│
├── lib/
│   ├── api/
│   ├── auth/
│   ├── supabase/
│   ├── pricing.ts
│   ├── geo.ts
│   └── driver-eligibility.ts
│
├── supabase/
│   └── migrations/
│
├── tests/
│   └── backend.test.mjs
│
├── public/
├── package.json
├── README.md
└── ...
```

The exact structure may evolve as the project develops.

## 13. Installation and Setup

### Prerequisites

Install:

- Node.js
- npm
- Git
- Visual Studio Code
- A Supabase project

### Clone the Repository

```bash
git clone https://github.com/MaheenZaheer/TrustGO.git
```

Move into the project directory:

```bash
cd TrustGO
```

### Install Dependencies

```bash
npm install
```

### Environment Variables

Create a `.env.local` file in the project root (you can copy `.env.example` as a starting point).

The current authentication setup uses these public Supabase configuration variables:

```env
NEXT_PUBLIC_SUPABASE_URL=your_supabase_project_url

NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=your_supabase_publishable_key
```

Private driver verification document uploads, short-lived signed URLs, and the restricted ride-booking database operation require the **server-only** Supabase service-role key:

```env
SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key
```

- Never prefix `SUPABASE_SERVICE_ROLE_KEY` with `NEXT_PUBLIC_`.
- Never commit `.env.local`, passwords, API secrets or service-role keys to GitHub.
- Migration `008_driver_verification_workflow.sql` must be applied in Supabase to create the private `trustgo-driver-verification` bucket, verification tables, and Storage RLS policies.
- Ride booking and private document operations return a configuration error until this server-only key is configured.

### Run the Development Server

```bash
npm run dev
```

Open:

`http://localhost:3000`

## 14. Testing

The project uses automated backend tests and code-quality checks.

Run the test suite:

```bash
npm test
```

Run ESLint:

```bash
npm run lint
```

Run TypeScript checks:

```bash
npx next typegen
npx --no-install tsc --noEmit
```

Build the production application:

```bash
npm run build
```

The build requires the public Supabase URL and publishable key to be set in the environment. Build-time placeholder values may validate compilation/prerendering, but do not verify live Supabase behavior.

All checks should pass before important changes are merged.

## 15. Current Development Status

TrustGO is under active development.

The following is a progress summary based on the latest available development reports, not a claim of live production readiness.

| Component | Status |
|---|---|
| Cloud foundation | Partially implemented |
| Supabase authentication | Implemented |
| Role-based API authorisation | Implemented |
| Passenger web application | Partially implemented |
| Driver web application | Partially implemented |
| Route calculation | Implemented |
| Server-side fare calculation | Implemented |
| Driver eligibility | Partially implemented |
| Ride lifecycle | Partially implemented |
| Admin dashboard | Under development |
| Driver document verification | Under development |
| Mobile application | Passenger and driver apps implemented; device/backend verification pending |
| SOS and emergency system | Incident recording implemented; external emergency delivery not integrated |
| Trusted contacts | Implemented in the shared backend and passenger clients |
| Live photo verification | Planned |
| Complete route monitoring | Planned |
| Cross-platform deployment | Planned |

### Development Roadmap

**Stage 1 — Cloud Foundation**

Centralised backend, Supabase integration and database foundation.

**Stage 2 — Backend Improvements**

Authentication-linked profiles, backend reliability and security fixes.

**Stage 3 — Authentication and Authorisation**

Cookie-based browser authentication, Bearer-token support and role-based access.

**Stage 4 — Booking and Driver Matching**

Road-route calculation, fare integrity, ride requests and driver eligibility.

**Stage 5 — Enterprise Platform**

Admin dashboard, user management, driver document verification and ride monitoring.

**Stage 6 — Mobile Platform**

Independent React Native + Expo applications for passengers and drivers. Setup and verification status are in [docs/MOBILE_APPS.md](docs/MOBILE_APPS.md).

**Stage 7 — Safety System**

SOS, trusted contacts, ride PIN, live photo verification and journey monitoring.

**Stage 8 — Integration and Deployment**

Cross-platform testing, security validation, deployment and documentation.

## 16. Future Scope

Future improvements may include:

- Push notifications.
- Real-time journey tracking.
- Payment gateway integration.
- Advanced driver matching.
- Improved safety analytics.
- Explainable anomaly detection for unusual journeys.
- Dedicated safety monitoring dashboard.
- Performance and scalability improvements.

### Mobile applications

The passenger and driver Expo applications are maintained independently at `apps/passenger-mobile` and `apps/driver-mobile`, and both connect to the existing TrustGO Supabase project and Bearer-enabled API routes. See [docs/MOBILE_APPS.md](docs/MOBILE_APPS.md) for prerequisites, environment setup, commands, backend requirements, build steps and current integration limits.

`POST /api/rides/estimate` returns the server-calculated road distance, duration, route and fare from the configured active fare rates. Booking recalculates and validates these values independently.

### Mobile API Integration

The backend API layer supports the Passenger and Driver Expo clients:

- **Authentication:** Every `/api/auth/me`, `/api/passenger/*`, `/api/driver/*`, `/api/rides/*`, and `/api/safety/*` route accepts `Authorization: Bearer <supabase_access_token>` in addition to web cookie sessions via `lib/api/auth.ts`.
- **Envelope Format:** All endpoints return structured JSON (`{ success: true, data }` or `{ success: false, error: { code, message } }`) with no internal stack traces.
- **Shared Domain Helpers:** Pure TypeScript helpers in `lib/pricing.ts`, `lib/driver-eligibility.ts`, `lib/rides.ts`, `lib/geo.ts`, and `lib/safety.ts` contain no browser DOM dependencies.

## 17. Repository

GitHub: https://github.com/MaheenZaheer/TrustGO

---

**TrustGO — Safer Journeys. Greater Confidence.**
