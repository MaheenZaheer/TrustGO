import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import typescript from "typescript";

const loadDependency = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

function loadTypeScript(relativePath, mocks = {}) {
  const filename = path.resolve(__dirname, "..", relativePath);
  const source = fs.readFileSync(filename, "utf8");
  const output = typescript.transpileModule(source, {
    compilerOptions: {
      module: typescript.ModuleKind.CommonJS,
      target: typescript.ScriptTarget.ES2020,
    },
  }).outputText;
  const loadedModule = { exports: {} };
  const localRequire = (specifier) => {
    if (Object.hasOwn(mocks, specifier)) return mocks[specifier];
    if (specifier === "@/lib/api/rate-limit") {
      return loadTypeScript("lib/api/rate-limit.ts", { "./response": response });
    }
    return loadDependency(specifier);
  };
  new Function("require", "module", "exports", output)(
    localRequire,
    loadedModule,
    loadedModule.exports
  );
  return loadedModule.exports;
}

const pricing = loadTypeScript("lib/pricing.ts");
const response = loadTypeScript("lib/api/response.ts", {
  "next/server": {
    NextResponse: {
      json: (body, options) => ({
        body,
        headers: new Headers(),
        status: options?.status ?? 200,
      }),
    },
  },
});
const validation = loadTypeScript("lib/api/validation.ts", {
  "@/lib/pricing": pricing,
  "@/lib/geo": {
    isValidCoordinate: (lat, lng) =>
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180,
  },
  "./response": response,
});
const transitions = loadTypeScript("lib/api/ride-transitions.ts", {
  "@/lib/pricing": pricing,
});
const driverEligibility = loadTypeScript("lib/driver-eligibility.ts");
const geo = loadTypeScript("lib/geo.ts");
const safety = loadTypeScript("lib/safety.ts", {
  "./geo": geo,
});
const driverVerification = loadTypeScript("lib/driver-verification.ts");
const driverVerificationStorage = loadTypeScript(
  "lib/supabase/driver-verification-storage.ts",
  {
    "server-only": {},
    "@supabase/supabase-js": {
      createClient: () => {
        throw new Error("Unit test must not create a live Supabase client.");
      },
    },
    "@/lib/driver-verification": driverVerification,
  }
);
const livePhotoVerification = loadTypeScript("lib/live-photo-verification.ts");
const authRole = loadTypeScript("lib/auth/role.ts");

function loadAuthApi(supabaseServerMock) {
  return loadTypeScript("lib/api/auth.ts", {
    "@/lib/supabase/server": supabaseServerMock,
    "./response": response,
    "next/server": { connection: async () => {} },
  });
}

const validFareRows = [
  ["Standard", 100, 35],
  ["Premium", 250, 60],
  ["SUV", 500, 80],
].map(([category, baseFare, ratePerKm], index) => ({
  ride_category: category,
  ride_type: category,
  pricing_mode: "dynamic",
  base_fare: baseFare,
  rate_per_km: ratePerKm,
  description: "",
  sort_order: index + 1,
  is_active: true,
}));

test("validates all required distance-based fares and calculates exact totals", () => {
  const categories = pricing.mergeFareConfigRows(validFareRows);
  assert.deepEqual(
    categories.map(({ rideCategory, baseFare, ratePerKm }) => [
      rideCategory,
      baseFare,
      ratePerKm,
    ]),
    validFareRows.map(({ ride_category, base_fare, rate_per_km }) => [
      ride_category,
      base_fare,
      rate_per_km,
    ])
  );

  assert.deepEqual(
    categories.map((category) =>
      pricing.calculateFareBreakdown(category, 10).finalFare
    ),
    [450, 850, 1300]
  );
  assert.deepEqual(
    categories.map((category) =>
      pricing.calculateFareBreakdown(category, 20).finalFare
    ),
    [800, 1450, 2100]
  );
});

test("rejects missing, duplicate, fixed, or invalid active fare rows", () => {
  assert.throws(() => pricing.mergeFareConfigRows(validFareRows.slice(1)));
  assert.throws(() =>
    pricing.mergeFareConfigRows([
      ...validFareRows,
      { ...validFareRows[0], ride_category: "standard" },
    ])
  );
  assert.throws(() =>
    pricing.mergeFareConfigRows(
      validFareRows.map((row) =>
        row.ride_category === "Standard"
          ? { ...row, pricing_mode: "fixed" }
          : row
      )
    )
  );
  assert.throws(() =>
    pricing.mergeFareConfigRows(
      validFareRows.map((row) =>
        row.ride_category === "Standard"
          ? { ...row, base_fare: "-1" }
          : row
      )
    )
  );
});

test("uses persisted active fare values when calculating a fare", () => {
  const updatedRows = validFareRows.map((row) =>
    row.ride_category === "Standard"
      ? { ...row, base_fare: "125", rate_per_km: "40" }
      : row
  );
  const standard = pricing.mergeFareConfigRows(updatedRows)[0];

  assert.equal(standard.baseFare, 125);
  assert.equal(standard.ratePerKm, 40);
  assert.equal(pricing.calculateFareBreakdown(standard, 10).finalFare, 525);
});

test("admin fare updates require the admin API and use the audited RPC", async () => {
  let rpcCall;
  const supabase = {
    schema: (schemaName) => {
      assert.equal(schemaName, "public");
      return supabase;
    },
    rpc: async (functionName, parameters) => {
      rpcCall = { functionName, parameters };
      return {
        data: {
          ride_category: "Standard",
          base_fare: parameters.p_base_fare,
          rate_per_km: parameters.p_rate_per_km,
          updated_at: "2025-01-01T00:00:00.000Z",
        },
        error: null,
      };
    },
  };
  const fareRoute = loadTypeScript("app/api/admin/fare-config/route.ts", {
    "@/lib/api/auth": {
      requireAdmin: async () => ({ supabase }),
    },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/pricing": pricing,
  });

  const validResult = await fareRoute.PATCH(
    new Request("https://trustgo.example/api/admin/fare-config", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        rideCategory: "standard",
        baseFare: 125,
        ratePerKm: 40,
      }),
    })
  );
  assert.equal(validResult.status, 200);
  assert.equal(validResult.headers.get("Cache-Control"), "private, no-store");
  assert.equal(rpcCall.functionName, "admin_update_ride_fare_config");
  assert.deepEqual(rpcCall.parameters, {
    p_ride_category: "Standard",
    p_base_fare: 125,
    p_rate_per_km: 40,
  });

  const invalidResult = await fareRoute.PATCH(
    new Request("https://trustgo.example/api/admin/fare-config", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        rideCategory: "Standard",
        baseFare: 100001,
        ratePerKm: 40,
      }),
    })
  );
  assert.equal(invalidResult.status, 400);
});

test("ride inserts are revoked and the booking RPC is service-role-only", () => {
  const migration = fs.readFileSync(
    path.resolve(
      __dirname,
      "..",
      "supabase/migrations/011_secure_booking_and_fare_admin.sql"
    ),
    "utf8"
  );

  assert.match(
    migration,
    /REVOKE INSERT ON TABLE public\.rides\s+FROM PUBLIC, anon, authenticated, service_role/
  );
  assert.match(migration, /IF auth\.role\(\) IS DISTINCT FROM 'service_role' THEN/);
  assert.match(
    migration,
    /GRANT EXECUTE ON FUNCTION public\.create_ride_booking\([\s\S]*?\) TO service_role/
  );
  assert.doesNotMatch(migration, /GRANT INSERT ON TABLE public\.rides/);
});

test("PIN verification uses password hashes, serialized attempts, and a lockout", () => {
  const migration = fs.readFileSync(
    path.resolve(
      __dirname,
      "..",
      "supabase/migrations/012_pin_share_and_location_hardening.sql"
    ),
    "utf8"
  );

  assert.match(migration, /crypt\(pin_code, gen_salt\('bf', 12\)\)/);
  assert.match(migration, /FOR UPDATE OF rp/);
  assert.match(migration, /attempt_count \+ 1 >= 5/);
  assert.match(migration, /interval '15 minutes'/);
  assert.match(migration, /DROP COLUMN pin_code/);
  assert.match(migration, /REVOKE ALL ON TABLE public\.ride_pins FROM PUBLIC, anon, authenticated/);
});

test("journey sharing expires, can be revoked, and only assigned drivers can add locations", () => {
  const migration = fs.readFileSync(
    path.resolve(
      __dirname,
      "..",
      "supabase/migrations/012_pin_share_and_location_hardening.sql"
    ),
    "utf8"
  );

  assert.match(migration, /interval '24 hours'/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.revoke_ride_share/);
  assert.match(migration, /r\.share_revoked_at IS NULL/);
  assert.match(migration, /r\.share_expires_at > now\(\)/);
  assert.match(migration, /r\.driver_id = auth\.uid\(\)/);
});

test("keeps the supported passenger fares while ignoring other active fare rows", () => {
  const categories = pricing.mergeFareConfigRows([
    ...validFareRows,
    {
      ...validFareRows[0],
      ride_category: "AC",
      ride_type: "AC",
      pricing_mode: "dynamic",
      base_fare: 200,
      rate_per_km: 50,
    },
    {
      ...validFareRows[0],
      ride_category: "Comfort",
      ride_type: "Comfort",
      pricing_mode: "fixed",
      base_fare: 450,
      rate_per_km: 0,
    },
  ]);

  assert.deepEqual(
    categories.map(({ rideCategory }) => rideCategory),
    ["Standard", "Premium", "SUV"]
  );
});

test("validates server request fields and calculated route distance", () => {
  assert.deepEqual(validation.requireCoordinatePair(31.5, 74.3, "pickup"), {
    lat: 31.5,
    lng: 74.3,
  });
  assert.throws(() => validation.requireCoordinatePair(NaN, 74.3, "pickup"));
  assert.throws(() => validation.requireCoordinatePair(91, 74.3, "pickup"));
  assert.throws(() => validation.requireQueryNumber(null, "latitude"));
  assert.throws(() => validation.requireQueryNumber("", "latitude"));
  assert.equal(validation.requireRideCategory("standard"), "Standard");
  assert.throws(() => validation.requireRideCategory("women driver"));
  assert.throws(() => validation.requireRideCategory("unlisted"));
  assert.equal(validation.requirePaymentMethod("CARD"), "card");
  assert.throws(() => validation.requirePaymentMethod("crypto"));
  assert.throws(() => validation.requireAddress(" ", "pickup"));
  assert.throws(() => validation.requireRouteDistance(2, 3));
  assert.equal(validation.requireRouteDistance(3.256, 3), 3.26);
});

test("allows only passenger cancellation and valid driver status transitions", () => {
  assert.equal(transitions.canPassengerCancelRide("pending"), true);
  assert.equal(transitions.canPassengerCancelRide("accepted"), true);
  assert.equal(transitions.canPassengerCancelRide("ongoing"), false);
  assert.equal(transitions.canDriverTransitionRide("accepted", "ongoing"), true);
  assert.equal(transitions.canDriverTransitionRide("accepted", "completed"), false);
  assert.equal(transitions.canDriverTransitionRide("ongoing", "completed"), true);
  assert.equal(transitions.canDriverTransitionRide("pending", "ongoing"), false);
});

test("enforces verified vehicle, gender, and current-location eligibility", () => {
  assert.equal(
    driverEligibility.isVehicleEligibleForRide(
      "Standard",
      "standard",
      true,
      null,
      false
    ),
    true
  );
  assert.equal(
    driverEligibility.isVehicleEligibleForRide(
      "Women Driver",
      "SUV",
      true,
      "female",
      true
    ),
    false
  );
  assert.equal(
    driverEligibility.isVehicleEligibleForRide(
      "Premium",
      "Premium",
      true,
      "female",
      true
    ),
    true
  );
  assert.equal(
    driverEligibility.isVehicleEligibleForRide(
      "Premium",
      "Premium",
      true,
      "male",
      true
    ),
    true
  );
  assert.equal(
    driverEligibility.isVehicleEligibleForRide(
      "Women Driver",
      "SUV",
      true,
      "female",
      false
    ),
    false
  );
  assert.equal(
    driverEligibility.isVehicleEligibleForRide(
      "Premium",
      "Standard",
      true,
      "male",
      false
    ),
    false
  );
  assert.equal(
    driverEligibility.isVehicleEligibleForRide(
      "SUV",
      "SUV",
      false,
      "male",
      false
    ),
    false
  );

  const now = Date.now();
  assert.equal(
    driverEligibility.isDriverLocationEligible({
      is_online: true,
      is_available: true,
      updated_at: new Date(now - 60_000).toISOString(),
    }, now),
    true
  );
  assert.equal(
    driverEligibility.isDriverLocationEligible({
      is_online: true,
      is_available: true,
      updated_at: new Date(now - 16 * 60_000).toISOString(),
    }, now),
    false
  );
  assert.equal(
    driverEligibility.isDriverLocationEligible({
      is_online: false,
      is_available: true,
      updated_at: new Date(now).toISOString(),
    }, now),
    false
  );
  assert.equal(
    driverEligibility.isDriverLocationEligible({
      is_online: true,
      is_available: true,
      updated_at: new Date(now + 2 * 60_000).toISOString(),
    }, now),
    false
  );
});

test("routes only recognized persisted account roles", () => {
  assert.equal(authRole.getRoleDestination("driver"), "/driver");
  assert.equal(authRole.getRoleDestination("passenger"), "/passenger");
  assert.equal(authRole.getRoleDestination("admin"), "/admin");
  assert.equal(authRole.getRoleDestination(null), null);
  assert.equal(authRole.getRoleDestination(undefined), null);
  assert.equal(authRole.getRoleDestination("unknown"), null);
});

test("login resolves roles by authenticated user ID and never falls back to metadata", () => {
  const loginPage = fs.readFileSync(
    path.resolve(__dirname, "..", "app/login/page.tsx"),
    "utf8"
  );

  assert.match(loginPage, /\.from\("users"\)[\s\S]*?\.eq\("id", loginData\.user\.id\)/);
  assert.match(loginPage, /if \(!userRow\)[\s\S]*?profile is missing and needs attention/);
  assert.doesNotMatch(loginPage, /user_metadata/);
});

test("creates Auth-linked profiles without allowing signup metadata to grant admin", () => {
  const migration = fs.readFileSync(
    path.resolve(
      __dirname,
      "..",
      "supabase/migrations/006_auth_user_profiles.sql"
    ),
    "utf8"
  );

  assert.match(migration, /AFTER INSERT ON auth\.users/);
  assert.match(migration, /'id', NEW\.id/);
  assert.match(migration, /NEW\.raw_app_meta_data ->> 'role' IN \('admin', 'driver'\)/);
  assert.doesNotMatch(migration, /raw_user_meta_data ->> 'role'/);
  assert.match(migration, /ON CONFLICT \(id\) DO NOTHING/);
});

test("corrective migration uses trusted roles, actual SOS columns, and isolated user notifications", () => {
  const migration = fs.readFileSync(
    path.resolve(
      __dirname,
      "..",
      "supabase/migrations/021_sos_and_user_notification_reconciliation.sql"
    ),
    "utf8"
  );

  assert.match(migration, /FROM auth\.users AS auth_user[\s\S]*?WHERE NOT EXISTS/);
  assert.match(migration, /raw_app_meta_data/);
  assert.doesNotMatch(migration, /raw_user_meta_data ->> 'role'/);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.user_notifications/);
  assert.match(migration, /USING \(auth\.uid\(\) = user_id\)/);
  assert.match(migration, /reporter_id/);
  assert.match(migration, /NEW\.message/);
  assert.doesNotMatch(migration, /safety_alerts\s*\([\s\S]{0,180}latitude/);
  assert.match(migration, /INSERT INTO public\.safety_alerts \([\s\S]*?title, message, metadata/);
  assert.match(migration, /IF NEW\.ride_id IS NOT NULL THEN/);
  assert.match(migration, /CREATE TRIGGER trg_deliver_sos_incident/);
  assert.match(migration, /'Urgent SOS Emergency'/);
  assert.match(migration, /FROM public\.users AS admin[\s\S]*?admin\.role::text = 'admin' AND admin\.is_active = true/);
  assert.match(migration, /'incident_id', NEW\.id/);
  assert.match(migration, /ON CONFLICT DO NOTHING/);
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS idx_user_notifications_sos_dedupe/);
  assert.match(migration, /CREATE TRIGGER trg_notify_eligible_drivers_of_ride/);
  assert.match(migration, /'ride_request'/);
  assert.match(migration, /driver_matches_ride_gender/);
  assert.match(migration, /location\.updated_at >= now\(\) - interval '15 minutes'/);
  assert.match(migration, /haversine_distance_km\([\s\S]*?\) <= 5/);
  assert.match(migration, /CREATE POLICY "user_notifications_select_own"[\s\S]*?USING \(auth\.uid\(\) = user_id\)/);
  assert.doesNotMatch(migration, /INSERT INTO public\.notifications/);
  assert.match(migration, /ALTER PUBLICATION supabase_realtime ADD TABLE public\.user_notifications/);
});

test("notification API reads only the authenticated user's isolated inbox", async () => {
  const userId = "22222222-2222-4222-8222-222222222222";
  const filters = [];
  const supabase = {
    schema: () => supabase,
    from: (table) => {
      assert.equal(table, "user_notifications");
      const query = {
        select: () => query,
        eq: (column, value) => {
          filters.push([column, value]);
          return query;
        },
        order: () => query,
        limit: () => query,
        then: (resolve, reject) =>
          Promise.resolve({
            data: [{ id: "note-1", user_id: userId, type: "sos_admin_emergency" }],
            error: null,
          }).then(resolve, reject),
      };
      return query;
    },
  };
  const route = loadTypeScript("app/api/notifications/route.ts", {
    "@/lib/api/auth": {
      requireAuthenticatedUser: async () => ({ supabase, user: { id: userId } }),
    },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/supabase/server": {
      createServiceRoleClient: () => {
        throw new Error("not configured");
      },
    },
  });

  const result = await route.GET(new Request("https://trustgo.example/api/notifications"));
  assert.equal(result.status, 200);
  assert.deepEqual(filters, [["user_id", userId]]);
  assert.equal(result.body.data.notifications[0].user_id, userId);
});

test("driver dashboard refresh reloads the authorized profile without caching", () => {
  const driverPage = fs.readFileSync(
    path.resolve(__dirname, "..", "app/driver/page.tsx"),
    "utf8"
  );

  assert.match(driverPage, /supabase\.auth\.getUser\(\)/);
  assert.match(
    driverPage,
    /fetch\("\/api\/driver\/profile",\s*\{\s*cache:\s*"no-store"/
  );
});

test("driver API authorizes the authenticated driver's persisted profile only", async () => {
  let selectedUserId;
  let selectedColumns;
  const supabase = {
    auth: {
      getUser: async () => ({
        data: { user: { id: "authenticated-user-id" } },
        error: null,
      }),
    },
    schema: (schemaName) => {
      assert.equal(schemaName, "public");
      return supabase;
    },
    from: (table) => {
      assert.equal(table, "users");
      return {
        select: (columns) => {
          selectedColumns = columns;
          return {
            eq: (column, userId) => {
              assert.equal(column, "id");
              selectedUserId = userId;
              return {
                maybeSingle: async () => ({
                  data: { id: userId, role: "driver", is_active: true },
                  error: null,
                }),
              };
            },
          };
        },
      };
    },
  };
  const testDriverApi = loadAuthApi({
    createClient: async () => supabase,
    createBearerClient: () => supabase,
  });

  const result = await testDriverApi.requireDriver();
  assert.equal(selectedUserId, "authenticated-user-id");
  assert.equal(selectedColumns, "id, role, is_active");
  assert.equal(result.user.id, "authenticated-user-id");
  assert.equal(result.supabase, supabase);
});

test("driver profile remains available when optional dashboard lookups fail", async () => {
  const profile = {
    id: "authenticated-user-id",
    full_name: "Test Driver",
    email: "driver@example.test",
    phone: "5550100",
    role: "driver",
    gender: null,
    gender_verified: false,
    is_active: true,
  };
  const query = (result) => {
    const builder = {
      eq: () => builder,
      order: () => builder,
      limit: () => builder,
      maybeSingle: async () => result,
    };
    return builder;
  };
  const supabase = {
    from: (table) => ({
      select: () => {
        if (table === "users") {
          return query({ data: profile, error: null });
        }
        return query({
          data: null,
          error: { code: "42501", message: `${table} lookup denied` },
        });
      },
    }),
    schema: (schemaName) => {
      assert.equal(schemaName, "public");
      return supabase;
    },
  };
  const route = loadTypeScript("app/api/driver/profile/route.ts", {
    "@/lib/api/driver": {
      requireDriver: async () => ({
        supabase,
        user: { id: "authenticated-user-id" },
      }),
    },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/supabase/server": {
      createServiceRoleClient: () => {
        throw new Error("not configured");
      },
    },
  });

  const result = await route.GET();
  assert.equal(result.status, 200);
  assert.equal(result.body.data.profile.id, "authenticated-user-id");
  assert.equal(result.body.data.profile.role, "driver");
  assert.equal(result.body.data.vehicle, null);
  assert.equal(result.body.data.location, null);
  assert.deepEqual(result.body.data.issues, [
    "Your vehicle details could not be loaded.",
    "Your driver location could not be loaded.",
  ]);
});

test("driver API rejects passenger roles and explains missing profiles", async () => {
  async function getDriverApiForProfile(profile) {
    const supabase = {
      auth: {
        getUser: async () => ({
          data: { user: { id: "authenticated-user-id" } },
          error: null,
        }),
      },
      schema: () => supabase,
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: profile, error: null }),
          }),
        }),
      }),
    };
    const api = loadAuthApi({
      createClient: async () => supabase,
      createBearerClient: () => supabase,
    });

    return api.requireDriver();
  }

  await assert.rejects(getDriverApiForProfile({
    id: "authenticated-user-id",
    role: "passenger",
    is_active: true,
  }), (error) => error.code === "DRIVER_REQUIRED");
  await assert.rejects(getDriverApiForProfile(null), (error) =>
    /profile is missing and needs attention/.test(error.message)
  );
});

