// Email reminders: opting in, confirming the address, what the scheduler sends, and unsubscribing.
// EMAIL_PROVIDER=log, so nothing is really emailed.
import { test, expect, signUp } from "./fixtures.js";
import { BASE_URL } from "./env.js";
import { createEmailVerificationToken } from "better-auth/api";
import { pool } from "../lib/db.js";
import { localNow } from "../lib/habits.js";
import { commitmentEmail, challengeEmail } from "../lib/emails.js";
import { unsubscribeUrl } from "../lib/email-layout.js";

const TZ = "America/New_York";
const tick = (request) => request.post("/api/reminders", { headers: { authorization: "Bearer only-for-tests" } }).then((r) => r.json());
const clock = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const row = async (email) => (await pool.query(
  `select e.*, u.id as uid, u."emailVerified" from "user" u left join email_reminder e on e.user_id = u.id where u.email = $1`, [email])).rows[0];

// Signs up with a commitment that starts right now.
async function member(page) {
  const account = await signUp(page);
  const res = await page.request.post("/api/me/onboarding", {
    headers: { origin: BASE_URL },
    data: { commitments: [{ habit: "poetry", statement: "I will write a <b>poem</b> now.", days: [0, 1, 2, 3, 4, 5, 6], time: clock(localNow(TZ).minutes), timezone: TZ, remindBefore: 0 }] },
  });
  expect(res.ok(), await res.text()).toBe(true);
  return account;
}

// Gives them a paid-up subscription. Subscribing itself is tested in subscription.spec.js.
const subscribe = (uid) => pool.query(
  `insert into email_subscription (user_id, livemode, customer_id, subscription_id, status, cents, period_end, started_at)
   values ($1, false, 'cus_' || $1, 'sub_' || $1, 'active', 100, now() + interval '20 days', now())`, [uid]);

test.describe.configure({ mode: "serial" }); // the scheduler's counts cover every member

test("members opt in, confirm, get reminders and unsubscribe", async ({ page }) => {
  const { email } = await member(page);
  await subscribe((await row(email)).uid);
  const { date, minutes } = localNow(TZ);
  await pool.query(`insert into daily_challenge (skill, day, title, steps) values ('writing', $1, 'Describe a door', '[{"text":"Write","minutes":10}]')
    on conflict (skill, day) do nothing`, [date]);

  await test.step("everything starts off, and nothing is sent", async () => {
    await page.goto("/stream-platform/settings.html");
    const boxes = page.locator("#email-reminders").getByRole("checkbox");
    await expect(boxes).toHaveCount(4);
    for (const box of await boxes.all()) await expect(box).not.toBeChecked();
    expect(await tick(page.request)).toMatchObject({ reminders: 0, challenges: 0 });
  });

  await test.step("turning them on asks for confirmation first", async () => {
    await page.getByLabel("My commitments").check();
    await page.getByLabel("Writing", { exact: true }).check();
    await expect(page.getByText(`Click the link we sent to ${email}`)).toBeVisible();
    await expect.poll(async () => (await row(email)).challenges).toEqual(["writing"]);
    await page.getByRole("button", { name: "Send it again" }).click();
    await expect(page.getByText("We sent one a few minutes ago.")).toBeVisible();
    await pool.query("update email_reminder set challenge_time = $2 where user_id = $1", [(await row(email)).uid, clock(minutes)]);
    expect(await tick(page.request)).toMatchObject({ reminders: 0, challenges: 0 });
  });

  await test.step("a bad link doesn't confirm", async () => {
    await page.goto(`/api/auth/verify-email?token=nope&callbackURL=${encodeURIComponent("/stream-platform/settings.html?email=confirmed")}`);
    await expect(page.locator("#toast")).toContainText("expired or doesn't work");
    expect((await row(email)).emailVerified).toBe(false);
  });

  await test.step("the link confirms the address", async () => {
    const token = await createEmailVerificationToken(process.env.BETTER_AUTH_SECRET, email, undefined, 60, { userId: (await row(email)).uid });
    await page.goto(`/api/auth/verify-email?token=${token}&callbackURL=${encodeURIComponent("/stream-platform/settings.html?email=confirmed")}`);
    await expect(page.locator("#toast")).toContainText("Your email is confirmed.");
    await expect(page.getByText(`Reminders go to ${email}`)).toBeVisible();
    await expect(page.getByLabel("My commitments")).toBeChecked();
  });

  await test.step("the scheduler emails each reminder once", async () => {
    expect(await tick(page.request)).toMatchObject({ reminders: 1, challenges: 1 });
    expect(await tick(page.request)).toMatchObject({ reminders: 0, challenges: 0 });
  });

  await test.step("the unsubscribe link works signed out, and only after the button", async () => {
    const url = unsubscribeUrl((await row(email)).uid);
    await page.context().clearCookies();
    await page.goto(url);
    expect((await row(email)).commitments).toBe(true);
    await page.getByRole("button", { name: "Unsubscribe and cancel" }).click();
    await expect(page.getByRole("heading", { name: "You're unsubscribed" })).toBeVisible();
    expect(await row(email)).toMatchObject({ commitments: false, challenges: [] });
  });
});

test("a challenge that's already done isn't emailed", async ({ page }) => {
  const { email } = await member(page);
  const { uid } = await row(email);
  await subscribe(uid);
  const { date, minutes } = localNow(TZ);
  await pool.query(`update "user" set "emailVerified" = true where id = $1`, [uid]);
  await pool.query("insert into email_reminder (user_id, challenges, challenge_time, timezone) values ($1, '{writing}', $2, $3)", [uid, clock(minutes), TZ]);
  await pool.query("insert into community_post (user_id, skill, sub, challenge_day) values ($1, 'writing', 'Creative Writing', $2)", [uid, date]);
  expect(await tick(page.request)).toMatchObject({ reminders: 0, challenges: 0 });
});

test("reminder settings and links can't be misused", async ({ page }) => {
  const { email } = await signUp(page);
  const { uid } = await row(email);
  const post = (path, data) => page.request.post(path, { data, headers: { origin: BASE_URL } });
  expect((await post("/api/me/email", { challenges: ["fitness"], challengeTime: "09:00", timezone: TZ })).status()).toBe(400);
  expect((await post("/api/me/email", { challenges: [], challengeTime: "9", timezone: TZ })).status()).toBe(400);
  expect((await post(`/api/unsubscribe?u=${uid}&t=wrong`)).status()).toBe(400);
  expect((await post("/api/auth/send-verification-email", { email })).status()).toBe(404);
  expect((await page.request.post("/api/reminders")).status()).toBe(403);
});

test("emails escape what members and admins typed", () => {
  const m = commitmentEmail({ user_id: "u1", member_name: "Colin <i>", habit: "poetry", statement: "<img src=x>" }, 540);
  expect(m.subject).toBe("Poetry at 9:00 AM");
  expect(m.html).not.toContain("<img");
  expect(m.text).toContain("<img src=x>");
  expect(m.text).toMatch(/^Hey Colin,\n[^]*You got this!\nWhatIfThatsThePoint\.com\n\n--/);
  expect(m.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  const c = challengeEmail("u1", " ", [{ skill: "art", title: "A <b>\nline", body: "", steps: [{ minutes: 5 }, { minutes: 10 }] }]);
  expect(c.subject).toBe("Today's Drawing / Art challenge: A <b> line");
  expect(c.text).toMatch(/^Hey there,/);
  expect(c.html).not.toContain("<b>");
  expect(c.text).toContain("About 15 minutes.");
});
