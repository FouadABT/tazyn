/// <reference types="vitest/config" />
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

const env = loadEnv("development", ".", "TAZYN_DEV_");
const apiPort = /^\d+$/.test(env.TAZYN_DEV_API_PORT ?? "") ? Number(env.TAZYN_DEV_API_PORT) : 8000;

// The dashboard talks only to the local TAZYN API (default 127.0.0.1:8000).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: "127.0.0.1",
    port: 5310,
    strictPort: true,
    proxy: {
      "/api": `http://127.0.0.1:${apiPort}`,
      "/ws": { target: `ws://127.0.0.1:${apiPort}`, ws: true },
    },
  },
  test: { environment: "jsdom" },
});
