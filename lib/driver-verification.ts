export const DRIVER_DOCUMENT_BUCKET = "trustgo-driver-verification";
export const DRIVER_DOCUMENT_MAX_SIZE = 10 * 1024 * 1024;
export const DRIVER_DOCUMENT_SIGNED_URL_SECONDS = 60;

export const DRIVER_DOCUMENT_TYPES = [
  "cnic_front",
  "cnic_back",
  "driving_license",
  "vehicle_registration",
  "vehicle_photo",
  "profile_photo",
  "live_selfie",
] as const;

export type DriverDocumentType = (typeof DRIVER_DOCUMENT_TYPES)[number];

export const REQUIRED_DRIVER_DOCUMENT_TYPES: DriverDocumentType[] = [
  "cnic_front",
  "cnic_back",
  "driving_license",
  "vehicle_registration",
  "vehicle_photo",
  "profile_photo",
];

export const DRIVER_DOCUMENT_LABELS: Record<DriverDocumentType, string> = {
  cnic_front: "CNIC front",
  cnic_back: "CNIC back",
  driving_license: "Driving licence",
  vehicle_registration: "Vehicle registration",
  vehicle_photo: "Vehicle photograph",
  profile_photo: "Driver profile photograph",
  live_selfie: "Live selfie (optional; not liveness verification)",
};

export function isDriverDocumentType(value: string): value is DriverDocumentType {
  return DRIVER_DOCUMENT_TYPES.some((documentType) => documentType === value);
}
