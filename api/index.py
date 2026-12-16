"""Vercel serverless entrypoint for FastAPI."""
from api.main import app

__all__ = ["app"]
