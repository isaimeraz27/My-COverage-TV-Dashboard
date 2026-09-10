// Shared-password sign-in for the office.
// A correct password mints a signed cookie that lasts 30 days, so the
// front desk and the TV stay signed in without typing it every morning.

import { createHmac, timingSafeEqual, randomBytes } from "node:crypto";

const COOKIE = "cia_board";
const THIRTY_DAYS = 60 * 60 * 24 * 30;

function secret() {
  // AUTH_SECRET keeps sessions alive across deploys. Without one we fall
  // back to the password itself so the app still works out of the box.
  return process.env.AUTH_SECRET || process.env.BOARD_PASSWORD || "";
}

function sign(expiresAt) {
  return createHmac("sha256", secret()).update(String(expiresAt)).digest("hex");
}

function sameString(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function passwordConfigured() {
  return Boolean(process.env.BOARD_PASSWORD);
}

export function checkPassword(candidate) {
  const expected = process.env.BOARD_PASSWORD || "";
  if (!expected) return false;
  return sameString(String(candidate ?? ""), expected);
}

// Vercel always serves over HTTPS; the flag only relaxes for local testing.
const SECURE = process.env.NODE_ENV === "production" ? " Secure;" : "";

export function makeSessionCookie() {
  const expiresAt = Math.floor(Date.now() / 1000) + THIRTY_DAYS;
  const value = `${expiresAt}.${sign(expiresAt)}`;
  return `${COOKIE}=${value}; Path=/; HttpOnly;${SECURE} SameSite=Lax; Max-Age=${THIRTY_DAYS}`;
}

export function clearSessionCookie() {
  return `${COOKIE}=; Path=/; HttpOnly;${SECURE} SameSite=Lax; Max-Age=0`;
}

export function isSignedIn(req) {
  const header = req.headers?.cookie || "";
  const match = header.split(";").map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE}=`));
  if (!match) return false;
  const [expiresAt, signature] = match.slice(COOKIE.length + 1).split(".");
  if (!expiresAt || !signature) return false;
  if (Number(expiresAt) * 1000 < Date.now()) return false;
  return sameString(signature, sign(expiresAt));
}

/** Wraps a handler so it only runs for someone who has signed in. */
export function requireSignIn(handler) {
  return async (req, res) => {
    if (!passwordConfigured()) {
      return res.status(503).json({
        error:
          "No office password is set yet. In Vercel, open Settings → Environment Variables, add BOARD_PASSWORD, and redeploy.",
      });
    }
    if (!isSignedIn(req)) {
      return res.status(401).json({ error: "Please sign in again." });
    }
    return handler(req, res);
  };
}

export function suggestSecret() {
  return randomBytes(24).toString("hex");
}
