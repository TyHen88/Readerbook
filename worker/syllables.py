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


def tokens(text: str, lang: str) -> list:
    return [{"t": m.group(), "syl": syllables(m.group()) if lang == "en" else ""}
            for m in re.finditer(r"\S+", text or "")]
