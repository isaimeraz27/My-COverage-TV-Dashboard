import { requireSignIn } from "./_auth.js";
import { listLeads, putLead, getLead, removeLead, StoreError } from "./_store.js";

const STAGES = ["new", "contacted", "quoted", "bound", "lost"];
const LIMITS = { name: 120, phone: 40, product: 80, referredBy: 120, source: 60, agent: 60, notes: 2000 };

function text(value, max) {
  return String(value ?? "").trim().slice(0, max);
}

function clean(input, previous, who) {
  const now = new Date().toISOString();
  const stage = STAGES.includes(input.stage) ? input.stage : "new";
  const premiumRaw = String(input.premium ?? "").replace(/[^0-9.]/g, "");
  const premium = premiumRaw ? Math.min(Number(premiumRaw) || 0, 100_000_000) : null;
  const stageChanged = !previous || previous.stage !== stage;

  return {
    name: text(input.name, LIMITS.name),
    phone: text(input.phone, LIMITS.phone),
    line: input.line === "Commercial" ? "Commercial" : "Personal",
    product: text(input.product, LIMITS.product),
    referredBy: text(input.referredBy, LIMITS.referredBy),
    source: text(input.source, LIMITS.source),
    agent: text(input.agent, LIMITS.agent),
    stage,
    premium,
    followUp: /^\d{4}-\d{2}-\d{2}$/.test(String(input.followUp || "")) ? input.followUp : null,
    notes: text(input.notes, LIMITS.notes),
    createdAt: previous?.createdAt || now,
    updatedAt: now,
    updatedBy: text(who || input.updatedBy, LIMITS.agent),
    stageChangedAt: stageChanged ? now : previous.stageChangedAt || previous.createdAt || now,
    boundAt: stage === "bound" ? previous?.boundAt || now : null,
    example: Boolean(input.example),
  };
}

function newId() {
  return "l" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

async function handler(req, res) {
  try {
    if (req.method === "GET") {
      const leads = await listLeads();
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).json({ leads, serverTime: new Date().toISOString() });
    }

    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};

    if (req.method === "POST" || req.method === "PUT") {
      const id = text(body.id, 60) || newId();
      const previous = body.id ? await getLead(id) : null;
      const lead = clean(body, previous, body.updatedBy);
      if (!lead.name) return res.status(400).json({ error: "A lead needs a client name." });
      await putLead(id, lead);
      return res.status(200).json({ lead: { ...lead, id } });
    }

    if (req.method === "DELETE") {
      const id = text(body.id || req.query?.id, 60);
      if (!id) return res.status(400).json({ error: "Which lead should be deleted?" });
      await removeLead(id);
      return res.status(200).json({ deleted: id });
    }

    res.setHeader("Allow", "GET, POST, PUT, DELETE");
    return res.status(405).json({ error: "Method not allowed" });
  } catch (error) {
    if (error instanceof StoreError) return res.status(error.status).json({ error: error.message });
    return res.status(500).json({ error: "Something went wrong saving that. Try again." });
  }
}

export default requireSignIn(handler);
