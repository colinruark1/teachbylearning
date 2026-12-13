// stream-platform/auth-guard.js: who is sent to log in, and who gets the "Can't connect" screen.
import { test, expect, signUp } from "./fixtures.js";

const SESSION = "**/api/auth/get-session";
const PAGE = "/stream-platform/onboarding.html";

test("signed-out visitors are sent to log in, and back afterward", async ({ page }) => {
  await page.goto("/stream-platform/today.html?habit=gym");
  await expect(page.getByRole("dialog", { name: "Welcome back" })).toBeVisible();
  expect(new URL(page.url()).searchParams.get("next")).toBe("/stream-platform/today.html?habit=gym");
});

for (const [name, fail] of [
  ["the network drops", (route) => route.abort()],
  ["the server fails", (route) => route.fulfill({ status: 500, body: "Internal error" })],
  ["the reply isn't JSON", (route) => route.fulfill({ status: 200, body: "<html>" })],
]) {
  test(`when ${name}, the page stays hidden and can be retried`, async ({ page }) => {
    await signUp(page);
    await page.route(SESSION, fail);
    await page.goto(PAGE);
    await expect(page.getByRole("heading", { name: "Can't connect" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toBeFocused();
    await expect(page.locator("#obMain")).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`${PAGE}$`));

    await page.unroute(SESSION);
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("heading", { name: "What do you want to practice?" })).toBeVisible();
  });
}
