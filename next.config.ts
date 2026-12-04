import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
    // @anchor-lang/core (used by @pm-amm/sdk) requires Node's `fs` in a
    // code path that never runs in the browser — stub it out.
    resolveAlias: {
      fs: "./lib/shims/empty.ts",
    },
  },
};

export default nextConfig;
