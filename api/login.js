import {
  checkPassword,
  passwordConfigured,
  makeSessionCookie,
  clearSessionCookie,
  isSignedIn,
} from "./_auth.js";

// Slows down anyone guessing the office password from the open internet.
const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_TRIES = 12;

function tooManyTries(ip) {
  const now = Date.now();
  const record = attempts.get(ip);
  if (!record || now - record.since > WINDOW_MS) return false;
  return record.count >= MAX_TRIES;
}

function recordFailure(ip) {
  const now = Date.now();
  const record = attempts.get(ip);
  if (!record || now - record.since > WINDOW_MS) attempts.set(ip, { count: 1, since: now });
  else record.count += 1;
  if (attempts.size > 500) attempts.clear();
}

export default async function handler(req, res) {
  if (req.method === "GET") {
    return res.status(200).json({
      signedIn: isSignedIn(req),
      configured: passwordConfigured(),
    });
  }

  if (req.method === "DELETE") {
    res.setHeader("Set-Cookie", clearSessionCookie());
    return res.status(200).json({ signedIn: false });
  }

  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST, DELETE");
    return res.status(405).json({ error: "Method not allowed" });
  }

  if (!passwordConfigured()) {
    return res.status(503).json({
      error:
        "No office password is set yet. In Vercel, open Settings → Environment Variables, add BOARD_PASSWORD, and redeploy.",
    });
  }

  const ip =
    (req.headers["x-forwarded-for"] || "").split(",")[0].trim() ||
    req.socket?.remoteAddress ||
    "unknown";

  if (tooManyTries(ip)) {
    return res.status(429).json({ error: "Too many tries. Wait a few minutes and try again." });
  }

  const body = typeof req.body === "string" ? safeParse(req.body) : req.body || {};

  if (!checkPassword(body.password)) {
    recordFailure(ip);
    await new Promise((r) => setTimeout(r, 400));
    return res.status(401).json({ error: "That password doesn't match. Check with Lester." });
  }

  attempts.delete(ip);
  res.setHeader("Set-Cookie", makeSessionCookie());
  return res.status(200).json({ signedIn: true });
}

function safeParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}
