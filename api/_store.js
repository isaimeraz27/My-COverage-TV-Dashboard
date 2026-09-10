// Storage for the lead board.
// Uses a Redis store (Upstash, added through the Vercel dashboard).
// Every lead is its own field in one hash, so two people saving at the
// same time can never overwrite each other's leads.

const URL_ =
  process.env.KV_REST_API_URL ||
  process.env.UPSTASH_REDIS_REST_URL ||
  process.env.REDIS_REST_URL ||
  "";
const TOKEN =
  process.env.KV_REST_API_TOKEN ||
  process.env.UPSTASH_REDIS_REST_TOKEN ||
  process.env.REDIS_REST_TOKEN ||
  "";

const KEY = "cia:leads";

export const storeConfigured = Boolean(URL_ && TOKEN);

class StoreError extends Error {
  constructor(message, status = 500) {
    super(message);
    this.status = status;
  }
}

async function command(args) {
  if (!storeConfigured) {
    throw new StoreError(
      "The lead database isn't connected yet. In Vercel, open the project's Storage tab and add an Upstash Redis store, then redeploy.",
      503,
    );
  }
  let res;
  try {
    res = await fetch(URL_.replace(/\/$/, ""), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(args),
    });
  } catch {
    throw new StoreError("Couldn't reach the lead database. Try again in a moment.", 502);
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new StoreError(
      `The lead database rejected that request (${res.status}). ${detail.slice(0, 200)}`,
      502,
    );
  }
  const body = await res.json();
  if (body.error) throw new StoreError(String(body.error), 502);
  return body.result;
}

/** Every lead on the board, newest activity first. */
export async function listLeads() {
  const flat = (await command(["HGETALL", KEY])) || [];
  const leads = [];
  // Upstash returns a flat [field, value, field, value, ...] array.
  for (let i = 0; i + 1 < flat.length; i += 2) {
    try {
      const lead = JSON.parse(flat[i + 1]);
      if (lead && typeof lead === "object") leads.push({ ...lead, id: flat[i] });
    } catch {
      // A single unreadable row shouldn't take down the whole board.
    }
  }
  leads.sort(
    (a, b) =>
      new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0),
  );
  return leads;
}

export async function putLead(id, lead) {
  await command(["HSET", KEY, id, JSON.stringify(lead)]);
}

export async function getLead(id) {
  const raw = await command(["HGET", KEY, id]);
  if (!raw) return null;
  try {
    return { ...JSON.parse(raw), id };
  } catch {
    return null;
  }
}

export async function removeLead(id) {
  await command(["HDEL", KEY, id]);
}

export { StoreError };
