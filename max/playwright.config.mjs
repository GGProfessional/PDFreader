import { defineConfig } from "@playwright/test";

export default defineConfig({ testDir: "test", testMatch: "*.spec.mjs", timeout: 45_000, workers: 1, forbidOnly: !!process.env.CI, reporter: "list" });
