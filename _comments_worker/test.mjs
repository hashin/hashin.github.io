// Runs the Worker against an in-memory SQLite standing in for D1.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import worker from "./src/index.js";
import { ADMIN_HTML } from "./src/admin.js";

const db = new DatabaseSync(":memory:");
db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
const DB = {
  prepare(sql) {
    let args = [];
    const q = {
      bind: (...a) => ((args = a), q),
      all: async () => ({ results: db.prepare(sql).all(...args) }),
      first: async () => db.prepare(sql).get(...args) ?? null,
      run: async () => db.prepare(sql).run(...args),
    };
    return q;
  },
};
const env = { DB, ALLOWED_ORIGIN: "https://blog.hashin.me", ADMIN_TOKEN: "test-only", IP_SALT: "s", HOLD_ALL: "0" };
const post = "/2016/05/11/our-sensitivities-towards-attappadi/";

async function call(path, { body, origin = env.ALLOWED_ORIGIN, token, ip = "1.1.1.1" } = {}) {
  const headers = { Origin: origin, "CF-Connecting-IP": ip };
  if (token) headers.Authorization = "Bearer " + token;
  const res = await worker.fetch(
    new Request("https://w.test" + path, { method: body ? "POST" : "GET", headers, body: body && JSON.stringify(body) }),
    env,
  );
  return { status: res.status, data: await res.json() };
}
const shown = async () => (await call("/comments?post=" + encodeURIComponent(post))).data.comments;
const add = (extra, opts) => call("/comments", { body: { post, name: "A", body: "hi", ...extra }, ...opts });

// Import a small Disqus export twice: spam left out, reply kept, no duplicates.
const item = (id, msg, extra = "") =>
  `<post dsq:id="${id}"><message><![CDATA[${msg}]]></message><createdAt>2016-05-1${id}T00:00:00Z</createdAt>` +
  `<author><name>O'Neil</name><email>x@example.com</email></author><thread dsq:id="9"/>${extra}</post>`;
const xml =
  `<disqus xmlns="http://disqus.com" xmlns:dsq="http://disqus.com/disqus-internals">` +
  `<thread dsq:id="9"><link>http://blog.hashin.me${post}?fbclid=1</link></thread>` +
  item(1, "<p>First</p><p>it's <a href='https://e.org/long'>https://e.o...</a></p>") +
  item(2, "spam", `<isSpam>true</isSpam><parent dsq:id="1"/>`) +
  item(3, "<p>Reply to spam</p>", `<parent dsq:id="2"/>`) +
  `</disqus>`;
const sql = execFileSync("python3", ["-c",
  "import sys,xml.etree.ElementTree as E,import_disqus as d;sys.stdout.write(d.convert(E.fromstring(sys.stdin.read())))"],
  { input: xml, cwd: new URL(".", import.meta.url), encoding: "utf8", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } });
db.exec(sql);
db.exec(sql);
let list = await shown();
assert.equal(list.length, 2);
assert.equal(list[0].body, "First\n\nit's https://e.org/long");
assert.equal(list[0].name, "O'Neil");
assert.equal(list[1].parent_id, list[0].id);

assert.equal((await add({})).data.status, "approved");
assert.equal((await add({ body: "see http://x.com" })).data.status, "pending");
assert.equal((await add({ name: "Hashin" })).data.status, "pending");
assert.equal((await add({ website: "bot" })).status, 201);
assert.equal((await add({}, { origin: "https://evil.example" })).status, 403);
assert.equal((await add({ post: "/about/" })).status, 400);
assert.equal((await add({ body: "x".repeat(4001) })).status, 400);
assert.equal((await add({ parent: 999 })).status, 400);
await add({});
await add({});
assert.equal((await add({})).status, 429);
assert.equal((await add({}, { ip: "2.2.2.2" })).status, 201);

assert.equal((await call("/admin/list")).status, 401);
assert.equal((await call("/admin/list", { token: "wrong" })).status, 401);
const pending = (await call("/admin/list", { token: "test-only" })).data.comments;
assert.equal(pending.length, 2);
const before = (await shown()).length;
await call("/admin/status", { token: "test-only", body: { id: pending[0].id, status: "approved" } });
await call("/admin/reply", { token: "test-only", body: { parent: list[0].id, body: "Thanks" } });
list = await shown();
assert.equal(list.length, before + 2);
assert.ok(list.some((c) => c.is_author === 1));
assert.ok(!JSON.stringify(list).includes("ip_hash"));
new Function(ADMIN_HTML.split("<script>")[1].split("</script>")[0]); // the page script parses
console.log("All tests passed");
