export type PricingMode = "fixed" | "dynamic";

export type PaymentMethod = "cash" | "card" | "wallet";

export type RideStatus =
  | "pending"
  | "accepted"
  | "ongoing"
  | "completed"
  | "cancelled";

export type RideCategoryConfig = {
  rideCategory: string;
  rideType: string;
  pricingMode: PricingMode;
  baseFare: number;
  ratePerKm: number;
  icon: string;
  description: string;
  badge: string;
  sortOrder: number;
};

export type FareConfigRow = {
  ride_category: string;
  ride_type: string;
  pricing_mode: PricingMode;
  base_fare: number | string;
  rate_per_km: number | string;
  description: string | null;
  sort_order: number | null;
  is_active: boolean;
};

export type FareBreakdown = {
  rideCategory: string;
  rideType: string;
  pricingMode: PricingMode;
  baseFare: number;
  ratePerKm: number;
  distanceKm: number;
  distanceCharge: number;
  additionalFare: number;
  finalFare: number;
};

/**
 * Configurable TrustGO ride category pricing definitions.
 * IMPORTANT: Only Premium and AC use dynamic distance-based pricing.
 * Standard, Women Driver, and preserved existing categories use fixed fares.
 */
export const DEFAULT_RIDE_CATEGORIES: RideCategoryConfig[] = [
  {
    rideCategory: "Standard",
    rideType: "Standard",
    pricingMode: "fixed",
    baseFare: 300,
    ratePerKm: 0,
    icon: "🚘",
    description: "Fixed fare everyday ride with a verified TrustGO driver",
    badge: "Fixed fare",
    sortOrder: 1,
  },
  {
    rideCategory: "Women Driver",
    rideType: "Women Driver",
    pricingMode: "fixed",
    baseFare: 380,
    ratePerKm: 0,
    icon: "👩",
    description: "Fixed fare ride with a verified female driver",
    badge: "Fixed fare",
    sortOrder: 2,
  },
  {
    rideCategory: "Premium",
    rideType: "Premium",
    pricingMode: "dynamic",
    baseFare: 250,
    ratePerKm: 60,
    icon: "✨",
    description: "Dynamic distance pricing with elevated comfort vehicles",
    badge: "Dynamic / km",
    sortOrder: 3,
  },
  {
    rideCategory: "AC",
    rideType: "AC",
    pricingMode: "dynamic",
    baseFare: 200,
    ratePerKm: 50,
    icon: "❄️",
    description: "Dynamic distance pricing with guaranteed air-conditioned cabin",
    badge: "Dynamic / km",
    sortOrder: 4,
  },
  {
    rideCategory: "Comfort",
    rideType: "Comfort",
    pricingMode: "fixed",
    baseFare: 450,
    ratePerKm: 0,
    icon: "🚙",
    description: "Preserved fixed fare spacious sedan option",
    badge: "Fixed fare",
    sortOrder: 5,
  },
  {
    rideCategory: "SUV",
    rideType: "SUV",
    pricingMode: "fixed",
    baseFare: 650,
    ratePerKm: 0,
    icon: "🚗",
    description: "Preserved fixed fare SUV option for group travel",
    badge: "Fixed fare",
    sortOrder: 6,
  },
];

const CATEGORY_ICONS: Record<string, string> = {
  Standard: "🚘",
  "Women Driver": "👩",
  Premium: "✨",
  AC: "❄️",
  Comfort: "🚙",
  SUV: "🚗",
};

/**
 * Only explicit "Premium" and "AC" categories can ever use dynamic distance pricing.
 */
export function isDynamicCategory(categoryName: string): boolean {
  const normalized = categoryName.trim().toLowerCase();
  return normalized === "premium" || normalized === "ac";
}

export function mergeFareConfigRows(
  rows: FareConfigRow[] | null | undefined
): RideCategoryConfig[] {
  if (!rows || rows.length === 0) {
    return DEFAULT_RIDE_CATEGORIES;
  }

  const defaultsByName = new Map(
    DEFAULT_RIDE_CATEGORIES.map((item) => [item.rideCategory, item])
  );

  const merged = rows
    .filter((row) => row.is_active)
    .map((row): RideCategoryConfig => {
      const fallback = defaultsByName.get(row.ride_category);
      const allowDynamic = isDynamicCategory(row.ride_category);
      const pricingMode: PricingMode =
        allowDynamic && row.pricing_mode === "dynamic" ? "dynamic" : "fixed";
      const baseFare = Number(row.base_fare);
      const ratePerKm =
        pricingMode === "dynamic" ? Number(row.rate_per_km) : 0;

      return {
        rideCategory: row.ride_category,
        rideType: row.ride_type || row.ride_category,
        pricingMode,
        baseFare: Number.isFinite(baseFare) && baseFare >= 0 ? baseFare : fallback?.baseFare ?? 300,
        ratePerKm: Number.isFinite(ratePerKm) && ratePerKm >= 0 ? ratePerKm : fallback?.ratePerKm ?? 0,
        icon: CATEGORY_ICONS[row.ride_category] ?? "🚘",
        description: row.description || fallback?.description || "TrustGO ride option",
        badge: pricingMode === "dynamic" ? "Dynamic / km" : "Fixed fare",
        sortOrder: row.sort_order ?? fallback?.sortOrder ?? 99,
      };
    })
    .sort((a, b) => a.sortOrder - b.sortOrder);

  return merged.length > 0 ? merged : DEFAULT_RIDE_CATEGORIES;
}

export function findRideCategory(
  categories: RideCategoryConfig[],
  categoryName: string
): RideCategoryConfig | undefined {
  return categories.find(
    (item) =>
      item.rideCategory.toLowerCase() === categoryName.trim().toLowerCase()
  );
}

/**
 * Authoritative fare calculation shared by UI and API.
 * - Premium & AC: Final Fare = Base Fare + (Distance * Rate Per KM)
 * - Standard, Women Driver, Comfort, SUV, and any other category: Fixed Base Fare
 */
export function calculateFareBreakdown(
  config: RideCategoryConfig,
  distanceKm: number | null
): FareBreakdown {
  const safeDistance =
    distanceKm !== null && Number.isFinite(distanceKm) && distanceKm > 0
      ? Number(distanceKm.toFixed(2))
      : 0;

  const dynamic =
    isDynamicCategory(config.rideCategory) && config.pricingMode === "dynamic";

  if (dynamic) {
    const distanceCharge = Number((safeDistance * config.ratePerKm).toFixed(2));
    const additionalFare = distanceCharge;
    const finalFare = Number((config.baseFare + additionalFare).toFixed(2));

    return {
      rideCategory: config.rideCategory,
      rideType: config.rideType,
      pricingMode: "dynamic",
      baseFare: Number(config.baseFare.toFixed(2)),
      ratePerKm: Number(config.ratePerKm.toFixed(2)),
      distanceKm: safeDistance,
      distanceCharge,
      additionalFare,
      finalFare,
    };
  }

  const fixedFare = Number(config.baseFare.toFixed(2));

  return {
    rideCategory: config.rideCategory,
    rideType: config.rideType,
    pricingMode: "fixed",
    baseFare: fixedFare,
    ratePerKm: 0,
    distanceKm: safeDistance,
    distanceCharge: 0,
    additionalFare: 0,
    finalFare: fixedFare,
  };
}

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "Cash",
  card: "Debit / Credit Card",
  wallet: "TrustGO Wallet",
};