test("supports a valid cookie session and validates a Bearer access token", async () => {
  const profileQuery = (profile) => {
    const builder = {
      select: () => builder,
      eq: (column, userId) => {
        assert.equal(column, "id");
        assert.equal(userId, "verified-auth-user");
        return builder;
      },
      maybeSingle: async () => ({ data: profile, error: null }),
    };
    return builder;
  };
  const makeSupabase = (role) => ({
    auth: {
      getUser: async (...args) => ({
        data: {
          user: {
            id: "verified-auth-user",
            user_metadata: { role: "admin" },
          },
        },
        error: null,
        args,
      }),
    },
    schema: () => supabase,
    from: (table) => {
      assert.equal(table, "users");
      return profileQuery({
        id: "verified-auth-user",
        role,
        is_active: true,
      });
    },
  });
  let supabase;
  const cookieSupabase = makeSupabase("passenger");
  supabase = cookieSupabase;
  const cookieApi = loadAuthApi({
    createClient: async () => cookieSupabase,
    createBearerClient: () => {
      throw new Error("Cookie auth must not create a Bearer client.");
    },
  });

  const cookieContext = await cookieApi.requirePassenger(
    new Request("https://trustgo.example/api/rides")
  );
  assert.equal(cookieContext.user.id, "verified-auth-user");
  assert.equal(cookieContext.profile.role, "passenger");

  let validatedToken;
  const bearerSupabase = makeSupabase("driver");
  supabase = bearerSupabase;
  const bearerApi = loadAuthApi({
    createClient: async () => {
      throw new Error("Bearer auth must not fall back to cookies.");
    },
    createBearerClient: (token) => {
      validatedToken = token;
      return bearerSupabase;
    },
  });

  const bearerContext = await bearerApi.requireDriver(
    new Request("https://trustgo.example/api/driver/rides", {
      headers: {
        authorization: "Bearer trusted-access-token",
        "x-user-id": "attacker-user",
        "x-user-role": "admin",
      },
    })
  );
  assert.equal(validatedToken, "trusted-access-token");
  assert.equal(bearerContext.user.id, "verified-auth-user");
  assert.equal(bearerContext.profile.role, "driver");
  await assert.rejects(
    bearerApi.requireAdmin(
      new Request("https://trustgo.example/api/driver/rides", {
        headers: {
          authorization: "Bearer trusted-access-token",
          "x-user-role": "admin",
        },
      })
    ),
    (error) => error.code === "ADMIN_REQUIRED" && error.status === 403
  );
});

test("rejects missing, invalid, expired, and malformed authentication", async () => {
  const loadApi = ({ authResult, createBearerClient } = {}) => {
    const supabase = {
      auth: {
        getUser: async () => authResult ?? { data: { user: null }, error: null },
      },
    };
    return loadAuthApi({
      createClient: async () => supabase,
      createBearerClient: createBearerClient ?? (() => supabase),
    });
  };

  const missingApi = loadApi();
  await assert.rejects(
    missingApi.requireAuthenticatedUser(
      new Request("https://trustgo.example/api/rides")
    ),
    (error) => error.code === "AUTH_REQUIRED" && error.status === 401
  );

  for (const tokenError of [
    { code: "invalid_token", message: "Invalid JWT" },
    { code: "token_expired", message: "JWT expired" },
  ]) {
    const tokenApi = loadApi({
      authResult: { data: { user: null }, error: tokenError },
    });
    await assert.rejects(
      tokenApi.requireAuthenticatedUser(
        new Request("https://trustgo.example/api/rides", {
          headers: { authorization: "Bearer rejected-token" },
        })
      ),
      (error) => error.code === "AUTH_REQUIRED" && error.status === 401
    );
  }

  let createdBearerClient = false;
  const malformedApi = loadApi({
    createBearerClient: () => {
      createdBearerClient = true;
      throw new Error("Malformed token must be rejected before client creation.");
    },
  });
  for (const authorization of ["Basic token", "Bearer", "Bearer token with-spaces"]) {
    await assert.rejects(
      malformedApi.requireAuthenticatedUser(
        new Request("https://trustgo.example/api/rides", {
          headers: { authorization },
        })
      ),
      (error) => error.code === "AUTH_REQUIRED" && error.status === 401
    );
  }
  assert.equal(createdBearerClient, false);
});

test("authorizes from the persisted active profile and rejects client role claims", async () => {
  function apiForProfile(profile) {
    const supabase = {
      auth: {
        getUser: async () => ({
          data: {
            user: {
              id: "verified-auth-user",
              user_metadata: { role: "admin" },
            },
          },
          error: null,
        }),
      },
      schema: () => supabase,
      from: () => {
        const builder = {
          select: () => builder,
          eq: (column, userId) => {
            assert.equal(column, "id");
            assert.equal(userId, "verified-auth-user");
            return builder;
          },
          maybeSingle: async () => ({ data: profile, error: null }),
        };
        return builder;
      },
    };
    return loadAuthApi({
      createClient: async () => supabase,
      createBearerClient: () => supabase,
    });
  }

  const passengerApi = apiForProfile({
    id: "verified-auth-user",
    role: "passenger",
    is_active: true,
  });
  await assert.rejects(
    passengerApi.requireAdmin(),
    (error) => error.code === "ADMIN_REQUIRED" && error.status === 403
  );
  await assert.rejects(
    passengerApi.requireDriver(),
    (error) => error.code === "DRIVER_REQUIRED" && error.status === 403
  );

  const inactiveApi = apiForProfile({
    id: "verified-auth-user",
    role: "admin",
    is_active: false,
  });
  await assert.rejects(
    inactiveApi.requireAdmin(),
    (error) => error.code === "ACCOUNT_INACTIVE" && error.status === 403
  );

  const adminApi = apiForProfile({
    id: "verified-auth-user",
    role: "admin",
    is_active: true,
  });
  const adminContext = await adminApi.requireAdmin();
  assert.equal(adminContext.profile.role, "admin");
});

test("keeps admin pages behind persisted admin authorization and scopes ride reads", () => {
  const adminLayout = fs.readFileSync(
    path.resolve(__dirname, "..", "app/admin/layout.tsx"),
    "utf8"
  );
  const passengerRides = fs.readFileSync(
    path.resolve(__dirname, "..", "app/api/rides/route.ts"),
    "utf8"
  );
  const driverRides = fs.readFileSync(
    path.resolve(__dirname, "..", "app/api/driver/rides/route.ts"),
    "utf8"
  );

  assert.match(adminLayout, /await requireAdmin\(\)/);
  assert.match(passengerRides, /\.eq\("passenger_id", user\.id\)/);
  assert.match(driverRides, /\.eq\("driver_id", user\.id\)/);
});

test("every admin API requires the persisted admin authorization helper", async () => {
  const adminRoutes = [
    ["app/api/admin/overview/route.ts", "GET"],
    ["app/api/admin/users/route.ts", "GET"],
    ["app/api/admin/users/status/route.ts", "PATCH"],
    ["app/api/admin/drivers/route.ts", "GET"],
    ["app/api/admin/drivers/decision/route.ts", "PATCH"],
    ["app/api/admin/drivers/document-url/route.ts", "GET"],
    ["app/api/admin/drivers/gender-verification/route.ts", "PATCH"],
    ["app/api/admin/rides/route.ts", "GET"],
    ["app/api/admin/safety/route.ts", "GET"],
    ["app/api/admin/safety/route.ts", "PATCH"],
    ["app/api/admin/safety/fraud-resolution/route.ts", "PATCH"],
    ["app/api/admin/audit/route.ts", "GET"],
  ];

  for (const [file, method] of adminRoutes) {
    let authorizedRequest;
    const route = loadTypeScript(file, {
      "@/lib/api/auth": {
        requireAdmin: async (request) => {
          authorizedRequest = request;
          throw new response.ApiError(
            "AUTH_REQUIRED",
            "Please sign in to continue.",
            401
          );
        },
      },
      "@/lib/api/audit": {
        recordAdminAuditLog: async () => {},
      },
      "@/lib/api/response": response,
      "@/lib/api/validation": validation,
      "@/lib/driver-verification": {
        REQUIRED_DRIVER_DOCUMENT_TYPES: [],
        DRIVER_DOCUMENT_SIGNED_URL_SECONDS: 60,
      },
      "@/lib/supabase/driver-verification-storage": {
        createPrivateDriverDocumentSignedUrl: async () => ({
          data: { signedUrl: "https://storage.example/signed" },
          error: null,
        }),
        describeDriverDocumentStorageError:
          driverVerificationStorage.describeDriverDocumentStorageError,
      },
      "@/lib/live-photo-verification": livePhotoVerification,
      "@/lib/supabase/live-verification-storage": {
        createPrivateLivePhotoSignedUrl: async () => ({
          data: { signedUrl: "https://storage.example/live-signed" },
          error: null,
        }),
      },
      "@/lib/supabase/server": {
        createServiceRoleClient: () => {
          throw new Error("Should not create service role client before auth check.");
        },
      },
    });
    const request = new Request(`https://trustgo.example/${file}`, {
      method,
      headers: { "content-type": "application/json" },
      body: method === "PATCH" ? "{}" : undefined,
    });
    const result = await route[method](request);
    assert.equal(authorizedRequest, request, `${file} must pass its Request to requireAdmin`);
    assert.equal(result.status, 401, `${file} must reject unauthenticated access`);
  }
});

test("driver verification APIs reject non-driver access before reading or signing documents", async () => {
  const protectedRoutes = [
    ["app/api/driver/verification/route.ts", "GET"],
    ["app/api/driver/verification/documents/route.ts", "GET"],
    ["app/api/driver/verification/documents/route.ts", "POST"],
    ["app/api/driver/verification/submit/route.ts", "POST"],
  ];

  for (const [file, method] of protectedRoutes) {
    const route = loadTypeScript(file, {
      "@/lib/api/driver": {
        requireDriver: async () => {
          throw new response.ApiError(
            "DRIVER_REQUIRED",
            "Driver access is required.",
            403
          );
        },
      },
      "@/lib/api/response": response,
      "@/lib/api/validation": validation,
      "@/lib/supabase/server": {
        createServiceRoleClient: () => {
          throw new Error("Unauthorized request must not create an admin client.");
        },
      },
      "@/lib/driver-verification": {
        DRIVER_DOCUMENT_BUCKET: "trustgo-driver-verification",
        DRIVER_DOCUMENT_MAX_SIZE: 10 * 1024 * 1024,
        DRIVER_DOCUMENT_SIGNED_URL_SECONDS: 60,
        isDriverDocumentType: () => true,
      },
      "@/lib/supabase/driver-verification-storage": {
        createPrivateDriverDocumentSignedUrl: async () => {
          throw new Error("Unauthorized access must not sign documents.");
        },
        describeDriverDocumentStorageError:
          driverVerificationStorage.describeDriverDocumentStorageError,
        uploadPrivateDriverDocument: async () => {
          throw new Error("Unauthorized access must not upload documents.");
        },
        removePrivateDriverDocument: async () => ({ error: null }),
      },
    });
    const request = new Request("https://trustgo.example/api/driver/verification", {
      method,
    });
    const result = await route[method](request);
    assert.equal(result.status, 403, `${file} ${method} must enforce driver authorization`);
  }
});

test("driver document signed URLs require document ownership and are not cacheable", async () => {
  const filters = [];
  let signedPath;
  const signedDownloadModes = [];
  const query = {
    select: () => query,
    eq: (column, value) => {
      filters.push([column, value]);
      return query;
    },
    maybeSingle: async () => ({
      data: { id: "document-id", storage_path: "driver/application/cnic_front/file.jpg" },
      error: null,
    }),
  };
  const supabase = {
    schema: () => supabase,
    from: (table) => {
      assert.equal(table, "driver_verification_documents");
      return query;
    },
  };
  const route = loadTypeScript(
    "app/api/driver/verification/documents/route.ts",
    {
      "@/lib/api/driver": {
        requireDriver: async () => ({
          supabase,
          user: { id: "owned-driver-id" },
        }),
      },
      "@/lib/api/response": response,
      "@/lib/api/validation": validation,
      "@/lib/driver-verification": {
        DRIVER_DOCUMENT_BUCKET: "trustgo-driver-verification",
        DRIVER_DOCUMENT_MAX_SIZE: 10 * 1024 * 1024,
        DRIVER_DOCUMENT_SIGNED_URL_SECONDS: 60,
        isDriverDocumentType: () => true,
      },
      "@/lib/supabase/driver-verification-storage": {
        createPrivateDriverDocumentSignedUrl: async (path, download) => {
          signedPath = path;
          signedDownloadModes.push(download);
          return {
            data: { signedUrl: "https://storage.example/private-document" },
            error: null,
          };
        },
        describeDriverDocumentStorageError:
          driverVerificationStorage.describeDriverDocumentStorageError,
        uploadPrivateDriverDocument: async () => ({ error: null }),
        removePrivateDriverDocument: async () => ({ error: null }),
      },
    }
  );

  const result = await route.GET(
    new Request(
      "https://trustgo.example/api/driver/verification/documents?documentId=11111111-1111-4111-8111-111111111111"
    )
  );
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("Cache-Control"), "private, no-store");
  assert.equal(signedPath, "driver/application/cnic_front/file.jpg");
  assert.deepEqual(signedDownloadModes, [false]);
  assert.ok(filters.some(([column, value]) => column === "driver_id" && value === "owned-driver-id"));

  const explicitDownload = await route.GET(
    new Request(
      "https://trustgo.example/api/driver/verification/documents?documentId=11111111-1111-4111-8111-111111111111&download=1"
    )
  );
  assert.equal(explicitDownload.status, 200);
  assert.deepEqual(signedDownloadModes, [false, true]);
});

test("driver document upload rejects forged MIME signatures before storage access", async () => {
  let storageUploadAttempted = false;
  const supabase = {
    schema: () => supabase,
    from: () => {
      throw new Error("Invalid file signatures must be rejected before database access.");
    },
  };
  const route = loadTypeScript(
    "app/api/driver/verification/documents/route.ts",
    {
      "@/lib/api/driver": {
        requireDriver: async () => ({
          supabase,
          user: { id: "driver-id" },
        }),
      },
      "@/lib/api/response": response,
      "@/lib/api/validation": validation,
      "@/lib/driver-verification": {
        DRIVER_DOCUMENT_BUCKET: "trustgo-driver-verification",
        DRIVER_DOCUMENT_MAX_SIZE: 10 * 1024 * 1024,
        DRIVER_DOCUMENT_SIGNED_URL_SECONDS: 60,
        isDriverDocumentType: (value) => value === "cnic_front",
      },
      "@/lib/supabase/driver-verification-storage": {
        uploadPrivateDriverDocument: async () => {
          storageUploadAttempted = true;
          return { error: null };
        },
        describeDriverDocumentStorageError:
          driverVerificationStorage.describeDriverDocumentStorageError,
        removePrivateDriverDocument: async () => ({ error: null }),
        createPrivateDriverDocumentSignedUrl: async () => ({
          data: { signedUrl: "https://storage.example/private-document" },
          error: null,
        }),
      },
    }
  );
  const formData = new FormData();
  formData.set("vehicleId", "11111111-1111-4111-8111-111111111111");
  formData.set("documentType", "cnic_front");
  formData.set("file", new File(["not a JPEG"], "forged.jpg", { type: "image/jpeg" }));

  const result = await route.POST(
    new Request("https://trustgo.example/api/driver/verification/documents", {
      method: "POST",
      body: formData,
    })
  );
  assert.equal(result.status, 400);
  assert.equal(storageUploadAttempted, false);
});

test("driver document upload creates an application in driver_verification_applications and records the document", async () => {
  const queriedTables = [];
  let insertedApplication;
  let insertedDocument;
  let uploadedPath;
  const driverId = "11111111-1111-4111-8111-111111111111";
  const vehicleId = "22222222-2222-4222-8222-222222222222";
  const applicationId = "33333333-3333-4333-8333-333333333333";

  const supabase = {
    schema: (schemaName) => {
      assert.equal(schemaName, "public");
      return supabase;
    },
    from: (table) => {
      queriedTables.push(table);
      if (table === "vehicles") {
        const query = {
          select: () => query,
          eq: () => query,
          maybeSingle: async () => ({ data: { id: vehicleId }, error: null }),
        };
        return query;
      }
      if (table === "driver_verification_applications") {
        const filters = [];
        return {
          select: () => {
            const query = {
              eq: (column, value) => {
                filters.push([column, value]);
                return query;
              },
              in: (column, value) => {
                filters.push([column, value]);
                return query;
              },
              order: () => query,
              limit: () => query,
              maybeSingle: async () => ({ data: null, error: null }),
            };
            return query;
          },
          insert: (payload) => {
            insertedApplication = payload;
            return {
              select: () => ({
                single: async () => ({ data: { id: applicationId }, error: null }),
              }),
            };
          },
        };
      }
      if (table === "driver_verification_documents") {
        return {
          insert: (payload) => {
            insertedDocument = payload;
            return {
              select: () => ({
                single: async () => ({
                  data: {
                    id: "44444444-4444-4444-8444-444444444444",
                    document_type: payload.document_type,
                    content_type: payload.content_type,
                    size_bytes: payload.size_bytes,
                    created_at: "2026-12-25T13:00:00.000Z",
                  },
                  error: null,
                }),
              }),
            };
          },
        };
      }
      throw new Error(`Unexpected table queried: ${table}`);
    },
  };

  const route = loadTypeScript(
    "app/api/driver/verification/documents/route.ts",
    {
      "@/lib/api/driver": {
        requireDriver: async () => ({
          supabase,
          user: { id: driverId },
        }),
      },
      "@/lib/api/response": response,
      "@/lib/api/validation": validation,
      "@/lib/driver-verification": {
        DRIVER_DOCUMENT_BUCKET: "trustgo-driver-verification",
        DRIVER_DOCUMENT_MAX_SIZE: 10 * 1024 * 1024,
        DRIVER_DOCUMENT_SIGNED_URL_SECONDS: 60,
        isDriverDocumentType: (value) => value === "cnic_front",
      },
      "@/lib/supabase/driver-verification-storage": {
        uploadPrivateDriverDocument: async (storagePath) => {
          uploadedPath = storagePath;
          return { error: null };
        },
        describeDriverDocumentStorageError:
          driverVerificationStorage.describeDriverDocumentStorageError,
        removePrivateDriverDocument: async () => ({ error: null }),
        createPrivateDriverDocumentSignedUrl: async () => ({
          data: { signedUrl: "https://storage.example/private-document" },
          error: null,
        }),
      },
    }
  );

  const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const formData = new FormData();
  formData.set("vehicleId", vehicleId);
  formData.set("documentType", "cnic_front");
  formData.set("file", new File([jpegBytes], "cnic.jpg", { type: "image/jpeg" }));

  const result = await route.POST(
    new Request("https://trustgo.example/api/driver/verification/documents", {
      method: "POST",
      body: formData,
    })
  );

  assert.equal(result.status, 201);
  assert.equal(result.headers.get("Cache-Control"), "private, no-store");
  assert.ok(!queriedTables.includes("driver_verifications"));
  assert.deepEqual(insertedApplication, {
    driver_id: driverId,
    vehicle_id: vehicleId,
    status: "draft",
  });
  assert.ok(uploadedPath.startsWith(`${driverId}/${applicationId}/cnic_front/`));
  assert.equal(insertedDocument.application_id, applicationId);
  assert.equal(insertedDocument.driver_id, driverId);
  assert.equal(insertedDocument.document_type, "cnic_front");
  assert.equal(insertedDocument.storage_path, uploadedPath);
  assert.equal(insertedDocument.content_type, "image/jpeg");
  assert.equal(insertedDocument.size_bytes, jpegBytes.length);
});

