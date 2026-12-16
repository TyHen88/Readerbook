# Readerbook

Upload a scanned PDF book; get per-page text (OCR), English audio and tap-a-word pronunciation.

## Run
    python3 -m venv .venv && .venv/bin/pip install -e ".[dev,ocr]"
    brew install tesseract tesseract-lang   # OCR engine
    # voice: Kokoro (pip install -e ".[tts]") or, for quick dev on a Mac, READERBOOK_VOICE=mac
    READERBOOK_VOICE=mac .venv/bin/uvicorn api.main:app --reload  # http://localhost:8000
    .venv/bin/pytest

See `docs/` for the design and `prototype/` for the screen mockups.
