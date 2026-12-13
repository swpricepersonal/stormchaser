import io
from datetime import UTC, datetime

import numpy as np
import pytest
from PIL import Image

from stormchaser_ingest.sources import wind

IDX = """1:0:d=2024050618:PRMSL:mean sea level:anl:
2:100:d=2024050618:UGRD:250 mb:anl:
3:250:d=2024050618:VGRD:250 mb:anl:
4:400:d=2024050618:TMP:250 mb:anl:
5:500:d=2024050618:UGRD:10 m above ground:anl:
6:640:d=2024050618:VGRD:10 m above ground:anl:
"""


def test_byte_ranges_cover_each_wanted_message():
    r = wind.byte_ranges(IDX, {"250": "250 mb", "sfc": "10 m above ground"})
    assert r[("UGRD", "250")] == (100, 249)
    assert r[("VGRD", "250")] == (250, 399)
    assert r[("VGRD", "sfc")] == (640, None)  # last message: to the end of the file
    assert ("TMP", "250") not in r


def test_cycle_candidates_newest_first():
    c = wind.cycles_for(datetime(2024, 5, 7, 3, tzinfo=UTC))
    assert [(x.hour, fh) for x, fh in c] == [(0, 3), (18, 9), (12, 15)]


def test_encoding_round_trips_within_one_step():
    u = np.array([[-30.0, 0.0, 12.3]], dtype=np.float32)
    v = np.array([[5.0, -7.5, 30.0]], dtype=np.float32)
    level = wind.WindLevel(u, v)
    scale = wind.scale_for(level)
    assert scale == 30
    rgb = np.asarray(Image.open(io.BytesIO(wind.encode(level, scale))))
    back_u = rgb[..., 0] / 127.5 * scale - scale
    assert np.allclose(back_u, u, atol=scale / 127.5)


def test_no_wind_before_the_archive():
    with pytest.raises(wind.NoWindData):
        wind.fetch_wind(None, datetime(2013, 5, 20, 20, tzinfo=UTC))  # type: ignore[arg-type]
