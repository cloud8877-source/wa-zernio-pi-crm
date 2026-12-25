import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  server: {
    allowedHosts: process.env.VITE_DEV_ALLOW_HOSTS === "true" ? true : undefined,
  },
  // Unit tests run in plain Node and need none of the app plugins.
  plugins: process.env.VITEST
    ? []
    : [
        cloudflare({
          viteEnvironment: { name: "ssr" },
          remoteBindings: process.env.CF_REMOTE_BINDINGS === "true",
        }),
        tailwindcss(),
        tanstackStart(),
        react(),
      ],
});
