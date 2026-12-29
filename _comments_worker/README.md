# Blog comments

A Cloudflare Worker and one D1 table that replace Disqus. Readers post with a
name; there are no accounts or cookies. `hashin.me` DNS stays on Spaceship: the
Worker runs on a `workers.dev` address.

Comments with links, or a name containing "hashin", wait for approval. Each
address can post 5 comments in 10 minutes. There are no email notifications.

## Deploy

Run from this folder.

1. `npx wrangler login`
2. `npx wrangler d1 create blog-comments`, then put the `database_id` in `wrangler.toml`
3. `npx wrangler d1 execute blog-comments --remote --file schema.sql`
4. `npx wrangler deploy`
5. `npx wrangler secret put ADMIN_TOKEN` (a long random password; keep it)
6. `npx wrangler secret put IP_SALT` (any other random string)

## Import from Disqus

Export from Disqus admin (Moderation → Export), then:

    python3 import_disqus.py ~/Downloads/export.xml.gz > import.sql
    npx wrangler d1 execute blog-comments --remote --file import.sql

Do not commit the export or `import.sql`.

## Switch the blog over

Set `comments_api` in `../_config.yml` to the Worker address and push.
To go back to Disqus, empty it again.

## Moderate

Open `<worker address>/admin` and enter the admin token.

## Test

    node test.mjs
