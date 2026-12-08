import math
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace as NS

import pytest

from app.scoring.fit import fit_logistic
from app.scoring.matcher import label_for, rank, score_pair
from app.scoring.params import Logistic, ScoringParams, load_params
from app.scoring.signals import cosine, haversine_m, location_signal, logistic, time_factor

P = ScoringParams()
T0 = datetime(2026, 3, 1, 12, 0, tzinfo=UTC)


def report(kind="lost", image=None, text=None, area=None, zone=None, coords=None, at=T0, id="r"):
    return NS(
        id=id,
        kind=kind,
        occurred_at=at,
        image_embedding=image,
        text_embedding=text,
        location=NS(
            area_id=area,
            zone_id=zone,
            coordinates=NS(lat=coords[0], lng=coords[1]) if coords else None,
        ),
    )


def test_cosine_known_values():
    assert cosine([1, 0], [1, 0]) == pytest.approx(1.0)
    assert cosine([1, 0], [0, 1]) == pytest.approx(0.0)
    assert cosine([1, 0], [-1, 0]) == pytest.approx(-1.0)
    assert cosine([1, 2, 3], [2, 4, 6]) == pytest.approx(1.0)
    assert cosine([0, 0], [1, 1]) == 0.0
    with pytest.raises(ValueError):
        cosine([1], [1, 2])


def test_haversine_known_distances():
    assert haversine_m(10, 20, 10, 20) == 0
    # one degree of latitude is about 111.2 km
    assert haversine_m(0, 0, 1, 0) == pytest.approx(111_195, rel=1e-3)
    # London to Paris is about 344 km
    assert haversine_m(51.5074, -0.1278, 48.8566, 2.3522) == pytest.approx(343_500, rel=5e-3)


def test_logistic_midpoint_monotonic_and_stable():
    curve = Logistic(k=10, c=0.6)
    assert logistic(0.6, curve) == pytest.approx(0.5)
    xs = [-1, -0.5, 0, 0.3, 0.6, 0.9, 1]
    ys = [logistic(x, curve) for x in xs]
    assert ys == sorted(ys)
    assert all(0 <= y <= 1 for y in ys)
    assert logistic(-1e6, curve) == 0.0 and logistic(1e6, curve) == 1.0  # no overflow


def test_location_with_coordinates_decays_with_distance():
    q = report(coords=(12.0, 77.0))
    near = report("found", coords=(12.0, 77.0))
    mid = report("found", coords=(12.0 + 150 / 111_195, 77.0))
    far = report("found", coords=(12.1, 77.0))
    a, b, c = (location_signal(q, x, {}, P) for x in (near, mid, far))
    assert a.value == pytest.approx(1.0)
    assert b.value == pytest.approx(0.5, rel=0.02)  # half-distance point
    assert c.value < 0.001
    assert (a.detail, c.detail) == ("very_close", "far")


def test_location_hierarchy():
    q = report(area="lib", zone="lib-1")
    nearby = {"lib": ["cafe"]}
    sig = lambda c: location_signal(q, c, nearby, P)
    assert sig(report("found", area="lib", zone="lib-1")).detail == "same_zone"
    assert sig(report("found", area="lib", zone="lib-2")).detail == "same_area"
    assert sig(report("found", area="lib")).detail == "same_area"
    assert sig(report("found", area="cafe")).detail == "adjacent_area"
    assert sig(report("found", area="gym")).detail == "other_area"
    assert sig(report("found")).available is False
    values = [sig(report("found", area=a, zone=z)).value for a, z in
              [("lib", "lib-1"), ("lib", "lib-2"), ("cafe", None), ("gym", None)]]
    assert values == sorted(values, reverse=True)


def test_adjacency_is_symmetric():
    q = report(area="cafe")
    c = report("found", area="lib")
    assert location_signal(q, c, {"lib": ["cafe"]}, P).detail == "adjacent_area"