test("private driver storage helper never uses public URLs, rejects traversal paths, and maps errors clearly", async () => {
  const storageSource = fs.readFileSync(
    path.resolve(
      __dirname,
      "..",
      "lib/supabase/driver-verification-storage.ts"
    ),
    "utf8"
  );
  assert.doesNotMatch(storageSource, /getPublicUrl/);
  assert.match(storageSource, /createSignedUrl/);

  const originalUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const originalServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  try {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    await assert.rejects(
      driverVerificationStorage.createPrivateDriverDocumentSignedUrl(
        "driver/application/cnic_front/file.jpg"
      ),
      /SUPABASE_SERVICE_ROLE_KEY/
    );
    await assert.rejects(
      driverVerificationStorage.createPrivateDriverDocumentSignedUrl(
        "../other-driver/file.jpg"
      ),
      /Invalid private driver document storage path/
    );
  } finally {
    if (originalUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = originalUrl;
    if (originalServiceKey === undefined)
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = originalServiceKey;
  }

  assert.equal(
    driverVerificationStorage.describeDriverDocumentStorageError(
      new Error("Missing required server environment variable(s): SUPABASE_SERVICE_ROLE_KEY"),
      "fallback"
    ).status,
    503
  );
  const bucketFailure =
    driverVerificationStorage.describeDriverDocumentStorageError(
      { message: "Bucket not found", statusCode: "404" },
      "fallback"
    );
  assert.equal(bucketFailure.status, 503);
  assert.match(bucketFailure.message, /trustgo-driver-verification/);

  const authFailure =
    driverVerificationStorage.describeDriverDocumentStorageError(
      { message: "Invalid API key", statusCode: "401" },
      "fallback"
    );
  assert.equal(authFailure.status, 503);
  assert.match(authFailure.message, /SUPABASE_SERVICE_ROLE_KEY/);

  assert.equal(
    driverVerificationStorage.describeDriverDocumentStorageError(
      { message: "mime type image/gif is not supported", statusCode: "400" },
      "fallback"
    ).status,
    400
  );
  assert.equal(
    driverVerificationStorage.describeDriverDocumentStorageError(
      { message: "The object exceeded the maximum allowed size", statusCode: "413" },
      "fallback"
    ).status,
    400
  );
  assert.deepEqual(
    driverVerificationStorage.describeDriverDocumentStorageError(
      new Error("unexpected internal detail"),
      "Safe fallback message."
    ),
    { status: 500, message: "Safe fallback message." }
  );
});

test("driver document upload returns a clear 503 when the private bucket is missing", async () => {
  const driverId = "11111111-1111-4111-8111-111111111111";
  const vehicleId = "22222222-2222-4222-8222-222222222222";
  const applicationId = "33333333-3333-4333-8333-333333333333";
  const supabase = {
    schema: () => supabase,
    from: (table) => {
      if (table === "vehicles") {
        const query = {
          select: () => query,
          eq: () => query,
          maybeSingle: async () => ({ data: { id: vehicleId }, error: null }),
        };
        return query;
      }
      if (table === "driver_verification_applications") {
        const query = {
          select: () => query,
          eq: () => query,
          in: () => query,
          order: () => query,
          limit: () => query,
          maybeSingle: async () => ({
            data: { id: applicationId, vehicle_id: vehicleId, status: "draft" },
            error: null,
          }),
        };
        return query;
      }
      throw new Error("Document row must not be inserted after upload failure.");
    },
  };
  const route = loadTypeScript(
    "app/api/driver/verification/documents/route.ts",
    {
      "@/lib/api/driver": {
        requireDriver: async () => ({ supabase, user: { id: driverId } }),
      },
      "@/lib/api/response": response,
      "@/lib/api/validation": validation,
      "@/lib/driver-verification": driverVerification,
      "@/lib/supabase/driver-verification-storage": {
        uploadPrivateDriverDocument: async () => ({
          error: { message: "Bucket not found", statusCode: "404" },
        }),
        describeDriverDocumentStorageError:
          driverVerificationStorage.describeDriverDocumentStorageError,
        removePrivateDriverDocument: async () => ({ error: null }),
        createPrivateDriverDocumentSignedUrl: async () => ({
          data: null,
          error: null,
        }),
      },
    }
  );

  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    const formData = new FormData();
    formData.set("vehicleId", vehicleId);
    formData.set("documentType", "cnic_front");
    formData.set(
      "file",
      new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "cnic.jpg", {
        type: "image/jpeg",
      })
    );
    const result = await route.POST(
      new Request("https://trustgo.example/api/driver/verification/documents", {
        method: "POST",
        body: formData,
      })
    );
    assert.equal(result.status, 503);
    assert.match(result.body.error.message, /trustgo-driver-verification/);
  } finally {
    console.error = originalConsoleError;
  }
});

test("admin verification decisions require rejection reasons and required documents", async () => {
  const queries = [];
  let rpcCall;
  const supabase = {
    schema: () => supabase,
    from: (table) => {
      const query = {
        select: () => query,
        eq: (column, value) => {
          queries.push([table, column, value]);
          return query;
        },
        maybeSingle: async () => ({
          data: { id: "application-id", status: "pending" },
          error: null,
        }),
        then: (resolve, reject) =>
          Promise.resolve({
            data: [
              { document_type: "cnic_front" },
              { document_type: "cnic_back" },
            ],
            error: null,
          }).then(resolve, reject),
      };
      return query;
    },
    rpc: async (functionName, arguments_) => {
      rpcCall = [functionName, arguments_];
      return { data: { id: "application-id", status: "rejected" }, error: null };
    },
  };
  const route = loadTypeScript("app/api/admin/drivers/decision/route.ts", {
    "@/lib/api/auth": {
      requireAdmin: async () => ({ supabase, user: { id: "admin-id" } }),
    },
    "@/lib/api/audit": {
      recordAdminAuditLog: async () => {},
    },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/driver-verification": {
      REQUIRED_DRIVER_DOCUMENT_TYPES: [
        "cnic_front",
        "cnic_back",
        "driving_license",
        "vehicle_registration",
        "vehicle_photo",
        "profile_photo",
      ],
    },
  });

  const noReason = await route.PATCH(
    new Request("https://trustgo.example/api/admin/drivers/decision", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        applicationId: "11111111-1111-4111-8111-111111111111",
        decision: "rejected",
      }),
    })
  );
  assert.equal(noReason.status, 400);
  assert.equal(queries.length, 0);

  const missingDocuments = await route.PATCH(
    new Request("https://trustgo.example/api/admin/drivers/decision", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        applicationId: "11111111-1111-4111-8111-111111111111",
        decision: "approved",
      }),
    })
  );
  assert.equal(missingDocuments.status, 409);
  assert.equal(rpcCall, undefined);

  const rejected = await route.PATCH(
    new Request("https://trustgo.example/api/admin/drivers/decision", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        applicationId: "11111111-1111-4111-8111-111111111111",
        decision: "rejected",
        rejectionReason: "Please upload a clearer license image.",
      }),
    })
  );
  assert.equal(rejected.status, 200);
  assert.equal(rejected.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual(rpcCall, [
    "review_driver_verification_application",
    {
      p_application_id: "11111111-1111-4111-8111-111111111111",
      p_decision: "rejected",
      p_rejection_reason: "Please upload a clearer license image.",
    },
  ]);
});

test("admin user listing searches name or email and applies role and active filters", async () => {
  const users = [
    {
      id: "driver-id",
      full_name: "Aisha Khan",
      email: "aisha@example.com",
      role: "driver",
      is_active: true,
    },
    {
      id: "passenger-id",
      full_name: "Aisha Other",
      email: "other@example.com",
      role: "passenger",
      is_active: true,
    },
  ];
  const queryCalls = [];
  const supabase = {
    schema: () => supabase,
    from: (table) => {
      assert.equal(table, "users");
      const filters = [];
      let searchFilter;
      const query = {
        select: (columns) => {
          queryCalls.push(["select", columns]);
          return query;
        },
        order: () => query,
        limit: () => query,
        eq: (column, value) => {
          filters.push([column, value]);
          queryCalls.push(["eq", column, value]);
          return query;
        },
        ilike: (column, value) => {
          searchFilter = [column, value];
          queryCalls.push(["ilike", column, value]);
          return query;
        },
        then: (resolve, reject) => {
          const [column, pattern] = searchFilter ?? [];
          const needle = String(pattern).slice(1, -1).toLowerCase();
          const data = users.filter(
            (profile) =>
              filters.every(([key, value]) => profile[key] === value) &&
              String(profile[column] ?? "").toLowerCase().includes(needle)
          );
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  };
  const route = loadTypeScript("app/api/admin/users/route.ts", {
    "@/lib/api/auth": {
      requireAdmin: async () => ({
        supabase,
        user: { id: "admin-id" },
      }),
    },
    "@/lib/api/response": response,
  });

  const result = await route.GET(
    new Request(
      "https://trustgo.example/api/admin/users?q=Aisha&role=driver&active=true"
    )
  );
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.data.users.map(({ id }) => id), ["driver-id"]);
  assert.equal(result.body.data.currentAdminId, "admin-id");
  assert.ok(queryCalls.some((call) => call[0] === "eq" && call[1] === "role"));
  assert.ok(queryCalls.some((call) => call[0] === "eq" && call[1] === "is_active"));
  assert.ok(queryCalls.some((call) => call[0] === "ilike" && call[1] === "full_name"));
  assert.ok(queryCalls.some((call) => call[0] === "ilike" && call[1] === "email"));
});

test("admin gender verification updates only gender_verified for drivers with a set gender", async () => {
  const driverId = "11111111-1111-4111-8111-111111111111";
  const updates = [];
  let driverRow = {
    id: driverId,
    role: "driver",
    gender: null,
    gender_verified: false,
  };

  const supabase = {
    schema: () => supabase,
    from: (table) => {
      assert.equal(table, "users");
      let updatePayload;
      const query = {
        select: () => query,
        eq: () => query,
        update: (payload) => {
          updatePayload = payload;
          return query;
        },
        maybeSingle: async () => {
          if (updatePayload) {
            updates.push(updatePayload);
            return {
              data: {
                id: driverId,
                full_name: "Aisha Khan",
                gender: driverRow.gender,
                gender_verified: updatePayload.gender_verified,
              },
              error: null,
            };
          }
          return { data: driverRow, error: null };
        },
      };
      return query;
    },
  };

  const route = loadTypeScript(
    "app/api/admin/drivers/gender-verification/route.ts",
    {
      "@/lib/api/auth": {
        requireAdmin: async () => ({ supabase, user: { id: "admin-id" } }),
      },
      "@/lib/api/audit": {
        recordAdminAuditLog: async () => {},
      },
      "@/lib/api/response": response,
      "@/lib/api/validation": validation,
    }
  );

  const missingGender = await route.PATCH(
    new Request(
      "https://trustgo.example/api/admin/drivers/gender-verification",
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ driverId, genderVerified: true }),
      }
    )
  );
  assert.equal(missingGender.status, 409);
  assert.equal(updates.length, 0);

  driverRow = {
    id: driverId,
    role: "driver",
    gender: "female",
    gender_verified: false,
  };
  const verified = await route.PATCH(
    new Request(
      "https://trustgo.example/api/admin/drivers/gender-verification",
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ driverId, genderVerified: true }),
      }
    )
  );
  assert.equal(verified.status, 200);
  assert.equal(verified.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual(updates, [{ gender_verified: true }]);

  driverRow = {
    id: driverId,
    role: "passenger",
    gender: "female",
    gender_verified: false,
  };
  const nonDriver = await route.PATCH(
    new Request(
      "https://trustgo.example/api/admin/drivers/gender-verification",
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ driverId, genderVerified: true }),
      }
    )
  );
  assert.equal(nonDriver.status, 404);
});

test("unapproved drivers do not receive pending rides and cannot accept bookings", async () => {
  const driverId = "11111111-1111-4111-8111-111111111111";
  const vehicleId = "22222222-2222-4222-8222-222222222222";
  const rideId = "33333333-3333-4333-8333-333333333333";

  const ridesQuery = (data) => {
    const query = {
      select: () => query,
      eq: () => query,
      in: () => query,
      is: () => query,
      order: () => query,
      limit: () => query,
      maybeSingle: async () => ({ data, error: null }),
      then: (resolve, reject) =>
        Promise.resolve({ data, error: null }).then(resolve, reject),
    };
    return query;
  };

  const ridesSupabase = {
    schema: () => ridesSupabase,
    from: (table) => {
      if (table === "users") {
        return ridesQuery({
          gender: "female",
          gender_verified: true,
          accept_male_passengers: false,
        });
      }
      if (table === "driver_verification_applications") {
        return ridesQuery(null);
      }
      if (table === "rides") {
        return ridesQuery([{ id: rideId, status: "pending" }]);
      }
      if (table === "ride_driver_rejections") {
        return ridesQuery([]);
      }
      throw new Error(`Unexpected table: ${table}`);
    },
    rpc: async () => ({ data: [{ completed_rides: 0 }], error: null }),
  };

  const driverRidesRoute = loadTypeScript("app/api/driver/rides/route.ts", {
    "@/lib/api/driver": {
      requireDriver: async () => ({
        supabase: ridesSupabase,
        user: { id: driverId },
      }),
    },
    "@/lib/api/response": response,
    "@/lib/driver-eligibility": driverEligibility,
  });

  const ridesResult = await driverRidesRoute.GET(
    new Request("https://trustgo.example/api/driver/rides")
  );
  assert.equal(ridesResult.status, 200);
  assert.deepEqual(ridesResult.body.data.pendingRides, []);

  let rideUpdateAttempted = false;
  const acceptSupabase = {
    schema: () => acceptSupabase,
    from: (table) => {
      if (table === "rides") {
        return {
          ...ridesQuery({ id: rideId, ride_category: "Standard", ride_type: "Standard" }),
          update: () => {
            rideUpdateAttempted = true;
            return ridesQuery(null);
          },
        };
      }
      if (table === "driver_locations") {
        return ridesQuery({
          is_online: true,
          is_available: true,
          updated_at: new Date().toISOString(),
        });
      }
      if (table === "vehicles") {
        return ridesQuery({
          id: vehicleId,
          vehicle_type: "Standard",
          is_verified: true,
        });
      }
      if (table === "driver_verification_applications") {
        return ridesQuery(null);
      }
      if (table === "users") {
        return ridesQuery({ gender: "female", gender_verified: true });
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };

  const acceptRoute = loadTypeScript("app/api/driver/rides/accept/route.ts", {
    "@/lib/api/driver": {
      requireDriver: async () => ({
        supabase: acceptSupabase,
        user: { id: driverId },
      }),
    },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/driver-eligibility": driverEligibility,
  });

  const acceptResult = await acceptRoute.POST(
    new Request("https://trustgo.example/api/driver/rides/accept", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId, vehicleId }),
    })
  );
  assert.equal(acceptResult.status, 403);
  assert.equal(acceptResult.body.error.code, "DRIVER_REQUIRED");
  assert.equal(rideUpdateAttempted, false);
});

test("admin account status updates only is_active and cannot target the current admin", async () => {
  const updates = [];
  const supabase = {
    schema: () => supabase,
    from: (table) => {
      assert.equal(table, "users");
      let targetId;
      let updateValue;
      const query = {
        update: (value) => {
          updateValue = value;
          return query;
        },
        eq: (column, value) => {
          assert.equal(column, "id");
          targetId = value;
          return query;
        },
        select: () => query,
        maybeSingle: async () => {
          updates.push({ targetId, updateValue });
          return {
            data: {
              id: targetId,
              full_name: "Driver Name",
              email: "driver@example.com",
              role: "driver",
              is_active: updateValue.is_active,
            },
            error: null,
          };
        },
      };
      return query;
    },
  };
  const route = loadTypeScript("app/api/admin/users/status/route.ts", {
    "@/lib/api/auth": {
      requireAdmin: async () => ({
        supabase,
        user: { id: "11111111-1111-4111-8111-111111111111" },
      }),
    },
    "@/lib/api/audit": {
      recordAdminAuditLog: async () => {},
    },
    "@/lib/api/validation": validation,
    "@/lib/api/response": response,
  });

  const selfResult = await route.PATCH(
    new Request("https://trustgo.example/api/admin/users/status", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        userId: "11111111-1111-4111-8111-111111111111",
        isActive: false,
        role: "passenger",
      }),
    })
  );
  assert.equal(selfResult.status, 403);
  assert.equal(updates.length, 0);

  const otherResult = await route.PATCH(
    new Request("https://trustgo.example/api/admin/users/status", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        userId: "22222222-2222-4222-8222-222222222222",
        isActive: false,
        role: "admin",
      }),
    })
  );
  assert.equal(otherResult.status, 200);
  assert.deepEqual(updates, [
    {
      targetId: "22222222-2222-4222-8222-222222222222",
      updateValue: { is_active: false },
    },
  ]);

  const activationResult = await route.PATCH(
    new Request("https://trustgo.example/api/admin/users/status", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        userId: "22222222-2222-4222-8222-222222222222",
        isActive: true,
      }),
    })
  );
  assert.equal(activationResult.status, 200);
  assert.deepEqual(updates[1], {
    targetId: "22222222-2222-4222-8222-222222222222",
    updateValue: { is_active: true },
  });
});

test("passenger ride reads only return records owned by the authenticated user", async () => {
  let scopedPassengerId;
  const query = {
    select: () => query,
    eq: (column, userId) => {
      assert.equal(column, "passenger_id");
      scopedPassengerId = userId;
      return query;
    },
    order: async () => ({
      data: [{ id: "owned-ride" }],
      error: null,
    }),
  };
  const supabase = {
    from: (table) => {
      assert.equal(table, "rides");
      return query;
    },
  };
  const route = loadTypeScript("app/api/rides/route.ts", {
    "@/lib/api/passenger": {
      requirePassenger: async (request) => {
        assert.equal(
          request.headers.get("authorization"),
          "Bearer valid-passenger-token"
        );
        return {
          supabase,
          user: { id: "authenticated-passenger" },
        };
      },
    },
    "@/lib/api/response": response,
  });

  const result = await route.GET(
    new Request("https://trustgo.example/api/rides", {
      headers: { authorization: "Bearer valid-passenger-token" },
    })
  );
  assert.equal(scopedPassengerId, "authenticated-passenger");
  assert.deepEqual(result.body.data.rides, [{ id: "owned-ride" }]);
});

test("a passenger cannot update a driver profile", async () => {
  let profileUpdateAttempted = false;
  const supabase = {
    auth: {
      getUser: async () => ({
        data: { user: { id: "authenticated-passenger" } },
        error: null,
      }),
    },
    schema: () => supabase,
    from: (table) => {
      assert.equal(table, "users");
      const builder = {
        select: () => builder,
        eq: () => builder,
        maybeSingle: async () => ({
          data: {
            id: "authenticated-passenger",
            role: "passenger",
            is_active: true,
          },
          error: null,
        }),
        update: () => {
          profileUpdateAttempted = true;
          return builder;
        },
      };
      return builder;
    },
  };
  const authApi = loadAuthApi({
    createClient: async () => supabase,
    createBearerClient: () => supabase,
  });
  const route = loadTypeScript("app/api/driver/profile/route.ts", {
    "@/lib/api/driver": { requireDriver: authApi.requireDriver },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/supabase/server": {
      createServiceRoleClient: () => {
        throw new Error("not configured");
      },
    },
  });

  const result = await route.PUT(
    new Request("https://trustgo.example/api/driver/profile", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ gender: "female", role: "admin" }),
    })
  );
  assert.equal(result.status, 403);
  assert.equal(result.body.error.code, "DRIVER_REQUIRED");
  assert.equal(profileUpdateAttempted, false);
});

test("keeps service-role credentials in server-only Supabase helpers", () => {
  const browserClient = fs.readFileSync(
    path.resolve(__dirname, "..", "lib/supabase/client.ts"),
    "utf8"
  );
  const serverClient = fs.readFileSync(
    path.resolve(__dirname, "..", "lib/supabase/server.ts"),
    "utf8"
  );
  const storageHelper = fs.readFileSync(
    path.resolve(
      __dirname,
      "..",
      "lib/supabase/driver-verification-storage.ts"
    ),
    "utf8"
  );

  assert.match(browserClient, /NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY/);
  assert.doesNotMatch(browserClient, /SERVICE_ROLE|service_role/i);
  assert.match(serverClient, /import ["']server-only["']/);
  assert.match(serverClient, /process\.env\.SUPABASE_SERVICE_ROLE_KEY/);
  assert.doesNotMatch(serverClient, /NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(storageHelper, /import ["']server-only["']/);
  assert.match(storageHelper, /process\.env\.SUPABASE_SERVICE_ROLE_KEY/);
  assert.doesNotMatch(storageHelper, /NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY/);
});

test("driver verification migration keeps the bucket private and forbids direct client uploads", () => {
  const migration = fs.readFileSync(
    path.resolve(
      __dirname,
      "..",
      "supabase/migrations/008_driver_verification_workflow.sql"
    ),
    "utf8"
  );

  assert.match(migration, /'trustgo-driver-verification'[\s\S]*?false/);
  assert.match(migration, /CREATE POLICY "driver_verification_storage_select_owner_or_admin"/);
  assert.doesNotMatch(
    migration,
    /CREATE POLICY "driver_verification_storage_insert_owner_pending"/
  );
  assert.match(migration, /review_driver_verification_application/);
  assert.match(migration, /An approved driver application and verified vehicle are required to go online/);
  assert.match(migration, /AS RESTRICTIVE/);
  assert.match(
    migration,
    /REVOKE ALL ON FUNCTION public\.get_nearby_available_drivers_for_category/
  );
  assert.doesNotMatch(
    migration,
    /CREATE OR REPLACE FUNCTION public\.get_nearby_available_drivers_for_category/
  );
});

test("driver verification submission requires an authenticated owner and notifies active administrators", async () => {
  const applicationId = "33333333-3333-4333-8333-333333333333";
  const adminNotifications = [];
  const rpcCalls = [];
  const supabase = {
    schema: () => supabase,
    rpc: async (name, args) => {
      rpcCalls.push([name, args]);
      return {
        data: {
          id: applicationId,
          status: "pending",
          submitted_at: "2026-12-27T10:00:00.000Z",
        },
        error: null,
      };
    },
  };
  const serviceClient = {
    schema: () => serviceClient,
    from: (table) => {
      if (table === "users") {
        return {
          select: () => ({
            eq: () => ({
              eq: async () => ({ data: [{ id: "admin-one" }, { id: "admin-two" }], error: null }),
            }),
          }),
        };
      }
      assert.equal(table, "user_notifications");
      return {
        insert: async (rows) => {
          adminNotifications.push(...rows);
          return { error: null };
        },
      };
    },
  };
  const route = loadTypeScript("app/api/driver/verification/submit/route.ts", {
    "@/lib/api/driver": {
      requireDriver: async () => ({ supabase, user: { id: "driver-one" } }),
    },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/supabase/server": {
      createServiceRoleClient: () => serviceClient,
    },
  });

  const result = await route.POST(
    new Request("https://trustgo.example/api/driver/verification/submit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ applicationId }),
    })
  );

  assert.equal(result.status, 200);
  assert.deepEqual(rpcCalls, [["submit_driver_verification_application", { p_application_id: applicationId }]]);
  assert.equal(result.body.data.adminNotified, true);
  assert.equal(adminNotifications.length, 2);
  assert.ok(adminNotifications.every((item) => item.type === "driver_application_submitted"));
});

test("driver verification submission maps an incomplete draft to a conflict", async () => {
  const route = loadTypeScript("app/api/driver/verification/submit/route.ts", {
    "@/lib/api/driver": {
      requireDriver: async () => ({
        supabase: {
          schema: () => ({
            rpc: async () => ({
              data: null,
              error: { message: "All six required verification documents must be uploaded before submission." },
            }),
          }),
        },
        user: { id: "driver-one" },
      }),
    },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/supabase/server": {
      createServiceRoleClient: () => {
        throw new Error("Incomplete application must not notify administrators.");
      },
    },
  });

  const originalConsoleError = console.error;
  console.error = () => {};
  let result;
  try {
    result = await route.POST(
      new Request("https://trustgo.example/api/driver/verification/submit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ applicationId: "33333333-3333-4333-8333-333333333333" }),
      })
    );
  } finally {
    console.error = originalConsoleError;
  }

  assert.equal(result.status, 409);
  assert.match(result.body.error.message, /six required document types/i);
});

test("verification draft migration separates upload collection from administrator review", () => {
  const migration = fs.readFileSync(
    path.resolve(__dirname, "..", "supabase/migrations/014_driver_verification_draft_submission.sql"),
    "utf8"
  );
  assert.match(migration, /status IN \('draft', 'pending', 'approved', 'rejected'\)/);
  assert.match(migration, /submit_driver_verification_application/);
  assert.match(migration, /All six required verification documents/);
  assert.match(migration, /status = 'draft'/);
  assert.match(migration, /status = 'pending'/);
  assert.doesNotMatch(migration, /DROP TABLE|DELETE FROM public\.driver_verification_documents/i);
});

test("keeps approved nearby-driver RPC argument names aligned with migration 009", () => {
  const routeSource = fs.readFileSync(
    path.resolve(__dirname, "..", "app/api/rides/nearby/route.ts"),
    "utf8"
  );
  const migrationSource = fs.readFileSync(
    path.resolve(
      __dirname,
      "..",
      "supabase/migrations/009_gender_aware_matching.sql"
    ),
    "utf8"
  );
  const call = routeSource.match(
    /get_nearby_approved_available_drivers_for_category[\s\S]*?\{([\s\S]*?)\n\s*\}\s*\)/
  );
  const signature = migrationSource.match(
    /CREATE OR REPLACE FUNCTION public\.get_nearby_approved_available_drivers_for_category\(([\s\S]*?)\)\s*RETURNS TABLE/
  );

  assert.ok(call);
  assert.ok(signature);
  assert.deepEqual(
    [
      ...call[1].matchAll(
        /\b(p_(?:lat|lng|radius_km|ride_category|stale_minutes|driver_gender_preference)):/g
      ),
    ].map(([, name]) => name),
    signature[1]
      .split(",")
      .map((argument) => argument.trim().match(/^(p_[a-z_]+)/)?.[1])
  );
});

