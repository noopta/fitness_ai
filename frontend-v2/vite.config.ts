import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import runtimeErrorOverlay from "@replit/vite-plugin-runtime-error-modal";
import { metaImagesPlugin } from "./vite-plugin-meta-images";

export default defineConfig({
  plugins: [
    react(),
    runtimeErrorOverlay(),
    tailwindcss(),
    metaImagesPlugin(),
    ...(process.env.NODE_ENV !== "production" &&
    process.env.REPL_ID !== undefined
      ? [
          await import("@replit/vite-plugin-cartographer").then((m) =>
            m.cartographer(),
          ),
          await import("@replit/vite-plugin-dev-banner").then((m) =>
            m.devBanner(),
          ),
        ]
      : []),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
      // Shared diagnostic core (stage machine, policy, copy) — also consumed by mobileAlt.
      "@axiom/diagnostic-core": path.resolve(import.meta.dirname, "..", "packages", "diagnostic-core", "src"),
      // Shared personal-training dashboard core (contract types, client, copy) — also consumed by mobileAlt.
      "@axiom/personal-training-core": path.resolve(import.meta.dirname, "..", "packages", "personal-training-core", "src"),
      // Generative UI core, shared with the app and the backend (one file, no deps).
      "@axiom/genui-core": path.resolve(import.meta.dirname, "..", "packages", "agent-ui-core", "src", "genui.ts"),
      // 3D exercise demos: name matching and the player's messages, shared with the app.
      "@axiom/exercise-demo": path.resolve(import.meta.dirname, "..", "packages", "agent-ui-core", "src", "exerciseDemo.ts"),
      "@assets": path.resolve(import.meta.dirname, "..", "attached_assets"),
    },
  },
  css: {
    postcss: {
      plugins: [],
    },
  },
  root: path.resolve(import.meta.dirname, "client"),
  // Env files (.env.development / .env.production) live next to this config, not in client/.
  envDir: path.resolve(import.meta.dirname),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: path.resolve(import.meta.dirname, "client", "index.html"),
        // The page the app opens in a WebView for 3D exercise demos.
        "exercise-demo": path.resolve(import.meta.dirname, "client", "exercise-demo.html"),
      },
    },
  },
  server: {
    host: "0.0.0.0",
    port: 3000,
    // Only the Replit dev domains and localhost may reach the dev server
    // (allowedHosts: true disabled Vite's DNS-rebinding protection).
    allowedHosts: [".replit.dev", "localhost"],
    // fs.strict stays on (default). Explicitly allow this package plus the
    // shared packages / assets that the aliases above resolve outside it.
    fs: {
      allow: [
        path.resolve(import.meta.dirname),
        path.resolve(import.meta.dirname, "..", "packages"),
        path.resolve(import.meta.dirname, "..", "attached_assets"),
      ],
    },
  },
});
