import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";
import pkg from "./package.json" with { type: "json" };

/** The mizink commit that the protocol code follows. */
const UPSTREAM_COMMIT = "85335b639f3d818c3fe9a892e328864fc3d37250";

// connect-src 'none': the page never talks to a server. The dev server needs a WebSocket, so the policy applies to builds only.
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' blob: data:",
  "manifest-src 'self'",
  "worker-src 'self'",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

function contentSecurityPolicy(): Plugin {
  return {
    name: "content-security-policy",
    apply: "build",
    transformIndexHtml: () => [
      { tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: CSP }, injectTo: "head-prepend" },
    ],
  };
}

export default defineConfig({
  base: "./",
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __UPSTREAM_COMMIT__: JSON.stringify(UPSTREAM_COMMIT),
  },
  plugins: [contentSecurityPolicy()],
  build: {
    target: "es2022",
    modulePreload: { polyfill: false },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
