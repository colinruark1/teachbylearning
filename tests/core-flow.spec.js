// The path every new member takes: sign up → onboarding → check in → share → log out → log in.
import { test, expect, newAccount } from "./fixtures.js";

test("a new member can sign up, commit to a habit, check in and share it", async ({ page }) => {
  const account = newAccount();
  const title = `Poem ${account.email.slice(5, 13)}`;

  await test.step("sign up", async () => {
    await page.goto("/index.html#signup");
    const dialog = page.getByRole("dialog", { name: "Join the 1%" });
    await dialog.getByLabel("Display name").fill(account.name);
    await dialog.getByLabel("Email").fill(account.email);
    await dialog.getByLabel("Password").fill(account.password);
    await dialog.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL(/onboarding\.html/);
  });

  await test.step("onboarding", async () => {
    await page.getByRole("button", { name: /Writing Poetry/ }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByLabel("Your commitment").fill("Every day, I will write a poem at 9:30 PM.");
    await page.getByRole("button", { name: "Save & continue" }).click();
    await page.getByRole("link", { name: "Start my streak" }).click();
    await expect(page).toHaveURL(/communities\.html/);
  });

  await test.step("check in and share", async () => {
    await page.getByRole("link", { name: "Today", exact: true }).click();
    await page.getByRole("button", { name: "Log it" }).click();
    await page.getByLabel("Paste your poem").fill("Roses are red\nThis line is a test");
    await page.getByLabel("Title").fill(title);
    await page.getByLabel(/^Form/).selectOption("Haiku");
    await page.getByLabel("3. Thoughts on today").fill("Short but finished.");
    await page.getByRole("button", { name: "Log it" }).click();
    await expect(page.getByRole("status")).toContainText("logged and posted to");
  });

  await test.step("the check-in was saved", async () => {
    await page.reload();
    await expect(page.locator("#todayStats")).toContainText("1day streak");
    await expect(page.locator("#logList")).toContainText(title);
  });

  await test.step("the post is in the community", async () => {
    await page.locator("#logList").getByRole("link", { name: /Posted to Writing/ }).click();
    await expect(page.getByText("Short but finished.")).toBeVisible();
    await page.goto("/stream-platform/communities.html#writing");
    await page.reload();
    await expect(page.getByText(title)).toBeVisible();
  });

  await test.step("log out, then back in", async () => {
    await page.getByRole("button", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/$/);
    await page.goto("/stream-platform/today.html");
    const dialog = page.getByRole("dialog", { name: "Welcome back" });
    await dialog.getByLabel("Email").fill(account.email);
    await dialog.getByLabel("Password").fill(account.password);
    await dialog.getByRole("button", { name: "Log In", exact: true }).click();
    await expect(page).toHaveURL(/today\.html/);
    await expect(page.locator("#logList")).toContainText(title);
  });
});
