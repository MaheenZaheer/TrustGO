# TrustGO mobile applications

TrustGO has two independent Expo applications. Both use the existing Supabase project and the Next.js API routes in this repository; neither app has its own database.

| App | Directory | URL scheme | Android package / iOS bundle ID |
| --- | --- | --- | --- |
| Passenger | `apps/passenger-mobile` | `trustgo-passenger` | `com.trustgo.passenger` |
| Driver | `apps/driver-mobile` | `trustgo-driver` | `com.trustgo.driver` |

## Requirements

- Node.js 22.13 or newer in the Node 22 line (Expo SDK 58 requirement).
- npm 10 or newer.
- The TrustGO backend environment configured as described in the root README.
- Android Studio and an Android SDK for Android native builds; Xcode on macOS for iOS native builds.
- Android builds need a restricted Google Maps Android API key. iOS uses Apple Maps and does not need this key.

Expo SDK 58 targets React Native 0.88 and React 19.3. The two apps pin their own compatible dependency sets and lockfiles, separate from the root Next.js lockfile.

## Configure the shared backend

In each app directory, copy `.env.example` to `.env` and set:

```dotenv
EXPO_PUBLIC_API_URL=http://localhost:3000
EXPO_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=your_supabase_publishable_key
GOOGLE_MAPS_API_KEY=your_restricted_android_maps_api_key
```

Use `http://10.0.2.2:3000` for the Android emulator, `http://localhost:3000` for an iOS simulator, and the development machine's LAN address for a physical device. Use an HTTPS API origin outside local development. The publishable key is a public client key; never put `SUPABASE_SERVICE_ROLE_KEY` or any other secret in an Expo variable.

Restrict the Android map key to Maps SDK for Android and the package name plus signing certificate. Do not commit the `.env` file or key. Without the Android map key, Android map tiles will not load. iOS map tiles use Apple Maps.

## Passenger app

```powershell
cd apps/passenger-mobile
npm ci
npm run start
```

In another terminal, run the web/backend from the repository root with its configured server environment. For a native Android development build, use `npm run android`; on macOS, use `npm run ios`. `npm run typecheck` checks TypeScript and `npm run doctor` checks Expo dependency/configuration health.

The passenger app supports shared-account signup and login, password reset deep links, passenger role checks, saved passenger gender, location permission and device geocoding, map selection, server fare estimates, booking/cancellation, active ride refresh and Supabase Realtime ride updates, assigned driver information, driver location polling, Ride PIN display, history, trusted contacts, journey links, notifications and recorded SOS incidents.

## Driver app

```powershell
cd apps/driver-mobile
npm ci
npm run start
```

Use `npm run android` for a native Android development build and `npm run ios` on macOS. `npm run typecheck` and `npm run doctor` provide the same checks as the passenger app.

The driver app supports shared-account signup and login, password reset deep links, driver role checks, driver gender and vehicle setup, private image uploads for all six required verification document categories, explicit application submission, approval status, online/offline controls, foreground GPS updates, eligible ride requests, accept/dismiss, passenger details, PIN validation through the backend, ride completion/cancellation, ride history, earnings summary, notifications and recorded SOS incidents. The backend remains responsible for driver approval and ride eligibility.

## Shared backend and known setup requirements

- Authentication uses the existing Supabase Auth project. Mobile sessions are persisted with Expo SecureStore and sent to the existing APIs as `Authorization: Bearer <access_token>`.
- Passenger and driver data use the current Next.js APIs. Fare and route estimation is provided by `POST /api/rides/estimate`; booking still independently recalculates the route and fare on the server.
- Driver document files are sent to `POST /api/driver/verification/documents`. The app never uploads to a public bucket or exposes a service-role key.
- Apply the repository's existing Supabase migrations in order before using the workflows. In particular, the mobile verification draft/submit flow needs migration `014_driver_verification_draft_submission.sql`; active driver map updates need migration `013_active_ride_driver_location.sql`; concurrent duplicate-booking protection needs migration `015_one_active_ride_per_passenger.sql`. Migration 015 stops with a clear error if existing duplicate active bookings need manual review. `PROJECT_PROGRESS.md` records that migration 014 has not yet been executed in the Supabase project. No migration was applied by the mobile app work.
- The app reads the existing in-app `notifications` table. There is no mobile push-token registration or remote push delivery integration in the current backend, so notifications are not promised while the app is closed.
- Location updates run while the driver app is active in the foreground. Background tracking and background execution are not configured.
- SOS creates a database incident and safety alert through the existing endpoint. It does not call emergency services, send SMS, or deliver a message to trusted contacts.
- Fare estimates and ride assignment require network access. Ride status has a polling fallback; passenger active ride status also subscribes to Supabase Realtime. Realtime still depends on the existing Supabase publication/RLS configuration.
- Payment method `cash` is recorded as a preference. Card and wallet processing are not implemented.
- Password recovery uses `trustgo-passenger://reset-password` and `trustgo-driver://reset-password`. Add those redirect URLs to Supabase Auth's allowed redirect URL list.

## Build and release

The `eas.json` profiles define development, preview and production builds. After configuring EAS and native signing credentials, run from the corresponding app directory:

```powershell
npx eas-cli build --platform android --profile development
npx eas-cli build --platform ios --profile development
```

Use `--profile production` for production artifacts. iOS builds require Apple's build/signing environment. Android map setup and signing credentials must be configured in EAS for release builds.

## Verification

From the repository root, run `npm test`, `npm run lint`, `npx --no-install tsc --noEmit`, and `npm run build` for web/backend regression coverage. From each mobile app directory, run `npm run typecheck` and `npm run doctor`. Start both apps against the same configured local backend to exercise the passenger-to-driver flow; do not treat UI-only or mocked checks as live Supabase verification.

This workspace has not been connected to a physical device or emulator as part of the repository implementation. Real map tiles, GPS behavior, Supabase authentication, private uploads, Realtime publication and end-to-end passenger/driver synchronization require device and configured backend verification.
