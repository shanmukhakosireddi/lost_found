"""Every tunable number of the matching algorithm lives here, in one place.

The weights, location scores and time factors are starting values chosen by judgement, not
measured. The two calibration curves are loaded from calibration.json, which says in its
"source" field whether the numbers are untouched defaults or were fitted on labelled pairs.
"""

import json
from dataclasses import dataclass, field
from pathlib import Path

CALIBRATION_FILE = Path(__file__).with_name("calibration.json")


@dataclass(frozen=True)
class Logistic:
    """Maps a raw cosine similarity x to 0..1: 1 / (1 + exp(-k * (x - c))). c is the 50% point."""

    k: float
    c: float
    source: str = "default"


@dataclass(frozen=True)
class ScoringParams:
    # Photo and location lead; the description is supporting evidence (CLAUDE.md).
    weights: dict[str, float] = field(
        default_factory=lambda: {"image": 0.40, "location": 0.35, "text": 0.25}
    )
    image_curve: Logistic = Logistic(k=12.0, c=0.75)
    text_curve: Logistic = Logistic(k=25.0, c=0.80)

    # Location. With coordinates the score halves every `distance_half_m` metres. Without them the
    # venue hierarchy decides.
    distance_half_m: float = 150.0
    same_zone_score: float = 1.0
    same_area_score: float = 0.75
    adjacent_area_score: float = 0.45
    other_area_score: float = 0.10

    # A match backed by few signals is discounted: score *= floor + (1 - floor) * coverage, where
    # coverage is the share of the total weight that had data on both sides.
    coverage_floor: float = 0.6

    # Time. Found within `grace_days` after the loss costs nothing; the factor then falls linearly to
    # `late_factor` at `late_days`. Found before it was lost (beyond `early_tolerance_hours`, since
    # times are approximate) is heavily penalised.
    grace_days: float = 3.0
    late_days: float = 30.0
    late_factor: float = 0.7
    early_tolerance_hours: float = 12.0
    early_factor: float = 0.5

    strong_at: float = 0.75
    possible_at: float = 0.50


def load_params(path: Path = CALIBRATION_FILE) -> ScoringParams:
    data = json.loads(path.read_text(encoding="utf-8"))
    base = ScoringParams()

    def curve(name: str, fallback: Logistic) -> Logistic:
        entry = data.get(name)
        if not entry:
            return fallback
        return Logistic(k=float(entry["k"]), c=float(entry["c"]), source=str(entry.get("source", "default")))

    return ScoringParams(image_curve=curve("image", base.image_curve), text_curve=curve("text", base.text_curve))