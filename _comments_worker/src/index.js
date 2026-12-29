// Comments for blog.hashin.me: a Cloudflare Worker over one D1 table.
// Readers post with a name only (no accounts, no cookies). You moderate at /admin.
import { ADMIN_HTML } from "./admin.js";

const POST_PATH = /^\/\d{4}\/\d{2}\/\d{2}\/[^?#\s]{1,300}\/$/;
const MAX_NAME = 60;
const MAX_BODY = 4000;
const PER_10_MIN = 5;
const STATUSES = ["approved", "pending", "spam", "deleted"];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = {
      "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN,
      "Access-Control-Allow-Methods": "GET, POST",
      "Access-Control-Allow-Headers": "Content-Type",
      Vary: "Origin",
    };
    const json = (data, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
      });

    try {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
      if (url.pathname === "/comments" && request.method === "GET") return await list(url, env, json);
      if (url.pathname === "/comments" && request.method === "POST") return await create(request, env, json);
      if (url.pathname === "/admin" && request.method === "GET") {
        return new Response(ADMIN_HTML, {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Security-Policy":
              "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
          },
        });
      }
      if (url.pathname.startsWith("/admin/")) return await admin(request, url, env, json);
      return json({ error: "Not found" }, 404);
    } catch (err) {
      console.error(err);
      return json({ error: "Something went wrong" }, 500);
    }
  },
};

async function list(url, env, json) {
  const post = url.searchParams.get("post") || "";
  if (!POST_PATH.test(post)) return json({ error: "Unknown post" }, 400);
  const { results } = await env.DB.prepare(
    "SELECT id, parent_id, name, body, created_at, is_author FROM comments " +
      "WHERE post = ? AND status = 'approved' ORDER BY created_at, id",
  ).bind(post).all();
  return json({ comments: results });
}

async function create(request, env, json) {
  // Stops other websites posting from a reader's browser. Scripts can forge
  // this header; the rate limit and moderation are what deal with those.
  if (request.headers.get("Origin") !== env.ALLOWED_ORIGIN) return json({ error: "Forbidden" }, 403);

  const input = await readJson(request);
  if (!input) return json({ error: "Bad request" }, 400);

  // Honeypot: people never see this field. Pretend it worked.
  if (input.website) return json({ status: "pending" }, 201);

  const post = String(input.post || "");
  const name = String(input.name || "").replace(/\s+/g, " ").trim();
  const body = String(input.body || "").trim();
  if (!POST_PATH.test(post)) return json({ error: "Unknown post" }, 400);
  if (!name || name.length > MAX_NAME) return json({ error: `Name must be 1 to ${MAX_NAME} characters` }, 400);
  if (!body || body.length > MAX_BODY) return json({ error: `Comment must be 1 to ${MAX_BODY} characters` }, 400);

  const parent = await findParent(env, input.parent, post);
  if (parent === false) return json({ error: "The comment you replied to is gone" }, 400);

  const ipHash = await hash(env.IP_SALT + (request.headers.get("CF-Connecting-IP") || ""));
  const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const recent = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM comments WHERE ip_hash = ? AND created_at > ?",
  ).bind(ipHash, since).first();
  if (recent.n >= PER_10_MIN) return json({ error: "Too many comments. Try again in a few minutes." }, 429);

  // Held for you: links, and anyone using your name.
  const held = env.HOLD_ALL === "1" || /https?:\/\/|www\./i.test(name + " " + body) || /hashin/i.test(name);
  const status = held ? "pending" : "approved";
  await insert(env, { post, parent, name, body, status, isAuthor: 0, ipHash });
  return json({ status }, 201);
}

async function admin(request, url, env, json) {
  const auth = request.headers.get("Authorization") || "";
  if (!env.ADMIN_TOKEN || (await hash(auth)) !== (await hash("Bearer " + env.ADMIN_TOKEN))) {
    return json({ error: "Wrong token" }, 401);
  }

  if (url.pathname === "/admin/list" && request.method === "GET") {
    const status = url.searchParams.get("status") || "pending";
    if (!STATUSES.includes(status)) return json({ error: "Unknown status" }, 400);
    const { results } = await env.DB.prepare(
      "SELECT id, post, parent_id, name, body, created_at, status, is_author FROM comments " +
        "WHERE status = ? ORDER BY created_at DESC LIMIT 100",
    ).bind(status).all();
    return json({ comments: results });
  }

  const input = request.method === "POST" ? await readJson(request) : null;
  if (!input) return json({ error: "Bad request" }, 400);

  if (url.pathname === "/admin/status") {
    if (!STATUSES.includes(input.status)) return json({ error: "Unknown status" }, 400);
    await env.DB.prepare("UPDATE comments SET status = ? WHERE id = ?").bind(input.status, Number(input.id)).run();
    return json({ ok: true });
  }

  if (url.pathname === "/admin/reply") {
    const target = await env.DB.prepare("SELECT id, post FROM comments WHERE id = ?").bind(Number(input.parent)).first();
    const body = String(input.body || "").trim();
    if (!target || !body || body.length > MAX_BODY) return json({ error: "Bad request" }, 400);
    await insert(env, {
      post: target.post, parent: target.id, name: "Hashin", body,
      status: "approved", isAuthor: 1, ipHash: null,
    });
    return json({ ok: true }, 201);
  }

  return json({ error: "Not found" }, 404);
}

// null: a top-level comment. false: the parent is not a visible comment here.
async function findParent(env, id, post) {
  if (id === undefined || id === null) return null;
  const row = await env.DB.prepare(
    "SELECT id FROM comments WHERE id = ? AND post = ? AND status = 'approved'",
  ).bind(Number(id), post).first();
  return row ? row.id : false;
}

function insert(env, c) {
  return env.DB.prepare(
    "INSERT INTO comments (post, parent_id, name, body, created_at, status, is_author, ip_hash) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  ).bind(c.post, c.parent, c.name, c.body, new Date().toISOString(), c.status, c.isAuthor, c.ipHash).run();
}

async function readJson(request) {
  const text = await request.text();
  if (text.length > 20000) return null;
  try {
    const data = JSON.parse(text);
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  }
}

async function hash(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
