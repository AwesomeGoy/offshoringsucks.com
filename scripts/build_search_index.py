#!/usr/bin/env python3
"""Build the client-side search index for search.html.

Reads only public files already in this repository and writes search/index.json.
Directory records come from the site's public JSON data. Page records are the
visible sections of each public HTML page, split at h1/h2 headings.

Excluded: 404.html, google*.html, search.html, and anything under a dot folder,
research/, or a name containing NOT-FOR-SITE.

Usage:
  python3 scripts/build_search_index.py          # write search/index.json
  python3 scripts/build_search_index.py --check  # exit 1 if search/index.json is out of date
"""
import html
import json
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "search" / "index.json"

# SITE is set per repository: "keepitlocal", "offshoring", or "waterhaulers".
SITE = "offshoring"

SKIP_NAMES = {"404.html", "search.html"}
SKIP_DIRS = {"research", "scripts", "search", "node_modules"}


def clean(s):
    if s is None:
        return ""
    s = re.sub(r"<[^>]+>", " ", str(s))
    s = html.unescape(s)
    return " ".join(s.split())


def clip(s, n=260):
    s = clean(s)
    if len(s) <= n:
        return s
    cut = s[:n].rsplit(" ", 1)[0]
    return cut.rstrip(",;:.") + "…"


def approved(x):
    return x.get("review_status") == "approved" and bool(x.get("source_url"))


def public_html_pages():
    pages = []
    for p in sorted(ROOT.rglob("*.html")):
        rel = p.relative_to(ROOT)
        if any(part.startswith(".") or part in SKIP_DIRS for part in rel.parts[:-1]):
            continue
        name = rel.name
        if name in SKIP_NAMES or name.startswith("google") or "NOT-FOR-SITE" in name:
            continue
        pages.append(rel)
    return pages


