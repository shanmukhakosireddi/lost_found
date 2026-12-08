"""The decision. Plain counting over what the model found; nothing here asks a model for a verdict."""

from dataclasses import dataclass

SUPPORTED, CONTRADICTED, NOT_ADDRESSED = "supported", "contradicted", "not_addressed"


@dataclass(frozen=True)
class Rules:
    # With fewer distinct private facts than this, a guess is too likely to hit one: a human decides.
    min_facts: int = 2
    verify_supported: int = 2  # supported facts needed to verify, with no contradiction at all
    reject_contradicted: int = 2  # contradicted facts needed to reject (and at least as many as supported)


def decide(statuses: dict[str, str], rounds_left: int, rules: Rules = Rules()) -> tuple[str, str]:
    """Returns (outcome, reason). outcome: verified | rejected | inconclusive | needs_more."""
    if len(statuses) < rules.min_facts:
        return "inconclusive", "too_few_details"
    supported = sum(1 for s in statuses.values() if s == SUPPORTED)
    contradicted = sum(1 for s in statuses.values() if s == CONTRADICTED)
    if contradicted >= rules.reject_contradicted and contradicted >= supported:
        return "rejected", "contradicted"
    if contradicted == 0 and supported >= rules.verify_supported:
        return "verified", "enough_supported"
    if rounds_left > 0:
        return "needs_more", "needs_more"
    return "inconclusive", "exhausted"
