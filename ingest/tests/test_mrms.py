import gzip
import io
import struct
from datetime import UTC, datetime, timedelta

import httpx
import numpy as np
import pytest
from PIL import Image

from stormchaser_ingest.http import RetryingClient
from stormchaser_ingest.sources import mrms


def grib2(raw: np.ndarray, *, lat0=40.0, lon0=260.0, step=0.01, ref=0.0, e=0, d=0) -> bytes:
    """A minimal GRIB2 message laid out like MRMS: lat/lon grid, PNG packing."""
    nj, ni = raw.shape

    def section(num: int, body: bytes) -> bytes:
        return struct.pack(">IB", 5 + len(body), num) + body

    s3 = bytearray(67)  # template 3.0 body (after the 5-byte header), zero-filled
    s3[7:9] = struct.pack(">H", 0)  # template number at section bytes 12-13
    s3[25:33] = struct.pack(">II", ni, nj)
    s3[41:49] = struct.pack(">ii", int(lat0 * 1e6), int(lon0 * 1e6))
    s3[58:62] = struct.pack(">I", int(step * 1e6))
    s5 = struct.pack(
        ">IHfHHB", ni * nj, 41, ref, e & 0xFFFF, d & 0xFFFF, 16 if raw.dtype == np.uint16 else 8
    )
    buf = io.BytesIO()
    Image.fromarray(raw).save(buf, "PNG")
    body = (
        section(3, bytes(s3))
        + section(5, s5)
        + section(6, b"\xff")
        + section(7, buf.getvalue())
        + b"7777"
    )
    head = b"GRIB" + b"\x00\x00" + bytes([209, 2]) + struct.pack(">Q", 16 + len(body))
    return gzip.compress(head + body)


def test_decode_scales_values_and_reads_the_grid():
    raw = np.zeros((50, 80), dtype=np.uint16)
    raw[10, 20] = 300  # (R + X) / 10^D with R=-30, D=1: (−30 + 300) / 10 = 27 mm
    g = mrms.decode(grib2(raw, ref=-30.0, d=1))
    assert (g.lat0, g.lon0, g.step) == (40.0, -100.0, 0.01)
    v = g.values(slice(None), slice(None))
    assert v[10, 20] == pytest.approx(27.0)
    assert v[0, 0] == pytest.approx(-3.0)  # MRMS "no coverage" stays negative (transparent)


def test_crop_cuts_the_padded_box_with_cell_edges():
    raw = np.zeros((500, 500), dtype=np.uint8)
    g = mrms.decode(grib2(raw, lat0=40.0, lon0=260.0, step=0.01))
    c = mrms.crop(g, [-99.5, 38.0, -99.0, 38.5], pad=0.1)
    assert c is not None
    w, s, e, n = c.rect
    assert w == pytest.approx(-99.605) and e == pytest.approx(-98.895)
    assert s == pytest.approx(37.895) and n == pytest.approx(38.605)
    assert c.values.shape == (71, 71)
    assert mrms.crop(g, [-80.0, 30.0, -79.0, 31.0]) is None  # off the grid


def test_big_crops_are_max_pooled_so_peaks_survive(monkeypatch):
    monkeypatch.setattr(mrms, "MAX_PX", 50)
    raw = np.zeros((300, 300), dtype=np.uint8)
    raw[123, 77] = 40
    g = mrms.decode(grib2(raw, step=0.01))
    c = mrms.crop(g, [-100.0, 37.01, -97.01, 40.0], pad=0)
    assert max(c.values.shape) <= 50
    assert c.values.max() == 40


def test_colours_and_peaks():
    v = np.array([[0, 7, 9, 50]], dtype=np.float32)
    rgba = mrms.colorize(v, "rot")
    assert rgba[0, 0, 3] == 0 and rgba[0, 1, 3] == 0  # below 0.008 s⁻¹: clear
    assert rgba[0, 2, 3] > 0 and tuple(rgba[0, 3]) == (255, 235, 255, 255)
    assert mrms.peak(v, "rot") == 0.05
    assert mrms.peak(np.array([[-3.0, 50.8]]), "mesh") == 2.0


def test_window_covers_the_event_life():
    assert mrms.window_for(timedelta(minutes=15)) == 30
    assert mrms.window_for(timedelta(minutes=55)) == 120
    assert mrms.window_for(timedelta(hours=5)) == 360
    assert mrms.window_for(timedelta(days=2)) == 1440


def test_latest_key_picks_the_newest_file_before_t():
    product = "MESH_Max_60min_00.50"
    names = ["2024-05-07 02:56:00", "2024-05-07 02:58:00", "2024-05-07 03:02:00"]
    keys = [
        f"CONUS/{product}/20240507/MRMS_{product}_"
        + datetime.fromisoformat(n).strftime("%Y%m%d-%H%M%S")
        + ".grib2.gz"
        for n in names
    ]

    seen: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(req.url.params["start-after"])
        return httpx.Response(200, text="".join(f"<Key>{k}</Key>" for k in keys))

    http = RetryingClient(transport=httpx.MockTransport(handler), backoff=0)
    t = datetime(2024, 5, 7, 3, 0, tzinfo=UTC)
    assert mrms.latest_key(http, product, t) == keys[1]
    assert seen[0].endswith("20240507-024800")  # lists only the last 12 minutes
    with pytest.raises(mrms.NoMrmsData):
        mrms.latest_key(http, product, datetime(2024, 5, 7, 2, 50, tzinfo=UTC))


def test_older_cases_have_no_swaths():
    with pytest.raises(mrms.NoMrmsData):
        mrms.build_swaths(None, datetime(2013, 5, 20, 20, tzinfo=UTC), [], "x")  # type: ignore[arg-type]


def test_long_windows_are_topped_up_with_the_current_30_min_file(monkeypatch):
    """2 h+ products come every 30 min: a 20-min-old one is used, maxed with the 30-min file."""
    old = np.zeros((300, 300), dtype=np.uint8)
    old[50, 50] = 20  # early in the storm's life
    new = np.zeros((300, 300), dtype=np.uint8)
    new[60, 60] = 30  # the last few minutes
    t = datetime(2021, 12, 11, 3, 20, tzinfo=UTC)

    def key(w: int, hhmmss: str) -> str:
        p = f"RotationTrack{w}min_00.50"
        return f"CONUS/{p}/20211211/MRMS_{p}_20211211-{hhmmss}.grib2.gz"

    files = {key(120, "030000"): old, key(30, "032000"): new}

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/":
            prefix = req.url.params["prefix"]
            keys = [k for k in files if k.startswith(prefix)]
            return httpx.Response(200, text="".join(f"<Key>{k}</Key>" for k in keys))
        key = req.url.path.lstrip("/")
        if key in files:
            return httpx.Response(200, content=grib2(files[key], lat0=37.0, lon0=270.0))
        return httpx.Response(404)

    http = RetryingClient(transport=httpx.MockTransport(handler), backoff=0)
    monkeypatch.setattr(mrms, "PRODUCTS", {"rot": "RotationTrack{w}min_00.50"})
    event = {
        "id": "E1",
        "score": 50,
        "start": "2021-12-11T02:00:00Z",
        "bbox": [-89.8, 34.5, -88.0, 36.8],
    }
    index, images = mrms.build_swaths(http, t, [event], "swaths/x")
    rot = index["E1"]["rot"]
    assert index["E1"]["window_min"] == 120
    assert rot["peak"] == 0.03  # the fresh 30-min maximum made it in
    assert rot["time"] == "2021-12-11T03:20:00Z"
    assert list(images) == ["swaths/x/E1-rot.png"]
