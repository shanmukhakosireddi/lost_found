"""Fits a calibration curve to labelled pairs, in pure Python (no numpy needed)."""

import math

from .params import Logistic


def _sigmoid(z: float) -> float:
    if z >= 0:
        return 1.0 / (1.0 + math.exp(-z))
    e = math.exp(z)
    return e / (1.0 + e)


def fit_logistic(xs: list[float], ys: list[int], *, l2: float = 1e-2, iterations: int = 100) -> Logistic:
    """Logistic regression p = sigmoid(a*x + b) by Newton's method, returned as (k=a, c=-b/a).

    A small L2 penalty on `a` keeps the fit finite when the two classes separate perfectly.
    `xs` are raw cosine similarities, `ys` are 1 for "same item" and 0 for "different item".
    """
    if len(xs) != len(ys) or not xs:
        raise ValueError("need the same, non-zero number of values and labels")
    if len(set(ys)) < 2:
        raise ValueError("need at least one matching and one non-matching pair")

    a, b = 1.0, 0.0
    for _ in range(iterations):
        grad_a = grad_b = h_aa = h_ab = h_bb = 0.0
        for x, y in zip(xs, ys, strict=True):
            p = _sigmoid(a * x + b)
            residual = p - y
            weight = p * (1.0 - p)
            grad_a += residual * x
            grad_b += residual
            h_aa += weight * x * x
            h_ab += weight * x
            h_bb += weight
        grad_a += l2 * a
        h_aa += l2
        det = h_aa * h_bb - h_ab * h_ab
        if abs(det) < 1e-12:
            break
        step_a = (h_bb * grad_a - h_ab * grad_b) / det
        step_b = (-h_ab * grad_a + h_aa * grad_b) / det
        a -= max(-10.0, min(10.0, step_a))
        b -= max(-10.0, min(10.0, step_b))
        if max(abs(step_a), abs(step_b)) < 1e-9:
            break

    if a <= 0:
        raise ValueError("matching pairs did not score higher than non-matching pairs")
    return Logistic(k=a, c=-b / a, source="fitted")