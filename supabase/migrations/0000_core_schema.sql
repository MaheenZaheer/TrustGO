-- Bootstrap the core schema on a fresh Supabase project.
-- Existing TrustGO tables and rows are left untouched.

CREATE TABLE IF NOT EXISTS public.users (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL DEFAULT '',
  full_name text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  role text NOT NULL DEFAULT 'passenger'
    CHECK (role IN ('passenger', 'driver', 'admin')),
  gender text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  vehicle_type text NOT NULL,
  make text NOT NULL DEFAULT '',
  model text NOT NULL DEFAULT '',
  color text NOT NULL DEFAULT '',
  registration_number text NOT NULL DEFAULT '',
  is_verified boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.rides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  passenger_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  driver_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  vehicle_id uuid REFERENCES public.vehicles(id) ON DELETE SET NULL,
  pickup_address text NOT NULL,
  pickup_latitude double precision NOT NULL
    CHECK (pickup_latitude BETWEEN -90 AND 90),
  pickup_longitude double precision NOT NULL
    CHECK (pickup_longitude BETWEEN -180 AND 180),
  destination_address text NOT NULL,
  destination_latitude double precision NOT NULL
    CHECK (destination_latitude BETWEEN -90 AND 90),
  destination_longitude double precision NOT NULL
    CHECK (destination_longitude BETWEEN -180 AND 180),
  ride_category text,
  ride_type text,
  distance_km numeric(10, 2) NOT NULL DEFAULT 0
    CHECK (distance_km >= 0),
  estimated_duration_minutes integer,
  base_fare numeric(10, 2) NOT NULL DEFAULT 0 CHECK (base_fare >= 0),
  additional_fare numeric(10, 2) NOT NULL DEFAULT 0
    CHECK (additional_fare >= 0),
  estimated_fare numeric(10, 2) NOT NULL DEFAULT 0
    CHECK (estimated_fare >= 0),
  final_fare numeric(10, 2) NOT NULL DEFAULT 0 CHECK (final_fare >= 0),
  payment_method text NOT NULL DEFAULT 'cash',
  payment_status text NOT NULL DEFAULT 'pending',
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'ongoing', 'completed', 'cancelled')),
  cancellation_reason text,
  requested_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
