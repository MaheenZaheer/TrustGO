-- Fix journey share link creation: allow a passenger UPDATE on rides that
-- changes only share_token. All other passenger rules stay the same.

CREATE OR REPLACE FUNCTION public.enforce_ride_update_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_auth_uid uuid := auth.uid();
  v_user_role text;
  v_user_active boolean;
  v_user_gender text;
BEGIN
  NEW.updated_at := now();

  -- Bypass strict auth-session checks only when executed by DB superuser/migration without auth.uid()
  IF v_auth_uid IS NULL THEN
    RETURN NEW;
  END IF;

  -- Immutable booking fields cannot be altered after creation
  IF NEW.passenger_id IS DISTINCT FROM OLD.passenger_id
     OR NEW.pickup_address IS DISTINCT FROM OLD.pickup_address
     OR NEW.pickup_latitude IS DISTINCT FROM OLD.pickup_latitude
     OR NEW.pickup_longitude IS DISTINCT FROM OLD.pickup_longitude
     OR NEW.destination_address IS DISTINCT FROM OLD.destination_address
     OR NEW.destination_latitude IS DISTINCT FROM OLD.destination_latitude
     OR NEW.destination_longitude IS DISTINCT FROM OLD.destination_longitude
     OR NEW.ride_category IS DISTINCT FROM OLD.ride_category
     OR NEW.ride_type IS DISTINCT FROM OLD.ride_type
     OR NEW.distance_km IS DISTINCT FROM OLD.distance_km
     OR NEW.base_fare IS DISTINCT FROM OLD.base_fare
     OR NEW.additional_fare IS DISTINCT FROM OLD.additional_fare
     OR NEW.estimated_fare IS DISTINCT FROM OLD.estimated_fare
     OR NEW.final_fare IS DISTINCT FROM OLD.final_fare THEN
    RAISE EXCEPTION 'Booking route, category, and fare fields cannot be modified after creation.';
  END IF;

  SELECT u.role, u.is_active, u.gender
  INTO v_user_role, v_user_active, v_user_gender
  FROM public.users u
  WHERE u.id = v_auth_uid;

  -- Passenger action: can only cancel their own pending or accepted ride
  IF v_auth_uid = OLD.passenger_id AND OLD.driver_id IS DISTINCT FROM v_auth_uid THEN
    IF NEW.driver_id IS DISTINCT FROM OLD.driver_id
       OR NEW.vehicle_id IS DISTINCT FROM OLD.vehicle_id
       OR NEW.payment_status IS DISTINCT FROM OLD.payment_status THEN
      RAISE EXCEPTION 'Passengers cannot modify driver assignment or payment status.';
    END IF;

    -- Passenger may set a new share token when nothing else changes
    IF NEW.share_token IS DISTINCT FROM OLD.share_token
       AND NEW.status IS NOT DISTINCT FROM OLD.status
       AND NEW.driver_id IS NOT DISTINCT FROM OLD.driver_id
       AND NEW.vehicle_id IS NOT DISTINCT FROM OLD.vehicle_id
       AND NEW.payment_status IS NOT DISTINCT FROM OLD.payment_status
       AND NEW.accepted_at IS NOT DISTINCT FROM OLD.accepted_at
       AND NEW.started_at IS NOT DISTINCT FROM OLD.started_at
       AND NEW.completed_at IS NOT DISTINCT FROM OLD.completed_at
       AND NEW.cancelled_at IS NOT DISTINCT FROM OLD.cancelled_at THEN
      RETURN NEW;
    END IF;

    IF OLD.status IN ('pending', 'accepted') AND NEW.status = 'cancelled' THEN
      NEW.cancelled_at := COALESCE(NEW.cancelled_at, now());
      RETURN NEW;
    END IF;

    RAISE EXCEPTION 'Passengers can only cancel pending or accepted rides.';
  END IF;

  -- Driver action: must be an active driver
  IF v_user_role IS DISTINCT FROM 'driver' OR v_user_active IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Only active drivers can accept or update ride statuses.';
  END IF;

  -- Accepting a pending ride
  IF OLD.status = 'pending' AND OLD.driver_id IS NULL THEN
    IF NEW.status <> 'accepted' OR NEW.driver_id IS DISTINCT FROM v_auth_uid THEN
      RAISE EXCEPTION 'Pending rides can only be accepted by assigning yourself as driver.';
    END IF;

    IF OLD.ride_type = 'Women Driver' AND LOWER(COALESCE(v_user_gender, '')) <> 'female' THEN
      RAISE EXCEPTION 'Only female drivers can accept Women Driver rides.';
    END IF;

    NEW.accepted_at := COALESCE(NEW.accepted_at, now());
    RETURN NEW;
  END IF;

  -- Updating an already-assigned ride
  IF OLD.driver_id IS DISTINCT FROM v_auth_uid THEN
    RAISE EXCEPTION 'You are not assigned to this ride.';
  END IF;

  IF NEW.driver_id IS DISTINCT FROM OLD.driver_id THEN
    RAISE EXCEPTION 'Assigned driver cannot be reassigned.';
  END IF;

  IF OLD.status = 'accepted' AND NEW.status = 'ongoing' THEN
    NEW.started_at := COALESCE(NEW.started_at, now());
    RETURN NEW;
  ELSIF OLD.status = 'ongoing' AND NEW.status = 'completed' THEN
    NEW.completed_at := COALESCE(NEW.completed_at, now());
    IF NEW.payment_method = 'cash' THEN
      NEW.payment_status := 'paid';
    END IF;
    RETURN NEW;
  ELSIF OLD.status IN ('accepted', 'ongoing') AND NEW.status = 'cancelled' THEN
    NEW.cancelled_at := COALESCE(NEW.cancelled_at, now());
    RETURN NEW;
  ELSIF NEW.status = OLD.status THEN
    RETURN NEW;
  ELSE
    RAISE EXCEPTION 'Invalid ride status transition from % to %.', OLD.status, NEW.status;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_ride_update_rules() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enforce_ride_update_rules() TO authenticated;
