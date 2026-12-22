// Rebuilds the third-party browser bundles used by the app.
//   npm run app:vendor
import { build } from "esbuild";

await build({
  entryPoints: ["app/vendor-src/viem.js", "app/vendor-src/walletconnect.js"],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2020",
  minify: true,
  outdir: "app/vendor",
  define: { "process.env.NODE_ENV": '"production"', global: "globalThis" },
  logLevel: "info",
});
