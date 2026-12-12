from datetime import UTC, datetime

from stormchaser_ingest.sources.lightning import (
    FlashIndex,
    annotate_flash_rates,
    bin_start,
    file_start,
    grid_flashes,
    merge_grids,
)

T = datetime(2024, 5, 7, 3, 2, 20, tzinfo=UTC)


def test_file_start_from_key():
    key = "GLM-L2-LCFA/2024/128/03/OR_GLM-L2-LCFA_G16_s20241280302200_e20241280302400_c1.nc"
    assert file_start(key) == datetime(2024, 5, 7, 3, 2, 20, tzinfo=UTC)


def test_grid_bins_and_counts():
    g = grid_flashes([(T, 35.01, -97.02), (T, 35.02, -97.01), (T, 36.0, -96.0)])
    assert list(g) == ["2024-05-07T03:00:00Z"]
    cells = sorted(g["2024-05-07T03:00:00Z"])
    assert cells == [[35.0, -97.0, 2], [36.0, -96.0, 1]]
    assert bin_start(T) == datetime(2024, 5, 7, 3, 0, tzinfo=UTC)


def test_merge_keeps_newer_bins_and_drops_old():
    old = {"2024-05-07T02:00:00Z": [[1, 1, 1]], "2024-05-07T02:55:00Z": [[1, 1, 1]]}
    new = {"2024-05-07T02:55:00Z": [[1, 1, 5]], "2024-05-07T03:00:00Z": [[2, 2, 2]]}
    m = merge_grids(old, new, keep_after=datetime(2024, 5, 7, 2, 30, tzinfo=UTC))
    assert m == {"2024-05-07T02:55:00Z": [[1, 1, 5]], "2024-05-07T03:00:00Z": [[2, 2, 2]]}


def test_flash_rate_near_cell():
    g = grid_flashes([(T, 35.0, -97.0)] * 50 + [(T, 35.5, -97.0)] * 7)
    idx = FlashIndex(g)
    assert idx.count_near(T, 35.02, -97.03) == 50  # the far flashes are 55 km away
    assert idx.count_near(datetime(2024, 5, 7, 4, 0, tzinfo=UTC), 35, -97) is None
    cell = {
        "track": [
            {"t": "2024-05-07T03:01:00Z", "lat": 35.0, "lon": -97.0},
            {"t": "2024-05-07T03:30:00Z", "lat": 35.0, "lon": -97.0},
        ],
        "summary": {},
    }
    annotate_flash_rates([cell], idx)
    assert cell["track"][0]["flash_rate"] == 10.0
    assert "flash_rate" not in cell["track"][1]  # no data for that bin
    assert cell["summary"]["max_flash_rate"] == 10.0
