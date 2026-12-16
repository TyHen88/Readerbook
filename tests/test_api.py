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


class FakeEngine:
    def __init__(self, conf):
        self.conf = conf

    def read(self, image, lang):
        from worker.ocr import OcrResult
        return OcrResult("hello world", self.conf, [])


def test_pipeline_ocr_correct_and_rerun(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "store", LocalStore(tmp_path))
    monkeypatch.setattr(main, "engine", FakeEngine(50))  # low = unclear
    client = TestClient(main.app)
    key = client.post("/books", data={"lang": "en", "confirm_rights": "true"},
                      files={"file": ("b.pdf", pdf(2), "application/pdf")}).json()["key"]
    pages = client.get(f"/books/{key}").json()["pages"]
    assert [p["status"] for p in pages] == ["unclear", "unclear"]
    page = client.get(f"/books/{key}/pages/1").json()
    assert page["text"] == "hello world" and page["lang"] == "en"
    fixed = client.put(f"/books/{key}/pages/1/text", json={"text": "fixed"}).json()
    assert fixed["status"] == "done" and fixed["corrected"]
    # rerun skips finished pages and keeps the correction
    main.pipeline.process_book(main.store, key, FakeEngine(99))
    assert client.get(f"/books/{key}/pages/1").json()["text"] == "fixed"
    assert client.get(f"/books/{key}/pages/1/pdf").content.startswith(b"%PDF")
    assert client.get(f"/books/{key}/pages/9").status_code == 404


def test_serves_web(tmp_path):
    client = TestClient(main.app)
    assert "PageVoice" in client.get("/").text
    assert client.get("/web/app.mjs").status_code == 200


class FakeVoice:
    def synthesize(self, text):
        import struct, wave
        out = io.BytesIO()
        with wave.open(out, "wb") as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(8000)
            w.writeframes(struct.pack("<h", 0) * 16000)
        return out.getvalue(), 2.0


def test_audio_and_timings(tmp_path, monkeypatch):
    from worker.tts import word_timings
    t = word_timings("hello big world", 3.0)
    assert [w["text"] for w in t] == ["hello", "big", "world"]
    assert t[0]["start"] == 0 and abs(t[-1]["end"] - 3.0) < 0.01
    monkeypatch.setattr(main, "store", LocalStore(tmp_path))
    monkeypatch.setattr(main, "engine", FakeEngine(95))
    monkeypatch.setattr(main, "voice", FakeVoice())
    client = TestClient(main.app)
    key = client.post("/books", data={"lang": "en", "confirm_rights": "true"},
                      files={"file": ("b.pdf", pdf(1), "application/pdf")}).json()["key"]
    page = client.get(f"/books/{key}/pages/1").json()
    assert page["audio"] and len(page["timings"]) == 2
    assert client.get(f"/books/{key}/pages/1/audio").content[:4] == b"RIFF"
    client.put(f"/books/{key}/pages/1/text", json={"text": "one two three"})
    assert len(client.get(f"/books/{key}/pages/1").json()["timings"]) == 3
    km = client.post("/books", data={"lang": "km", "confirm_rights": "true"},
                     files={"file": ("k.pdf", pdf(1), "application/pdf")}).json()["key"]
    assert not client.get(f"/books/{km}/pages/1").json().get("audio")


def test_page_image_and_manifest(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "store", LocalStore(tmp_path))
    monkeypatch.setattr(main, "engine", FakeEngine(95))
    monkeypatch.setattr(main, "voice", FakeVoice())
    client = TestClient(main.app)
    key = client.post("/books", data={"lang": "en", "confirm_rights": "true"},
                      files={"file": ("b.pdf", pdf(1), "application/pdf")}).json()["key"]
    r = client.get(f"/books/{key}/pages/1/image")
    assert r.headers["content-type"] == "image/png" and r.content[:4] == b"\x89PNG"
    assert client.get("/web/manifest.webmanifest").status_code == 200


def test_rate_limit_and_cleanup_and_delete(tmp_path, monkeypatch):
    from api.limits import RateLimiter, delete_expired
    now = [0]
    rl = RateLimiter(per_hour=2, clock=lambda: now[0])
    assert rl.allow("a") and rl.allow("a") and not rl.allow("a") and rl.allow("b")
    now[0] = 3601
    assert rl.allow("a")

    store = LocalStore(tmp_path)
    monkeypatch.setattr(main, "store", store)
    monkeypatch.setattr(main, "engine", FakeEngine(95))
    monkeypatch.setattr(main, "voice", FakeVoice())
    monkeypatch.setattr(main, "limiter", RateLimiter(per_hour=2))
    client = TestClient(main.app)
    up = lambda: client.post("/books", data={"lang": "en", "confirm_rights": "true"},
                             files={"file": ("b.pdf", pdf(1), "application/pdf")})
    k1, k2 = up().json()["key"], up().json()["key"]
    assert up().status_code == 429
    assert client.delete(f"/books/{k1}").status_code == 200
    assert client.get(f"/books/{k1}").status_code == 404
    import time
    assert delete_expired(store, now=time.time()) == 0
    assert delete_expired(store, now=time.time() + 25 * 3600) == 1
    assert client.get(f"/books/{k2}").status_code == 404
    assert client.get("/removal").status_code == 200


import pytest  # noqa: E402


@pytest.fixture(autouse=True)
def fresh_limiter(monkeypatch):
    from api.limits import RateLimiter
    monkeypatch.setattr(main, "limiter", RateLimiter(per_hour=100))


def test_tokens_have_syllables():
    from worker.syllables import tokens
    t = tokens("An example, cat", "en")
    assert [x["t"] for x in t] == ["An", "example,", "cat"]
    assert t[1]["syl"] == "/ex.am.ple/" and t[0]["syl"] == "" and t[2]["syl"] == ""
    assert tokens("សៀវភៅ", "km")[0]["syl"] == ""
