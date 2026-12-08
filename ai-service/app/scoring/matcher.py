"""Combines the signals into one explainable score. No model, no LLM: just arithmetic."""

from dataclasses import dataclass

from .params import ScoringParams
from .signals import Signal, location_signal, similarity_signal, time_factor


@dataclass(frozen=True)
class MatchResult:
    id: str
    score: float  # 0..1
    label: str  # "strong" | "possible" | "weak"
    signals: list[Signal]
    weights: dict[str, float]
    time_factor: float
    coverage: float  # share of the total weight that had data on both sides


def label_for(score: float, params: ScoringParams) -> str:
    if score >= params.strong_at:
        return "strong"
    if score >= params.possible_at:
        return "possible"
    return "weak"


def score_pair(query, candidate, nearby_areas: dict[str, list[str]], params: ScoringParams) -> MatchResult:
    signals = [
        similarity_signal("image", query.image_embedding, candidate.image_embedding, params.image_curve),
        location_signal(query, candidate, nearby_areas, params),
        similarity_signal("text", query.text_embedding, candidate.text_embedding, params.text_curve),
    ]
    present = [s for s in signals if s.available]
    coverage = sum(params.weights[s.name] for s in present)

    lost, found = (query, candidate) if query.kind == "lost" else (candidate, query)
    tf = time_factor(lost.occurred_at, found.occurred_at, params)

    if coverage == 0:
        score = 0.0
    else:
        # Weighted average over the signals that exist (weights re-scaled to sum to 1) ...
        base = sum(params.weights[s.name] * s.value for s in present) / coverage
        # ... discounted when little of the evidence was available, then adjusted for time.
        confidence = params.coverage_floor + (1.0 - params.coverage_floor) * coverage
        score = max(0.0, min(1.0, base * confidence * tf))

    return MatchResult(
        id=candidate.id,
        score=score,
        label=label_for(score, params),
        signals=signals,
        weights=params.weights,
        time_factor=tf,
        coverage=coverage,
    )


def rank(query, candidates, nearby_areas: dict[str, list[str]], params: ScoringParams, top_k: int, min_score: float):
    results = [score_pair(query, c, nearby_areas, params) for c in candidates]
    kept = [r for r in results if r.score >= min_score]
    # Highest score first; ties broken by id so the same input always gives the same order.
    kept.sort(key=lambda r: (-r.score, r.id))
    return kept[:top_k]