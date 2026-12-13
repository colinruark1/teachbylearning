// Who counts as an admin: accounts whose email is in ADMIN_EMAILS (comma-separated),
// defaulting to the site owner. Two-factor is optional for members, but admins must have it on
// (Settings → Two-factor authentication) before the dashboard opens for them.
// Note: email addresses aren't verified at sign-up yet, so make sure the owner's account
// exists. Better Auth emails are unique, so nobody else can register the same address.
const DEFAULT_ADMINS = "colinruark1@gmail.com";

const emailList = (raw) => raw.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
const listed = (user, raw) => Boolean(user?.email && emailList(raw).includes(user.email.toLowerCase()));

// On the admin list but without 2FA: shown a hint in Settings instead of the dashboard.
export const isAdminEmail = (user) => listed(user, process.env.ADMIN_EMAILS || DEFAULT_ADMINS);
export const isAdmin = (user) => Boolean(user?.twoFactorEnabled && isAdminEmail(user));

// Who sees the "Learn a Language" demo (stream-platform/language.html, GET /api/me/demo/spanish):
// accounts in LANGUAGE_DEMO_EMAILS, defaulting to the site owner only. Not tied to admin rights,
// so adding an admin doesn't show them the demo. The portfolio and partner finder demos
// (portfolio.html, partners.html, api/portfolio.js) are for the same accounts.
export const canSeeLanguageDemo = (user) => listed(user, process.env.LANGUAGE_DEMO_EMAILS || DEFAULT_ADMINS);
