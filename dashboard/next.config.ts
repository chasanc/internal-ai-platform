import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone", // small image for the compose service
  poweredByHeader: false,
};

export default config;
