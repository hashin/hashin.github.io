#!/usr/bin/env python3
"""Turn a Disqus export (.xml or .xml.gz) into SQL for the comments table.

    python3 import_disqus.py export.xml.gz > import.sql

Keeps names, text, dates and replies. Leaves out emails and IP addresses,
and anything Disqus marked as spam or deleted. Safe to run more than once.
"""
import gzip
import html
import re
import sys
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from urllib.parse import quote, urlsplit

NS = "{http://disqus.com}"
ID = "{http://disqus.com/disqus-internals}id"
POST_PATH = re.compile(r"^/\d{4}/\d{2}/\d{2}/[^?#\s]{1,300}/$")


class Text(HTMLParser):
    """Disqus stores HTML; keep the text, line breaks and full link addresses."""

    def __init__(self):
        super().__init__()
        self.out, self.href, self.start = [], None, 0

    def handle_starttag(self, tag, attrs):
        if tag == "br":
            self.out.append("\n")
        elif tag == "a":
            self.href, self.start = dict(attrs).get("href"), len(self.out)

    def handle_endtag(self, tag):
        if tag in ("p", "blockquote", "li", "pre"):
            self.out.append("\n\n")
        elif tag == "a" and self.href:
            # Disqus shortens the visible text of long links.
            self.out[self.start:] = [self.href]
            self.href = None

    def handle_data(self, data):
        self.out.append(data)


def to_text(markup):
    parser = Text()
    parser.feed(markup or "")
    parser.close()
    return re.sub(r"\n{3,}", "\n\n", "".join(parser.out)).strip()


def post_path(link):
    """The same form the browser reports: percent-encoded, no query."""
    path = quote(urlsplit(link or "").path, safe="/%:@!$&'()*+,;=-._~")
    if not path.endswith("/"):
        path += "/"
    return path if POST_PATH.match(path) else None


def sql(value):
    if value is None:
        return "NULL"
    return "'" + str(value).replace("\x00", "").replace("'", "''") + "'"


def convert(root):
    threads = {t.get(ID): post_path(t.findtext(NS + "link")) for t in root.findall(NS + "thread")}
    comments, parents, hidden = {}, {}, set()
    for p in root.findall(NS + "post"):
        cid = p.get(ID)
        parent = p.find(NS + "parent")
        parents[cid] = parent.get(ID) if parent is not None else None
        thread = p.find(NS + "thread")
        post = threads.get(thread.get(ID)) if thread is not None else None
        body = to_text(p.findtext(NS + "message"))
        removed = "true" in (p.findtext(NS + "isDeleted"), p.findtext(NS + "isSpam"))
        if removed or not post or not body:
            hidden.add(cid)
            continue
        name = (p.findtext(f"{NS}author/{NS}name") or "").strip() or "Anonymous"
        comments[cid] = (post, html.unescape(name), body, p.findtext(NS + "createdAt"))

    lines = []
    for cid, (post, name, body, created) in sorted(comments.items(), key=lambda c: c[1][3]):
        lines.append(
            "INSERT OR IGNORE INTO comments (post, name, body, created_at, disqus_id) VALUES "
            f"({sql(post)}, {sql(name)}, {sql(body)}, {sql(created)}, {sql(cid)});"
        )
    # Link replies once every row exists. A reply to a removed comment moves up
    # to the nearest one that was kept.
    for cid in comments:
        parent = parents.get(cid)
        while parent in hidden:
            parent = parents.get(parent)
        if parent in comments:
            lines.append(
                "UPDATE comments SET parent_id = (SELECT id FROM comments WHERE disqus_id = "
                f"{sql(parent)}) WHERE disqus_id = {sql(cid)};"
            )
    posts = {c[0] for c in comments.values()}
    print(f"{len(comments)} comments on {len(posts)} posts; {len(hidden)} left out", file=sys.stderr)
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    opener = gzip.open if sys.argv[1].endswith(".gz") else open
    with opener(sys.argv[1], "rb") as f:
        sys.stdout.write(convert(ET.parse(f).getroot()))