test("never returns technical errors in the structured API response", () => {
  const originalError = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args);

  try {
    const result = response.apiErrorResponse(
      new Error("SQL statement and private database detail"),
      "test route"
    );
    assert.equal(result.status, 500);
    assert.deepEqual(result.body, {
      success: false,
      error: {
        code: "INTERNAL_ERROR",
        message: "Something went wrong. Please try again.",
      },
    });
    assert.match(String(logged[0][1]), /private database detail/);
  } finally {
    console.error = originalError;
  }
});

test("booking calculates fare from server fare rows and route distance", async () => {
  let insertedRide;
  let insertCount = 0;
  let routePayload = {
    code: "Ok",
    routes: [{
      distance: 10000,
      duration: 600,
      geometry: { coordinates: [[74.3, 31.5], [74.4, 31.6]] },
    }],
  };
  let fetchError;
  const supabase = {
    schema: () => supabase,
    from(table) {
      if (table === "users") {
        const query = {
          select: () => query,
          eq: () => query,
          maybeSingle: async () => ({ data: { gender: "female" }, error: null }),
        };
        return query;
      }
      if (table === "ride_fare_configs") {
        return {
          select() {
            return {
              eq: async () => ({ data: validFareRows, error: null }),
            };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };
  const bookingClient = {
    schema: () => bookingClient,
    rpc: async (functionName, parameters) => {
      assert.equal(functionName, "create_ride_booking");
      insertedRide = parameters;
      insertCount += 1;
      return { data: { id: `ride-${insertCount}` }, error: null };
    },
  };
  const bookingRoute = loadTypeScript("app/api/rides/book/route.ts", {
    "@/lib/api/passenger": {
      requirePassenger: async () => ({
        supabase,
        user: { id: "authenticated-passenger" },
      }),
    },
    "@/lib/api/validation": validation,
    "@/lib/api/response": response,
    "@/lib/driver-eligibility": driverEligibility,
    "@/lib/geo": {
      haversineDistanceKm: () => 8,
    },
    "@/lib/pricing": pricing,
    "@/lib/supabase/server": {
      createServiceRoleClient: () => bookingClient,
    },
    "next/server": {},
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    if (fetchError) throw fetchError;
    return {
      ok: true,
      json: async () => routePayload,
    };
  };

  try {
    const makeRequest = (rideCategory, includeUntrustedValues = false) => ({
      json: async () => ({
        pickup: { name: "Origin", lat: 31.5, lng: 74.3 },
        destination: { name: "Destination", lat: 31.6, lng: 74.4 },
        rideCategory,
        paymentMethod: "cash",
        ...(includeUntrustedValues
          ? {
              passengerId: "untrusted-passenger",
              distanceKm: 999,
              baseFare: 1,
              ratePerKm: 1,
              estimatedFare: 1,
              finalFare: 1,
            }
          : {}),
      }),
    });
    const result = await bookingRoute.POST(makeRequest("Standard", true));

    assert.equal(result.status, 201);
    assert.equal(insertedRide.p_passenger_id, "authenticated-passenger");
    assert.equal(insertedRide.p_distance_km, 10);
    assert.equal(insertedRide.p_route_coordinates.length, 2);
    assert.equal(Object.hasOwn(insertedRide, "p_final_fare"), false);
    assert.equal(Object.hasOwn(insertedRide, "p_base_fare"), false);

    const expectedFares = {
      Standard: 450,
      Premium: 850,
      SUV: 1300,
    };
    for (const [rideCategory, expectedFare] of Object.entries(expectedFares)) {
      const categoryResult = await bookingRoute.POST(makeRequest(rideCategory));
      assert.equal(categoryResult.status, 201);
      assert.equal(insertedRide.p_ride_category, rideCategory);
      assert.equal(insertedRide.p_distance_km, 10);
      assert.equal(
        pricing.calculateFareBreakdown(
          pricing.findRideCategory(
            pricing.mergeFareConfigRows(validFareRows),
            rideCategory
          ),
          insertedRide.p_distance_km
        ).finalFare,
        expectedFare
      );
    }

    routePayload = {
      code: "Ok",
      routes: [{
        distance: 20000,
        duration: 1200,
        geometry: { coordinates: [[74.3, 31.5], [74.4, 31.6]] },
      }],
    };
    const longerRouteResult = await bookingRoute.POST(makeRequest("Standard"));
    assert.equal(longerRouteResult.status, 201);
    assert.equal(insertedRide.p_distance_km, 20);

    const invalidRouteResponses = [
      { code: "NoRoute", routes: [{ distance: 10000, duration: 600 }] },
      { code: "Ok", routes: [] },
      { code: "Ok", routes: [{ distance: 10000, duration: 0 }] },
      { code: "Ok", routes: [{ distance: 0, duration: 600 }] },
      {
        code: "Ok",
        routes: [{
          distance: 10000,
          duration: 600,
          geometry: { coordinates: [[181, 31.5], [74.4, 31.6]] },
        }],
      },
    ];
    const originalConsoleError = console.error;
    console.error = () => {};
    try {
      for (const invalidPayload of invalidRouteResponses) {
        routePayload = invalidPayload;
        const invalidResult = await bookingRoute.POST(makeRequest("Standard"));
        assert.equal(invalidResult.status, 502);
        assert.equal(invalidResult.body.error.code, "ROUTE_UNAVAILABLE");
      }
      fetchError = new Error("route service unavailable");
      const unavailableResult = await bookingRoute.POST(makeRequest("Standard"));
      assert.equal(unavailableResult.status, 502);
      assert.equal(unavailableResult.body.error.code, "ROUTE_UNAVAILABLE");
      assert.equal(insertCount, 5);
    } finally {
      console.error = originalConsoleError;
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("gender-aware matching rules cover all passenger/driver gender combinations and block forged requests", () => {
  // Female passenger preferences
  assert.deepEqual(
    driverEligibility.resolvePassengerDriverPreference("female", "Standard", "female"),
    { ok: true, preference: "female" }
  );
  assert.deepEqual(
    driverEligibility.resolvePassengerDriverPreference("female", "Standard", "male"),
    { ok: true, preference: "male" }
  );
  assert.deepEqual(
    driverEligibility.resolvePassengerDriverPreference("female", "Standard", "either"),
    { ok: true, preference: "either" }
  );
  assert.deepEqual(
    driverEligibility.resolvePassengerDriverPreference("female", "Premium", undefined),
    { ok: true, preference: "either" }
  );
  assert.deepEqual(
    driverEligibility.resolvePassengerDriverPreference("female", "Premium", "female"),
    { ok: true, preference: "female" }
  );

  // Male passenger restrictions (forged female / either / Women Driver rejected)
  assert.deepEqual(
    driverEligibility.resolvePassengerDriverPreference("male", "Standard", undefined),
    { ok: true, preference: "male" }
  );
  assert.deepEqual(
    driverEligibility.resolvePassengerDriverPreference("male", "Standard", "male"),
    { ok: true, preference: "male" }
  );
  assert.equal(
    driverEligibility.resolvePassengerDriverPreference("male", "Standard", "female").ok,
    false
  );
  assert.equal(
    driverEligibility.resolvePassengerDriverPreference("male", "Standard", "either").ok,
    false
  );
  assert.equal(
    driverEligibility.resolvePassengerDriverPreference("male", "Women Driver", "female").ok,
    false
  );

  // Driver matching matrix:
  // 1) Women Driver / female preference: only gender-verified female drivers
  assert.equal(
    driverEligibility.isDriverGenderMatchForRide({
      passengerGender: "female",
      driverGenderPreference: "female",
      rideCategory: "Women Driver",
      driverGender: "female",
      driverGenderVerified: true,
      driverAcceptMalePassengers: false,
    }),
    true
  );
  assert.equal(
    driverEligibility.isDriverGenderMatchForRide({
      passengerGender: "female",
      driverGenderPreference: "female",
      rideCategory: "Women Driver",
      driverGender: "female",
      driverGenderVerified: false,
      driverAcceptMalePassengers: false,
    }),
    false
  );
  assert.equal(
    driverEligibility.isDriverGenderMatchForRide({
      passengerGender: "female",
      driverGenderPreference: "female",
      rideCategory: "Standard",
      driverGender: "male",
      driverGenderVerified: true,
      driverAcceptMalePassengers: false,
    }),
    false
  );

  // 2) Male passenger (preference = male): male drivers OR female drivers with opt-in ON
  assert.equal(
    driverEligibility.isDriverGenderMatchForRide({
      passengerGender: "male",
      driverGenderPreference: "male",
      rideCategory: "Standard",
      driverGender: "male",
      driverGenderVerified: false,
      driverAcceptMalePassengers: false,
    }),
    true
  );
  assert.equal(
    driverEligibility.isDriverGenderMatchForRide({
      passengerGender: "male",
      driverGenderPreference: "male",
      rideCategory: "Standard",
      driverGender: "female",
      driverGenderVerified: true,
      driverAcceptMalePassengers: false,
    }),
    false
  );
  assert.equal(
    driverEligibility.isDriverGenderMatchForRide({
      passengerGender: "male",
      driverGenderPreference: "male",
      rideCategory: "Standard",
      driverGender: "female",
      driverGenderVerified: true,
      driverAcceptMalePassengers: true,
    }),
    true
  );

  // 3) Female passenger choosing "either": male drivers or verified female drivers
  assert.equal(
    driverEligibility.isDriverGenderMatchForRide({
      passengerGender: "female",
      driverGenderPreference: "either",
      rideCategory: "Standard",
      driverGender: "male",
      driverGenderVerified: false,
      driverAcceptMalePassengers: false,
    }),
    true
  );
  assert.equal(
    driverEligibility.isDriverGenderMatchForRide({
      passengerGender: "female",
      driverGenderPreference: "either",
      rideCategory: "Standard",
      driverGender: "female",
      driverGenderVerified: false,
      driverAcceptMalePassengers: false,
    }),
    false
  );
});

test("booking and nearby APIs reject forged female/Women Driver requests from male passengers", async () => {
  const supabase = {
    schema: () => supabase,
    from: (table) => {
      if (table === "users") {
        const query = {
          select: () => query,
          eq: () => query,
          maybeSingle: async () => ({ data: { gender: "male" }, error: null }),
        };
        return query;
      }
      throw new Error(`Unexpected table: ${table}`);
    },
    rpc: async () => {
      throw new Error("RPC must not run for forged gender preferences.");
    },
  };

  const nearbyRoute = loadTypeScript("app/api/rides/nearby/route.ts", {
    "@/lib/api/passenger": {
      requirePassenger: async () => ({
        supabase,
        user: { id: "male-passenger" },
      }),
    },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/driver-eligibility": driverEligibility,
  });

  const forgedNearby = await nearbyRoute.GET(
    new Request(
      "https://trustgo.example/api/rides/nearby?lat=31.5&lng=74.3&radiusKm=5&rideCategory=Standard&driverGenderPreference=female"
    )
  );
  assert.equal(forgedNearby.status, 403);
  assert.equal(forgedNearby.body.error.code, "PASSENGER_REQUIRED");

  const bookingRoute = loadTypeScript("app/api/rides/book/route.ts", {
    "@/lib/api/passenger": {
      requirePassenger: async () => ({
        supabase,
        user: { id: "male-passenger" },
      }),
    },
    "@/lib/api/validation": validation,
    "@/lib/api/response": response,
    "@/lib/driver-eligibility": driverEligibility,
    "@/lib/geo": { haversineDistanceKm: () => 8 },
    "@/lib/pricing": pricing,
    "@/lib/supabase/server": {
      createServiceRoleClient: () => {
        throw new Error("A rejected booking must not create a service-role client.");
      },
    },
    "next/server": {},
  });

  const forgedBooking = await bookingRoute.POST(
    new Request("https://trustgo.example/api/rides/book", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        pickup: { name: "Origin", lat: 31.5, lng: 74.3 },
        destination: { name: "Destination", lat: 31.6, lng: 74.4 },
        rideCategory: "Women Driver",
        paymentMethod: "cash",
      }),
    })
  );
  assert.equal(forgedBooking.status, 400);
  assert.equal(forgedBooking.body.error.code, "INVALID_REQUEST");
});

test("female driver cannot accept male-preference ride when accept_male_passengers is disabled", async () => {
  const driverId = "11111111-1111-4111-8111-111111111111";
  const vehicleId = "22222222-2222-4222-8222-222222222222";
  const rideId = "33333333-3333-4333-8333-333333333333";
  let updateAttempted = false;

  const query = (data) => {
    const builder = {
      select: () => builder,
      eq: () => builder,
      is: () => builder,
      limit: () => builder,
      maybeSingle: async () => ({ data, error: null }),
    };
    return builder;
  };

  const supabase = {
    schema: () => supabase,
    from: (table) => {
      if (table === "rides") {
        return {
          ...query({
            id: rideId,
            ride_category: "Standard",
            ride_type: "Standard",
            driver_gender_preference: "male",
          }),
          update: () => {
            updateAttempted = true;
            return query(null);
          },
        };
      }
      if (table === "driver_locations") {
        return query({
          is_online: true,
          is_available: true,
          updated_at: new Date().toISOString(),
        });
      }
      if (table === "vehicles") {
        return query({ id: vehicleId, vehicle_type: "Standard", is_verified: true });
      }
      if (table === "driver_verification_applications") {
        return query({ id: "approved-app" });
      }
      if (table === "users") {
        return query({
          gender: "female",
          gender_verified: true,
          accept_male_passengers: false,
        });
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };

  const acceptRoute = loadTypeScript("app/api/driver/rides/accept/route.ts", {
    "@/lib/api/driver": {
      requireDriver: async () => ({ supabase, user: { id: driverId } }),
    },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/driver-eligibility": driverEligibility,
  });

  const result = await acceptRoute.POST(
    new Request("https://trustgo.example/api/driver/rides/accept", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId, vehicleId }),
    })
  );
  assert.equal(result.status, 403);
  assert.equal(result.body.error.code, "DRIVER_REQUIRED");
  assert.equal(updateAttempted, false);
});

test("safety utilities generate 4-digit PINs and detect route deviations and unusual stops", () => {
  const pin = safety.generateRidePin();
  assert.equal(safety.isValidRidePin(pin), true);
  assert.equal(safety.isValidRidePin("123"), false);
  assert.equal(safety.isValidRidePin("abcd"), false);

  const now = Date.now();
  const onRoute = safety.evaluateJourneySafety({
    current: { lat: 31.55, lng: 74.35 },
    pickup: { lat: 31.5, lng: 74.3 },
    destination: { lat: 31.6, lng: 74.4 },
    recentPoints: [
      { lat: 31.55, lng: 74.35, created_at: new Date(now - 60_000).toISOString() },
      { lat: 31.52, lng: 74.32, created_at: new Date(now - 2 * 60_000).toISOString() },
    ],
    nowMs: now,
  });
  assert.equal(onRoute.isRouteDeviation, false);
  assert.equal(onRoute.isUnusualStop, false);

  const followsRoadBend = safety.evaluateJourneySafety({
    current: { lat: 1, lng: 1 },
    pickup: { lat: 0, lng: 0 },
    destination: { lat: 0, lng: 2 },
    routeCoordinates: [
      { lat: 0, lng: 0 },
      { lat: 1, lng: 1 },
      { lat: 0, lng: 2 },
    ],
    recentPoints: [],
    nowMs: now,
  });
  assert.equal(followsRoadBend.isRouteDeviation, false);

  const deviatedAndStopped = safety.evaluateJourneySafety({
    current: { lat: 31.55, lng: 74.45 },
    pickup: { lat: 31.5, lng: 74.3 },
    destination: { lat: 31.6, lng: 74.4 },
    recentPoints: [
      { lat: 31.55, lng: 74.45, created_at: new Date(now - 60_000).toISOString() },
      { lat: 31.55, lng: 74.45, created_at: new Date(now - 6 * 60_000).toISOString() },
    ],
    nowMs: now,
  });
  assert.equal(deviatedAndStopped.isRouteDeviation, true);
  assert.equal(deviatedAndStopped.isUnusualStop, true);
  assert.ok(deviatedAndStopped.stoppedMinutes >= 5);
});

test("driver cannot start an accepted ride without a valid passenger Ride PIN", async () => {
  const rideId = "11111111-1111-4111-8111-111111111111";
  const driverId = "22222222-2222-4222-8222-222222222222";
  const passengerId = "33333333-3333-4333-8333-333333333333";
  let updateAttempted = false;
  let pinResult = false;
  const insertedNotifications = [];

  const ridesQuery = (data) => {
    const q = {
      select: () => q,
      eq: () => q,
      maybeSingle: async () => ({ data, error: null }),
    };
    return q;
  };

  const supabase = {
    schema: () => supabase,
    from: (table) => {
      if (table === "rides") {
        return {
          ...ridesQuery({ id: rideId, status: "accepted" }),
          update: () => {
            updateAttempted = true;
            return ridesQuery({
              id: rideId,
              passenger_id: passengerId,
              driver_id: driverId,
              status: "ongoing",
            });
          },
        };
      }
      if (table === "user_notifications") {
        return {
          insert: async (row) => {
            insertedNotifications.push(row);
            return { error: null };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
    rpc: async (fn, args) => {
      assert.equal(fn, "verify_ride_pin");
      assert.equal(args.p_ride_id, rideId);
      return { data: pinResult, error: null };
    },
  };

  const statusRoute = loadTypeScript("app/api/driver/rides/status/route.ts", {
    "@/lib/api/driver": {
      requireDriver: async () => ({ supabase, user: { id: driverId } }),
    },
    "@/lib/api/ride-transitions": transitions,
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/live-photo-verification": livePhotoVerification,
    "@/lib/safety": safety,
  });

  const missingPin = await statusRoute.PATCH(
    new Request("https://trustgo.example/api/driver/rides/status", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId, status: "ongoing" }),
    })
  );
  assert.equal(missingPin.status, 400);
  assert.equal(updateAttempted, false);

  const wrongPin = await statusRoute.PATCH(
    new Request("https://trustgo.example/api/driver/rides/status", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId, status: "ongoing", pin: "0000" }),
    })
  );
  assert.equal(wrongPin.status, 403);
  assert.equal(updateAttempted, false);

  pinResult = true;
  const validStart = await statusRoute.PATCH(
    new Request("https://trustgo.example/api/driver/rides/status", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId, status: "ongoing", pin: "4821" }),
    })
  );
  assert.equal(validStart.status, 200);
  assert.equal(updateAttempted, true);
  assert.equal(insertedNotifications.length, 1);
  assert.equal(insertedNotifications[0].type, "ride_ongoing");
});

