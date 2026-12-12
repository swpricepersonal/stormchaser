import os
import time

import httpx

_CONTACT = os.environ.get("NWS_USER_AGENT_CONTACT")
_SUFFIX = f"; {_CONTACT}" if _CONTACT else ""
USER_AGENT = f"Stormchaser-ingest/0.1 (personal project{_SUFFIX})"

RETRIES = 3
RETRY_STATUS = {429, 500, 502, 503, 504}


class RetryingClient(httpx.Client):
    """GETs retry dropped connections, timeouts and 429/5xx answers, with a short backoff.

    Upstream servers (IEM especially) sometimes drop a connection mid-request; one retry
    almost always succeeds.
    """

    def __init__(self, *args, backoff: float = 1.5, **kwargs) -> None:
        super().__init__(*args, **kwargs)
        self.backoff = backoff

    def get(self, url, **kwargs) -> httpx.Response:  # type: ignore[override]
        for attempt in range(RETRIES + 1):
            try:
                r = super().get(url, **kwargs)
                if r.status_code not in RETRY_STATUS or attempt == RETRIES:
                    return r
            except httpx.TransportError:
                if attempt == RETRIES:
                    raise
            time.sleep(self.backoff * (attempt + 1))
        raise AssertionError("unreachable")


def client(backoff: float = 1.5) -> httpx.Client:
    return RetryingClient(
        headers={"User-Agent": USER_AGENT},
        timeout=httpx.Timeout(30.0, connect=10.0),
        follow_redirects=True,
        backoff=backoff,
    )
