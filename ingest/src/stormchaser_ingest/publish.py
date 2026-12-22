"""Write ingest output to Cloudflare R2 (S3 API), or to a local folder without credentials."""

import gzip
import json
import os
from pathlib import Path
from typing import Any

# R2 sometimes answers InternalError for a while. Tries per request, with exponential backoff
# and jitter (~15 s of waiting on average, ~30 s at most, before giving up).
R2_ATTEMPTS = 6

LOCAL_OUT = Path(__file__).resolve().parents[2] / ".out"


class Publisher:
    def __init__(self) -> None:
        self.bucket = os.environ.get("R2_BUCKET", "stormchaser-data")
        account = os.environ.get("R2_ACCOUNT_ID")
        key = os.environ.get("R2_ACCESS_KEY_ID")
        secret = os.environ.get("R2_SECRET_ACCESS_KEY")
        self.s3 = None
        if account and key and secret:
            import boto3  # imported lazily: not needed for local runs
            from botocore.config import Config

            self.s3 = boto3.client(
                "s3",
                endpoint_url=f"https://{account}.r2.cloudflarestorage.com",
                aws_access_key_id=key,
                aws_secret_access_key=secret,
                region_name="auto",
                config=Config(retries={"mode": "standard", "total_max_attempts": R2_ATTEMPTS}),
            )

    @property
    def target(self) -> str:
        return f"r2://{self.bucket}" if self.s3 else str(LOCAL_OUT)

    def get_json(self, key: str) -> Any | None:
        if self.s3:
            try:
                obj = self.s3.get_object(Bucket=self.bucket, Key=key)
            except self.s3.exceptions.NoSuchKey:
                return None
            raw = obj["Body"].read()
            if raw[:2] == b"\x1f\x8b":
                raw = gzip.decompress(raw)
            return json.loads(raw)
        path = LOCAL_OUT / key
        return json.loads(path.read_text()) if path.exists() else None

    def put_json(self, key: str, obj: Any, *, cache_seconds: int = 60) -> int:
        body = gzip.compress(json.dumps(obj, separators=(",", ":")).encode())
        if self.s3:
            self.s3.put_object(
                Bucket=self.bucket,
                Key=key,
                Body=body,
                ContentType="application/json",
                ContentEncoding="gzip",
                CacheControl=f"public, max-age={cache_seconds}",
            )
        else:
            path = LOCAL_OUT / key
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(obj, indent=2))
        return len(body)

    def put_bytes(self, key: str, body: bytes, content_type: str, *, cache_seconds: int) -> int:
        if self.s3:
            self.s3.put_object(
                Bucket=self.bucket,
                Key=key,
                Body=body,
                ContentType=content_type,
                CacheControl=f"public, max-age={cache_seconds}",
            )
        else:
            path = LOCAL_OUT / key
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(body)
        return len(body)
