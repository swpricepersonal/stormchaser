from stormchaser_ingest.models import StormEvent


def test_storm_event_validates():
    ev = StormEvent.model_validate(
        {
            "id": "evt-20130520-ok",
            "kind": "convective",
            "name": "Central Oklahoma outbreak",
            "status": "ended",
            "start": "2013-05-20T18:00:00Z",
            "bbox": [-98.5, 34.5, -96.5, 36.0],
            "score": 0.97,
        }
    )
    assert ev.kind.value == "convective"
