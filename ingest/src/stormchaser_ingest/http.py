import os

import httpx

_CONTACT = os.environ.get("NWS_USER_AGENT_CONTACT")
_SUFFIX = f"; {_CONTACT}" if _CONTACT else ""
USER_AGENT = f"Stormchaser-ingest/0.1 (personal project{_SUFFIX})"


def client() -> httpx.Client:
    return httpx.Client(
        headers={"User-Agent": USER_AGENT},
        timeout=httpx.Timeout(30.0, connect=10.0),
        follow_redirects=True,
    )
