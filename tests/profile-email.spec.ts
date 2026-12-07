import { expect, test, type Page, type Request } from "@playwright/test";

async function profileSession(page: Page) {
  const user = {
    id: "a1111111-1111-4111-8111-111111111111",
    aud: "authenticated", role: "authenticated", email: "bidder@example.com", new_email: "",
    app_metadata: { provider: "email", providers: ["email"] },
    user_metadata: { full_name: "Alex Bidder", phone: "555-0123" }, created_at: "2026-11-19T12:00:00Z",
  };
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: user.id, aud: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 })}.test-signature`;
  const updates: Request[] = [];
  const mock = { error: "", immediate: false, offline: false };
  await page.route("http://127.0.0.1:3101/auth/v1/**", async route => {
    if (route.request().method() === "PUT") {
      updates.push(route.request());
      if (mock.offline) return route.abort("failed");
      if (mock.error) return route.fulfill({ status: 400, headers: { "x-supabase-api-version": "2024-01-01", "access-control-expose-headers": "X-Supabase-Api-Version" }, json: { code: mock.error, msg: mock.error } });
      const body = route.request().postDataJSON();
      if (body.email) {
        if (mock.immediate) user.email = body.email;
        else user.new_email = body.email;
      }
      if (body.data) Object.assign(user.user_metadata, body.data);
    }
    return route.fulfill({ json: user });
  });
  await page.route("http://127.0.0.1:3101/rest/v1/approved_admins*", route => route.fulfill({ json: [] }));
  await page.goto(`/profile#access_token=${token}&refresh_token=test-refresh&expires_in=3600&token_type=bearer&type=email_change`);
  await expect(page.getByRole("heading", { name: "My profile" })).toBeVisible();
  return { user, mock, updates, token };
}

test("profile requests email confirmation, retains current email, and restores pending change", async ({ page }) => {
  const { updates } = await profileSession(page);
  const section = page.getByRole("region", { name: "Change email" });
  await page.getByLabel("New email address").fill("new@example.com");
  await page.getByRole("button", { name: "Change email" }).click();
  await expect(section.getByRole("status")).toContainText("Check your inbox at new@example.com");
  await expect(section.getByRole("status")).toContainText("After confirmation, we’ll notify your previous email address");
  await expect(page.locator(".account-email")).toHaveText("bidder@example.com");
  await expect(page.getByLabel("Full name")).toHaveValue("Alex Bidder");
  expect(updates).toHaveLength(1);
  expect(updates[0].postDataJSON()).toMatchObject({ email: "new@example.com" });
  expect(updates[0].postDataJSON()).not.toHaveProperty("data");
  expect(new URL(updates[0].url()).searchParams.get("redirect_to")).toBe("http://127.0.0.1:3100/profile");
  await page.reload();
  await expect(section.getByRole("status")).toContainText("Email change pending for new@example.com");
  await expect(section).not.toContainText("confirm from your current inbox");
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("profile rejects invalid and unchanged email addresses without submitting", async ({ page }) => {
  const { updates } = await profileSession(page);
  const input = page.getByLabel("New email address");
  await input.fill("invalid");
  await page.getByRole("button", { name: "Change email" }).click();
  await expect(input).toBeFocused();
  await input.fill("BIDDER@example.com");
  await page.getByRole("button", { name: "Change email" }).click();
  await expect(page.getByRole("region", { name: "Change email" }).getByRole("alert")).toContainText("different from your current email");
  expect(updates).toHaveLength(0);
});

test("profile preserves email edits on errors and allows retry", async ({ page }) => {
  const { mock } = await profileSession(page);
  const input = page.getByLabel("New email address");
  const alert = page.getByRole("region", { name: "Change email" }).getByRole("alert");
  await input.fill("new@example.com");
  mock.error = "email_exists";
  await page.getByRole("button", { name: "Change email" }).click();
  await expect(alert).toContainText("An account already uses this email");
  await expect(input).toHaveValue("new@example.com");
  mock.error = "over_email_send_rate_limit";
  await page.getByRole("button", { name: "Change email" }).click();
  await expect(alert).toContainText("Too many attempts");
  mock.error = "";
  mock.offline = true;
  await page.getByRole("button", { name: "Change email" }).click();
  await expect(alert).toContainText("Check your connection");
  mock.offline = false;
  await page.getByRole("button", { name: "Change email" }).click();
  await expect(page.getByRole("region", { name: "Change email" }).getByRole("status")).toContainText("Check your inbox");
});

test("profile shows email updated immediately when confirmation is not required", async ({ page }) => {
  const { mock } = await profileSession(page);
  mock.immediate = true;
  await page.getByLabel("New email address").fill("new@example.com");
  await page.getByRole("button", { name: "Change email" }).click();
  await expect(page.getByRole("status")).toContainText("Your email address has been updated");
  await expect(page.locator(".account-email")).toHaveText("new@example.com");
});

test("email confirmation link returns to profile with the confirmed email", async ({ page }) => {
  const { user, token } = await profileSession(page);
  user.email = "confirmed@example.com";
  await page.goto("/");
  await page.goto(`/profile#access_token=${token}&refresh_token=test-refresh&expires_in=3600&token_type=bearer&type=email_change`);
  await expect(page.locator(".account-email")).toHaveText("confirmed@example.com");
  await expect(page).toHaveURL(url => url.pathname === "/profile" && !url.hash);
  await expect(page.getByRole("region", { name: "Change email" }).getByRole("status")).toHaveCount(0);
});
