This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## Supabase database migrations

For an existing database with `public.ride_fare_configs` already populated, apply only migration 004 for the fare correction below. Do not rerun migration 003 as a fare fix: it deactivates categories outside Standard, Women Driver, Premium, and SUV, including existing AC and Comfort rows.

Run the SQL files in **Supabase Dashboard > SQL Editor**, in this order:

1. [`000_ride_status_enum_values.sql`](./supabase/migrations/000_ride_status_enum_values.sql)
2. [`000_ride_type_enum_values.sql`](./supabase/migrations/000_ride_type_enum_values.sql)
3. [`001_passenger_booking_and_driver_locations.sql`](./supabase/migrations/001_passenger_booking_and_driver_locations.sql)
4. [`002_passenger_distance_pricing_and_women_driver_eligibility.sql`](./supabase/migrations/002_passenger_distance_pricing_and_women_driver_eligibility.sql)
5. [`003_backend_pricing_and_driver_rpc.sql`](./supabase/migrations/003_backend_pricing_and_driver_rpc.sql)
6. [`004_reconcile_passenger_fare_config.sql`](./supabase/migrations/004_reconcile_passenger_fare_config.sql)
7. [`005_driver_portal_workflow.sql`](./supabase/migrations/005_driver_portal_workflow.sql)
8. [`006_auth_user_profiles.sql`](./supabase/migrations/006_auth_user_profiles.sql)

Run one file at a time and wait for it to finish before starting the next. Let each `000_..._enum_values.sql` file commit before running migrations that use those labels; PostgreSQL does not allow a newly added enum value to be used in the transaction that added it. These migrations preserve existing rides and users; the pricing migration deactivates legacy fare categories but does not delete their records.

Migration 004 corrects only the active Standard, Women Driver, Premium, and SUV fare values used by the passenger app. It preserves other active fare rows such as AC and Comfort.

Migration 005 requires the existing `users`, `vehicles`, `driver_locations`, and `rides` tables and validates their required columns, key data types, RLS status, ride-status enum values, and active assignments before changing anything. Apply it after migrations 000–004, one file at a time. It does not add or use new ride-status enum labels.

The migration adds `users.gender_verified` as `false` for existing and new accounts. Women Driver eligibility remains unavailable until an administrator has independently verified the driver's gender and marks that field true. The current project has no driver-verification admin screen, so use a trusted Supabase SQL Editor session only after manual review:

```sql
UPDATE public.users
SET gender_verified = true
WHERE id = '<verified-driver-uuid>'
  AND role::text = 'driver'
  AND lower(btrim(COALESCE(gender::text, ''))) = 'female';
```

Likewise, set `vehicles.is_verified = true` only after the vehicle has been reviewed. Drivers cannot self-verify their vehicle or gender. Applying migration 005 creates a unique partial index that prevents a driver from holding multiple accepted/ongoing rides; it stops safely if existing data already violates that rule.

Migration 006 creates a `public.users` profile for each new Auth user, using the Auth user ID and the selected `passenger` or `driver` signup role. It preserves populated profile fields on conflict and does not permit `admin` to be assigned from signup metadata. Apply it once in the Supabase SQL Editor. It does not repair existing Auth users. After verifying the driver's identity and the matching Auth user ID, a trusted SQL Editor session can create the missing profile or change an existing passenger profile to driver while preserving its other fields:

```sql
INSERT INTO public.users (id, email, full_name, phone, role, is_active)
SELECT
  auth_user.id,
  COALESCE(auth_user.email, ''),
  COALESCE(
    NULLIF(btrim(auth_user.raw_user_meta_data ->> 'full_name'), ''),
    split_part(COALESCE(auth_user.email, ''), '@', 1)
  ),
  COALESCE(auth_user.raw_user_meta_data ->> 'phone', ''),
  'driver',
  true
FROM auth.users AS auth_user
WHERE auth_user.id = '<verified-auth-user-uuid>'::uuid
ON CONFLICT (id) DO UPDATE
SET role = 'driver'
WHERE public.users.role::text IN ('passenger', 'driver');
```

This only modifies the profile for the specified Auth user and will not overwrite an admin role. Do not use client-supplied metadata as proof of a user's role.
