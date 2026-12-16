"""Split page text into tapable words, with syllables for English."""
import re

import pyphen

_dic = pyphen.Pyphen(lang="en_US")


def syllables(word: str) -> str:
    core = re.sub(r"[^A-Za-z'-]", "", word)
    if len(core) < 4:
        return ""
    dotted = _dic.inserted(core.lower(), hyphen=".")
    return f"/{dotted}/" if "." in dotted else ""


LOW_CONFIDENCE = 60


def tokens(text: str, lang: str, words: list | None = None) -> list:
    """Tapable words. `low` marks words the OCR was unsure about (only when the
    OCR words line up one-to-one with the text, i.e. it has not been edited)."""
    found = list(re.finditer(r"\S+", text or ""))
    aligned = bool(words) and len(words) == len(found)
    return [{"t": m.group(), "syl": syllables(m.group()) if lang == "en" else "",
             "low": bool(aligned and words[i].get("conf", 100) < LOW_CONFIDENCE)}
            for i, m in enumerate(found)]
