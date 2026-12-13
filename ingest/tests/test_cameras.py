from stormchaser_ingest.sources.cameras import trim_virginia


def test_trim_virginia_keeps_working_cameras():
    layer = {
        "features": [
            {
                "geometry": {"type": "Point", "coordinates": [-77.3055, 38.84519]},
                "properties": {
                    "id": "3958",
                    "name": "0i6a7bfbs60yq2lbgivq0b8xk3scij3c",
                    "description": " University Drive and Sager Avenue ",
                    "active": True,
                    "problem_stream": False,
                },
            },
            {
                "geometry": {"coordinates": [-77, 38]},
                "properties": {"id": "1", "name": "x", "active": False},
            },
            {
                "geometry": {"coordinates": [-77, 38]},
                "properties": {"id": "2", "name": "y", "active": True, "problem_stream": True},
            },
            {
                "geometry": {"coordinates": []},
                "properties": {"id": "3", "name": "z", "active": True},
            },
        ]
    }
    assert trim_virginia(layer) == [
        [
            "3958",
            "University Drive and Sager Avenue",
            38.84519,
            -77.3055,
            "https://snapshot.vdotcameras.com/0i6a7bfbs60yq2lbgivq0b8xk3scij3c.png",
        ]
    ]