test("SOS API validates an optional active ride and uses the persisted incident contract", async () => {
  const rideId = "11111111-1111-4111-8111-111111111111";
  const passengerId = "22222222-2222-4222-8222-222222222222";
  const outsiderId = "33333333-3333-4333-8333-333333333333";
  const driverId = "44444444-4444-4444-8444-444444444444";
  let currentUserId = outsiderId;
  let currentRole = "passenger";
  const recordedIncidents = [];

  const supabase = {
    schema: () => supabase,
    from: (table) => {
      if (table === "rides") {
        const q = {
          select: () => q,
          eq: () => q,
          maybeSingle: async () => ({
            data: {
              id: rideId,
              passenger_id: passengerId,
              driver_id: currentUserId === driverId ? driverId : null,
            },
            error: null,
          }),
        };
        return q;
      }
      if (table === "sos_incidents") {
        return {
          insert: (payload) => {
            recordedIncidents.push(payload);
            return {
              select: () => ({
                single: async () => ({
                  data: { id: "sos-1", ...payload, status: "active", created_at: "2026-12-25T16:00:00Z" },
                  error: null,
                }),
              }),
            };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };

  const sosRoute = loadTypeScript("app/api/safety/sos/route.ts", {
    "@/lib/api/auth": {
      requireAuthenticatedUser: async () => ({
        supabase,
        user: { id: currentUserId },
        profile: { id: currentUserId, role: currentRole, is_active: true },
      }),
    },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/supabase/server": {
      createServiceRoleClient: () => {
        throw new Error("not configured");
      },
    },
  });

  const outsiderResult = await sosRoute.POST(
    new Request("https://trustgo.example/api/safety/sos", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId, lat: 31.5, lng: 74.3 }),
    })
  );
  assert.equal(outsiderResult.status, 404);
  assert.equal(recordedIncidents.length, 0);

  currentUserId = passengerId;
  currentRole = "passenger";
  const driverLinkedSos = await sosRoute.POST(
    new Request("https://trustgo.example/api/safety/sos", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId, lat: 31.5, lng: 74.3 }),
    })
  );
  assert.equal(driverLinkedSos.status, 201);

  const validSos = await sosRoute.POST(
    new Request("https://trustgo.example/api/safety/sos", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId, lat: 31.5, lng: 74.3, notes: "Need help" }),
    })
  );
  assert.equal(validSos.status, 201);
  assert.equal(validSos.body.data.confirmed, true);
  assert.equal(recordedIncidents.length, 2);
  assert.equal(recordedIncidents[1].message, "Need help");
  assert.equal(recordedIncidents[1].reporter_id, passengerId);
  assert.equal(recordedIncidents[1].latitude, 31.5);
  assert.equal(recordedIncidents[1].longitude, 74.3);
  assert.equal("triggered_by" in recordedIncidents[1], false);

  const noContextSos = await sosRoute.POST(
    new Request("https://trustgo.example/api/safety/sos", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ notes: "Need help, location unavailable" }),
    })
  );
  assert.equal(noContextSos.status, 201);
  assert.equal(recordedIncidents[2].ride_id, null);
  assert.equal(recordedIncidents[2].latitude, null);
  assert.equal(recordedIncidents[2].longitude, null);

  currentUserId = driverId;
  currentRole = "driver";
  const driverSos = await sosRoute.POST(
    new Request("https://trustgo.example/api/safety/sos", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId, notes: "Driver needs help" }),
    })
  );
  assert.equal(driverSos.status, 201);
  assert.equal(recordedIncidents[3].reporter_id, driverId);
  assert.equal(recordedIncidents[3].ride_id, rideId);
});

test("journey monitor records location points and raises route deviation alerts", async () => {
  const rideId = "11111111-1111-4111-8111-111111111111";
  const driverId = "22222222-2222-4222-8222-222222222222";
  const passengerId = "33333333-3333-4333-8333-333333333333";
  const createdAlerts = [];
  const createdNotifications = [];
  let insertedPointCount = 0;
  let actorId = driverId;

  const supabase = {
    schema: () => supabase,
    from: (table) => {
      if (table === "rides") {
        const q = {
          select: () => q,
          eq: () => q,
          maybeSingle: async () => ({
            data: {
              id: rideId,
              passenger_id: passengerId,
              driver_id: driverId,
              status: "ongoing",
              pickup_latitude: 31.5,
              pickup_longitude: 74.3,
              destination_latitude: 31.6,
              destination_longitude: 74.4,
              route_coordinates: [[74.3, 31.5], [74.4, 31.6]],
            },
            error: null,
          }),
        };
        return q;
      }
      if (table === "ride_location_points") {
        const q = {
          insert: async () => {
            insertedPointCount += 1;
            return { error: null };
          },
          select: () => q,
          eq: () => q,
          order: () => q,
          limit: async () => ({
            data: [
              { latitude: 31.55, longitude: 74.45, created_at: new Date().toISOString() },
            ],
            error: null,
          }),
        };
        return q;
      }
      if (table === "safety_alerts") {
        const readQuery = {
          select: () => readQuery,
          eq: () => readQuery,
          is: () => readQuery,
          limit: () => readQuery,
          maybeSingle: async () => ({ data: null, error: null }),
        };
        return {
          ...readQuery,
          insert: async (payload) => {
            createdAlerts.push(payload);
            return { error: null };
          },
        };
      }
      if (table === "user_notifications") {
        return {
          insert: async (payload) => {
            createdNotifications.push(payload);
            return { error: null };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };

  const monitorRoute = loadTypeScript("app/api/safety/monitor/route.ts", {
    "@/lib/api/auth": {
      requireAuthenticatedUser: async () => ({
        supabase,
        user: { id: actorId },
        profile: {
          id: actorId,
          role: actorId === driverId ? "driver" : "passenger",
          is_active: true,
        },
      }),
    },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/live-photo-verification": livePhotoVerification,
    "@/lib/safety": safety,
  });

  const res = await monitorRoute.POST(
    new Request("https://trustgo.example/api/safety/monitor", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId, lat: 31.55, lng: 74.45, accuracy: 18, capturedAt: new Date().toISOString() }),
    })
  );
  assert.equal(res.status, 200);
  assert.equal(res.body.data.evaluation.isRouteDeviation, true);
  assert.equal(createdAlerts.length, 1);
  assert.equal(createdAlerts[0].alert_type, "route_deviation");
  assert.equal(createdNotifications.length, 1);
  assert.equal(createdNotifications[0].user_id, passengerId);

  actorId = passengerId;
  const passengerPoint = await monitorRoute.POST(
    new Request("https://trustgo.example/api/safety/monitor", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId, lat: 31.55, lng: 74.45, accuracy: 18, capturedAt: new Date().toISOString() }),
    })
  );
  assert.equal(passengerPoint.status, 403);
  assert.equal(passengerPoint.body.error.code, "DRIVER_REQUIRED");
  assert.equal(insertedPointCount, 1);
});

test("journey monitor does not repeat an open route deviation alert but allows a new one after acknowledgement", async () => {
  const rideId = "11111111-1111-4111-8111-111111111111";
  const driverId = "22222222-2222-4222-8222-222222222222";
  const passengerId = "33333333-3333-4333-8333-333333333333";
  const storedAlerts = [];
  const createdNotifications = [];

  const supabase = {
    schema: () => supabase,
    from: (table) => {
      if (table === "rides") {
        const q = {
          select: () => q,
          eq: () => q,
          maybeSingle: async () => ({
            data: {
              id: rideId,
              passenger_id: passengerId,
              driver_id: driverId,
              status: "ongoing",
              pickup_latitude: 31.5,
              pickup_longitude: 74.3,
              destination_latitude: 31.6,
              destination_longitude: 74.4,
            },
            error: null,
          }),
        };
        return q;
      }
      if (table === "ride_location_points") {
        const q = {
          insert: async () => ({ error: null }),
          select: () => q,
          eq: () => q,
          order: () => q,
          limit: async () => ({
            data: [
              { latitude: 31.55, longitude: 74.8, created_at: new Date().toISOString() },
            ],
            error: null,
          }),
        };
        return q;
      }
      if (table === "safety_alerts") {
        const criteria = {};
        const readQuery = {
          select: () => readQuery,
          eq: (column, value) => {
            criteria[column] = value;
            return readQuery;
          },
          is: (column, value) => {
            criteria[column] = value;
            return readQuery;
          },
          limit: () => readQuery,
          maybeSingle: async () => {
            const match = storedAlerts.find((alert) =>
              Object.entries(criteria).every(([column, value]) => alert[column] === value)
            );
            return { data: match ? { id: match.id } : null, error: null };
          },
          insert: async (payload) => {
            storedAlerts.push({ id: `alert-${storedAlerts.length + 1}`, acknowledged_at: null, ...payload });
            return { error: null };
          },
        };
        return readQuery;
      }
      if (table === "user_notifications") {
        return {
          insert: async (payload) => {
            createdNotifications.push(payload);
            return { error: null };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };

  const monitorRoute = loadTypeScript("app/api/safety/monitor/route.ts", {
    "@/lib/api/auth": {
      requireAuthenticatedUser: async () => ({
        supabase,
        user: { id: driverId },
        profile: { id: driverId, role: "driver", is_active: true },
      }),
    },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/live-photo-verification": livePhotoVerification,
    "@/lib/safety": safety,
  });

  const sendPing = (lat, lng) =>
    monitorRoute.POST(
      new Request("https://trustgo.example/api/safety/monitor", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rideId, lat, lng, accuracy: 18, capturedAt: new Date().toISOString() }),
      })
    );

  // Two pings while the route deviation is still true and the alert is open.
  const firstRes = await sendPing(31.55, 74.8);
  assert.equal(firstRes.status, 200);
  assert.equal(firstRes.body.data.evaluation.isRouteDeviation, true);
  const secondRes = await sendPing(31.56, 74.81);
  assert.equal(secondRes.status, 200);
  assert.equal(secondRes.body.data.evaluation.isRouteDeviation, true);
  assert.equal(secondRes.body.data.createdAlerts.length, 0);
  assert.equal(storedAlerts.length, 1);
  assert.equal(storedAlerts[0].alert_type, "route_deviation");
  assert.equal(storedAlerts[0].acknowledged_at, null);
  assert.equal(createdNotifications.length, 1);

  // Admin acknowledges the alert, then a new ping raises a new alert.
  storedAlerts[0].acknowledged_at = new Date().toISOString();
  const thirdRes = await sendPing(31.57, 74.82);
  assert.equal(thirdRes.status, 200);
  assert.equal(thirdRes.body.data.createdAlerts.length, 1);
  assert.equal(storedAlerts.length, 2);
  assert.equal(storedAlerts[1].alert_type, "route_deviation");
  assert.equal(storedAlerts[1].acknowledged_at, null);
  assert.equal(createdNotifications.length, 2);
});

test("admin safety PATCH updates SOS incident and records an admin audit entry", async () => {
  const incidentId = "11111111-1111-4111-8111-111111111111";
  const adminId = "22222222-2222-4222-8222-222222222222";
  const auditCalls = [];
  let updatePayload = null;

  const supabase = {
    schema: () => supabase,
    from: (table) => {
      assert.equal(table, "sos_incidents");
      const q = {
        update: (payload) => {
          updatePayload = payload;
          return q;
        },
        eq: () => q,
        select: () => q,
        maybeSingle: async () => ({
          data: {
            id: incidentId,
            ride_id: null,
            reporter_id: "33333333-3333-4333-8333-333333333333",
            latitude: null,
            longitude: null,
            message: "Need help",
            status: "resolved",
            acknowledged_by: adminId,
            acknowledged_at: "2026-12-25T16:10:00Z",
            resolved_at: "2026-12-25T16:10:00Z",
            created_at: "2026-12-25T16:00:00Z",
          },
          error: null,
        }),
      };
      return q;
    },
  };

  const adminSafetyRoute = loadTypeScript("app/api/admin/safety/route.ts", {
    "@/lib/api/auth": {
      requireAdmin: async () => ({ supabase, user: { id: adminId } }),
    },
    "@/lib/api/audit": {
      recordAdminAuditLog: async (_sb, _adminId, action, targetType, targetId, details) => {
        auditCalls.push({ action, targetType, targetId, details });
      },
    },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/live-photo-verification": livePhotoVerification,
    "@/lib/supabase/live-verification-storage": {
      createPrivateLivePhotoSignedUrl: async () => ({ data: null, error: null }),
    },
    "@/lib/supabase/server": {
      createServiceRoleClient: () => {
        throw new Error("not configured");
      },
    },
  });

  const res = await adminSafetyRoute.PATCH(
    new Request("https://trustgo.example/api/admin/safety", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        incidentId,
        status: "resolved",
        resolutionNotes: "Confirmed safe with passenger",
      }),
    })
  );
  assert.equal(res.status, 200);
  assert.equal(res.body.data.incident.status, "resolved");
  assert.equal(updatePayload.status, "resolved");
  assert.equal(updatePayload.acknowledged_by, adminId);
  assert.equal("resolved_by" in updatePayload, false);
  assert.equal("resolution_notes" in updatePayload, false);
  assert.equal(res.body.data.incident.notes, "Need help");
  assert.equal(res.body.data.incident.resolution_notes, "Confirmed safe with passenger");
  assert.deepEqual(auditCalls, [
    {
      action: "sos_resolved",
      targetType: "sos_incident",
      targetId: incidentId,
      details: { resolutionNotes: "Confirmed safe with passenger" },
    },
  ]);
});

test("admin safety GET reads only live columns and derives alert state and location", async () => {
  const adminId = "22222222-2222-4222-8222-222222222222";
  const userId = "33333333-3333-4333-8333-333333333333";
  const sosRideId = "44444444-4444-4444-8444-444444444444";
  const pointRideId = "55555555-5555-4555-8555-555555555555";
  const selectedColumns = [];

  const supabase = {
    schema: () => supabase,
    from: (table) => {
      let selectStr = "";
      const q = {
        select: (cols) => {
          selectStr = cols;
          selectedColumns.push({ table, cols });
          return q;
        },
        order: () => q,
        limit: () => q,
        in: () => q,
        eq: () => q,
        then: (resolve) => {
          if (table === "sos_incidents" && selectStr.includes("reporter_id")) {
            resolve({
              data: [
                {
                  id: "inc-1",
                  ride_id: sosRideId,
                  reporter_id: userId,
                  latitude: 32.1,
                  longitude: 75.2,
                  message: "Need help",
                  status: "active",
                  acknowledged_by: null,
                  acknowledged_at: null,
                  resolved_at: null,
                  created_at: "2026-12-25T16:00:00Z",
                },
              ],
              error: null,
            });
          } else if (table === "sos_incidents") {
            resolve({
              data: [
                {
                  ride_id: sosRideId,
                  latitude: 32.1,
                  longitude: 75.2,
                  created_at: "2026-12-25T16:00:00Z",
                },
              ],
              error: null,
            });
          } else if (table === "safety_alerts") {
            resolve({
              data: [
                {
                  id: "alert-1",
                  ride_id: sosRideId,
                  alert_type: "sos",
                  severity: "critical",
                  title: "SOS Emergency",
                  message: "Need help",
                  metadata: { message: "Need help" },
                  acknowledged_at: "2026-12-25T16:05:00Z",
                  created_at: "2026-12-25T16:00:00Z",
                },
                {
                  id: "alert-2",
                  ride_id: pointRideId,
                  alert_type: "route_deviation",
                  severity: "warning",
                  title: "Route Deviation Alert",
                  message: "Off route",
                  metadata: { message: "Off route" },
                  acknowledged_at: null,
                  created_at: "2026-12-25T15:00:00Z",
                },
              ],
              error: null,
            });
          } else if (table === "users") {
            resolve({
              data: [{ id: userId, full_name: "Ali", phone: "+923001234567", role: "passenger" }],
              error: null,
            });
          } else if (table === "ride_location_points") {
            resolve({
              data: [
                {
                  ride_id: pointRideId,
                  latitude: 31.5,
                  longitude: 74.3,
                  created_at: "2026-12-25T15:00:00Z",
                },
              ],
              error: null,
            });
          } else if (table === "admin_audit_logs") {
            resolve({ data: [], error: null });
          } else {
            throw new Error(`Unexpected table: ${table}`);
          }
        },
      };
      return q;
    },
  };

  const adminSafetyRoute = loadTypeScript("app/api/admin/safety/route.ts", {
    "@/lib/api/auth": {
      requireAdmin: async () => ({ supabase, user: { id: adminId } }),
    },
    "@/lib/api/audit": { recordAdminAuditLog: async () => {} },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/live-photo-verification": livePhotoVerification,
    "@/lib/supabase/live-verification-storage": {
      createPrivateLivePhotoSignedUrl: async () => ({ data: null, error: null }),
    },
    "@/lib/supabase/server": {
      createServiceRoleClient: () => {
        throw new Error("not configured");
      },
    },
  });

  const res = await adminSafetyRoute.GET(
    new Request("https://trustgo.example/api/admin/safety")
  );
  assert.equal(res.status, 200);

  for (const { table, cols } of selectedColumns) {
    if (table !== "sos_incidents" && table !== "safety_alerts") continue;
    if (table === "sos_incidents" && cols.includes("reporter_id")) {
      assert.ok(cols.includes("message"));
      assert.equal(cols.includes("triggered_by"), false);
      assert.equal(cols.includes("trigger_role"), false);
    }
    if (table === "safety_alerts") {
      assert.ok(cols.includes("metadata"));
      assert.ok(cols.includes("message"));
      assert.equal(cols.includes("latitude"), false);
      assert.equal(cols.includes("details"), false);
    }
    assert.equal(cols.includes("details, acknowledged,"), false);
  }

  const incident = res.body.data.incidents[0];
  assert.equal(incident.notes, "Need help");
  assert.equal(incident.resolution_notes, null);
  assert.equal(incident.triggeredByName, "Ali");

  const sosAlert = res.body.data.alerts.find((a) => a.id === "alert-1");
  assert.equal(sosAlert.alert_type, "sos");
  assert.equal(sosAlert.acknowledged, true);
  assert.equal(sosAlert.latitude, 32.1);
  assert.equal(sosAlert.longitude, 75.2);

  const pointAlert = res.body.data.alerts.find((a) => a.id === "alert-2");
  assert.equal(pointAlert.acknowledged, false);
  assert.equal(pointAlert.latitude, 31.5);
  assert.equal(pointAlert.longitude, 74.3);
});

test("trusted contacts and live journey share APIs validate ownership and tokens", async () => {
  const passengerId = "11111111-1111-4111-8111-111111111111";
  const rideId = "22222222-2222-4222-8222-222222222222";
  const contactId = "33333333-3333-4333-8333-333333333333";

  const contactsSupabase = {
    schema: () => contactsSupabase,
    from: (table) => {
      assert.equal(table, "trusted_contacts");
      const q = {
        select: () => q,
        eq: () => q,
        order: async () => ({ data: [], error: null }),
        insert: (payload) => ({
          select: () => ({
            single: async () => ({
              data: { id: contactId, ...payload, created_at: "2026-12-25T16:15:00Z" },
              error: null,
            }),
          }),
        }),
        delete: () => q,
        maybeSingle: async () => ({ data: { id: contactId }, error: null }),
      };
      return q;
    },
  };

  const contactsRoute = loadTypeScript("app/api/passenger/trusted-contacts/route.ts", {
    "@/lib/api/passenger": {
      requirePassenger: async () => ({
        supabase: contactsSupabase,
        user: { id: passengerId },
      }),
    },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/supabase/server": {
      createServiceRoleClient: () => {
        throw new Error("not configured");
      },
    },
  });

  const badContact = await contactsRoute.POST(
    new Request("https://trustgo.example/api/passenger/trusted-contacts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Sister", phone: "123" }),
    })
  );
  assert.equal(badContact.status, 400);

  const createdContact = await contactsRoute.POST(
    new Request("https://trustgo.example/api/passenger/trusted-contacts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Ayesha",
        phone: "+923001234567",
        relationship: "Sister",
      }),
    })
  );
  assert.equal(createdContact.status, 201);
  assert.equal(createdContact.body.data.contact.name, "Ayesha");

  const shareSupabase = {
    schema: () => shareSupabase,
    rpc: async (functionName, parameters) => {
      if (functionName === "create_ride_share") {
        assert.deepEqual(parameters, { p_ride_id: rideId });
        return {
          data: [{
            share_token: "mocked-share-token-with-sufficient-length",
            share_expires_at: "2025-01-02T00:00:00.000Z",
          }],
          error: null,
        };
      }
      if (functionName === "revoke_ride_share") {
        assert.deepEqual(parameters, { p_ride_id: rideId });
        return { data: true, error: null };
      }
      throw new Error(`Unexpected RPC: ${functionName}`);
    },
  };

  const shareRoute = loadTypeScript("app/api/rides/share/route.ts", {
    "@/lib/api/passenger": {
      requirePassenger: async () => ({
        supabase: shareSupabase,
        user: { id: passengerId },
      }),
    },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/supabase/server": {
      createServiceRoleClient: () => {
        throw new Error("not configured");
      },
    },
  });

  const shareRes = await shareRoute.POST(
    new Request("https://trustgo.example/api/rides/share", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId }),
    })
  );
  assert.equal(shareRes.status, 200);
  assert.ok(shareRes.body.data.shareToken.length >= 16);
  assert.equal(shareRes.body.data.expiresAt, "2025-01-02T00:00:00.000Z");

  const revokedShare = await shareRoute.DELETE(
    new Request("https://trustgo.example/api/rides/share", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId }),
    })
  );
  assert.equal(revokedShare.status, 200);
  assert.equal(revokedShare.body.data.revoked, true);

  const publicShareRoute = loadTypeScript("app/api/share/[token]/route.ts", {
    "@/lib/supabase/server": {
      createClient: async () => ({
        schema: () => ({
          rpc: async () => ({
            data: [{ ride_id: rideId, status: "accepted", active_sos: false }],
            error: null,
          }),
        }),
      }),
    },
    "@/lib/api/response": response,
  });

  const badToken = await publicShareRoute.GET(
    new Request("https://trustgo.example/api/share/short"),
    { params: Promise.resolve({ token: "short" }) }
  );
  assert.equal(badToken.status, 400);

  const okToken = await publicShareRoute.GET(
    new Request(`https://trustgo.example/api/share/${shareRes.body.data.shareToken}`),
    { params: Promise.resolve({ token: shareRes.body.data.shareToken }) }
  );
  assert.equal(okToken.status, 200);
  assert.equal(okToken.body.data.journey.ride_id, rideId);
});

