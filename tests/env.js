// Environment for the tests. Import before anything from lib/ or api/.
// Clears every setting in .env.example so a real key in your shell can't leak in (Supabase,
// Stripe, Bird…), then points the app at a throwaway database. Only a database on this machine
// is accepted: the tests write to it, and .env.local may hold the real Neon URL.
import { readFileSync } from "node:fs";
import pg from "pg";

export const PORT = 4173;
export const BASE_URL = `http://localhost:${PORT}`;

const databaseUrl = process.env.TEST_DATABASE_URL || "postgresql://postgres:postgres@localhost:54329/postgres";

// Ask pg where it would connect, since a URL can also set the host with ?host=.
const { host } = new pg.Client({ connectionString: databaseUrl });
if (!["localhost", "127.0.0.1", "::1"].includes(host)) {
  throw new Error(`TEST_DATABASE_URL points at "${host}". Tests only run against a database on localhost.`);
}

const example = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
for (const [, key] of example.matchAll(/^([A-Z0-9_]+)=/gm)) delete process.env[key];
for (const key of Object.keys(process.env)) if (key.startsWith("VERCEL")) delete process.env[key];

Object.assign(process.env, {
  NODE_ENV: "test",
  DATABASE_URL: databaseUrl,
  BETTER_AUTH_SECRET: "only-for-tests-0123456789-abcdefghij",
  BETTER_AUTH_URL: BASE_URL,
  STORAGE_PROVIDER: "postgres",
  EMAIL_PROVIDER: "log",
  CRON_SECRET: "only-for-tests",
  STRIPE_SECRET_KEY: "sk_test_only-for-tests", // calls go to tests/fake-stripe.js
  STRIPE_WEBHOOK_SECRET: "whsec_only-for-tests",
  LANGUAGE_DEMO_EMAILS: "demo@example.com",
  ADMIN_EMAILS: "admin@example.com",
});
