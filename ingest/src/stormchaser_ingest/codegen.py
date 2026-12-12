"""Regenerate models.py (Pydantic v2) from packages/schema/schema/stormchaser.schema.json."""

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SCHEMA = ROOT / "packages" / "schema" / "schema" / "stormchaser.schema.json"
OUT = Path(__file__).with_name("models.py")


def main() -> int:
    cmd = [
        sys.executable,
        "-m",
        "datamodel_code_generator",
        "--input",
        str(SCHEMA),
        "--input-file-type",
        "jsonschema",
        "--output",
        str(OUT),
        "--output-model-type",
        "pydantic_v2.BaseModel",
        "--target-python-version",
        "3.12",
        "--use-standard-collections",
        "--use-union-operator",
        "--disable-timestamp",
    ]
    return subprocess.call(cmd)


if __name__ == "__main__":
    sys.exit(main())