test("auth/me returns persisted profile role and rides/config reports actionable fare errors", async () => {
  const userId = "11111111-1111-4111-8111-111111111111";
  const profileRow = {
    id: userId,
    full_name: "Sara Ali",
    email: "sara@example.com",
    phone: "+923001112233",
    role: "passenger",
    gender: "female",
    gender_verified: false,
    is_active: true,
  };
  const meSupabase = {
    schema: () => meSupabase,
    from: (table) => {
      assert.equal(table, "users");
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({ data: profileRow, error: null }),
      };
      return q;
    },
  };
  const meRoute = loadTypeScript("app/api/auth/me/route.ts", {
    "@/lib/api/auth": {
      requireAuthenticatedUser: async () => ({
        supabase: meSupabase,
        user: { id: userId },
        profile: { id: userId, role: "passenger", is_active: true },
      }),
    },
    "@/lib/api/response": response,
  });

  const meRes = await meRoute.GET(new Request("https://trustgo.example/api/auth/me"));
  assert.equal(meRes.status, 200);
  assert.equal(meRes.body.data.profile.role, "passenger");
  assert.equal(meRes.headers.get("Cache-Control"), "private, no-store");

  let fareRows = validFareRows;
  const configSupabase = {
    schema: () => configSupabase,
    from: (table) => {
      assert.equal(table, "ride_fare_configs");
      const q = {
        select: () => q,
        eq: () => q,
        order: async () => ({ data: fareRows, error: null }),
      };
      return q;
    },
  };
  const configRoute = loadTypeScript("app/api/rides/config/route.ts", {
    "@/lib/api/passenger": {
      requirePassenger: async () => ({ supabase: configSupabase, user: { id: userId } }),
    },
    "@/lib/api/response": response,
    "@/lib/pricing": pricing,
  });

  const validConfigRes = await configRoute.GET(
    new Request("https://trustgo.example/api/rides/config")
  );
  assert.equal(validConfigRes.status, 200);
  assert.equal(validConfigRes.body.data.categories.length, 3);

  fareRows = [];
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    const missingConfigRes = await configRoute.GET(
      new Request("https://trustgo.example/api/rides/config")
    );
    assert.equal(missingConfigRes.status, 503);
    assert.equal(missingConfigRes.body.error.code, "FARE_CONFIG_INVALID");
    assert.match(missingConfigRes.body.error.message, /004_reconcile_passenger_fare_config/);
  } finally {
    console.error = originalConsoleError;
  }
});

test("end-to-end TrustGO workflow: verification -> admin approval -> booking -> PIN -> SOS -> completion", async () => {
  const passengerId = "11111111-1111-4111-8111-111111111111";
  const driverId = "22222222-2222-4222-8222-222222222222";
  const adminId = "33333333-3333-4333-8333-333333333333";
  const vehicleId = "44444444-4444-4444-8444-444444444444";
  const applicationId = "55555555-5555-4555-8555-555555555555";
  const rideId = "66666666-6666-4666-8666-666666666666";
  const incidentId = "77777777-7777-4777-8777-777777777777";

  const dbState = {
    users: {
      [passengerId]: { id: passengerId, role: "passenger", gender: "female", gender_verified: false, accept_male_passengers: false, is_active: true },
      [driverId]: { id: driverId, role: "driver", gender: "female", gender_verified: false, accept_male_passengers: false, is_active: true },
    },
    vehicle: { id: vehicleId, driver_id: driverId, vehicle_type: "Standard", is_verified: false },
    application: null,
    documents: [],
    location: null,
    ride: null,
    pinCode: null,
    sos: null,
    alerts: [],
    notifications: [],
  };

  let currentActorId = driverId;
  let currentActorRole = "driver";

  const makeMockSupabase = () => ({
    schema: () => makeMockSupabase(),
    from: (table) => {
      if (table === "vehicles") {
        const filters = {};
        const q = {
          select: () => q,
          eq: (c, v) => { filters[c] = v; return q; },
          limit: () => q,
          maybeSingle: async () => ({
            data:
              dbState.vehicle &&
              (!Object.hasOwn(filters, "is_verified") || dbState.vehicle.is_verified === filters.is_verified)
                ? dbState.vehicle
                : null,
            error: null,
          }),
        };
        return q;
      }
      if (table === "driver_verification_applications") {
        const filters = {};
        const q = {
          select: () => q,
          eq: (c, v) => { filters[c] = v; return q; },
          in: (c, v) => { filters[c] = v; return q; },
          order: () => q,
          limit: () => q,
          maybeSingle: async () => ({
            data:
              dbState.application &&
              (!filters.status || (Array.isArray(filters.status)
                ? filters.status.includes(dbState.application.status)
                : dbState.application.status === filters.status))
                ? dbState.application
                : null,
            error: null,
          }),
          insert: (payload) => {
            dbState.application = { id: applicationId, ...payload };
            return { select: () => ({ single: async () => ({ data: dbState.application, error: null }) }) };
          },
        };
        return q;
      }
      if (table === "driver_verification_documents") {
        return {
          select: () => ({ eq: async () => ({ data: dbState.documents, error: null }) }),
          insert: (payload) => {
            const doc = { id: `doc-${dbState.documents.length + 1}`, ...payload, created_at: new Date().toISOString() };
            dbState.documents.push(doc);
            return { select: () => ({ single: async () => ({ data: doc, error: null }) }) };
          },
        };
      }
      if (table === "users") {
        let targetId = currentActorId;
        let updatePayload = null;
        const q = {
          select: () => q,
          eq: (c, v) => { if (c === "id") targetId = v; return q; },
          update: (payload) => { updatePayload = payload; return q; },
          maybeSingle: async () => {
            if (updatePayload && dbState.users[targetId]) {
              Object.assign(dbState.users[targetId], updatePayload);
            }
            return { data: dbState.users[targetId] ?? null, error: null };
          },
        };
        return q;
      }
      if (table === "driver_locations") {
        const q = {
          select: () => q,
          eq: () => q,
          upsert: (payload) => {
            dbState.location = payload;
            return { select: () => ({ single: async () => ({ data: payload, error: null }) }) };
          },
          maybeSingle: async () => ({ data: dbState.location, error: null }),
        };
        return q;
      }
      if (table === "ride_fare_configs") {
        return { select: () => ({ eq: async () => ({ data: validFareRows, error: null }) }) };
      }
      if (table === "rides") {
        const filters = {};
        let pendingUpdate = null;
        const q = {
          select: () => q,
          eq: (c, v) => { filters[c] = v; return q; },
          in: () => q,
          is: () => q,
          order: () => q,
          limit: () => q,
          insert: (payload) => {
            dbState.ride = { id: rideId, ...payload };
            return { select: () => ({ single: async () => ({ data: dbState.ride, error: null }) }) };
          },
          update: (payload) => {
            pendingUpdate = payload;
            return q;
          },
          maybeSingle: async () => {
            if (!dbState.ride) return { data: null, error: null };
            if (filters.status && dbState.ride.status !== filters.status) {
              return { data: null, error: null };
            }
            if (filters.driver_id && dbState.ride.driver_id !== filters.driver_id) {
              return { data: null, error: null };
            }
            if (pendingUpdate) {
              Object.assign(dbState.ride, pendingUpdate);
            }
            return { data: dbState.ride, error: null };
          },
          then: (resolve) =>
            resolve({
              data: dbState.ride ? [dbState.ride] : [],
              error: null,
            }),
        };
        return q;
      }
      if (table === "ride_pins") {
        const q = {
          select: () => q,
          eq: () => q,
          maybeSingle: async () => ({
            data: dbState.pinCode ? { pin_code: dbState.pinCode, verified_at: null } : null,
            error: null,
          }),
          insert: (payload) => {
            dbState.pinCode = payload.pin_code;
            return {
              select: () => ({
                single: async () => ({
                  data: { pin_code: dbState.pinCode, verified_at: null },
                  error: null,
                }),
              }),
            };
          },
        };
        return q;
      }
      if (table === "ride_location_points") {
        const q = {
          insert: async () => ({ error: null }),
          select: () => q,
          eq: () => q,
          order: () => q,
          limit: async () => ({
            data: [{ latitude: 31.55, longitude: 74.35, created_at: new Date().toISOString() }],
            error: null,
          }),
        };
        return q;
      }
      if (table === "sos_incidents") {
        const q = {
          insert: (payload) => {
            dbState.sos = { id: incidentId, ...payload, status: "active", created_at: new Date().toISOString() };
            return { select: () => ({ single: async () => ({ data: dbState.sos, error: null }) }) };
          },
          update: (payload) => {
            Object.assign(dbState.sos, payload);
            return q;
          },
          eq: () => q,
          select: () => q,
          maybeSingle: async () => ({ data: dbState.sos, error: null }),
        };
        return q;
      }
      if (table === "safety_alerts") {
        return {
          insert: async (payload) => {
            dbState.alerts.push(payload);
            return { error: null };
          },
        };
      }
      if (table === "user_notifications") {
        return {
          insert: async (payload) => {
            dbState.notifications.push(payload);
            return { error: null };
          },
        };
      }
      if (table === "ride_driver_rejections") {
        const q = { select: () => q, eq: () => q, then: (resolve) => resolve({ data: [], error: null }) };
        return q;
      }
      throw new Error(`Unexpected table: ${table}`);
    },
    rpc: async (fn, args) => {
      if (fn === "create_ride_booking") {
        dbState.ride = {
          id: rideId,
          passenger_id: args.p_passenger_id,
          driver_id: null,
          vehicle_id: null,
          pickup_address: args.p_pickup_address,
          destination_address: args.p_destination_address,
          ride_category: args.p_ride_category,
          ride_type: args.p_ride_category,
          driver_gender_preference: args.p_driver_gender_preference,
          distance_km: args.p_distance_km,
          final_fare: 730,
          payment_method: args.p_payment_method,
          status: "pending",
        };
        return { data: dbState.ride, error: null };
      }
      if (fn === "review_driver_verification_application") {
        dbState.application.status = args.p_decision;
        if (args.p_decision === "approved") dbState.vehicle.is_verified = true;
        return { data: dbState.application, error: null };
      }
      if (fn === "submit_driver_verification_application") {
        if (!dbState.application || dbState.application.status !== "draft") {
          return { data: null, error: { message: "Only your own draft application can be submitted." } };
        }
        const present = new Set(dbState.documents.map((document) => document.document_type));
        if (driverVerification.REQUIRED_DRIVER_DOCUMENT_TYPES.some((type) => !present.has(type))) {
          return { data: null, error: { message: "All six required verification documents must be uploaded before submission." } };
        }
        dbState.application.status = "pending";
        dbState.application.submitted_at = new Date().toISOString();
        return { data: dbState.application, error: null };
      }
      if (fn === "verify_ride_pin") {
        return { data: args.p_pin === dbState.pinCode, error: null };
      }
      if (fn === "create_ride_pin") {
        dbState.pinCode = args.p_pin;
        return { data: true, error: null };
      }
      if (fn === "driver_matches_ride_gender") {
        return { data: true, error: null };
      }
      if (fn === "get_driver_earnings_summary") {
        return { data: [{ completed_rides: 0, paid_rides: 0, total_paid_fares: 0 }], error: null };
      }
      throw new Error(`Unexpected RPC: ${fn}`);
    },
  });

  const sb = makeMockSupabase();
  const sharedMocks = {
    "@/lib/api/auth": {
      requireAuthenticatedUser: async () => ({
        supabase: sb,
        user: { id: currentActorId },
        profile: { id: currentActorId, role: currentActorRole, is_active: true },
      }),
      requireAdmin: async () => ({ supabase: sb, user: { id: adminId } }),
    },
    "@/lib/api/driver": {
      requireDriver: async () => ({ supabase: sb, user: { id: driverId } }),
    },
    "@/lib/api/passenger": {
      requirePassenger: async () => ({ supabase: sb, user: { id: passengerId } }),
    },
    "@/lib/api/audit": { recordAdminAuditLog: async () => {} },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/api/ride-transitions": transitions,
    "@/lib/driver-eligibility": driverEligibility,
    "@/lib/driver-verification": driverVerification,
    "@/lib/live-photo-verification": livePhotoVerification,
    "@/lib/supabase/live-verification-storage": {
      createPrivateLivePhotoSignedUrl: async () => ({ data: null, error: null }),
    },
    "@/lib/pricing": pricing,
    "@/lib/safety": safety,
    "@/lib/geo": geo,
    "@/lib/supabase/server": {
      createServiceRoleClient: () => sb,
    },
    "next/server": {},
    "@/lib/supabase/driver-verification-storage": {
      uploadPrivateDriverDocument: async () => ({ error: null }),
      removePrivateDriverDocument: async () => ({ error: null }),
      createPrivateDriverDocumentSignedUrl: async () => ({ data: { signedUrl: "https://storage.example/doc" }, error: null }),
      describeDriverDocumentStorageError: driverVerificationStorage.describeDriverDocumentStorageError,
    },
  };

  // 1. Uploading six documents creates a private draft; it is not reviewable or eligible online.
  const docsRoute = loadTypeScript("app/api/driver/verification/documents/route.ts", sharedMocks);
  const locationRoute = loadTypeScript("app/api/driver/location/route.ts", sharedMocks);
  const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  for (const docType of driverVerification.REQUIRED_DRIVER_DOCUMENT_TYPES) {
    const fd = new FormData();
    fd.set("vehicleId", vehicleId);
    fd.set("documentType", docType);
    fd.set("file", new File([jpegBytes], `${docType}.jpg`, { type: "image/jpeg" }));
    const upRes = await docsRoute.POST(new Request("https://trustgo.example/api/driver/verification/documents", { method: "POST", body: fd }));
    assert.equal(upRes.status, 201);
  }
  const blockedOnline = await locationRoute.PUT(
    new Request("https://trustgo.example/api/driver/location", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ lat: 31.52, lng: 74.35, online: true, available: true }),
    })
  );
  assert.equal(blockedOnline.status, 403);

  const submitVerificationRoute = loadTypeScript(
    "app/api/driver/verification/submit/route.ts",
    sharedMocks
  );
  const submittedApplication = await submitVerificationRoute.POST(
    new Request("https://trustgo.example/api/driver/verification/submit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ applicationId }),
    })
  );
  assert.equal(submittedApplication.status, 200);
  assert.equal(dbState.application.status, "pending");

  // 2. Admin approves driver & verifies gender -> driver goes online
  const decisionRoute = loadTypeScript("app/api/admin/drivers/decision/route.ts", sharedMocks);
  const genderRoute = loadTypeScript("app/api/admin/drivers/gender-verification/route.ts", sharedMocks);
  const approveRes = await decisionRoute.PATCH(
    new Request("https://trustgo.example/api/admin/drivers/decision", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ applicationId, decision: "approved" }),
    })
  );
  assert.equal(approveRes.status, 200);
  const genderRes = await genderRoute.PATCH(
    new Request("https://trustgo.example/api/admin/drivers/gender-verification", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ driverId, genderVerified: true }),
    })
  );
  assert.equal(genderRes.status, 200);

  const onlineRes = await locationRoute.PUT(
    new Request("https://trustgo.example/api/driver/location", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ lat: 31.52, lng: 74.35, online: true, available: true }),
    })
  );
  assert.equal(onlineRes.status, 200);

  // 3. Passenger books Women Driver ride & gets Ride PIN; driver sees & accepts
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({
      code: "Ok",
      routes: [{
        distance: 18000,
        duration: 900,
        geometry: { coordinates: [[74.3, 31.5], [74.4, 31.6]] },
      }],
    }),
  });
  try {
    const bookRoute = loadTypeScript("app/api/rides/book/route.ts", sharedMocks);
    const bookRes = await bookRoute.POST(
      new Request("https://trustgo.example/api/rides/book", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          pickup: { name: "UET Lahore", lat: 31.5, lng: 74.3 },
          destination: { name: "Gulberg", lat: 31.6, lng: 74.4 },
          rideCategory: "Standard",
          driverGenderPreference: "female",
          paymentMethod: "cash",
        }),
      })
    );
    assert.equal(bookRes.status, 201);
    assert.equal(bookRes.body.data.booking.final_fare, 730);

    const pinRoute = loadTypeScript("app/api/rides/pin/route.ts", sharedMocks);
    const pinRes = await pinRoute.GET(new Request(`https://trustgo.example/api/rides/pin?rideId=${rideId}`));
    assert.equal(pinRes.status, 200);
    const generatedPin = pinRes.body.data.pinCode;

    const driverRidesRoute = loadTypeScript("app/api/driver/rides/route.ts", sharedMocks);
    const pendingList = await driverRidesRoute.GET(new Request("https://trustgo.example/api/driver/rides"));
    assert.equal(pendingList.body.data.pendingRides.length, 1);

    const acceptRoute = loadTypeScript("app/api/driver/rides/accept/route.ts", sharedMocks);
    const acceptRes = await acceptRoute.POST(
      new Request("https://trustgo.example/api/driver/rides/accept", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rideId, vehicleId }),
      })
    );
    assert.equal(acceptRes.status, 200);

    // 4. Driver verifies PIN to start -> safety monitor -> SOS -> admin resolves -> complete ride
    const statusRoute = loadTypeScript("app/api/driver/rides/status/route.ts", sharedMocks);
    const startRes = await statusRoute.PATCH(
      new Request("https://trustgo.example/api/driver/rides/status", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rideId, status: "ongoing", pin: generatedPin }),
      })
    );
    assert.equal(startRes.status, 200);
    assert.equal(startRes.body.data.booking.status, "ongoing");

    currentActorId = passengerId;
    currentActorRole = "passenger";
    const sosRoute = loadTypeScript("app/api/safety/sos/route.ts", sharedMocks);
    const sosRes = await sosRoute.POST(
      new Request("https://trustgo.example/api/safety/sos", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rideId, lat: 31.55, lng: 74.35, notes: "Emergency check" }),
      })
    );
    assert.equal(sosRes.status, 201);
    assert.equal(sosRes.body.data.confirmed, true);

    const adminSafetyRoute = loadTypeScript("app/api/admin/safety/route.ts", sharedMocks);
    const resolveRes = await adminSafetyRoute.PATCH(
      new Request("https://trustgo.example/api/admin/safety", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ incidentId, status: "resolved", resolutionNotes: "Passenger safe" }),
      })
    );
    assert.equal(resolveRes.status, 200);

    const completeRes = await statusRoute.PATCH(
      new Request("https://trustgo.example/api/driver/rides/status", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rideId, status: "completed" }),
      })
    );
    assert.equal(completeRes.status, 409);
    assert.match(completeRes.body.error.message, /passenger confirmation/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("assigned driver location is private, passenger-scoped, and returned from the active-ride RPC", async () => {
  const rideId = "11111111-1111-4111-8111-111111111111";
  const location = {
    latitude: 31.55,
    longitude: 74.35,
    updated_at: new Date().toISOString(),
  };
  let rpcName = "";
  let rpcArgs = null;
  const route = loadTypeScript("app/api/rides/driver/location/route.ts", {
    "@/lib/api/passenger": {
      requirePassenger: async () => ({
        supabase: {
          rpc: async (name, args) => {
            rpcName = name;
            rpcArgs = args;
            return { data: [location], error: null };
          },
        },
      }),
    },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/supabase/server": {
      createServiceRoleClient: () => {
        throw new Error("not configured");
      },
    },
  });

  const result = await route.GET(
    new Request(`https://trustgo.example/api/rides/driver/location?rideId=${rideId}`)
  );
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("Cache-Control"), "private, no-store");
  assert.equal(rpcName, "get_active_ride_driver_location");
  assert.deepEqual(rpcArgs, { p_ride_id: rideId });
  assert.deepEqual(result.body.data.location, location);

  const migration = fs.readFileSync(
    path.resolve(__dirname, "..", "supabase/migrations/013_active_ride_driver_location.sql"),
    "utf8"
  );
  assert.match(migration, /r\.passenger_id\s*=\s*auth\.uid\(\)/i);
  assert.match(migration, /r\.status\s+IN\s*\('accepted',\s*'ongoing'\)/i);
  assert.match(migration, /point\.created_at\s*>=\s*now\(\)\s*-\s*interval\s+'2 minutes'/i);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.get_active_ride_driver_location\(uuid\) FROM PUBLIC, anon/i);
});

