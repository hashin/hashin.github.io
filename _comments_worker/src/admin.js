// The moderation page. Comment text is only ever set with textContent.
export const ADMIN_HTML = `<!DOCTYPE html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Comment moderation</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 17px/1.5 Georgia, serif; max-width: 40rem; margin: 2rem auto; padding: 0 1rem; }
  button, input, select, textarea { font: inherit; margin: 0 .4rem .4rem 0; }
  article { border-top: 1px solid #8884; padding: 1rem 0; }
  article p { white-space: pre-wrap; overflow-wrap: anywhere; }
  small { opacity: .7; }
  textarea { width: 100%; box-sizing: border-box; }
</style>
<h1>Comments</h1>
<form id="login">
  <input type="password" id="token" placeholder="Admin token" autocomplete="current-password">
  <select id="status">
    <option value="pending">Waiting for approval</option>
    <option value="approved">Published</option>
    <option value="spam">Spam</option>
    <option value="deleted">Deleted</option>
  </select>
  <button>Show</button>
</form>
<p id="message"></p>
<div id="list"></div>
<script>
  const $ = (id) => document.getElementById(id);
  const el = (tag, text) => { const n = document.createElement(tag); if (text) n.textContent = text; return n; };
  $("token").value = sessionStorage.getItem("token") || "";

  async function call(path, body) {
    const res = await fetch(path, {
      method: body ? "POST" : "GET",
      headers: { Authorization: "Bearer " + $("token").value },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    return data;
  }

  async function load() {
    try {
      const { comments } = await call("/admin/list?status=" + $("status").value);
      sessionStorage.setItem("token", $("token").value);
      $("message").textContent = comments.length ? "" : "Nothing here.";
      $("list").replaceChildren(...comments.map(card));
    } catch (e) { $("message").textContent = e.message; }
  }

  function card(c) {
    const box = el("article");
    box.append(el("strong", c.name), el("br"),
      el("small", c.created_at.slice(0, 10) + " on " + c.post), el("p", c.body));
    for (const [label, status] of [["Approve", "approved"], ["Spam", "spam"], ["Delete", "deleted"]]) {
      if (status === c.status) continue;
      const b = el("button", label);
      b.onclick = () => call("/admin/status", { id: c.id, status }).then(load);
      box.append(b);
    }
    if (c.status === "approved") {
      const reply = el("button", "Reply");
      reply.onclick = () => {
        const area = el("textarea"), send = el("button", "Post reply");
        send.onclick = () => call("/admin/reply", { parent: c.id, body: area.value }).then(load);
        reply.replaceWith(el("br"), area, send);
      };
      box.append(reply);
    }
    return box;
  }

  $("login").onsubmit = (e) => { e.preventDefault(); load(); };
  if ($("token").value) load();
</script>`;
