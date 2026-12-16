"""Stable IDs. Same input always gives the same ID."""
import hashlib
import secrets


def book_id(data: bytes) -> str:
    return "BK-" + hashlib.sha256(data).hexdigest()[:8]


def page_id(book: str, number: int) -> str:
    return f"{book}-p{number:04d}"


def sentence_id(page: str, number: int) -> str:
    return f"{page}-s{number:03d}"


def word_id(lang: str, word: str) -> str:
    return f"{lang}-" + hashlib.sha256(word.lower().encode()).hexdigest()[:8]


def new_secret_key() -> str:
    """Long random key used in links instead of the guessable book ID."""
    return secrets.token_urlsafe(24)
