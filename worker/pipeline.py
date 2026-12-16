"""Per-page steps. Every step skips work already done."""
import json
import re

import pypdfium2 as pdfium

from api.ids import page_id
from api.storage import Store

from .ocr import UNCLEAR_BELOW, Engine
from .tts import Voice, word_timings


def page_key(key: str, number: int) -> str:
    return f"{key}/p{number:04d}.json"


def page_image(pdf_bytes: bytes, dpi: int = 200):
    doc = pdfium.PdfDocument(pdf_bytes)
    try:
        return doc[0].render(scale=dpi / 72).to_pil().convert("RGB")
    finally:
        doc.close()


def extract_pdf_text(pdf_bytes: bytes) -> str:
    """Return embedded PDF text if present, normalized to clean lines."""
    doc = pdfium.PdfDocument(pdf_bytes)
    try:
        raw = doc[0].get_textpage().get_text_range() or ""
    finally:
        doc.close()
    raw = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\xad\ufeff]", "", raw)
    lines = [line.strip() for line in raw.replace("\r\n", "\n").replace("\r", "\n").split("\n")]
    return "\n".join(line for line in lines if line)


def process_page(store: Store, key: str, book: dict, number: int,
                 engine: Engine, lang: str, force: bool = False) -> dict:
    out = page_key(key, number)
    if not force and (old := store.get(out)):
        return json.loads(old)
    record = next(p for p in book["pages"] if p["number"] == number)
    pdf = store.get(f"{key}/{book['id']}/{record['file']}")
    result = {"id": page_id(book["id"], number), "number": number, "lang": lang}
    if pdf is None:
        result.update(status="failed", error="page file missing")
    else:
        try:
            embedded = extract_pdf_text(pdf)
            if embedded:
                result.update(text=embedded, confidence=95.0, words=[],
                              corrected=False, status="done")
            else:
                ocr = engine.read(page_image(pdf), lang)
                result.update(text=ocr.text, confidence=round(ocr.confidence, 1),
                              words=ocr.words, corrected=False,
                              status="unclear" if ocr.confidence < UNCLEAR_BELOW else "done")
        except Exception as error:  # one page must not stop the book
            result.update(status="failed", error=str(error))
    store.put(out, json.dumps(result).encode())
    return result


def save_correction(store: Store, key: str, number: int, text: str) -> dict:
    raw = store.get(page_key(key, number))
    if raw is None:
        raise KeyError(number)
    result = json.loads(raw)
    result.update(text=text, corrected=True, status="done")
    store.put(page_key(key, number), json.dumps(result).encode())
    return result


def process_book(store: Store, key: str, engine: Engine, voice: Voice | None = None) -> None:
    meta = json.loads(store.get(f"{key}/meta.json"))
    folder = next(p for p in (store.root / key).iterdir() if p.is_dir())
    book = json.loads((folder / "book.json").read_text())
    ready = [r for r in book["pages"] if r["status"] == "done"]
    for record in ready:
        process_page(store, key, book, record["number"], engine, meta["lang"])
    if voice is not None:
        for record in ready:
            make_audio(store, key, record["number"], voice)


def audio_key(key: str, number: int) -> str:
    return f"{key}/p{number:04d}.wav"


def make_audio(store: Store, key: str, number: int, voice: Voice,
               force: bool = False) -> dict:
    """English pages only. Unclear pages wait until someone corrects them."""
    raw = store.get(page_key(key, number))
    if raw is None:
        raise KeyError(number)
    result = json.loads(raw)
    if result["lang"] != "en" or result["status"] not in ("done",) or not result.get("text", "").strip():
        return result
    if not force and result.get("audio") and store.exists(audio_key(key, number)):
        return result
    try:
        wav, seconds = voice.synthesize(result["text"])
        store.put(audio_key(key, number), wav)
        result.update(audio=True, duration=round(seconds, 2),
                      timings=word_timings(result["text"], seconds))
    except Exception as error:
        result.update(audio=False, audio_error=str(error))
    store.put(page_key(key, number), json.dumps(result).encode())
    return result
