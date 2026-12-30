"use client";

import Image from "next/image";
import { useState } from "react";

export function LandingImage({
  src,
  alt,
  className = "",
  priority = false,
}: {
  src: string;
  alt: string;
  className?: string;
  priority?: boolean;
}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex h-full w-full items-center justify-center bg-slate-200 text-xs font-semibold text-slate-600 ${className}`}
      >
        TrustGO Vehicle
      </div>
    );
  }

  return (
    <Image
      src={src}
      alt={alt}
      fill
      priority={priority}
      unoptimized
      onError={() => setFailed(true)}
      className={`object-cover ${className}`}
    />
  );
}
