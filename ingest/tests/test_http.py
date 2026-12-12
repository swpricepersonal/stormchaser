import httpx
import pytest

from stormchaser_ingest.http import RetryingClient


def _client(handler):
    return RetryingClient(transport=httpx.MockTransport(handler), backoff=0)


def test_retries_a_dropped_connection():
    calls = []

    def handler(request):
        calls.append(1)
        if len(calls) == 1:
            raise httpx.RemoteProtocolError("Server disconnected without sending a response.")
        return httpx.Response(200, json={"ok": True})

    assert _client(handler).get("https://example.test/x").json() == {"ok": True}
    assert len(calls) == 2


def test_retries_5xx_then_returns_last_answer():
    calls = []

    def handler(request):
        calls.append(1)
        return httpx.Response(503)

    assert _client(handler).get("https://example.test/x").status_code == 503
    assert len(calls) == 4


def test_gives_up_after_repeated_drops():
    def handler(request):
        raise httpx.ReadTimeout("slow")

    with pytest.raises(httpx.ReadTimeout):
        _client(handler).get("https://example.test/x")


def test_does_not_retry_client_errors():
    calls = []

    def handler(request):
        calls.append(1)
        return httpx.Response(404)

    assert _client(handler).get("https://example.test/x").status_code == 404
    assert len(calls) == 1
