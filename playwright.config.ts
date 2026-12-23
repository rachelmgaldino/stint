import { defineConfig } from "@playwright/test";

// The UI runs in Chromium against the Vite dev server, with the desktop shell
// faked by e2e/tauri-mock.ts where a test needs it. Only e2e/*.e2e.ts run here;
// Vitest never sees them.
export default defineConfig({
  testDir: "e2e",
  testMatch: "*.e2e.ts",
  use: { baseURL: "http://localhost:1420" },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  webServer: { command: "npm run dev", url: "http://localhost:1420", reuseExistingServer: true },
});
