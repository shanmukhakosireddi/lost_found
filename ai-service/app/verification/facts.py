import re

MAX_FACTS = 8
_SPLIT = re.compile(r"[\n;,.]+")


def split_facts(private_details: str) -> list[str]:
    """The finder's free text as separate facts ("blue case, dog photo; IMEI ends 4417" -> 3 facts).

    Deterministic on purpose: the ids f1, f2... the rules count must not depend on a model.
    """
    parts = [re.sub(r"\s+", " ", p).strip() for p in _SPLIT.split(private_details or "")]
    seen: set[str] = set()
    facts = []
    for p in parts:
        if len(p) >= 3 and p.casefold() not in seen:
            seen.add(p.casefold())
            facts.append(p)
    return facts[:MAX_FACTS]