class SectionParser(HTMLParser):
    """Split the <main> of a page into sections at h1/h2 boundaries."""

    SKIP = {"script", "style", "noscript", "svg", "template", "dialog"}
    BLOCK = {"p", "li", "h1", "h2", "h3", "h4", "div", "section", "article", "tr", "br", "dt", "dd", "label", "option", "summary", "figcaption", "blockquote"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.in_main = False
        self.skip_region = 0
        self.main_depth = 0
        self.skip_depth = 0
        self.hidden_depth = 0
        self.sections = []
        self.cur = None
        self.heading_tag = None
        self.heading_buf = []
        self.heading_id = None
        self.page_title = ""
        self.in_title = False
        self.meta_desc = ""
        self.open_ids = []  # stack of ids on open elements inside main
        self.section_anchor = ""

    def _start_section(self, title, anchor):
        self.cur = {"title": title, "anchor": anchor or "", "parts": []}
        self.sections.append(self.cur)

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "title":
            self.in_title = True
        if tag == "meta" and (a.get("name") or "").lower() == "description":
            self.meta_desc = a.get("content") or ""
        if tag == "body":
            self.in_main = True
            self.main_depth = 1
            return
        if not self.in_main:
            return
        if self.skip_region:
            if tag not in ("br", "img", "input", "meta", "link", "hr", "source", "wbr"):
                self.skip_region += 1
            return
        if tag in ("header", "footer", "nav"):
            self.skip_region = 1
            return
        if tag not in ("br", "img", "input", "meta", "link", "hr", "source", "wbr"):
            self.main_depth += 1
        classes = (a.get("class") or "").split()
        hidden = "hidden" in a or (a.get("aria-hidden") or "").lower() == "true" or "skip-link" in classes or "skip" in classes
        if self.skip_depth or tag in self.SKIP:
            if tag not in ("br", "img", "input", "meta", "link", "hr", "source", "wbr"):
                self.skip_depth += 1
            return
        if self.hidden_depth or hidden:
            if tag not in ("br", "img", "input", "meta", "link", "hr", "source", "wbr"):
                self.hidden_depth += 1
            return
        if tag in ("h1", "h2"):
            self.heading_tag = tag
            self.heading_buf = []
            self.heading_id = a.get("id") or self._nearest_id()
            if self.heading_id == "main":
                self.heading_id = ""
        if tag in self.BLOCK and self.heading_tag:
            self.heading_buf.append(" ")
        elif tag in self.BLOCK and self.cur is not None:
            self.cur["parts"].append(" ")
        if tag == "section" and a.get("id") and self.cur is not None and not self.cur.get("anchor"):
            self.cur["anchor"] = a["id"]
        self.open_ids.append(a.get("id") or "")

    def _nearest_id(self):
        for i in reversed(self.open_ids):
            if i and i != "main":
                return i
        return ""

    def handle_endtag(self, tag):
        if tag == "title":
            self.in_title = False
        if not self.in_main:
            return
        if tag == "body":
            self.in_main = False
            return
        if self.skip_region:
            if tag not in ("br", "img", "input", "meta", "link", "hr", "source", "wbr"):
                self.skip_region -= 1
            return
        void = tag in ("br", "img", "input", "meta", "link", "hr", "source", "wbr")
        if self.skip_depth:
            if not void:
                self.skip_depth -= 1
                self.main_depth -= 1
            return
        if self.hidden_depth:
            if not void:
                self.hidden_depth -= 1
                self.main_depth -= 1
            if self.open_ids:
                self.open_ids.pop()
            return
        if tag == self.heading_tag:
            title = clean("".join(self.heading_buf))
            self._start_section(title, self.heading_id)
            self.heading_tag = None
        if tag in self.BLOCK and self.cur is not None:
            self.cur["parts"].append(" ")
        if not void:
            self.main_depth -= 1
            if self.open_ids:
                self.open_ids.pop()

    def handle_startendtag(self, tag, attrs):
        if tag == "br" and self.in_main and not self.skip_depth:
            if self.heading_tag:
                self.heading_buf.append(" ")
            elif self.cur is not None:
                self.cur["parts"].append(" ")

    def handle_data(self, data):
        if self.in_title:
            self.page_title += data
        if not self.in_main or self.skip_depth or self.hidden_depth or self.skip_region:
            return
        if self.heading_tag:
            self.heading_buf.append(data)
            return
        if self.cur is None:
            self._start_section("", "")
        self.cur["parts"].append(data)


def page_label(rel):
    return str(rel).replace("\\", "/")


def page_records(category, label):
    out = []
    sources = []
    for rel in public_html_pages():
        parser = SectionParser()
        parser.feed((ROOT / rel).read_text(encoding="utf-8"))
        sources.append(page_label(rel))
        href_base = page_label(rel)
        page_name = clean(parser.page_title).split("|")[0].split(":")[0].strip() or href_base
        seen = set()
        for sec in parser.sections:
            title = sec["title"] or page_name
            body = clean(" ".join(sec["parts"]))
            if not body and not sec["title"]:
                continue
            if not body and not sec["anchor"] and title in (page_name, clean(parser.page_title)):
                continue
            if not body:
                body = clean(parser.meta_desc)
            anchor = sec["anchor"]
            url = href_base + ("#" + anchor if anchor else "")
            key = (title, url)
            if key in seen:
                continue
            seen.add(key)
            out.append({
                "d": category,
                "dl": label,
                "t": title,
                "m": page_name if title != page_name else href_base,
                "sn": clip(body),
                "k": clean(title + " " + body + " " + page_name + " " + (parser.meta_desc or "")),
                "u": url,
                "ul": "Open this section" if anchor else "Open this page",
            })
    return out, sources


def directory_sites():
    companies = json.loads((ROOT / "data" / "companies.json").read_text(encoding="utf-8"))
    alts = json.loads((ROOT / "data" / "alternatives.json").read_text(encoding="utf-8"))
    kinds = companies.get("kind_values") or {}
    cats = {c["id"]: c["label"] for c in alts.get("categories") or []}
    tracker = []
    for co in companies.get("companies") or []:
        claims = [c for c in (co.get("claims") or []) if approved(c)]
        if not claims:
            continue
        kind_labels = []
        for c in claims:
            lab = kinds.get(c.get("kind"), c.get("kind") or "")
            if lab and lab not in kind_labels:
                kind_labels.append(lab)
        entities = [e.get("name") for e in (co.get("legal_entities") or []) if e.get("name")]
        statements = [clean(c.get("statement")) for c in claims]
        geos = [clean(c.get("geography")) for c in claims if c.get("geography")]
        sources = [clean(c.get("source_type")) for c in claims if c.get("source_type")]
        records = []
        wr = co.get("workplace_records")
        if isinstance(wr, list):
            for r in wr:
                if isinstance(r, dict) and approved(r):
                    records.append(clean(" ".join(str(r.get(k) or "") for k in ("agency_or_source", "record_type", "entity_named_on_record", "summary"))))
        elif isinstance(wr, dict):
            pass
        resp = co.get("company_response") or {}
        resp_text = clean(resp.get("text")) if isinstance(resp, dict) and resp.get("source_url") else ""
        summary_ids = co.get("summary_claim_ids") or []
        summary = [clean(c.get("statement")) for cid in summary_ids for c in claims if c.get("id") == cid]
        snippet = " ".join(summary or statements[:2])
        meta_bits = [co.get("industry") or "", co.get("ticker") or ""]
        tracker.append({
            "d": "tracker",
            "dl": "The Tracker",
            "t": clean(co.get("display_name")),
            "m": " · ".join(b for b in meta_bits if b),
            "sn": clip(snippet),
            "k": clean(" ".join([
                co.get("display_name") or "", co.get("ticker") or "", co.get("industry") or "",
                " ".join(entities), " ".join(kind_labels), " ".join(statements), " ".join(geos),
                " ".join(sources), " ".join(records), resp_text,
            ])),
            "u": "index.html#co-" + co["id"],
            "ul": "Open in The Tracker",
            "facts": kind_labels,
        })
    support = []
    for a in alts.get("alternatives") or []:
        if not approved(a):
            continue
        cat = cats.get(a.get("category"), a.get("category") or "")
        support.append({
            "d": "support",
            "dl": "U.S.-Based Support",
            "t": clean(a.get("name")),
            "m": " · ".join(b for b in [cat, clean(a.get("product_service"))] if b),
            "sn": clip(a.get("support_claim")),
            "k": clean(" ".join([
                a.get("name") or "", cat, a.get("product_service") or "", a.get("support_claim") or "",
                a.get("support_channel") or "", a.get("support_location") or "", a.get("availability_note") or "",
            ])),
            "u": "index.html#switch",
            "ul": "See U.S.-based support listings",
        })
    pages, sources = page_records("pages", "Pages")
    records = tracker + support + pages
    counts = {"tracker": len(tracker), "support": len(support), "pages": len(pages), "all": len(records)}
    categories = [
        {"id": "tracker", "label": "The Tracker"},
        {"id": "support", "label": "U.S.-Based Support"},
        {"id": "pages", "label": "Pages"},
    ]
    generated = {
        "tracker": "data/companies.json (approved claims only)",
        "support": "data/alternatives.json (approved listings only)",
        "pages": sources,
    }
    return records, counts, categories, generated


def hauler_record(h, example=False):
    counties = [clean(x) for x in (h.get("counties_served") or [])]
    cities = [clean(x) for x in (h.get("cities_served") or [])]
    zips = [clean(x) for x in (h.get("zips_served") or [])]
    types = [clean(x) for x in (h.get("water_types") or [])]
    where = ", ".join(cities)
    if counties:
        where = (where + " (" + ", ".join(c + " County" for c in counties) + ")") if where else ", ".join(c + " County" for c in counties)
    bits = []
    if where:
        bits.append("Service area: " + where)
    if types:
        bits.append("Water types: " + ", ".join(types))
    if h.get("notes"):
        bits.append(clean(h.get("notes")))
    name = clean(h.get("name"))
    return {
        "d": "haulers",
        "dl": "Example listing" if example else "Hauler listing",
        "t": name,
        "m": where,
        "sn": clip(". ".join(bits)),
        "k": clean(" ".join([
            name, " ".join(counties), " ".join(c + " County" for c in counties), " ".join(cities),
            " ".join(zips), " ".join(types), h.get("phone") or "", h.get("notes") or "",
            "example sample" if example else "phone confirmed",
        ])),
        "u": "index.html#" + h["id"],
        "ul": "See this listing",
        "example": example,
    }


def waterhaulers():
    data = json.loads((ROOT / "data" / "haulers.json").read_text(encoding="utf-8"))
    haulers = [hauler_record(h, False) for h in (data.get("haulers") or []) if h.get("id") and h.get("name")]
    example = data.get("example_listing")
    examples = []
    if isinstance(example, dict) and example.get("id") and example.get("name"):
        examples = [hauler_record(example, True)]
    pages, sources = page_records("pages", "Pages")
    records = haulers + examples + pages
    counts = {
        "haulers": len(haulers) + len(examples),
        "haulers_listed": len(haulers),
        "haulers_example": len(examples),
        "pages": len(pages),
        "all": len(records),
    }
    categories = [
        {"id": "haulers", "label": "Hauler listings"},
        {"id": "pages", "label": "Pages"},
    ]
    generated = {
        "haulers": "data/haulers.json (listed haulers and the public example listing)",
        "pages": sources,
    }
    return records, counts, categories, generated


def build():
    if SITE in ("keepitlocal", "offshoring"):
        records, counts, categories, generated = directory_sites()
    elif SITE == "waterhaulers":
        records, counts, categories, generated = waterhaulers()
    else:
        raise SystemExit("Unknown SITE: " + SITE)
    index = {
        "site": SITE,
        "generated_from": generated,
        "categories": categories,
        "counts": counts,
        "records": records,
    }
    return json.dumps(index, ensure_ascii=False, separators=(",", ":")) + "\n"


def main():
    text = build()
    if "--check" in sys.argv:
        if not OUT.exists() or OUT.read_text(encoding="utf-8") != text:
            print("search/index.json is out of date")
            return 1
        print("search/index.json is up to date")
        return 0
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(text, encoding="utf-8")
    data = json.loads(text)
    print("wrote", OUT.relative_to(ROOT), json.dumps(data["counts"]), OUT.stat().st_size, "bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
