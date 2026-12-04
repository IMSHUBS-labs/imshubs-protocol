// Rebuilds the browser bundle for the QR wallet connection.
//   npm run app:vendor
import { build } from "esbuild";

await build({
  entryPoints: ["app/vendor-src/walletconnect.js"],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2020",
  minify: true,
  outfile: "app/vendor/walletconnect.js",
  define: { "process.env.NODE_ENV": '"production"', global: "globalThis" },
  logLevel: "info",
});
