"""One evaluation: facts -> model finds support/contradiction -> guards -> rules -> next questions."""

from dataclasses import dataclass, field

from .facts import split_facts
from .guards import apply_quote_check, leaks_private
from .prompts import (
    EVALUATE_SCHEMA,
    EVALUATE_SYSTEM,
    PROMPT_VERSION,
    QUESTIONS_SCHEMA,
    QUESTIONS_SYSTEM,
    evaluate_user_prompt,
    questions_user_prompt,
)
from .questions import FALLBACK_POOL
from .rules import NOT_ADDRESSED, SUPPORTED, Rules, decide

DEFAULT_RULES = Rules()
QUESTIONS_PER_ROUND = 3
MAX_QUESTION_CHARS = 200


@dataclass
class Evaluation:
    outcome: str
    reason: str
    facts: list[dict] = field(default_factory=list)  # [{id, text, status, quote}] for the audit trail
    next_questions: list[str] = field(default_factory=list)
    prompt_version: str = PROMPT_VERSION


def _norm(q: str) -> str:
    return " ".join(q.casefold().split())


async def evaluate(llm, category: str, private_details: str, rounds, rounds_left: int, rules: Rules = DEFAULT_RULES):
    """`rounds` is [(questions, answers), ...] for every round so far. Never raises on a bad model answer."""
    facts = {f"f{i + 1}": text for i, text in enumerate(split_facts(private_details))}
    if len(facts) < rules.min_facts:
        outcome, reason = decide({k: NOT_ADDRESSED for k in facts}, rounds_left, rules)
        return Evaluation(outcome, reason, [_row(k, t, NOT_ADDRESSED, None) for k, t in facts.items()])

    raw = await llm.complete_json(EVALUATE_SYSTEM, evaluate_user_prompt(facts, rounds), "evaluation", EVALUATE_SCHEMA)
    found = {}
    for item in raw.get("facts", []) if isinstance(raw.get("facts"), list) else []:
        if isinstance(item, dict) and item.get("id") in facts and isinstance(item.get("status"), str):
            quote = item.get("quote") if isinstance(item.get("quote"), str) else None
            found.setdefault(item["id"], (item["status"], quote))  # first answer for an id wins
    answers_text = "\n".join(a for _, answers in rounds for a in answers)
    statuses = apply_quote_check({fid: found.get(fid, (NOT_ADDRESSED, None)) for fid in facts}, answers_text, facts)

    outcome, reason = decide(statuses, rounds_left, rules)
    rows = [_row(fid, facts[fid], statuses[fid], found.get(fid, (None, None))[1] if statuses[fid] != NOT_ADDRESSED else None) for fid in facts]
    result = Evaluation(outcome, reason, rows)
    if outcome == "needs_more":
        unconfirmed = [facts[fid] for fid in facts if statuses[fid] != SUPPORTED]
        asked = [q for questions, _ in rounds for q in questions]
        result.next_questions = await _next_questions(llm, category, list(facts.values()), unconfirmed, asked)
    return result


def _row(fid, text, status, quote):
    return {"id": fid, "text": text, "status": status, "quote": quote}


async def _next_questions(llm, category, all_facts, unconfirmed, asked) -> list[str]:
    taken = {_norm(q) for q in asked}
    chosen: list[str] = []
    try:
        raw = await llm.complete_json(
            QUESTIONS_SYSTEM,
            questions_user_prompt(category, unconfirmed, asked, QUESTIONS_PER_ROUND),
            "questions",
            QUESTIONS_SCHEMA,
        )
        candidates = raw.get("questions") if isinstance(raw.get("questions"), list) else []
    except Exception as exc:  # noqa: BLE001 - any failure here just means "use the fixed questions"
        print(f"question generation failed, using fixed questions: {type(exc).__name__}")
        candidates = []
    for q in candidates:
        if not isinstance(q, str):
            continue
        q = " ".join(q.split())
        # The leak check runs against ALL private facts, not only the unconfirmed ones.
        if not q or len(q) > MAX_QUESTION_CHARS or _norm(q) in taken or leaks_private(q, all_facts, category):
            continue
        taken.add(_norm(q))
        chosen.append(q)
        if len(chosen) == QUESTIONS_PER_ROUND:
            return chosen
    for q in FALLBACK_POOL:
        if _norm(q) not in taken:
            taken.add(_norm(q))
            chosen.append(q)
            if len(chosen) == QUESTIONS_PER_ROUND:
                break
    return chosen
