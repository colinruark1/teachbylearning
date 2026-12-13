// The portfolio and partner finder demos: only demo accounts (LANGUAGE_DEMO_EMAILS) get in.
import { test, expect, signUp, newAccount } from "./fixtures.js";
import { BASE_URL } from "./env.js";

const COMMITMENTS = [{ habit: "poetry", statement: "Every day, I will write a poem.", days: [0, 1, 2, 3, 4, 5, 6], time: "21:30",
  timezone: "America/New_York", remindBefore: 30, community: "none" }];

async function onboarded(page, account) {
  // The demo account already exists when the tests run twice on one database.
  const login = await page.request.post("/api/auth/sign-in/email", { data: account, headers: { origin: BASE_URL } });
  if (!login.ok()) await signUp(page, account);
  const res = await page.request.post("/api/me/onboarding", { data: { commitments: COMMITMENTS } });
  expect(res.ok(), await res.text()).toBe(true);
}
const demoAccount = { name: "Demo", email: "demo@example.com", password: "demo-password" };

test("members without demo access are sent to Today, and the API hides it", async ({ page }) => {
  await onboarded(page, newAccount());
  for (const name of ["portfolio", "partners"]) {
    await page.goto(`/stream-platform/${name}.html`);
    await expect(page).toHaveURL(/today\.html/);
  }
  expect((await page.request.post("/api/portfolio/maya-okafor/summary")).status()).toBe(404);
});

test("signed-out requests for an AI summary are refused", async ({ request }) => {
  expect((await request.post("/api/portfolio/maya-okafor/summary")).status()).toBe(401);
});

test("demo accounts can use the portfolio and the partner finder", async ({ page }) => {
  await onboarded(page, demoAccount);

  await test.step("portfolio, with the rule-based summary when there's no API key", async () => {
    await page.goto("/stream-platform/portfolio.html?u=maya-okafor");
    await expect(page.getByRole("heading", { name: "Maya Okafor" })).toBeVisible();
    await page.getByRole("button", { name: "Summarize for employers" }).click();
    const drawer = page.getByRole("dialog", { name: "Portfolio summary" });
    await expect(drawer.getByRole("note")).toContainText("set ANTHROPIC_API_KEY");
    await expect(drawer).toContainText("Built by rules, not AI");
    await drawer.getByRole("button", { name: "Close summary" }).click();
  });

  await test.step("partner finder", async () => {
    await page.goto("/stream-platform/partners.html");
    await page.getByRole("button", { name: "Find an accountability partner" }).click();
    await expect(page.getByRole("heading", { name: "Maya Okafor" })).toBeVisible();
    await page.getByRole("button", { name: "Send Maya a partner request" }).click();
    await page.getByRole("button", { name: /Jump ahead 30 days/ }).click();
    await expect(page.getByRole("heading", { name: "Jordan and Maya kept each other honest" })).toBeVisible();
    await page.getByRole("link", { name: "Portfolio" }).first().click();
    await expect(page.getByRole("heading", { name: "Jordan Reyes" })).toBeVisible();
  });
});
