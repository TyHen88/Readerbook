#!/usr/bin/env python3
"""Split a PDF book into one PDF per page, with stable IDs.

    python split_pdf.py book.pdf --name english-grammar --out library

One bad page never stops the run. Running the same command again only does
the pages that are missing or damaged.

Each page is tried two ways: copy the page as it is, then (if that fails)
draw it as an image and save the image as a PDF.

Exit codes: 0 all pages done, 1 some pages failed, 2 the file cannot be used.
"""
import argparse
import hashlib
import io
import json
import os
import re
import sys
import tempfile
from pathlib import Path

import pikepdf
import pypdfium2 as pdfium

RENDER_DPI = 200
MAX_PIXELS = 25_000_000  # keeps a huge page from using all the memory


class BookError(Exception):
    """The whole file cannot be used; the message is safe to show the user."""


def book_id(data: bytes) -> str:
    return "BK-" + hashlib.sha256(data).hexdigest()[:8]


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:40] or "book"


def write_atomic(path: Path, data: bytes) -> None:
    """A stopped run leaves either the old file or the new one, never half."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def open_book(data: bytes):
    """Return (document, readable bytes, repaired?)."""
    if b"%PDF-" not in data[:1024]:
        raise BookError("This is not a PDF file.")
    try:
        doc = pdfium.PdfDocument(data)
        if len(doc) > 0:
            return doc, data, False
    except pdfium.PdfiumError as error:
        if "password" in str(error).lower():
            raise BookError("This PDF is locked with a password.") from error
    # Damaged file: let qpdf rebuild its index, then try again.
    try:
        with pikepdf.open(io.BytesIO(data)) as broken:
            fixed = io.BytesIO()
            broken.save(fixed)
        doc = pdfium.PdfDocument(fixed.getvalue())
        if len(doc) > 0:
            return doc, fixed.getvalue(), True
    except pikepdf.PasswordError as error:
        raise BookError("This PDF is locked with a password.") from error
    except (pikepdf.PdfError, pdfium.PdfiumError) as error:
        raise BookError("This PDF is too damaged to open.") from error
    raise BookError("This PDF has no pages.")


def copy_page(doc, index: int) -> bytes:
    single = pdfium.PdfDocument.new()
    try:
        single.import_pages(doc, [index])
        out = io.BytesIO()
        single.save(out)
        return out.getvalue()
    finally:
        single.close()


def render_page(doc, index: int) -> bytes:
    page = doc[index]
    width, height = page.get_size()  # in points, 72 per inch
    scale = RENDER_DPI / 72
    scale = min(scale, (MAX_PIXELS / max(width * height, 1)) ** 0.5)
    image = page.render(scale=scale).to_pil().convert("RGB")
    out = io.BytesIO()
    image.save(out, "PDF", resolution=scale * 72)
    return out.getvalue()


def is_good_page(data: bytes) -> bool:
    try:
        doc = pdfium.PdfDocument(data)
        try:
            if len(doc) != 1:
                return False
            doc[0].get_size()
            return True
        finally:
            doc.close()
    except Exception:
        return False


def split(source: Path, out_root: Path, name: str | None = None) -> dict:
    data = source.read_bytes()
    doc, readable, repaired = open_book(data)
    bid = book_id(data)
    short = slug(name or source.stem)
    folder = out_root / bid
    write_atomic(folder / "original.pdf", data)

    book = {"id": bid, "name": short, "page_count": len(doc),
            "repaired": repaired, "pages": []}

    for index in range(len(doc)):
        number = index + 1
        page_id = f"{bid}-p{number:04d}"
        target = folder / "pages" / f"{short}_p{number:04d}_{bid}.pdf"
        record = {"id": page_id, "number": number,
                  "file": str(target.relative_to(folder))}

        if target.exists() and is_good_page(target.read_bytes()):
            record["status"] = "done"
        else:
            errors = []
            for method, make in (("copy", copy_page), ("image", render_page)):
                try:
                    result = make(doc, index)
                    if not is_good_page(result):
                        raise ValueError("output did not open")
                    write_atomic(target, result)
                    record.update(status="done", method=method)
                    break
                except Exception as error:  # one page must not stop the book
                    errors.append(f"{method}: {error}")
            else:
                record.update(status="failed", error="; ".join(errors))

        book["pages"].append(record)
        # Saved after every page, so progress can be shown while it runs.
        write_atomic(folder / "book.json",
                     json.dumps(book, indent=2).encode())

    doc.close()
    return book


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("pdf", type=Path)
    parser.add_argument("--name", help="short book name used in file names")
    parser.add_argument("--out", type=Path, default=Path("library"))
    args = parser.parse_args(argv)
    try:
        book = split(args.pdf, args.out, args.name)
    except (BookError, OSError) as error:
        print(f"Cannot split: {error}", file=sys.stderr)
        return 2
    failed = [p["number"] for p in book["pages"] if p["status"] != "done"]
    print(f"{book['id']}: {book['page_count'] - len(failed)}"
          f"/{book['page_count']} pages done")
    if failed:
        print(f"Failed pages: {failed}", file=sys.stderr)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
