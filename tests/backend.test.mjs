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
      json: (body, options) => ({ body, status: options?.status ?? 200 }),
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
const authRole = loadTypeScript("lib/auth/role.ts");

const validFareRows = [
  ["Standard", 100, 35],
  ["Women Driver", 100, 35],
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
    [450, 450, 850, 1300]
  );
});

test("rejects missing, duplicate, fixed, or incorrectly priced active fare rows", () => {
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
          ? { ...row, base_fare: "101" }
          : row
      )
    )
  );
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
    ["Standard", "Women Driver", "Premium", "SUV"]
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
  assert.equal(validation.requireRideCategory("women driver"), "Women Driver");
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
  assert.match(migration, /WHEN NEW\.raw_user_meta_data ->> 'role' = 'driver' THEN 'driver'\s+ELSE 'passenger'/);
  assert.match(migration, /ON CONFLICT \(id\) DO UPDATE/);
  assert.match(migration, /public\.users\.role::text = 'admin'/);
  assert.match(migration, /NULLIF\(public\.users\.full_name, ''\)/);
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
  const testDriverApi = loadTypeScript("lib/api/driver.ts", {
    "@/lib/supabase/server": { createClient: async () => supabase },
    "./response": response,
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
    const api = loadTypeScript("lib/api/driver.ts", {
      "@/lib/supabase/server": { createClient: async () => supabase },
      "./response": response,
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

test("keeps nearby-driver RPC argument names aligned with migration 005", () => {
  const routeSource = fs.readFileSync(
    path.resolve(__dirname, "..", "app/api/rides/nearby/route.ts"),
    "utf8"
  );
  const migrationSource = fs.readFileSync(
    path.resolve(
      __dirname,
      "..",
      "supabase/migrations/005_driver_portal_workflow.sql"
    ),
    "utf8"
  );
  const call = routeSource.match(
    /get_nearby_available_drivers_for_category[\s\S]*?\{([\s\S]*?)\n\s*\}\s*\)/
  );
  const signature = migrationSource.match(
    /CREATE OR REPLACE FUNCTION public\.get_nearby_available_drivers_for_category\(([\s\S]*?)\)\s*RETURNS TABLE/
  );

  assert.ok(call);
  assert.ok(signature);
  assert.deepEqual(
    [...call[1].matchAll(/\b(p_(?:lat|lng|radius_km|ride_category|stale_minutes)):/g)].map(
      ([, name]) => name
    ),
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
  const supabase = {
    from(table) {
      if (table === "ride_fare_configs") {
        return {
          select() {
            return {
              eq: async () => ({ data: validFareRows, error: null }),
            };
          },
        };
      }
      if (table === "rides") {
        return {
          insert(ride) {
            insertedRide = ride;
            return {
              select() {
                return this;
              },
              single: async () => ({
                data: { id: "ride-1", ...ride },
                error: null,
              }),
            };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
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
    "@/lib/geo": {
      haversineDistanceKm: () => 8,
      estimateFallbackDurationMinutes: () => 10,
    },
    "@/lib/pricing": pricing,
    "next/server": {},
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({
      routes: [{ distance: 10000, duration: 600 }],
    }),
  });

  try {
    const result = await bookingRoute.POST({
      json: async () => ({
        pickup: { name: "Origin", lat: 31.5, lng: 74.3 },
        destination: { name: "Destination", lat: 31.6, lng: 74.4 },
        rideCategory: "Standard",
        paymentMethod: "cash",
        passengerId: "untrusted-passenger",
        distanceKm: 999,
        baseFare: 1,
        ratePerKm: 1,
        estimatedFare: 1,
        finalFare: 1,
      }),
    });

    assert.equal(result.status, 201);
    assert.equal(insertedRide.passenger_id, "authenticated-passenger");
    assert.equal(insertedRide.distance_km, 10);
    assert.equal(insertedRide.base_fare, 100);
    assert.equal(insertedRide.rate_per_km, 35);
    assert.equal(insertedRide.additional_fare, 350);
    assert.equal(insertedRide.estimated_fare, 450);
    assert.equal(insertedRide.final_fare, 450);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
