// Better Auth server config: email + password, with optional TOTP two-factor auth (turned on in Settings).
// Env: BETTER_AUTH_SECRET, BETTER_AUTH_URL, DATABASE_URL (Postgres).
// Create/update tables with `npm run migrate`.
import { betterAuth } from "better-auth";
import { twoFactor, customSession } from "better-auth/plugins";
import { pool, baseURL, trustedOrigins } from "./db.js";
import { email } from "./messaging/index.js";
import { confirmEmail } from "./emails.js";
import { isAdmin, isAdminEmail, canSeeLanguageDemo } from "./admin.js";

export const auth = betterAuth({
  appName: "WhatIfThatsThePoint.com", // shown as the issuer in authenticator apps
  baseURL,
  trustedOrigins,
  database: pool,
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
  },
  // Addresses are only confirmed when someone turns on email reminders (lib/email-reminders.js),
  // which limits how often links go out. The public endpoint is off so nobody can skip that limit.
  emailVerification: {
    expiresIn: 24 * 3600,
    sendVerificationEmail: ({ user, url }) => email.send({ to: user.email, ...confirmEmail(url) }),
  },
  disabledPaths: ["/send-verification-email"],
  user: {
    additionalFields: {
      // Set by POST /api/me/onboarding. Until then, auth-guard.js sends the user to
      // the onboarding flow instead of the app. Clients can't write it directly.
      onboardedAt: { type: "date", required: false, input: false },
    },
  },
  plugins: [
    twoFactor(),
    // Adds user.isAdmin to every session response (see lib/admin.js); auth-guard.js uses it
    // to show the admin controls. The admin API checks it again on the server.
    customSession(async ({ user, session }) => ({
      user: { ...user, isAdmin: isAdmin(user), adminNeeds2fa: isAdminEmail(user) && !isAdmin(user), languageDemo: canSeeLanguageDemo(user) },
      session,
    })),
  ],
});

export default auth;
