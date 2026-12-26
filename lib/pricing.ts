export type PricingMode = "dynamic";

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
  pricing_mode: string;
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

export const DEFAULT_RIDE_CATEGORIES: RideCategoryConfig[] = [
  {
    rideCategory: "Standard",
    rideType: "Standard",
    pricingMode: "dynamic",
    baseFare: 100,
    ratePerKm: 35,
    icon: "🚘",
    description: "Affordable everyday ride.",
    badge: "PKR 35 / km",
    sortOrder: 1,
  },
  {
    rideCategory: "Women Driver",
    rideType: "Women Driver",
    pricingMode: "dynamic",
    baseFare: 100,
    ratePerKm: 35,
    icon: "👩",
    description: "Ride with a verified female driver.",
    badge: "PKR 35 / km",
    sortOrder: 2,
  },
  {
    rideCategory: "Premium",
    rideType: "Premium",
    pricingMode: "dynamic",
    baseFare: 250,
    ratePerKm: 60,
    icon: "✨",
    description: "Higher-quality and more comfortable vehicle.",
    badge: "PKR 60 / km",
    sortOrder: 3,
  },
  {
    rideCategory: "SUV",
    rideType: "SUV",
    pricingMode: "dynamic",
    baseFare: 500,
    ratePerKm: 80,
    icon: "🚗",
    description: "Spacious vehicle for groups and extra luggage.",
    badge: "PKR 80 / km",
    sortOrder: 4,
  },
];

const CATEGORY_ICONS: Record<string, string> = Object.fromEntries(
  DEFAULT_RIDE_CATEGORIES.map(({ rideCategory, icon }) => [rideCategory, icon])
);

export function isDynamicCategory(categoryName: string): boolean {
  return DEFAULT_RIDE_CATEGORIES.some(
    ({ rideCategory }) =>
      rideCategory.toLowerCase() === categoryName.trim().toLowerCase()
  );
}

export function mergeFareConfigRows(
  rows: FareConfigRow[] | null | undefined
): RideCategoryConfig[] {
  if (!rows) {
    throw new Error("Fare configuration could not be loaded.");
  }

  const activeRows = new Map<string, FareConfigRow>();
  for (const row of rows.filter((item) => item.is_active)) {
    const key = row.ride_category.trim().toLowerCase();
    if (activeRows.has(key)) {
      throw new Error(`Duplicate active fare configuration for ${row.ride_category}.`);
    }
    activeRows.set(key, row);
  }

  return DEFAULT_RIDE_CATEGORIES.map((defaults) => {
    const row = activeRows.get(defaults.rideCategory.toLowerCase());
    if (!row) {
      throw new Error(
        `The active fare configuration for ${defaults.rideCategory} is missing.`
      );
    }

    const baseFare = Number(row.base_fare);
    const ratePerKm = Number(row.rate_per_km);
    if (
      row.ride_type !== defaults.rideType ||
      row.pricing_mode !== "dynamic" ||
      !Number.isFinite(baseFare) ||
      baseFare < 0 ||
      !Number.isFinite(ratePerKm) ||
      ratePerKm < 0
    ) {
      throw new Error(
        `The fare configuration for ${defaults.rideCategory} is invalid.`
      );
    }

    return {
      ...defaults,
      baseFare,
      ratePerKm,
      description: row.description ?? defaults.description,
      badge: `PKR ${ratePerKm} / km`,
      sortOrder: row.sort_order ?? defaults.sortOrder,
      icon: CATEGORY_ICONS[defaults.rideCategory],
    };
  }).sort((a, b) => a.sortOrder - b.sortOrder);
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

export function calculateFareBreakdown(
  config: RideCategoryConfig,
  distanceKm: number | null
): FareBreakdown {
  if (
    config.pricingMode !== "dynamic" ||
    !Number.isFinite(config.baseFare) ||
    config.baseFare < 0 ||
    !Number.isFinite(config.ratePerKm) ||
    config.ratePerKm < 0
  ) {
    throw new Error("Ride pricing configuration is invalid.");
  }
  if (
    distanceKm !== null &&
    (!Number.isFinite(distanceKm) || distanceKm <= 0)
  ) {
    throw new Error("Route distance must be a positive number.");
  }

  const safeDistance = distanceKm === null ? 0 : Number(distanceKm.toFixed(2));
  const baseFare = Number(config.baseFare.toFixed(2));
  const ratePerKm = Number(config.ratePerKm.toFixed(2));
  const distanceCharge = Number((safeDistance * ratePerKm).toFixed(2));
  const finalFare = Number((baseFare + distanceCharge).toFixed(2));

  return {
    rideCategory: config.rideCategory,
    rideType: config.rideType,
    pricingMode: "dynamic",
    baseFare,
    ratePerKm,
    distanceKm: safeDistance,
    distanceCharge,
    additionalFare: distanceCharge,
    finalFare,
  };
}

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "Cash",
  card: "Debit / Credit Card",
  wallet: "TrustGO Wallet",
};
