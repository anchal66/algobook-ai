import type { NextConfig } from "next";

/**
 * Security headers on every response. The CSP is deliberately limited to directives that cannot break the app's
 * scripts (Monaco workers, Pyodide wasm, GA, Firebase auth popups): no framing, no plugins, no <base> hijack.
 * A full script-src policy is a follow-up (needs a nonce + an audit of every third-party origin).
 */
const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; upgrade-insecure-requests" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  // Google sign-in uses a popup that must be able to message back
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
];

const nextConfig: NextConfig = {
  serverExternalPackages: ["firebase-admin"],
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      // versioned path (public/pyodide/v<version>/): safe to cache forever
      { source: "/pyodide/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
    ];
  },
  turbopack: {
    resolveAlias: {
      // monaco-emacs does `require("monaco-editor")`, which resolves to the AMD `min` build; point it at
      // the ESM API so it shares the bundled instance used by the workspace (src/lib/editor/monaco.ts).
      "monaco-editor": "monaco-editor/esm/vs/editor/editor.api.js",
    },
  },
};

export default nextConfig;
