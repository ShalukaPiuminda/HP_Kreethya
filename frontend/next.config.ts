import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  images: {
    // Next 16 only serves quality 75 by default; the Logo Flight asks for
    // 100 since that image gets scaled up ~3.4x on screen (see
    // lib/logo-flight-context.tsx) and needs the extra sharpness.
    qualities: [75, 100],
  },
};

export default nextConfig;
