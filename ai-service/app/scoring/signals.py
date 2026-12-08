"""The individual signals. Each takes plain values and returns a number in 0..1, deterministically."""

import math
from dataclasses import dataclass
from datetime import datetime, timedelta

from .params import Logistic, ScoringParams

EARTH_RADIUS_M = 6_371_000.0


@dataclass(frozen=True)
class Signal:
    name: str  # "image" | "text" | "location"
    available: bool  # False when one side has no data for this signal
    value: float | None = None  # calibrated, 0..1
    detail: str | None = None  # a short machine-readable code, e.g. "same_zone"


def cosine(a: list[float], b: list[float]) -> float:
    if len(a) != len(b):
        raise ValueError("vectors must have the same length")
    dot = math.fsum(x * y for x, y in zip(a, b, strict=True))
    norm_a = math.sqrt(math.fsum(x * x for x in a))
    norm_b = math.sqrt(math.fsum(y * y for y in b))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return max(-1.0, min(1.0, dot / (norm_a * norm_b)))


def logistic(x: float, curve: Logistic) -> float:
    z = curve.k * (x - curve.c)
    if z >= 0:
        return 1.0 / (1.0 + math.exp(-z))
    e = math.exp(z)
    return e / (1.0 + e)


def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi = p2 - p1
    dlmb = math.radians(lng2 - lng1)
    h = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlmb / 2) ** 2
    return 2 * EARTH_RADIUS_M * math.asin(min(1.0, math.sqrt(h)))


def similarity_signal(name: str, a: list[float] | None, b: list[float] | None, curve: Logistic) -> Signal:
    if not a or not b:
        return Signal(name, available=False)
    return Signal(name, available=True, value=logistic(cosine(a, b), curve))


def _distance_bucket(metres: float) -> str:
    # Deliberately coarse: the exact distance would reveal the other person's precise location.
    if metres <= 50:
        return "very_close"
    if metres <= 200:
        return "close"
    if metres <= 500:
        return "nearby"
    return "far"


def location_signal(query, candidate, nearby_areas: dict[str, list[str]], params: ScoringParams) -> Signal:
    q, c = query.location, candidate.location

    if q.coordinates and c.coordinates:
        metres = haversine_m(q.coordinates.lat, q.coordinates.lng, c.coordinates.lat, c.coordinates.lng)
        value = 0.5 ** (metres / params.distance_half_m)
        return Signal("location", available=True, value=value, detail=_distance_bucket(metres))

    if q.area_id and c.area_id:
        if q.area_id == c.area_id:
            if q.zone_id and c.zone_id and q.zone_id == c.zone_id:
                return Signal("location", True, params.same_zone_score, "same_zone")
            return Signal("location", True, params.same_area_score, "same_area")
        # "Nearby" is symmetric: it counts if either area lists the other.
        if c.area_id in nearby_areas.get(q.area_id, []) or q.area_id in nearby_areas.get(c.area_id, []):
            return Signal("location", True, params.adjacent_area_score, "adjacent_area")
        return Signal("location", True, params.other_area_score, "other_area")

    return Signal("location", available=False)


def _as_utc(moment: datetime) -> datetime:
    from datetime import UTC

    return moment.replace(tzinfo=UTC) if moment.tzinfo is None else moment


def time_factor(lost_at: datetime, found_at: datetime, params: ScoringParams) -> float:
    gap = _as_utc(found_at) - _as_utc(lost_at)
    if gap < -timedelta(hours=params.early_tolerance_hours):
        return params.early_factor
    gap_days = max(0.0, gap / timedelta(days=1))
    if gap_days <= params.grace_days:
        return 1.0
    progress = min(1.0, (gap_days - params.grace_days) / (params.late_days - params.grace_days))
    return 1.0 - (1.0 - params.late_factor) * progress