def test_coordinates_beat_hierarchy_when_both_present():
    q = report(area="lib", coords=(12.0, 77.0))
    c = report("found", area="gym", coords=(12.0, 77.0))
    assert location_signal(q, c, {}, P).detail == "very_close"


def test_time_factor():
    f = lambda days: time_factor(T0, T0 + timedelta(days=days), P)
    assert f(0) == 1.0 and f(2.9) == 1.0
    assert f(10) < 1.0
    assert f(10) > f(20) > f(30)
    assert f(30) == pytest.approx(P.late_factor) and f(400) == pytest.approx(P.late_factor)
    # found slightly before the loss: times are approximate, so tolerated
    assert time_factor(T0, T0 - timedelta(hours=6), P) == 1.0
    # found well before it was lost: heavy penalty
    assert time_factor(T0, T0 - timedelta(days=2), P) == P.early_factor
    # naive datetimes are treated as UTC rather than crashing
    assert time_factor(T0.replace(tzinfo=None), T0, P) == 1.0


def test_missing_signals_rescale_weights():
    a = [1.0, 0.0]
    q = report("lost", image=a)
    c = report("found", image=a, id="c")
    only_image = score_pair(q, c, {}, P)
    assert only_image.coverage == pytest.approx(0.40)
    assert [s.name for s in only_image.signals if s.available] == ["image"]
    # base is the image value alone (weights rescaled), reduced by the coverage discount
    img = logistic(1.0, P.image_curve)
    confidence = P.coverage_floor + (1 - P.coverage_floor) * 0.40
    assert only_image.score == pytest.approx(img * confidence)


def test_no_signals_scores_zero():
    r = score_pair(report("lost"), report("found", id="c"), {}, P)
    assert r.score == 0 and r.coverage == 0 and r.label == "weak"


def test_full_evidence_outranks_single_strong_signal():
    a = [1.0, 0.0]
    q = report("lost", image=a, text=a, area="lib", zone="z1")
    full = report("found", image=a, text=a, area="lib", zone="z1", id="full")
    one = report("found", image=a, id="one")
    assert score_pair(q, full, {}, P).score > score_pair(q, one, {}, P).score


def test_perfect_match_is_strong_and_unrelated_is_weak():
    a, b = [1.0, 0.0], [0.0, 1.0]
    q = report("lost", image=a, text=a, area="lib", zone="z1")
    good = score_pair(q, report("found", image=a, text=a, area="lib", zone="z1", id="g"), {}, P)
    bad = score_pair(q, report("found", image=b, text=b, area="gym", id="b"), {}, P)
    assert good.label == "strong" and good.score > 0.9
    assert bad.label == "weak" and bad.score < 0.2


def test_raising_any_signal_never_lowers_score():
    base_vec = [1.0, 0.0]
    q = report("lost", image=base_vec, text=base_vec, area="lib", zone="z1")

    def score(img_angle, txt_angle, area):
        c = report(
            "found",
            image=[math.cos(img_angle), math.sin(img_angle)],
            text=[math.cos(txt_angle), math.sin(txt_angle)],
            area=area,
            id="c",
        )
        return score_pair(q, c, {}, P).score

    angles = [math.pi / 2, math.pi / 3, math.pi / 6, 0.0]  # increasingly similar
    for fixed in range(len(angles)):
        s_img = [score(a, angles[fixed], "lib") for a in angles]
        s_txt = [score(angles[fixed], a, "lib") for a in angles]
        assert s_img == sorted(s_img) and s_txt == sorted(s_txt)
    assert score(0.5, 0.5, "gym") <= score(0.5, 0.5, "lib")


def test_query_kind_does_not_change_the_time_direction():
    a = [1.0, 0.0]
    lost = report("lost", image=a, at=T0)
    found = report("found", image=a, at=T0 + timedelta(days=1), id="f")
    forward = score_pair(lost, found, {}, P)  # query is the lost one
    swapped = score_pair(found, report("lost", image=a, at=T0, id="l"), {}, P)  # query is found
    assert forward.time_factor == swapped.time_factor == 1.0
    early = report("found", image=a, at=T0 - timedelta(days=3), id="f2")
    assert score_pair(lost, early, {}, P).time_factor == P.early_factor


