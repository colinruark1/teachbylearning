// Shared setup. Import `test` and `expect` from here, not from @playwright/test.
import { test as base, expect } from "@playwright/test";
import { BASE_URL } from "./env.js";

export { expect };

export const test = base.extend({
  // Outside services (fonts, CDN scripts) get an empty reply, so their outages can't fail a test.
  // Any uncaught error in a page fails the test.
  page: async ({ page }, use) => {
    await page.route((url) => url.origin !== BASE_URL && url.protocol.startsWith("http"), (route) => {
      const type = route.request().resourceType();
      return route.fulfill({ status: 200, contentType: type === "script" ? "text/javascript" : "text/css", body: "" });
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.stack || e.message));
    await use(page);
    expect(errors, "uncaught errors in the page").toEqual([]);
  },
});

export const newAccount = () => {
  const id = crypto.randomUUID();
  return { name: "Test Member", email: `test-${id}@example.com`, password: `pw-${id}` };
};

// Creates an account through the API. The page's browser is signed in afterward.
export async function signUp(page, account = newAccount()) {
  const res = await page.request.post("/api/auth/sign-up/email", { data: account, headers: { origin: BASE_URL } });
  expect(res.ok(), await res.text()).toBe(true);
  return account;
}
