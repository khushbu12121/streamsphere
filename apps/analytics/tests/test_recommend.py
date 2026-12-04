from datetime import datetime, timedelta, timezone

from app.recommend import genre_profile, recommend
from app.schemas import RecommendRequest

NOW = datetime(2026, 12, 1, tzinfo=timezone.utc)


def cand(cid, genres, pop=0, days=100):
    return {"content_id": cid, "genres": genres, "popularity": pop, "published_at": (NOW - timedelta(days=days)).isoformat()}


CANDIDATES = [
    cand("scifi-1", ["sci-fi", "thriller"], pop=5), cand("scifi-2", ["sci-fi"], pop=2),
    cand("comedy-1", ["comedy"], pop=20), cand("doc-1", ["documentary"], pop=8, days=2), cand("drama-1", ["drama"], pop=1),
]


def test_new_user_gets_popularity_fallback():
    r = recommend(RecommendRequest(candidates=CANDIDATES, limit=3, now=NOW))
    assert r.strategy == "popularity-fallback"
    assert r.profile == {}
    assert r.items[0].content_id == "comedy-1"
    assert len(r.items) == 3


def test_personalized_ranks_preferred_genre_first_and_excludes_watched():
    history = [{"content_id": "scifi-1", "genres": ["sci-fi"], "watched_sec": 3600, "last_watched_at": (NOW - timedelta(days=1)).isoformat()}]
    r = recommend(RecommendRequest(user_id="u1", history=history, candidates=CANDIDATES, limit=5, now=NOW))
    assert r.strategy == "personalized"
    ids = [i.content_id for i in r.items]
    assert "scifi-1" not in ids
    assert ids[0] == "scifi-2"
    assert any("Sci Fi" in reason for reason in r.items[0].reasons)


def test_recent_history_outweighs_old_history():
    history = [
        {"content_id": "x", "genres": ["comedy"], "watched_sec": 3600, "last_watched_at": (NOW - timedelta(days=90)).isoformat()},
        {"content_id": "y", "genres": ["documentary"], "watched_sec": 3600, "last_watched_at": (NOW - timedelta(days=1)).isoformat()},
    ]
    p = genre_profile(RecommendRequest(history=history, candidates=[], now=NOW))
    assert p["documentary"] == 1.0
    assert p["comedy"] < 0.1


def test_all_candidates_watched_still_returns_items():
    history = [{"content_id": c["content_id"], "genres": c["genres"], "watched_sec": 60, "last_watched_at": NOW.isoformat()} for c in CANDIDATES]
    r = recommend(RecommendRequest(history=history, candidates=CANDIDATES, limit=2, now=NOW))
    assert len(r.items) == 2


def test_deterministic_ordering():
    a = recommend(RecommendRequest(candidates=CANDIDATES, now=NOW))
    b = recommend(RecommendRequest(candidates=list(reversed(CANDIDATES)), now=NOW))
    assert [i.content_id for i in a.items] == [i.content_id for i in b.items]


def test_api_endpoint_validates_input(client, headers):
    bad = client.post("/v1/recommendations", headers=headers, json={"candidates": [], "limit": 0})
    assert bad.status_code == 400
    assert bad.json()["error"]["code"] == "BAD_REQUEST"
    ok = client.post("/v1/recommendations", headers=headers, json={"candidates": CANDIDATES, "limit": 2})
    assert ok.status_code == 200 and ok.json()["strategy"] == "popularity-fallback"


def test_api_requires_token(client):
    assert client.post("/v1/recommendations", json={"candidates": []}).status_code == 401