def test_rank_orders_filters_and_is_deterministic():
    a = [1.0, 0.0]
    q = report("lost", image=a, area="lib")
    cands = [
        report("found", image=[0.6, 0.8], area="lib", id="mid"),
        report("found", image=a, area="lib", id="best"),
        report("found", image=[0.0, 1.0], area="gym", id="worst"),
        report("found", image=a, area="lib", id="best2"),  # same score as "best"
    ]
    out = rank(q, cands, {}, P, top_k=10, min_score=0.0)
    assert [r.id for r in out][:2] == ["best", "best2"]  # tie broken by id
    assert out[-1].id == "worst"
    assert [r.id for r in rank(q, cands, {}, P, top_k=1, min_score=0.0)] == ["best"]
    assert "worst" not in [r.id for r in rank(q, cands, {}, P, top_k=10, min_score=0.5)]
    assert [r.id for r in rank(q, list(reversed(cands)), {}, P, 10, 0.0)] == [r.id for r in out]


def test_label_thresholds():
    assert label_for(0.75, P) == "strong"
    assert label_for(0.74, P) == "possible"
    assert label_for(0.50, P) == "possible"
    assert label_for(0.49, P) == "weak"


def test_weights_sum_to_one_and_image_and_location_lead():
    assert sum(P.weights.values()) == pytest.approx(1.0)
    assert P.weights["text"] < P.weights["location"] <= P.weights["image"]


def test_load_params_reads_calibration_file(tmp_path):
    default = load_params()
    assert default.image_curve.source == "default"
    f = tmp_path / "c.json"
    f.write_text('{"image": {"k": 20, "c": 0.5, "source": "fitted"}}', encoding="utf-8")
    p = load_params(f)
    assert (p.image_curve.k, p.image_curve.c, p.image_curve.source) == (20.0, 0.5, "fitted")
    assert p.text_curve == ScoringParams().text_curve  # missing entry falls back to default


def test_fit_logistic_recovers_a_separating_curve():
    same = [0.85, 0.9, 0.8, 0.95, 0.88, 0.78]
    diff = [0.3, 0.45, 0.5, 0.35, 0.55, 0.4]
    curve = fit_logistic(same + diff, [1] * len(same) + [0] * len(diff))
    assert curve.source == "fitted" and curve.k > 0
    assert 0.55 < curve.c < 0.8  # 50% point lies between the two groups
    assert logistic(0.9, curve) > 0.9 and logistic(0.4, curve) < 0.1


def test_fit_logistic_rejects_bad_input():
    with pytest.raises(ValueError):
        fit_logistic([0.9, 0.8], [1, 1])  # one class only
    with pytest.raises(ValueError):
        fit_logistic([0.9], [1, 0])  # length mismatch
    with pytest.raises(ValueError):
        fit_logistic([0.2, 0.3, 0.8, 0.9], [1, 1, 0, 0])  # matches score LOWER than non-matches


def test_calibration_script_builds_labelled_pairs():
    from scripts.fit_calibration import build_pairs

    vectors = {"phone": [[1.0, 0.0], [0.9, 0.1], [1.0, 0.1]], "bottle": [[0.0, 1.0], [0.1, 1.0]]}
    xs, ys = build_pairs(vectors)
    assert ys.count(1) == 3 + 1  # C(3,2) phone pairs + C(2,2) bottle pair
    assert ys.count(0) == 3 * 2  # every phone photo against every bottle photo
    same = [x for x, y in zip(xs, ys, strict=True) if y]
    diff = [x for x, y in zip(xs, ys, strict=True) if not y]
    assert min(same) > max(diff)
