"""Voices. synthesize() returns (WAV bytes, duration in seconds)."""
import io
import os
import re
import subprocess
import tempfile
import wave
from typing import Protocol


class Voice(Protocol):
    def synthesize(self, text: str) -> tuple[bytes, float]: ...


def wav_duration(data: bytes) -> float:
    with wave.open(io.BytesIO(data)) as w:
        return w.getnframes() / w.getframerate()


class KokoroVoice:
    """First choice (Apache 2.0). Needs: pip install .[tts]"""
    def __init__(self, voice="af_heart"):
        self.voice, self._pipe = voice, None

    def synthesize(self, text):
        import numpy as np
        import soundfile as sf
        if self._pipe is None:
            from kokoro import KPipeline
            self._pipe = KPipeline(lang_code="a")
        chunks = [audio for _, _, audio in self._pipe(text, voice=self.voice)]
        out = io.BytesIO()
        sf.write(out, np.concatenate(chunks), 24000, format="WAV")
        return out.getvalue(), wav_duration(out.getvalue())


class MacSayVoice:
    """Dev fallback using the built-in macOS voice."""
    def synthesize(self, text):
        with tempfile.TemporaryDirectory() as d:
            src, dst = os.path.join(d, "a.aiff"), os.path.join(d, "a.wav")
            subprocess.run(["say", "-o", src, text], check=True)
            subprocess.run(["afconvert", "-f", "WAVE", "-d", "LEI16@22050", src, dst], check=True)
            data = open(dst, "rb").read()
        return data, wav_duration(data)


def default_voice() -> Voice:
    if os.environ.get("READERBOOK_VOICE") == "mac":
        return MacSayVoice()
    return KokoroVoice()


def word_timings(text: str, duration: float) -> list:
    """Estimate each word's start/end by its share of the characters."""
    words = [(m.group(), m.start()) for m in re.finditer(r"\S+", text)]
    total = sum(len(w) + 1 for w, _ in words) or 1
    t, out = 0.0, []
    for w, _ in words:
        span = duration * (len(w) + 1) / total
        out.append({"text": w, "start": round(t, 3), "end": round(t + span, 3)})
        t += span
    return out
