import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  testMatch: '**/*.spec.ts',
  fullyParallel: true,
  use: {
    baseURL: "http://127.0.0.1:3100",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [{
    command: "node tests/supabase-fixture-server.mjs",
    url: "http://127.0.0.1:3101/rest/v1/items",
    reuseExistingServer: false,
  }, {
    command: "npm run dev -- --hostname 127.0.0.1 --port 3100",
    url: "http://127.0.0.1:3100",
    reuseExistingServer: false,
    env: {
      // Local catalog fixture; browser Auth and membership calls are intercepted.
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:3101",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "test-publishable-key",
      SUPABASE_SERVICE_ROLE_KEY: '',
      RESEND_API_KEY: '',
      RESEND_WEBHOOK_SECRET: '',
      CRON_SECRET: '',
    },
  }],
});