test("active ride tracking stores driver points and exposes only the assigned passenger's fresh coordinates", async () => {
  const driverId = "22222222-2222-4222-8222-222222222222";
  const passengerId = "44444444-4444-4444-8444-444444444444";
  const otherUserId = "33333333-3333-4333-8333-333333333333";
  const rideId = "11111111-1111-4111-8111-111111111111";
  let actorId = driverId;
  let rideStatus = "accepted";
  let pointWriteError = null;
  const points = [];
  const ride = {
    id: rideId,
    passenger_id: passengerId,
    driver_id: driverId,
    get status() { return rideStatus; },
    pickup_latitude: 31.5,
    pickup_longitude: 74.3,
    destination_latitude: 31.6,
    destination_longitude: 74.4,
    route_coordinates: [[74.3, 31.5], [74.4, 31.6]],
  };
  const supabase = {
    schema: () => supabase,
    from(table) {
      if (table === "rides") {
        const query = {
          select: () => query,
          eq: () => query,
          maybeSingle: async () => ({ data: ride, error: null }),
        };
        return query;
      }
      if (table === "ride_location_points") {
        const query = {
          insert: async (point) => {
            if (!pointWriteError) {
              points.push({ ...point, created_at: new Date().toISOString() });
            }
            return { error: pointWriteError };
          },
          select: () => query,
          eq: () => query,
          order: () => query,
          limit: async () => ({ data: points.slice(-20), error: null }),
        };
        return query;
      }
      throw new Error(`Unexpected table: ${table}`);
    },
    rpc: async (name, args) => {
      assert.equal(name, "get_active_ride_driver_location");
      assert.deepEqual(args, { p_ride_id: rideId });
      const latest = points.at(-1);
      return {
        data: latest
          ? [{ latitude: latest.latitude, longitude: latest.longitude, updated_at: latest.created_at }]
          : [],
        error: null,
      };
    },
  };
  const monitorRoute = loadTypeScript("app/api/safety/monitor/route.ts", {
    "@/lib/api/auth": {
      requireAuthenticatedUser: async () => ({ supabase, user: { id: actorId } }),
    },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/live-photo-verification": livePhotoVerification,
    "@/lib/safety": safety,
  });
  const passengerRoute = loadTypeScript("app/api/rides/driver/location/route.ts", {
    "@/lib/api/passenger": {
      requirePassenger: async () => ({ supabase, user: { id: passengerId } }),
    },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/supabase/server": {
      createServiceRoleClient: () => {
        throw new Error("not configured");
      },
    },
  });
  const sendLocation = (body = {}) =>
    monitorRoute.POST(
      new Request("https://trustgo.example/api/safety/monitor", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          rideId,
          lat: 31.566,
          lng: 74.361,
          accuracy: 16,
          capturedAt: new Date().toISOString(),
          ...body,
        }),
      })
    );

  const acceptedUpdate = await sendLocation();
  assert.equal(acceptedUpdate.status, 200);
  assert.equal(points.at(-1).recorded_by, driverId);
  const passengerRead = await passengerRoute.GET(
    new Request(`https://trustgo.example/api/rides/driver/location?rideId=${rideId}`)
  );
  assert.equal(passengerRead.status, 200);
  assert.equal(passengerRead.body.data.location.latitude, 31.566);
  assert.equal(passengerRead.body.data.location.longitude, 74.361);

  actorId = otherUserId;
  assert.equal((await sendLocation()).status, 404);
  actorId = passengerId;
  assert.equal((await sendLocation()).status, 403);
  actorId = driverId;
  rideStatus = "completed";
  assert.equal((await sendLocation()).status, 409);
  rideStatus = "ongoing";
  assert.equal((await sendLocation({ capturedAt: new Date(Date.now() - 60_000).toISOString() })).status, 400);
  assert.equal((await sendLocation({ accuracy: 300 })).status, 400);
  pointWriteError = new Error("database unavailable");
  assert.equal((await sendLocation()).status, 500);
});

test("unusual stop detection ignores earlier movement before a 5+ minute stationary streak", () => {
  const now = Date.now();
  const stopAfterMovement = safety.evaluateJourneySafety({
    current: { lat: 31.55, lng: 74.35 },
    pickup: { lat: 31.5, lng: 74.3 },
    destination: { lat: 31.6, lng: 74.4 },
    recentPoints: [
      { lat: 31.55, lng: 74.35, created_at: new Date(now - 6 * 60_000).toISOString() },
      { lat: 31.55, lng: 74.35, created_at: new Date(now - 30_000).toISOString() },
      // Earlier driving point should not mask the stationary 6-minute streak
      { lat: 31.52, lng: 74.32, created_at: new Date(now - 7 * 60_000).toISOString() },
    ],
    nowMs: now,
  });
  assert.equal(stopAfterMovement.isUnusualStop, true);
  assert.ok(stopAfterMovement.stoppedMinutes >= 6);
});

test("driver pending rides exclude mismatched vehicle categories and admin alerts use acknowledged_at", async () => {
  const driverId = "11111111-1111-4111-8111-111111111111";
  const vehicleId = "22222222-2222-4222-8222-222222222222";
  const adminId = "33333333-3333-4333-8333-333333333333";
  const alertId = "44444444-4444-4444-8444-444444444444";

  const makeQuery = (data) => {
    const q = {
      select: () => q,
      eq: () => q,
      is: () => q,
      order: () => q,
      limit: () => q,
      maybeSingle: async () => ({ data, error: null }),
      then: (resolve, reject) => Promise.resolve({ data, error: null }).then(resolve, reject),
    };
    return q;
  };

  const driverSupabase = {
    schema: () => driverSupabase,
    from: (table) => {
      if (table === "users") {
        return makeQuery({
          gender: "female",
          gender_verified: true,
          accept_male_passengers: false,
        });
      }
      if (table === "driver_verification_applications") {
        return makeQuery({ vehicle_id: vehicleId });
      }
      if (table === "vehicles") {
        return makeQuery({ id: vehicleId, vehicle_type: "Standard" });
      }
      if (table === "rides") {
        return makeQuery([
          {
            id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            status: "pending",
            ride_category: "Standard",
            ride_type: "Standard",
            driver_gender_preference: "female",
          },
          {
            id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
            status: "pending",
            ride_category: "SUV",
            ride_type: "SUV",
            driver_gender_preference: "female",
          },
          {
            id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
            status: "pending",
            ride_category: "Women Driver",
            ride_type: "Women Driver",
            driver_gender_preference: "female",
          },
        ]);
      }
      if (table === "ride_driver_rejections") {
        return makeQuery([]);
      }
      throw new Error(`Unexpected table: ${table}`);
    },
    rpc: async () => ({ data: [{ completed_rides: 2 }], error: null }),
  };

  const driverRidesRoute = loadTypeScript("app/api/driver/rides/route.ts", {
    "@/lib/api/driver": {
      requireDriver: async () => ({ supabase: driverSupabase, user: { id: driverId } }),
    },
    "@/lib/api/response": response,
    "@/lib/driver-eligibility": driverEligibility,
  });

  const ridesRes = await driverRidesRoute.GET(
    new Request("https://trustgo.example/api/driver/rides")
  );
  assert.equal(ridesRes.status, 200);
  assert.deepEqual(
    ridesRes.body.data.pendingRides.map((r) => r.ride_category),
    ["Standard"]
  );

  const selectedColumns = [];
  const updatePayloads = [];
  const auditCalls = [];
  const adminSupabase = {
    schema: () => adminSupabase,
    from: (table) => {
      const q = {
        select: (cols) => {
          selectedColumns.push({ table, cols });
          return q;
        },
        eq: () => q,
        is: () => q,
        in: () => q,
        order: () => q,
        limit: () => q,
        update: (payload) => {
          updatePayloads.push({ table, payload });
          return {
            eq: () => ({
              select: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: alertId,
                    acknowledged_by: adminId,
                    acknowledged_at: payload.acknowledged_at,
                  },
                  error: null,
                }),
              }),
            }),
          };
        },
        then: (resolve, reject) =>
          Promise.resolve({
            data:
              table === "safety_alerts"
                ? [
                    {
                      id: alertId,
                      ride_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                      alert_type: "route_deviation",
                      severity: "warning",
                      details: "Route deviation detected",
                      acknowledged_by: null,
                      acknowledged_at: null,
                      created_at: "2026-12-27T10:00:00Z",
                    },
                  ]
                : [],
            error: null,
          }).then(resolve, reject),
      };
      return q;
    },
  };

  const adminSafetyRoute = loadTypeScript("app/api/admin/safety/route.ts", {
    "@/lib/api/auth": {
      requireAdmin: async () => ({ supabase: adminSupabase, user: { id: adminId } }),
    },
    "@/lib/api/audit": {
      recordAdminAuditLog: async (_sb, _adminId, action, targetType, targetId) => {
        auditCalls.push({ action, targetType, targetId });
      },
    },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/live-photo-verification": livePhotoVerification,
    "@/lib/supabase/live-verification-storage": {
      createPrivateLivePhotoSignedUrl: async () => ({ data: null, error: null }),
    },
    "@/lib/supabase/server": {
      createServiceRoleClient: () => {
        throw new Error("not configured");
      },
    },
  });

  const getRes = await adminSafetyRoute.GET(
    new Request("https://trustgo.example/api/admin/safety")
  );
  assert.equal(getRes.status, 200);
  assert.equal(getRes.body.data.alerts[0].acknowledged, false);
  const alertSelect = selectedColumns.find((entry) => entry.table === "safety_alerts");
  assert.ok(alertSelect && alertSelect.cols.includes("metadata"));

  const patchRes = await adminSafetyRoute.PATCH(
    new Request("https://trustgo.example/api/admin/safety", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "alert", alertId }),
    })
  );
  assert.equal(patchRes.status, 200);
  assert.equal(patchRes.body.data.alert.acknowledged, true);
  assert.equal("acknowledged" in updatePayloads[0].payload, false);
  assert.equal(auditCalls[0].action, "acknowledge_safety_alert");
});

test("accept route enforces authoritative gender-matching RPC and maps trigger errors safely", async () => {
  const driverId = "11111111-1111-4111-8111-111111111111";
  const passengerId = "55555555-5555-4555-8555-555555555555";
  const vehicleId = "22222222-2222-4222-8222-222222222222";
  const rideId = "33333333-3333-4333-8333-333333333333";

  const query = (data, error = null) => {
    const builder = {
      select: () => builder,
      eq: () => builder,
      is: () => builder,
      limit: () => builder,
      maybeSingle: async () => ({ data, error }),
    };
    return builder;
  };

  function makeAcceptRoute({ rpcMatches = true, updateError = null }) {
    let updateAttempted = false;
    const supabase = {
      schema: () => supabase,
      rpc: async (fn, args) => {
        assert.equal(fn, "driver_matches_ride_gender");
        assert.equal(args.p_passenger_id, passengerId);
        assert.equal(args.p_driver_id, driverId);
        return { data: rpcMatches, error: null };
      },
      from: (table) => {
        if (table === "rides") {
          return {
            ...query({
              id: rideId,
              passenger_id: passengerId,
              ride_category: "Standard",
              ride_type: "Standard",
              driver_gender_preference: "male",
            }),
            update: () => {
              updateAttempted = true;
              return query(null, updateError);
            },
          };
        }
        if (table === "driver_locations") {
          return query({
            is_online: true,
            is_available: true,
            updated_at: new Date().toISOString(),
          });
        }
        if (table === "vehicles") {
          return query({ id: vehicleId, vehicle_type: "Standard", is_verified: true });
        }
        if (table === "driver_verification_applications") {
          return query({ id: "approved-app" });
        }
        if (table === "users") {
          return query({
            gender: "female",
            gender_verified: true,
            accept_male_passengers: true,
          });
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    };

    const route = loadTypeScript("app/api/driver/rides/accept/route.ts", {
      "@/lib/api/driver": {
        requireDriver: async () => ({ supabase, user: { id: driverId } }),
      },
      "@/lib/api/response": response,
      "@/lib/api/validation": validation,
      "@/lib/driver-eligibility": driverEligibility,
    });
    return { route, wasUpdateAttempted: () => updateAttempted };
  }

  const genderBlocked = makeAcceptRoute({ rpcMatches: false });
  const genderRes = await genderBlocked.route.POST(
    new Request("https://trustgo.example/api/driver/rides/accept", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId, vehicleId }),
    })
  );
  assert.equal(genderRes.status, 403);
  assert.equal(genderRes.body.error.code, "DRIVER_REQUIRED");
  assert.equal(genderBlocked.wasUpdateAttempted(), false);

  const verificationBlocked = makeAcceptRoute({
    rpcMatches: true,
    updateError: { message: "The driver identity documents have not been verified." },
  });
  const verificationRes = await verificationBlocked.route.POST(
    new Request("https://trustgo.example/api/driver/rides/accept", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId, vehicleId }),
    })
  );
  assert.equal(verificationRes.status, 403);
  assert.match(verificationRes.body.error.message, /verification application must be approved/i);

  const activeRideBlocked = makeAcceptRoute({
    rpcMatches: true,
    updateError: { message: "A driver can only accept one active ride at a time." },
  });
  const activeRideRes = await activeRideBlocked.route.POST(
    new Request("https://trustgo.example/api/driver/rides/accept", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId, vehicleId }),
    })
  );
  assert.equal(activeRideRes.status, 409);
  assert.match(activeRideRes.body.error.message, /already have an active ride/i);
});

test("live photo verification requires female rides, rejects forged MIME, and supports mutual approval", async () => {
  const passengerId = "11111111-1111-4111-8111-111111111111";
  const driverId = "22222222-2222-4222-8222-222222222222";
  const rideId = "33333333-3333-4333-8333-333333333333";

  assert.equal(
    livePhotoVerification.isFemaleRideRequiringLivePhoto({
      ride_category: "Women Driver",
      driver_gender_preference: "female",
    }),
    true
  );
  assert.equal(
    livePhotoVerification.isFemaleRideRequiringLivePhoto({
      ride_category: "Standard",
      driver_gender_preference: "female",
    }),
    true
  );
  assert.equal(
    livePhotoVerification.isFemaleRideRequiringLivePhoto({
      ride_category: "Standard",
      driver_gender_preference: "either",
    }),
    false
  );
  assert.equal(
    livePhotoVerification.isLivePhotoRequiredForParticipants({
      ride: { ride_category: "Standard", driver_gender_preference: "either" },
      passengerGender: "female",
      driverGender: "male",
    }),
    true
  );
  assert.equal(
    livePhotoVerification.isLivePhotoRequiredForParticipants({
      ride: { ride_category: "Standard", driver_gender_preference: "male" },
      passengerGender: "male",
      driverGender: "male",
    }),
    false
  );
  assert.equal(
    livePhotoVerification.formatSafetyAlertDetails({ message: "Fraud report test" }),
    "Fraud report test"
  );

  const ride = {
    id: rideId,
    passenger_id: passengerId,
    driver_id: driverId,
    status: "accepted",
    ride_category: "Women Driver",
    ride_type: "Women Driver",
    driver_gender_preference: "female",
  };
  let verRow = null;
  let actorId = passengerId;
  const insertedNotifications = [];
  let cancelledRide = false;

  const mockSupabase = {
    schema: () => mockSupabase,
    from: (table) => {
      if (table === "rides") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: ride, error: null }),
            }),
          }),
          update: (payload) => {
            if (payload.status === "cancelled") {
              cancelledRide = true;
              ride.status = "cancelled";
            }
            return {
              eq: () => ({
                eq: async () => ({ error: null }),
              }),
            };
          },
        };
      }
      if (table === "ride_photo_verifications") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: verRow, error: null }),
            }),
          }),
          upsert: (payload) => ({
            select: () => ({
              single: async () => {
                verRow = {
                  ...(verRow ?? {
                    passenger_photo_path: null,
                    driver_photo_path: null,
                    passenger_confirmed: false,
                    driver_confirmed: false,
                    passenger_decision: null,
                    driver_decision: null,
                    passenger_confirmed_at: null,
                    driver_confirmed_at: null,
                    mismatch_blocked: false,
                  }),
                  ...payload,
                };
                return { data: verRow, error: null };
              },
            }),
          }),
          update: (payload) => ({
            eq: () => ({
              eq: () => ({
                select: () => ({
                  maybeSingle: async () => {
                    verRow = { ...verRow, ...payload };
                    return { data: verRow, error: null };
                  },
                }),
              }),
            }),
          }),
        };
      }
      if (table === "user_notifications") {
        return {
          insert: async (rows) => {
            insertedNotifications.push(...(Array.isArray(rows) ? rows : [rows]));
            return { error: null };
          },
        };
      }
      if (table === "users") {
        return {
          select: () => ({
            in: async () => ({
              data: [
                { id: passengerId, gender: "female" },
                { id: driverId, gender: "female" },
              ],
              error: null,
            }),
            eq: () => ({
              eq: async () => ({ data: [{ id: "admin-1" }], error: null }),
            }),
          }),
        };
      }
      if (table === "safety_alerts") {
        return {
          insert: async () => ({ error: null }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };

  const photoMocks = {
    "@/lib/api/auth": {
      requireAuthenticatedUser: async () => ({
        supabase: mockSupabase,
        user: { id: actorId },
        profile: {
          id: actorId,
          role: actorId === passengerId ? "passenger" : "driver",
          is_active: true,
        },
      }),
    },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/live-photo-verification": livePhotoVerification,
    "@/lib/supabase/server": { createServiceRoleClient: () => mockSupabase },
    "@/lib/supabase/live-verification-storage": {
      uploadPrivateLivePhoto: async () => ({ error: null }),
      removePrivateLivePhoto: async () => ({ error: null }),
      createPrivateLivePhotoSignedUrl: async (storagePath) => ({
        data: { signedUrl: `https://signed.example/${storagePath}` },
        error: null,
      }),
      describeLivePhotoStorageError: (_err, fallback) => ({
        status: 500,
        message: fallback,
      }),
    },
  };

  const photoRoute = loadTypeScript("app/api/rides/photo-verification/route.ts", photoMocks);
  const decisionRoute = loadTypeScript(
    "app/api/rides/photo-verification/decision/route.ts",
    photoMocks
  );

  // Reject forged MIME bytes
  const badFd = new FormData();
  badFd.set("rideId", rideId);
  badFd.set("file", new File([new Uint8Array([1, 2, 3, 4])], "fake.jpg", { type: "image/jpeg" }));
  const badRes = await photoRoute.POST(
    new Request("https://trustgo.example/api/rides/photo-verification", {
      method: "POST",
      body: badFd,
    })
  );
  assert.equal(badRes.status, 400);

  // Passenger uploads real JPEG header
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const pFd = new FormData();
  pFd.set("rideId", rideId);
  pFd.set("file", new File([jpeg], "p.jpg", { type: "image/jpeg" }));
  const pRes = await photoRoute.POST(
    new Request("https://trustgo.example/api/rides/photo-verification", {
      method: "POST",
      body: pFd,
    })
  );
  assert.equal(pRes.status, 201);
  assert.equal(pRes.body.data.verification.passengerPhotoUploaded, true);

  // Passenger cannot approve before driver uploads
  const earlyApprove = await decisionRoute.POST(
    new Request("https://trustgo.example/api/rides/photo-verification/decision", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId, decision: "approved" }),
    })
  );
  assert.equal(earlyApprove.status, 409);

  // Driver uploads real JPEG header
  actorId = driverId;
  const dFd = new FormData();
  dFd.set("rideId", rideId);
  dFd.set("file", new File([jpeg], "d.jpg", { type: "image/jpeg" }));
  const dRes = await photoRoute.POST(
    new Request("https://trustgo.example/api/rides/photo-verification", {
      method: "POST",
      body: dFd,
    })
  );
  assert.equal(dRes.status, 201);
  assert.equal(dRes.body.data.verification.driverPhotoUploaded, true);

  // Driver approves passenger
  const dApprove = await decisionRoute.POST(
    new Request("https://trustgo.example/api/rides/photo-verification/decision", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId, decision: "approved" }),
    })
  );
  assert.equal(dApprove.status, 200);
  assert.equal(dApprove.body.data.bothApproved, false);

  // Passenger disapproves driver -> blocks ride, cancels it, notifies admin + driver
  actorId = passengerId;
  const fraudRes = await decisionRoute.POST(
    new Request("https://trustgo.example/api/rides/photo-verification/decision", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        rideId,
        decision: "disapproved",
        reason: "Driver photo is not female",
      }),
    })
  );
  assert.equal(fraudRes.status, 200);
  assert.equal(fraudRes.body.data.fraudReported, true);
  assert.equal(fraudRes.body.data.adminsNotified, 1);
  assert.equal(cancelledRide, true);
  assert.equal(verRow.mismatch_blocked, true);
  assert.equal(verRow.mismatch_target_user_id, driverId);
  assert.ok(
    insertedNotifications.some(
      (n) => n.user_id === "admin-1" && n.type === "identity_fraud_report"
    )
  );
});

test("driver status API maps live-photo trigger block cleanly to 409", async () => {
  const driverId = "22222222-2222-4222-8222-222222222222";
  const rideId = "33333333-3333-4333-8333-333333333333";
  const supabase = {
    schema: () => supabase,
    rpc: async () => ({ data: true, error: null }),
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { id: rideId, status: "accepted" },
              error: null,
            }),
          }),
        }),
      }),
      update: () => ({
        eq: () => ({
          eq: () => ({
            eq: () => ({
              select: () => ({
                maybeSingle: async () => ({
                  data: null,
                  error: {
                    message:
                      "Both participants must upload a live photo and approve each other before ride start.",
                  },
                }),
              }),
            }),
          }),
        }),
      }),
    }),
  };

  const statusRoute = loadTypeScript("app/api/driver/rides/status/route.ts", {
    "@/lib/api/driver": {
      requireDriver: async () => ({ supabase, user: { id: driverId } }),
    },
    "@/lib/api/ride-transitions": transitions,
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/safety": safety,
  });

  const res = await statusRoute.PATCH(
    new Request("https://trustgo.example/api/driver/rides/status", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId, status: "ongoing", pin: "1234" }),
    })
  );
  assert.equal(res.status, 409);
  assert.match(res.body.error.message, /live photo and approve each other/i);
});

test("driver status API rejects direct ride completion", async () => {
  const driverId = "22222222-2222-4222-8222-222222222222";
  const rideId = "33333333-3333-4333-8333-333333333333";
  let databaseTouched = false;
  const supabase = {
    from: () => {
      databaseTouched = true;
      throw new Error("A direct completion must stop before a ride update.");
    },
  };
  const statusRoute = loadTypeScript("app/api/driver/rides/status/route.ts", {
    "@/lib/api/driver": {
      requireDriver: async () => ({ supabase, user: { id: driverId } }),
    },
    "@/lib/api/ride-transitions": transitions,
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/safety": safety,
  });

  const res = await statusRoute.PATCH(
    new Request("https://trustgo.example/api/driver/rides/status", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId, status: "completed" }),
    })
  );
  assert.equal(res.status, 409);
  assert.match(res.body.error.message, /passenger confirmation/i);
  assert.equal(databaseTouched, false);
});

test("completion migration requires a recent server GPS point, passenger confirmation, and a confirmed request for direct updates", () => {
  const migration = fs.readFileSync(
    path.resolve(__dirname, "../supabase/migrations/022_confirmed_ride_completion.sql"),
    "utf8"
  );
  assert.match(migration, /ride_location_points/);
  assert.match(migration, /interval '2 minutes'/i);
  assert.match(migration, /v_distance_km > 0\.30/);
  assert.match(migration, /confirm_ride_completion/);
  assert.match(migration, /Passenger confirmation is required before ride completion/);
  assert.match(migration, /get_ride_driver_details/);
});

