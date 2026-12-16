import io

from fastapi.testclient import TestClient
from PIL import Image

from api import main
from api.ids import book_id, new_secret_key, page_id, word_id
from api.storage import LocalStore


def pdf(pages=3):
    imgs = [Image.new("RGB", (200, 300), "white") for _ in range(pages)]
    out = io.BytesIO()
    imgs[0].save(out, "PDF", save_all=True, append_images=imgs[1:])
    return out.getvalue()


def test_ids_stable():
    assert book_id(b"x") == book_id(b"x")
    assert page_id("BK-1", 12) == "BK-1-p0012"
    assert word_id("en", "Cat") == word_id("en", "cat")
    assert new_secret_key() != new_secret_key()


def test_store_blocks_escape(tmp_path):
    store = LocalStore(tmp_path)
    store.put("a/b.txt", b"hi")
    assert store.get("a/b.txt") == b"hi"
    try:
        store.get("../x")
        assert False
    except ValueError:
        pass


def test_upload_and_progress(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "store", LocalStore(tmp_path))
    client = TestClient(main.app)
    r = client.post("/books", data={"lang": "en", "confirm_rights": "true"},
                    files={"file": ("My Book.pdf", pdf(3), "application/pdf")})
    assert r.status_code == 200, r.text
    key = r.json()["key"]
    got = client.get(f"/books/{key}").json()
    assert got["lang"] == "en" and len(got["pages"]) == 3
    assert client.get("/books/nope").status_code == 404


def test_rejects(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "store", LocalStore(tmp_path))
    client = TestClient(main.app)
    f = {"file": ("a.pdf", b"not pdf", "application/pdf")}
    assert client.post("/books", data={"lang": "en", "confirm_rights": "true"}, files=f).status_code == 400
    f = {"file": ("a.pdf", pdf(1), "application/pdf")}
    assert client.post("/books", data={"lang": "fr", "confirm_rights": "true"}, files=f).status_code == 400
    assert client.post("/books", data={"lang": "en", "confirm_rights": "false"}, files=f).status_code == 400
