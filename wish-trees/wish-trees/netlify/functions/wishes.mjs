import { getStore } from "@netlify/blobs";

export const config = { path: "/api/wishes" };

const TREES = ["parents", "students"];
const MAX_PER_WINDOW = 5;
const WINDOW_MS = 10 * 60 * 1000;

// Starter profanity/insult list (prefix match at word start). Add your own words here.
const BAD = [
  "новш", "гичий", "ёбан", "ебан", "хөгийн", "тэнэг", "мангар", "увайгүй",
  "fuck", "shit", "bitch", "asshole", "bastard", "dick", "idiot", "stupid",
  "moron", "slut", "whore", "cunt",
];
const BAD_RE = new RegExp("(^|[^\\p{L}])(" + BAD.join("|") + ")", "iu");

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

const clean = (s) =>
  String(s ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/[<>]/g, "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export default async (req, context) => {
  const store = getStore({ name: "wishes", consistency: "strong" });
  const url = new URL(req.url);

  try {
    if (req.method === "GET") {
      const tree = url.searchParams.get("tree");
      if (!TREES.includes(tree)) return json({ error: "invalid" }, 400);
      const { blobs } = await store.list({ prefix: tree + "_" });
      const keys = blobs.map((b) => b.key).sort().reverse().slice(0, 300);
      const items = await Promise.all(keys.map((k) => store.get(k, { type: "json" })));
      return json(items.filter(Boolean));
    }

    if (req.method === "POST") {
      let body;
      try { body = await req.json(); } catch { return json({ error: "invalid" }, 400); }
      const tree = body?.tree;
      if (!TREES.includes(tree)) return json({ error: "invalid" }, 400);

      const text = clean(body.text);
      const name = clean(body.name).slice(0, 30) || "Нэргүй";
      if (text.length < 1 || text.length > 200) return json({ error: "empty" }, 400);
      if (BAD_RE.test(text) || BAD_RE.test(name)) return json({ error: "bad" }, 400);

      // Rate limit: 5 wishes per IP per 10 minutes
      const ip = String(context.ip || req.headers.get("x-nf-client-connection-ip") || "unknown")
        .replace(/[^a-zA-Z0-9.:_-]/g, "_");
      const rl = getStore({ name: "ratelimit", consistency: "strong" });
      const now = Date.now();
      const recent = ((await rl.get(ip, { type: "json" })) || []).filter((t) => now - t < WINDOW_MS);
      if (recent.length >= MAX_PER_WINDOW) return json({ error: "rate" }, 429);
      recent.push(now);
      await rl.setJSON(ip, recent);

      const rand = Math.random().toString(36).slice(2, 8).padEnd(6, "0");
      const id = `${tree}_${String(now).padStart(13, "0")}_${rand}`;
      const wish = { id, tree, name, text, ts: now };
      await store.setJSON(id, wish);
      return json(wish, 201);
    }

    if (req.method === "DELETE") {
      const adminKey = process.env.ADMIN_KEY;
      const id = url.searchParams.get("id") || "";
      if (!adminKey || url.searchParams.get("key") !== adminKey) return json({ error: "forbidden" }, 403);
      if (!/^(parents|students)_\d{13}_[a-z0-9]{6}$/.test(id)) return json({ error: "invalid" }, 400);
      await store.delete(id);
      return json({ ok: true });
    }

    return json({ error: "method" }, 405);
  } catch (e) {
    console.error(e);
    return json({ error: "server" }, 500);
  }
};
