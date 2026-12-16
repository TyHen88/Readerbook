# Readerbook

Upload a scanned PDF book; get per-page text (OCR), English audio and tap-a-word pronunciation.

## Run
    python3 -m venv .venv && .venv/bin/pip install -e ".[dev,ocr]"
    brew install tesseract tesseract-lang   # OCR engine
    .venv/bin/uvicorn api.main:app --reload  # open http://localhost:8000
    .venv/bin/pytest

See `docs/` for the design and `prototype/` for the screen mockups.
