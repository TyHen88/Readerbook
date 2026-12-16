"""FastAPI app. Phase 1: upload + split + progress. OCR/audio come next."""
import json
import os
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile

from splitter import split_pdf

from .ids import new_secret_key
from .storage import LocalStore

MAX_BYTES = 150 * 1024 * 1024
MAX_PAGES = 300
LANGS = {"en", "km"}

app = FastAPI(title="Readerbook")
store = LocalStore(Path(os.environ.get("READERBOOK_DATA", "data")))


@app.post("/books")
async def upload_book(file: UploadFile = File(...), lang: str = Form(...),
                      confirm_rights: bool = Form(...)):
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
    store.put(f"{key}/meta.json", json.dumps({"lang": lang}).encode())
    return {"key": key, "id": book["id"], "pages": book["page_count"]}


@app.get("/books/{key}")
def book_progress(key: str):
    meta = store.get(f"{key}/meta.json")
    if meta is None:
        raise HTTPException(404, "Book not found.")
    folders = [p for p in (store.root / key).iterdir() if p.is_dir()]
    if not folders:
        raise HTTPException(404, "Book not found.")
    book = json.loads((folders[0] / "book.json").read_text())
    return {**json.loads(meta), "id": book["id"], "pages": book["pages"]}
