"""OCR engines. Each returns text, per-word boxes and a 0-100 confidence."""
from dataclasses import dataclass, field
from typing import Protocol

from PIL import Image

UNCLEAR_BELOW = 70  # pages under this mean confidence need a human check


@dataclass
class OcrResult:
    text: str
    confidence: float
    words: list = field(default_factory=list)  # {text, box:[x,y,w,h], conf}


class Engine(Protocol):
    def read(self, image: Image.Image, lang: str) -> OcrResult: ...


class TesseractEngine:
    CODES = {"en": "eng", "km": "khm"}

    def read(self, image, lang):
        import pytesseract  # optional dependency: pip install .[ocr]
        data = pytesseract.image_to_data(
            image, lang=self.CODES[lang], output_type=pytesseract.Output.DICT)
        words, lines = [], {}
        for i, text in enumerate(data["text"]):
            conf = float(data["conf"][i])
            if not text.strip() or conf < 0:
                continue
            words.append({"text": text, "conf": conf, "box": [
                data["left"][i], data["top"][i], data["width"][i], data["height"][i]]})
            lines.setdefault((data["block_num"][i], data["par_num"][i],
                              data["line_num"][i]), []).append(text)
        text = "\n".join(" ".join(w) for w in lines.values())
        mean = sum(w["conf"] for w in words) / len(words) if words else 0.0
        return OcrResult(text, mean, words)


class DemoEngine:
    """Local demo without Tesseract: sample text; every 4th page is 'unclear'."""
    SAMPLES = [
        "This example is important. Every morning, beautiful birds sing.",
        "The children open their books and read aloud.",
        "A garden needs water, sunlight and patience.",
        "The little river runs beside the vi1lage.",
    ]
    count = 0

    def read(self, image, lang):
        i = DemoEngine.count
        DemoEngine.count += 1
        return OcrResult(self.SAMPLES[i % 4], 50 if i % 4 == 3 else 95, [])
