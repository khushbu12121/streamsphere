"""Explainable content ranking.

For a user with history we build a *genre profile*: each watched title contributes
    weight = log1p(watched_minutes) * exp(-age_days / HALF_LIFE)
to each of its genres (recent, longer viewing counts more). Profile weights are normalised to [0, 1].

Each unwatched candidate is scored:
    score = 0.55 * genre_affinity + 0.25 * popularity + 0.20 * freshness
    genre_affinity = sum(profile[g] for g in candidate.genres) / sqrt(len(candidate.genres))   (clipped to 1)
    popularity     = candidate.popularity / max popularity among candidates
    freshness      = exp(-days_since_published / 60)

New users (no usable history) get the safe fallback:
    score = 0.7 * popularity + 0.3 * freshness      strategy = "popularity-fallback"
Ties are broken by content_id so results are deterministic.
"""
from __future__ import annotations

import math
from collections import defaultdict
from datetime import datetime, timezone

from .schemas import Candidate, RecommendItem, RecommendRequest, RecommendResponse

HALF_LIFE_DAYS = 14.0
W_GENRE, W_POP, W_FRESH = 0.55, 0.25, 0.20


def _now(req: RecommendRequest) -> datetime:
    n = req.now or datetime.now(timezone.utc)
    return n if n.tzinfo else n.replace(tzinfo=timezone.utc)


def _aware(d: datetime) -> datetime:
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def genre_profile(req: RecommendRequest) -> dict[str, float]:
    now = _now(req)
    weights: dict[str, float] = defaultdict(float)
    for h in req.history:
        age = max(0.0, (now - _aware(h.last_watched_at)).total_seconds() / 86400)
        w = math.log1p(h.watched_sec / 60) * math.exp(-age / HALF_LIFE_DAYS)
        for g in h.genres:
            weights[g] += w
    top = max(weights.values(), default=0)
    return {g: round(v / top, 4) for g, v in sorted(weights.items(), key=lambda kv: -kv[1])} if top > 0 else {}


def _freshness(c: Candidate, now: datetime) -> float:
    if not c.published_at:
        return 0.0
    days = max(0.0, (now - _aware(c.published_at)).total_seconds() / 86400)
    return math.exp(-days / 60)


def recommend(req: RecommendRequest) -> RecommendResponse:
    now = _now(req)
    profile = genre_profile(req)
    watched = {h.content_id for h in req.history}
    max_pop = max((c.popularity for c in req.candidates), default=0) or 1
    pool = [c for c in req.candidates if c.content_id not in watched] or list(req.candidates)
    personalized = bool(profile)
    scored: list[RecommendItem] = []
    for c in pool:
        pop = c.popularity / max_pop
        fresh = _freshness(c, now)
        reasons: list[str] = []
        if personalized:
            matched = [g for g in c.genres if profile.get(g, 0) > 0]
            affinity = min(1.0, sum(profile[g] for g in matched) / math.sqrt(len(c.genres))) if c.genres else 0.0
            score = W_GENRE * affinity + W_POP * pop + W_FRESH * fresh
            if matched:
                best = max(matched, key=lambda g: profile[g])
                reasons.append(f"Because you watch {best.replace('-', ' ').title()}")
        else:
            score = 0.7 * pop + 0.3 * fresh
        if pop >= 0.6:
            reasons.append("Popular on StreamSphere")
        if fresh >= 0.85:
            reasons.append("New arrival")
        scored.append(RecommendItem(content_id=c.content_id, score=round(score, 4), reasons=reasons or ["Picked for you"]))
    scored.sort(key=lambda i: (-i.score, i.content_id))
    return RecommendResponse(strategy="personalized" if personalized else "popularity-fallback", items=scored[: req.limit], profile=profile)
