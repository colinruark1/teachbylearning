// Who counts as an admin: accounts whose email is in ADMIN_EMAILS (comma-separated),
// defaulting to the site owner. Admins must also have 2FA on, like every account.
// Note: email addresses aren't verified at sign-up yet, so make sure the owner's account
// exists. Better Auth emails are unique, so nobody else can register the same address.
const DEFAULT_ADMINS = "colinruark1@gmail.com";

const emailList = (raw) => raw.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
const listed = (user, raw) =>
  Boolean(user?.twoFactorEnabled && user.email && emailList(raw).includes(user.email.toLowerCase()));

export const isAdmin = (user) => listed(user, process.env.ADMIN_EMAILS || DEFAULT_ADMINS);

// Who sees the "Learn a Language" demo (stream-platform/language.html, GET /api/me/demo/spanish):
// accounts in LANGUAGE_DEMO_EMAILS, defaulting to the site owner only. Not tied to admin rights,
// so adding an admin doesn't show them the demo.
export const canSeeLanguageDemo = (user) => listed(user, process.env.LANGUAGE_DEMO_EMAILS || DEFAULT_ADMINS);