test("SOS route reports notificationDelivered and never rejects independent SOS as ride-participant-only", async () => {
  const passengerId = "11111111-1111-4111-8111-111111111111";
  const adminId = "99999999-9999-4999-8999-999999999999";
  const incidentId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const insertedAdminNotifs = [];

  const userSupabase = {
    schema: () => ({
      from: (table) => {
        if (table === "sos_incidents") {
          return {
            insert: (payload) => ({
              select: () => ({
                single: async () => ({
                  data: { id: incidentId, ...payload },
                  error: null,
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected user table: ${table}`);
      },
    }),
  };

  const serviceSupabase = {
    schema: () => ({
      from: (table) => {
        if (table === "users") {
          return {
            select: () => ({
              eq: () => ({
                eq: async () => ({ data: [{ id: adminId }], error: null }),
                maybeSingle: async () => ({
                  data: { full_name: "Test Passenger", role: "passenger" },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "user_notifications") {
          return {
            select: () => ({
              eq: () => ({
                contains: async () => ({ data: [], error: null }),
              }),
            }),
            insert: async (rows) => {
              insertedAdminNotifs.push(...rows);
              return { error: null };
            },
          };
        }
        throw new Error(`Unexpected service table: ${table}`);
      },
    }),
  };

  const sosRoute = loadTypeScript("app/api/safety/sos/route.ts", {
    "@/lib/api/auth": {
      requireAuthenticatedUser: async () => ({
        supabase: userSupabase,
        user: { id: passengerId },
        profile: { id: passengerId, role: "passenger", is_active: true },
      }),
    },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/supabase/server": {
      createServiceRoleClient: () => serviceSupabase,
    },
  });

  const res = await sosRoute.POST(
    new Request("https://trustgo.example/api/safety/sos", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ notes: "Independent passenger SOS" }),
    })
  );

  assert.equal(res.status, 201);
  assert.equal(res.body.data.confirmed, true);
  assert.equal(res.body.data.notificationDelivered, true);
  assert.equal(insertedAdminNotifs.length, 1);
  assert.equal(insertedAdminNotifs[0].user_id, adminId);
  assert.equal(insertedAdminNotifs[0].ride_id, null);
});

test("driver details API sanitizes email-like phone numbers and never exposes email as phone", async () => {
  const rideId = "33333333-3333-4333-8333-333333333333";
  const driverId = "22222222-2222-4222-8222-222222222222";
  const supabase = {
    rpc: async () => ({
      data: [
        {
          driver_id: driverId,
          full_name: "Spam",
          phone: "hellomahi651@gmail.com",
          gender: "male",
          vehicle_type: "Mini",
          make: "Suzuki",
          model: "Alto",
          color: "White",
          registration_number: "LEA-1234",
        },
      ],
      error: null,
    }),
  };

  const driverRoute = loadTypeScript("app/api/rides/driver/route.ts", {
    "@/lib/api/passenger": {
      requirePassenger: async () => ({ supabase }),
    },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/rides": loadTypeScript("lib/rides.ts", {
      "./pricing": loadTypeScript("lib/pricing.ts"),
    }),
  });

  const res = await driverRoute.GET(
    new Request(`https://trustgo.example/api/rides/driver?rideId=${rideId}`)
  );
  assert.equal(res.status, 200);
  assert.equal(res.body.data.driver.full_name, "Spam");
  assert.equal(res.body.data.driver.phone, null);
});

test("fare negotiation API supports GET, POST, and PATCH via atomic RPCs", async () => {
  const rideId = "33333333-3333-4333-8333-333333333333";
  const offerId = "44444444-4444-4444-8444-444444444444";
  const passengerId = "11111111-1111-4111-8111-111111111111";

  const supabase = {
    schema: () => ({
      from: (table) => {
        if (table === "rides") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: rideId,
                    passenger_id: passengerId,
                    driver_id: null,
                    status: "pending",
                    estimated_fare: 350,
                    final_fare: 350,
                    agreed_fare: null,
                    fare_locked_at: null,
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "ride_fare_offers") {
          return {
            select: () => ({
              eq: () => ({
                order: () => ({
                  limit: async () => ({
                    data: [
                      {
                        id: offerId,
                        ride_id: rideId,
                        proposer_id: passengerId,
                        proposer_role: "passenger",
                        amount: 320,
                        currency: "PKR",
                        status: "pending",
                      },
                    ],
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
      rpc: async (fn, args) => {
        if (fn === "propose_ride_fare_offer") {
          return { data: { id: offerId, ride_id: args.p_ride_id, amount: args.p_amount, status: "pending" }, error: null };
        }
        if (fn === "respond_ride_fare_offer") {
          return { data: { offer: { id: args.p_offer_id, status: args.p_decision }, agreed_fare: 320 }, error: null };
        }
        throw new Error(`Unexpected RPC: ${fn}`);
      },
    }),
  };

  const fareOffersRoute = loadTypeScript("app/api/rides/fare-offers/route.ts", {
    "@/lib/api/auth": {
      requireAuthenticatedUser: async () => ({
        supabase,
        user: { id: passengerId },
        profile: { id: passengerId, role: "passenger", is_active: true },
      }),
    },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
    "@/lib/supabase/server": {
      createServiceRoleClient: () => {
        throw new Error("not configured");
      },
    },
  });

  const getRes = await fareOffersRoute.GET(
    new Request(`https://trustgo.example/api/rides/fare-offers?rideId=${rideId}`)
  );
  assert.equal(getRes.status, 200);
  assert.equal(getRes.body.data.offers.length, 1);

  const postRes = await fareOffersRoute.POST(
    new Request("https://trustgo.example/api/rides/fare-offers", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId, amount: 320 }),
    })
  );
  assert.equal(postRes.status, 201);
  assert.equal(postRes.body.data.offer.amount, 320);

  const patchRes = await fareOffersRoute.PATCH(
    new Request("https://trustgo.example/api/rides/fare-offers", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ offerId, decision: "accepted" }),
    })
  );
  assert.equal(patchRes.status, 200);
  assert.equal(patchRes.body.data.result.agreed_fare, 320);
});

test("consolidated repair SQL enforces PIN verification on completion, adds dispute/admin resolution, repairs SOS, and creates fare negotiation", () => {
  const migration = fs.readFileSync(
    path.resolve(__dirname, "../supabase/repair/trustgo_complete_database_repair.sql"),
    "utf8"
  );
  assert.match(migration, /BEGIN;/);
  assert.match(migration, /COMMIT;/);
  assert.match(migration, /ride_pins/);
  assert.match(migration, /deliver_sos_incident/);
  assert.match(migration, /dispute_ride_completion/);
  assert.match(migration, /admin_resolve_ride_completion/);
  assert.match(migration, /ride_fare_offers/);
  assert.match(migration, /propose_ride_fare_offer/);
  assert.match(migration, /respond_ride_fare_offer/);
  assert.match(migration, /u\.phone LIKE '%@%'/);
});

test("completion dispute API and admin resolution API enforce roles and call RPCs", async () => {
  const rideId = "33333333-3333-4333-8333-333333333333";
  const driverId = "22222222-2222-4222-8222-222222222222";
  const adminId = "99999999-9999-4999-8999-999999999999";

  const disputeRoute = loadTypeScript("app/api/rides/completion-dispute/route.ts", {
    "@/lib/api/auth": {
      requireAuthenticatedUser: async () => ({
        supabase: {
          rpc: async (fn, args) => {
            assert.equal(fn, "dispute_ride_completion");
            return { data: { ride_id: args.p_ride_id, status: "disputed" }, error: null };
          },
        },
        user: { id: driverId },
        profile: { id: driverId, role: "driver", is_active: true },
      }),
    },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
  });

  const disputeRes = await disputeRoute.POST(
    new Request("https://trustgo.example/api/rides/completion-dispute", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId, reason: "Passenger phone off" }),
    })
  );
  assert.equal(disputeRes.status, 200);
  assert.equal(disputeRes.body.data.dispute.status, "disputed");

  const adminRidesRoute = loadTypeScript("app/api/admin/rides/route.ts", {
    "@/lib/api/auth": {
      requireAdmin: async () => ({
        supabase: {
          rpc: async (fn, args) => {
            assert.equal(fn, "admin_resolve_ride_completion");
            return { data: { ride_id: args.p_ride_id, decision: args.p_decision }, error: null };
          },
        },
        user: { id: adminId },
      }),
    },
    "@/lib/api/response": response,
    "@/lib/api/validation": validation,
  });

  const resolveRes = await adminRidesRoute.PATCH(
    new Request("https://trustgo.example/api/admin/rides", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId, decision: "complete", notes: "Verified GPS" }),
    })
  );
  assert.equal(resolveRes.status, 200);
  assert.equal(resolveRes.body.data.resolution.decision, "complete");
});

test("evaluatePremiumEligibility enforces model year, working AC, and condition rules", () => {
  const qualified = driverEligibility.evaluatePremiumEligibility({
    modelYear: 2022,
    hasAc: true,
    acWorking: true,
    condition: "excellent",
  });
  assert.equal(qualified.eligible, true);
  assert.equal(qualified.reasons.length, 0);

  const rejected = driverEligibility.evaluatePremiumEligibility({
    modelYear: 2014,
    hasAc: true,
    acWorking: false,
    condition: "fair",
  });
  assert.equal(rejected.eligible, false);
  assert.equal(rejected.reasons.length, 3);
});

test("rate limiter enforces sliding window, isolates keys, and sets Retry-After header", () => {
  const rateLimit = loadTypeScript("lib/api/rate-limit.ts", {
    "./response": response,
  });
  rateLimit.resetRateLimitsForTests();

  const first = rateLimit.enforceRateLimit(
    { key: "rides:book", identifier: "user-1", maxRequests: 2, windowMs: 10_000 },
    1_000
  );
  assert.equal(first.remaining, 1);

  const second = rateLimit.enforceRateLimit(
    { key: "rides:book", identifier: "user-1", maxRequests: 2, windowMs: 10_000 },
    2_000
  );
  assert.equal(second.remaining, 0);

  // Separate user is isolated
  const otherUser = rateLimit.enforceRateLimit(
    { key: "rides:book", identifier: "user-2", maxRequests: 2, windowMs: 10_000 },
    2_500
  );
  assert.equal(otherUser.remaining, 1);

  // 3rd request for user-1 within window throws 429 with Retry-After
  let caught;
  try {
    rateLimit.enforceRateLimit(
      { key: "rides:book", identifier: "user-1", maxRequests: 2, windowMs: 10_000 },
      3_000
    );
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof response.ApiError);
  assert.equal(caught.code, "RATE_LIMITED");
  assert.equal(caught.status, 429);
  assert.equal(caught.retryAfterSeconds, 8);

  const httpResponse = response.apiErrorResponse(caught, "test-rate-limit");
  assert.equal(httpResponse.status, 429);
  assert.equal(httpResponse.headers.get("Retry-After"), "8");

  // After the oldest request ages out of the window, requests succeed again
  const afterWindow = rateLimit.enforceRateLimit(
    { key: "rides:book", identifier: "user-1", maxRequests: 2, windowMs: 10_000 },
    11_500
  );
  assert.equal(afterWindow.remaining, 0);

  // Client IP extraction prefers first forwarded IP, then x-real-ip, then unknown
  assert.equal(
    rateLimit.getClientIp(
      new Request("https://trustgo.example", {
        headers: { "x-forwarded-for": "203.0.113.10, 10.0.0.1" },
      })
    ),
    "203.0.113.10"
  );
  assert.equal(
    rateLimit.getClientIp(
      new Request("https://trustgo.example", {
        headers: { "x-real-ip": "198.51.100.42" },
      })
    ),
    "198.51.100.42"
  );
  assert.equal(
    rateLimit.getClientIp(new Request("https://trustgo.example")),
    "unknown"
  );
});

test("POST /api/rides/pin regenerates a 4-digit PIN and maps lockout and verified conflicts", async () => {
  const passengerId = "11111111-1111-4111-8111-111111111111";
  const rideId = "33333333-3333-4333-8333-333333333333";

  function makePinRoute(rpcResult) {
    const supabase = {
      schema: () => supabase,
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: rideId, passenger_id: passengerId, status: "accepted" },
                error: null,
              }),
            }),
          }),
        }),
      }),
      rpc: async (fn, args) => {
        assert.equal(fn, "create_ride_pin");
        assert.equal(args.p_ride_id, rideId);
        assert.match(args.p_pin, /^[0-9]{4}$/);
        return rpcResult;
      },
    };
    return loadTypeScript("app/api/rides/pin/route.ts", {
      "@/lib/api/passenger": {
        requirePassenger: async () => ({ supabase, user: { id: passengerId } }),
      },
      "@/lib/api/response": response,
      "@/lib/api/validation": validation,
      "@/lib/safety": safety,
    });
  }

  const okRoute = makePinRoute({ data: true, error: null });
  const okRes = await okRoute.POST(
    new Request("https://trustgo.example/api/rides/pin", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId }),
    })
  );
  assert.equal(okRes.status, 200);
  assert.match(okRes.body.data.pinCode, /^[0-9]{4}$/);
  assert.equal(okRes.body.data.verifiedAt, null);

  const lockedRoute = makePinRoute({ data: null, error: { code: "55P03" } });
  const lockedRes = await lockedRoute.POST(
    new Request("https://trustgo.example/api/rides/pin", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId }),
    })
  );
  assert.equal(lockedRes.status, 429);
  assert.match(lockedRes.body.error.message, /temporarily locked/i);

  const verifiedRoute = makePinRoute({ data: null, error: { code: "55000" } });
  const verifiedRes = await verifiedRoute.POST(
    new Request("https://trustgo.example/api/rides/pin", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rideId }),
    })
  );
  assert.equal(verifiedRes.status, 409);
  assert.match(verifiedRes.body.error.message, /already been verified/i);

  const badBodyRes = await okRoute.POST(
    new Request("https://trustgo.example/api/rides/pin", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{invalid-json",
    })
  );
  assert.equal(badBodyRes.status, 400);
});

test("DELETE /api/admin/users/delete enforces admin, fraud-target, and audit rules", async () => {
  const adminId = "11111111-1111-4111-8111-111111111111";
  const targetId = "22222222-2222-4222-8222-222222222222";
  const rideId = "33333333-3333-4333-8333-333333333333";

  function makeDeleteRoute({
    authError = null,
    targetProfile = {
      id: targetId,
      full_name: "Reported User",
      email: "fraud@example.test",
      role: "passenger",
    },
    fraudReport = { ride_id: rideId, mismatch_reason: "Not female" },
    rpcError = null,
  } = {}) {
    const auditEntries = [];
    let rpcCalled = false;
    const serviceClient = {
      schema: () => serviceClient,
      from: (table) => {
        if (table === "users") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: targetProfile, error: null }),
              }),
            }),
          };
        }
        if (table === "ride_photo_verifications") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  limit: () => ({
                    maybeSingle: async () => ({ data: fraudReport, error: null }),
                  }),
                }),
              }),
            }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
      rpc: async (fn, args) => {
        assert.equal(fn, "delete_fraud_target_account");
        assert.equal(args.p_user_id, targetId);
        rpcCalled = true;
        return { data: null, error: rpcError };
      },
    };

    const route = loadTypeScript("app/api/admin/users/delete/route.ts", {
      "@/lib/api/auth": {
        requireAdmin: async () => {
          if (authError) throw authError;
          return { supabase: {}, user: { id: adminId } };
        },
      },
      "@/lib/api/audit": {
        recordAdminAuditLog: async (_sb, actorId, action, targetType, id, details) => {
          auditEntries.push({ actorId, action, targetType, id, details });
        },
      },
      "@/lib/api/response": response,
      "@/lib/api/validation": validation,
      "@/lib/supabase/server": { createServiceRoleClient: () => serviceClient },
    });
    return { route, auditEntries, wasRpcCalled: () => rpcCalled };
  }

  // Non-admin rejected
  const denied = makeDeleteRoute({
    authError: new response.ApiError("ADMIN_REQUIRED", "Administrator access is required.", 403),
  });
  const deniedRes = await denied.route.DELETE(
    new Request("https://trustgo.example/api/admin/users/delete", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: targetId }),
    })
  );
  assert.equal(deniedRes.status, 403);
  assert.equal(denied.wasRpcCalled(), false);

  // Self-deletion blocked
  const selfDelete = makeDeleteRoute();
  const selfRes = await selfDelete.route.DELETE(
    new Request("https://trustgo.example/api/admin/users/delete", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: adminId }),
    })
  );
  assert.equal(selfRes.status, 403);
  assert.equal(selfDelete.wasRpcCalled(), false);

  // Admin target blocked
  const adminTarget = makeDeleteRoute({
    targetProfile: { id: targetId, full_name: "Other Admin", email: "a@t.co", role: "admin" },
  });
  const adminTargetRes = await adminTarget.route.DELETE(
    new Request("https://trustgo.example/api/admin/users/delete", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: targetId }),
    })
  );
  assert.equal(adminTargetRes.status, 400);
  assert.equal(adminTarget.wasRpcCalled(), false);

  // Non-fraud target blocked
  const nonFraud = makeDeleteRoute({ fraudReport: null });
  const nonFraudRes = await nonFraud.route.DELETE(
    new Request("https://trustgo.example/api/admin/users/delete", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: targetId }),
    })
  );
  assert.equal(nonFraudRes.status, 403);
  assert.equal(nonFraud.wasRpcCalled(), false);

  // Unexpected RPC failure returns safe generic message without raw SQL details
  const rpcFail = makeDeleteRoute({
    rpcError: { message: 'column "secret_internal" does not exist' },
  });
  const rpcFailRes = await rpcFail.route.DELETE(
    new Request("https://trustgo.example/api/admin/users/delete", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: targetId }),
    })
  );
  assert.equal(rpcFailRes.status, 500);
  assert.doesNotMatch(rpcFailRes.body.error.message, /secret_internal/);
  assert.equal(rpcFail.auditEntries.length, 0);

  // Valid fraud target deletes cleanly and records audit log
  const success = makeDeleteRoute();
  const successRes = await success.route.DELETE(
    new Request("https://trustgo.example/api/admin/users/delete", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: targetId }),
    })
  );
  assert.equal(successRes.status, 200);
  assert.equal(successRes.body.data.deleted.userId, targetId);
  assert.equal(success.wasRpcCalled(), true);
  assert.equal(success.auditEntries.length, 1);
  assert.equal(success.auditEntries[0].action, "delete_user_fraud");
  assert.equal(success.auditEntries[0].targetType, "user");
  assert.equal(success.auditEntries[0].id, targetId);
});

test("GET /api/driver/rides enforces authoritative driver_matches_ride_gender RPC per ride", async () => {
  const driverId = "11111111-1111-4111-8111-111111111111";
  const vehicleId = "22222222-2222-4222-8222-222222222222";
  const allowedPassenger = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const blockedPassenger = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

  const makeQuery = (data) => {
    const q = {
      select: () => q,
      eq: () => q,
      is: () => q,
      order: () => q,
      limit: () => q,
      maybeSingle: async () => ({ data, error: null }),
      then: (resolve, reject) => Promise.resolve({ data, error: null }).then(resolve, reject),
    };
    return q;
  };

  const driverSupabase = {
    schema: () => driverSupabase,
    from: (table) => {
      if (table === "users") {
        return makeQuery({
          gender: "female",
          gender_verified: true,
          accept_male_passengers: true,
        });
      }
      if (table === "driver_verification_applications") {
        return makeQuery({ vehicle_id: vehicleId });
      }
      if (table === "vehicles") {
        return makeQuery({ id: vehicleId, vehicle_type: "Standard" });
      }
      if (table === "rides") {
        return makeQuery([
          {
            id: "10000000-0000-4000-8000-000000000001",
            passenger_id: allowedPassenger,
            status: "pending",
            ride_category: "Standard",
            ride_type: "Standard",
            driver_gender_preference: "male",
          },
          {
            id: "10000000-0000-4000-8000-000000000002",
            passenger_id: blockedPassenger,
            status: "pending",
            ride_category: "Standard",
            ride_type: "Standard",
            driver_gender_preference: "male",
          },
        ]);
      }
      if (table === "ride_driver_rejections") {
        return makeQuery([]);
      }
      throw new Error(`Unexpected table: ${table}`);
    },
    rpc: async (fn, args) => {
      if (fn === "get_driver_earnings_summary") {
        return { data: [{ completed_rides: 0 }], error: null };
      }
      if (fn === "driver_matches_ride_gender") {
        return {
          data: args.p_passenger_id === allowedPassenger,
          error: null,
        };
      }
      throw new Error(`Unexpected RPC: ${fn}`);
    },
  };

  const driverRidesRoute = loadTypeScript("app/api/driver/rides/route.ts", {
    "@/lib/api/driver": {
      requireDriver: async () => ({ supabase: driverSupabase, user: { id: driverId } }),
    },
    "@/lib/api/response": response,
    "@/lib/driver-eligibility": driverEligibility,
  });

  const ridesRes = await driverRidesRoute.GET(
    new Request("https://trustgo.example/api/driver/rides")
  );
  assert.equal(ridesRes.status, 200);
  assert.deepEqual(
    ridesRes.body.data.pendingRides.map((r) => r.passenger_id),
    [allowedPassenger]
  );
});

test("supabase-test layout calls notFound in production and renders in development", () => {
  const originalEnv = process.env.NODE_ENV;
  const layout = loadTypeScript("app/supabase-test/layout.tsx", {
    "next/navigation": {
      notFound: () => {
        throw new Error("NEXT_NOT_FOUND");
      },
    },
  });

  try {
    process.env.NODE_ENV = "production";
    assert.throws(() => layout.default({ children: "test-ui" }), /NEXT_NOT_FOUND/);

    process.env.NODE_ENV = "development";
    assert.equal(layout.default({ children: "test-ui" }), "test-ui");
  } finally {
    process.env.NODE_ENV = originalEnv;
  }
});
