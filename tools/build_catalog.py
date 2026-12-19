#!/usr/bin/env python3
"""掃描 books/ 資料夾，更新 books.json。

用法：
    python3 tools/build_catalog.py

- 新檔案會自動加入書目；EPUB 會讀取書名、作者、簡介、語言，並擷取封面到 covers/。
- 已在 books.json 裡的書，你手動填寫的欄位（分類、標籤、簡介…）會保留。
- books/ 裡已刪除的檔案，會從書目移除。
只使用 Python 標準函式庫，不需安裝任何套件。
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import posixpath
import re
import sys
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parent.parent
BOOKS_DIR = ROOT / "books"
COVERS_DIR = ROOT / "covers"
CATALOG = ROOT / "books.json"
FORMATS = {".epub": "epub", ".pdf": "pdf", ".md": "md", ".markdown": "md", ".txt": "txt"}

NS = {
    "c": "urn:oasis:names:tc:opendocument:xmlns:container",
    "opf": "http://www.idpf.org/2007/opf",
    "dc": "http://purl.org/dc/elements/1.1/",
}


def make_id(rel_path: str) -> str:
    stem = Path(rel_path).stem
    slug = re.sub(r"[^0-9A-Za-z]+", "-", stem).strip("-").lower()
    digest = hashlib.sha1(rel_path.encode("utf-8")).hexdigest()[:6]
    return f"{slug}-{digest}" if slug else digest


def strip_html(s: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", s)).strip()


def epub_metadata(path: Path, book_id: str) -> dict:
    meta: dict = {}
    try:
        with zipfile.ZipFile(path) as z:
            container = ET.fromstring(z.read("META-INF/container.xml"))
            opf_path = container.find(".//c:rootfile", NS).get("full-path")
            opf = ET.fromstring(z.read(opf_path))
            md = opf.find("opf:metadata", NS)

            def dc(tag):
                el = md.find(f"dc:{tag}", NS)
                return el.text.strip() if el is not None and el.text else None

            meta = {k: v for k, v in {
                "title": dc("title"),
                "author": dc("creator"),
                "description": strip_html(dc("description") or "") or None,
                "language": dc("language"),
                "year": (dc("date") or "")[:4] or None,
            }.items() if v}

            # 封面：EPUB3 properties="cover-image" 或 EPUB2 <meta name="cover">
            manifest = opf.find("opf:manifest", NS)
            items = {i.get("id"): i for i in manifest.findall("opf:item", NS)}
            cover_item = next((i for i in items.values()
                               if "cover-image" in (i.get("properties") or "").split()), None)
            if cover_item is None:
                m = md.find("opf:meta[@name='cover']", NS)
                if m is not None:
                    cover_item = items.get(m.get("content"))
            if cover_item is not None and (cover_item.get("media-type") or "").startswith("image/"):
                href = posixpath.normpath(posixpath.join(posixpath.dirname(opf_path), cover_item.get("href")))
                ext = Path(href).suffix or ".jpg"
                COVERS_DIR.mkdir(exist_ok=True)
                out = COVERS_DIR / f"{book_id}{ext}"
                out.write_bytes(z.read(href))
                meta["cover"] = f"covers/{out.name}"
    except Exception as e:  # 損壞或非標準 EPUB 仍可加入書目
        print(f"  ! 無法讀取 EPUB 資訊 {path.name}: {e}", file=sys.stderr)
    return meta


def text_title(path: Path) -> str | None:
    try:
        for line in path.read_text(encoding="utf-8", errors="ignore").splitlines()[:20]:
            m = re.match(r"^#\s+(.+)$", line)
            if m:
                return m.group(1).strip()
    except OSError:
        pass
    return None


def main() -> None:
    catalog = {"books": []}
    if CATALOG.exists():
        catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    existing = {b["file"]: b for b in catalog.get("books", [])}

    files = sorted(p for p in BOOKS_DIR.rglob("*") if p.is_file() and p.suffix.lower() in FORMATS)
    result, added = [], []
    for p in files:
        rel = p.relative_to(ROOT).as_posix()
        if rel in existing:
            book = existing[rel]
            if book.get("cover") and not (ROOT / book["cover"]).exists():
                book.pop("cover")
            if not book.get("cover") and p.suffix.lower() == ".epub":
                cover = epub_metadata(p, book["id"]).get("cover")
                if cover:
                    book["cover"] = cover
            result.append(book)
            continue
        fmt = FORMATS[p.suffix.lower()]
        book = {
            "id": make_id(rel),
            "title": p.stem,
            "author": "",
            "file": rel,
            "format": fmt,
            "category": "",
            "tags": [],
            "description": "",
            "added": dt.date.today().isoformat(),
        }
        if fmt == "epub":
            book.update(epub_metadata(p, book["id"]))
        elif fmt == "md":
            book["title"] = text_title(p) or book["title"]
        result.append(book)
        added.append(book["title"])

    removed = [b["title"] for f, b in existing.items() if not (ROOT / f).exists()]
    catalog["books"] = result
    CATALOG.write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(f"書目共 {len(result)} 本")
    for t in added:
        print(f"  + 新增：{t}")
    for t in removed:
        print(f"  - 移除：{t}")


if __name__ == "__main__":
    main()
