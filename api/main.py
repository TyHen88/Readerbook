"""FastAPI app. Phase 1: upload + split + progress. OCR/audio come next."""
import asyncio
import io
import json
import os
import time
from pathlib import Path

from fastapi import BackgroundTasks, Request, FastAPI, File, Form, HTTPException, UploadFile
from pydantic import BaseModel

from splitter import split_pdf

from .ids import new_secret_key
from .limits import RateLimiter, delete_expired
from worker import pipeline, syllables
from worker.ocr import DemoEngine, TesseractEngine
from worker.tts import default_voice

from .storage import LocalStore

MAX_BYTES = 150 * 1024 * 1024
MAX_PAGES = 300
LANGS = {"en", "km"}

app = FastAPI(title="PageVoice")
ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "public"
WEB = ROOT / "web"

_default_data = "/tmp/pagevoice-data" if os.environ.get("VERCEL") else "data"
store = LocalStore(Path(os.environ.get("READERBOOK_DATA", _default_data)))
engine = DemoEngine() if os.environ.get("READERBOOK_OCR") == "demo" else TesseractEngine()
voice = None if (os.environ.get("VERCEL") and not os.environ.get("READERBOOK_VOICE")) else default_voice()
limiter = RateLimiter()


@app.post("/books")
async def upload_book(request: Request, background: BackgroundTasks, file: UploadFile = File(...), lang: str = Form(...),
                      confirm_rights: bool = Form(...)):
    forwarded = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
    who = forwarded or (request.client.host if request.client else "unknown")
    if not limiter.allow(who):
        raise HTTPException(429, "Too many uploads. Please try again in an hour.")
    if lang not in LANGS:
        raise HTTPException(400, "Language must be en or km.")
    if not confirm_rights:
        raise HTTPException(400, "Please confirm you may use this book.")
    data = await file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "File is larger than 150 MB.")
    try:
        doc, _, _ = split_pdf.open_book(data)
    except split_pdf.BookError as error:
        raise HTTPException(400, str(error))
    if len(doc) > MAX_PAGES:
        raise HTTPException(413, f"Book has more than {MAX_PAGES} pages.")
    doc.close()

    key = new_secret_key()
    tmp_pdf = store.root / "_incoming" / f"{key}.pdf"
    store.put(f"_incoming/{key}.pdf", data)
    book = split_pdf.split(tmp_pdf, store.root / key, Path(file.filename or "book").stem)
    tmp_pdf.unlink(missing_ok=True)
    store.put(f"{key}/meta.json", json.dumps({"lang": lang, "created": time.time()}).encode())
    background.add_task(lambda: pipeline.process_book(store, key, engine, voice))
    return {"key": key, "id": book["id"], "pages": book["page_count"]}


@app.delete("/books/{key}")
def delete_book(key: str):
    _book(key)
    store.delete_prefix(key)
    return {"deleted": True}


@app.on_event("startup")
async def start_cleanup():
    if os.environ.get("VERCEL"):
        delete_expired(store)
        return

    async def loop():
        while True:
            delete_expired(store)
            await asyncio.sleep(3600)
    asyncio.create_task(loop())


@app.get("/books/{key}")
def book_progress(key: str):
    meta = store.get(f"{key}/meta.json")
    if meta is None:
        raise HTTPException(404, "Book not found.")
    folders = [p for p in (store.root / key).iterdir() if p.is_dir()]
    if not folders:
        raise HTTPException(404, "Book not found.")
    book = json.loads((folders[0] / "book.json").read_text())
    pages = []
    for p in book["pages"]:
        raw = store.get(pipeline.page_key(key, p["number"]))
        info = json.loads(raw) if raw else {}
        state = info.get("status", "waiting")
        pages.append({"number": p["number"], "id": p["id"], "audio": bool(info.get("audio")),
                      "status": state if p["status"] == "done" else "failed"})
    return {**json.loads(meta), "id": book["id"], "pages": pages}


def _book(key: str):
    meta = store.get(f"{key}/meta.json")
    folders = [p for p in (store.root / key).iterdir() if p.is_dir()] if meta else []
    if not folders:
        raise HTTPException(404, "Book not found.")
    return json.loads(meta), json.loads((folders[0] / "book.json").read_text())


@app.get("/books/{key}/pages/{number}")
def get_page(key: str, number: int):
    _book(key)
    raw = store.get(pipeline.page_key(key, number))
    if raw is None:
        raise HTTPException(404, "Page is not ready yet.")
    page = json.loads(raw)
    page["tokens"] = syllables.tokens(
        page.get("text", ""), page.get("lang", "en"),
        None if page.get("corrected") else page.get("words"))
    page.pop("words", None)
    return page


class Correction(BaseModel):
    text: str


@app.put("/books/{key}/pages/{number}/text")
def correct_page(key: str, number: int, body: Correction, background: BackgroundTasks):
    _book(key)
    try:
        result = pipeline.save_correction(store, key, number, body.text)
        # only this page is redone
        if voice is not None:
            background.add_task(lambda: pipeline.make_audio(store, key, number, voice, force=True))
        return result
    except KeyError:
        raise HTTPException(404, "Page is not ready yet.")


@app.get("/books/{key}/pages/{number}/audio")
def page_audio(key: str, number: int):
    from fastapi.responses import Response
    _book(key)
    data = store.get(pipeline.audio_key(key, number))
    if data is None:
        raise HTTPException(404, "No audio for this page.")
    return Response(data, media_type="audio/wav")


@app.get("/books/{key}/pages/{number}/image")
def page_image(key: str, number: int):
    """PNG of the page, because phone browsers cannot show PDFs inline."""
    from fastapi.responses import Response
    _, book = _book(key)
    rec = next((p for p in book["pages"] if p["number"] == number), None)
    data = rec and store.get(f"{key}/{book['id']}/{rec['file']}")
    if not data:
        raise HTTPException(404, "Page not found.")
    out = io.BytesIO()
    pipeline.page_image(data, dpi=180).save(out, "PNG", optimize=True)
    return Response(out.getvalue(), media_type="image/png",
                    headers={"Cache-Control": "private, max-age=3600"})


@app.get("/books/{key}/pages/{number}/pdf")
def page_pdf(key: str, number: int):
    from fastapi.responses import Response
    _, book = _book(key)
    rec = next((p for p in book["pages"] if p["number"] == number), None)
    data = rec and store.get(f"{key}/{book['id']}/{rec['file']}")
    if not data:
        raise HTTPException(404, "Page not found.")
    return Response(data, media_type="application/pdf")


from fastapi.responses import FileResponse  # noqa: E402
from fastapi.staticfiles import StaticFiles  # noqa: E402

app.mount("/css", StaticFiles(directory=PUBLIC / "css"), name="css")
app.mount("/js", StaticFiles(directory=PUBLIC / "js"), name="js")
app.mount("/web", StaticFiles(directory=WEB), name="web")


@app.get("/", include_in_schema=False)
def home():
    return FileResponse(PUBLIC / "index.html")


@app.get("/removal", include_in_schema=False)
def removal():
    return FileResponse(WEB / "removal.html")
