import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const storefront = fileURLToPath(new URL("../src", import.meta.url));

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  test: {
    env: { STORE_ADMIN_EMAIL: "pikaanghana.admin.fixture@gmail.com" },
    environment: "node",
    include: ["tests/**/*.test.ts"],
    testTimeout: 15000,
    hookTimeout: 15000,
  },
  resolve: {
    conditions: ["node"],
    alias: { "@": storefront, "/src": storefront },
  },
});
