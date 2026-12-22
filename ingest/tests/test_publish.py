import pytest
from botocore.awsrequest import AWSResponse
from botocore.exceptions import ClientError

from stormchaser_ingest.publish import R2_ATTEMPTS, Publisher

ERROR = b"<Error><Code>InternalError</Code><Message>try again</Message></Error>"


class _Raw:
    def __init__(self, body: bytes) -> None:
        self.body = body

    def stream(self, *a, **k):
        yield self.body


@pytest.fixture
def r2(monkeypatch):
    """A publisher whose first ``failures`` requests get a 500 from R2."""
    for name in ("R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"):
        monkeypatch.setenv(name, "x")
    monkeypatch.setattr("time.sleep", lambda s: None)
    calls = []

    def make(failures):
        def send(request, **kwargs):
            calls.append(request.url)
            if len(calls) <= failures:
                return AWSResponse(request.url, 500, {}, _Raw(ERROR))
            return AWSResponse(request.url, 200, {}, _Raw(b""))

        pub = Publisher()
        pub.s3.meta.events.register("before-send.s3.PutObject", send)
        return pub, calls

    return make


def test_put_rides_out_r2_internal_errors(r2):
    pub, calls = r2(R2_ATTEMPTS - 1)
    assert pub.put_json("live/lightning.json", {}) > 0
    assert len(calls) == R2_ATTEMPTS


def test_put_gives_up_after_the_last_attempt(r2):
    pub, calls = r2(100)
    with pytest.raises(ClientError, match="InternalError"):
        pub.put_json("live/lightning.json", {})
    assert len(calls) == R2_ATTEMPTS
