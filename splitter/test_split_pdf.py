import io
import json

import pikepdf
import pytest
from PIL import Image, ImageDraw

import split_pdf as s


def scan_pdf(pages=5):
    """A fake scanned book: every page is a picture."""
    images = []
    for n in range(pages):
        image = Image.new("RGB", (600, 800), "white")
        ImageDraw.Draw(image).text((50, 50), f"page {n + 1}", fill="black")
        images.append(image)
    out = io.BytesIO()
    images[0].save(out, "PDF", save_all=True, append_images=images[1:])
    return out.getvalue()


def put(tmp_path, data, name="My Book.pdf"):
    path = tmp_path / name
    path.write_bytes(data)
    return path


def done(book):
    return [p for p in book["pages"] if p["status"] == "done"]


def test_splits_with_stable_names(tmp_path):
    source = put(tmp_path, scan_pdf(5))
    first = s.split(source, tmp_path / "lib")
    second = s.split(source, tmp_path / "lib")
    assert len(done(first)) == 5
    assert [p["id"] for p in first["pages"]] == [p["id"] for p in second["pages"]]
    assert first["pages"][0]["file"] == f"pages/my-book_p0001_{first['id']}.pdf"
    saved = json.loads((tmp_path / "lib" / first["id"] / "book.json").read_text())
    assert saved["page_count"] == 5


def test_resume_redoes_only_missing_or_broken_pages(tmp_path):
    source = put(tmp_path, scan_pdf(4))
    book = s.split(source, tmp_path / "lib")
    folder = tmp_path / "lib" / book["id"]
    files = [folder / p["file"] for p in book["pages"]]
    files[1].unlink()
    files[2].write_bytes(b"half a file")
    kept = files[0].stat().st_mtime_ns
    again = s.split(source, tmp_path / "lib")
    assert len(done(again)) == 4
    assert [p.get("method") for p in again["pages"]] == [None, "copy", "copy", None]
    assert files[0].stat().st_mtime_ns == kept


def test_falls_back_to_image_when_copy_fails(tmp_path, monkeypatch):
    def broken(doc, index):
        raise RuntimeError("cannot copy")
    monkeypatch.setattr(s, "copy_page", broken)
    book = s.split(put(tmp_path, scan_pdf(2)), tmp_path / "lib")
    assert [p["method"] for p in book["pages"]] == ["image", "image"]


def test_one_bad_page_does_not_stop_the_book(tmp_path, monkeypatch):
    real_copy, real_render = s.copy_page, s.render_page

    def fail_page_2(real):
        def run(doc, index):
            if index == 1:
                raise RuntimeError("bad page")
            return real(doc, index)
        return run

    monkeypatch.setattr(s, "copy_page", fail_page_2(real_copy))
    monkeypatch.setattr(s, "render_page", fail_page_2(real_render))
    source = put(tmp_path, scan_pdf(3))
    assert s.main([str(source), "--out", str(tmp_path / "lib")]) == 1
    book = json.loads(next((tmp_path / "lib").glob("*/book.json")).read_text())
    assert [p["status"] for p in book["pages"]] == ["done", "failed", "done"]


def test_repairs_damaged_end_of_file(tmp_path):
    data = scan_pdf(3)
    damaged = data[: data.rfind(b"xref")]  # the page index is cut off
    book = s.split(put(tmp_path, damaged), tmp_path / "lib")
    assert len(done(book)) == 3


@pytest.mark.parametrize("data", [b"", b"hello", b"%PDF-1.7\nrubbish"])
def test_unusable_files_give_a_clear_message(tmp_path, data):
    assert s.main([str(put(tmp_path, data)), "--out", str(tmp_path / "lib")]) == 2


def test_password_locked_file(tmp_path):
    out = io.BytesIO()
    with pikepdf.open(io.BytesIO(scan_pdf(1))) as pdf:
        pdf.save(out, encryption=pikepdf.Encryption(user="u", owner="o"))
    with pytest.raises(s.BookError, match="password"):
        s.split(put(tmp_path, out.getvalue()), tmp_path / "lib")


def test_huge_page_is_limited(tmp_path, monkeypatch):
    pdf = pikepdf.new()
    pdf.add_blank_page(page_size=(14400, 14400))
    out = io.BytesIO()
    pdf.save(out)
    monkeypatch.setattr(s, "MAX_PIXELS", 1_000_000)
    doc, _, _ = s.open_book(out.getvalue())
    assert s.is_good_page(s.render_page(doc, 0))
