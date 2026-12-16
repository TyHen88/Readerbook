"""Upload rate limit and auto-delete."""
import json
import threading
import time
from collections import defaultdict, deque

RETENTION_SECONDS = 24 * 3600
UPLOADS_PER_HOUR = 5


class RateLimiter:
    def __init__(self, per_hour=UPLOADS_PER_HOUR, clock=time.time):
        self.per_hour, self.clock = per_hour, clock
        self.hits = defaultdict(deque)
        self.lock = threading.Lock()

    def allow(self, who: str) -> bool:
        now = self.clock()
        with self.lock:
            q = self.hits[who]
            while q and now - q[0] > 3600:
                q.popleft()
            if len(q) >= self.per_hour:
                return False
            q.append(now)
            return True


def delete_expired(store, now=None, retention=RETENTION_SECONDS) -> int:
    """Remove every book older than the retention time. Returns how many."""
    now = now if now is not None else time.time()
    removed = 0
    if not store.root.exists():
        return 0
    for folder in store.root.iterdir():
        meta = folder / "meta.json"
        if not folder.is_dir() or not meta.is_file():
            continue
        try:
            created = json.loads(meta.read_text()).get("created", 0)
        except ValueError:
            created = 0
        if now - created > retention:
            store.delete_prefix(folder.name)
            removed += 1
    return removed
