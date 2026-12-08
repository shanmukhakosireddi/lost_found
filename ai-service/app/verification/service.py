"""One evaluation: facts -> model finds support/contradiction -> guards -> rules -> next questions."""

from dataclasses import dataclass, field

from .facts import split_facts
from .guards import apply_quote_check, is_about_a_fact, leaks_private, looks_yes_no
from .prompts import (
    EVALUATE_SCHEMA,
    EVALUATE_SYSTEM,
    PROMPT_VERSION,
    QUESTIONS_SCHEMA,
    QUESTIONS_SYSTEM,
    START_SYSTEM,
    evaluate_user_prompt,
    questions_user_prompt,
    start_user_prompt,
)
from .questions import FALLBACK_POOL, predefined_questions
from .rules import NOT_ADDRESSED, SUPPORTED, Rules, decide

DEFAULT_RULES = Rules()
QUESTIONS_PER_ROUND = 4
FIRST_ROUND_QUESTIONS = 6  # tailored ones first, topped up from the fixed bank
FIRST_ROUND_TAILORED = 5
MAX_DECOYS = 2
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
        result.next_questions = await _next_questions(llm, category, list(facts.values()), unconfirmed, asked, rounds)
    return result


def _row(fid, text, status, quote):
    return {"id": fid, "text": text, "status": status, "quote": quote}


async def _generate(llm, system, user, name, all_facts, category, taken, want, aim_facts, max_decoys) -> list[str]:
    """Asks the model for questions and keeps only the usable ones. Never raises: failure means "none".

    Usable means: short, new, not yes/no, no value from the private details, and about one of `aim_facts`.
    Up to `max_decoys` questions may be about something else on purpose: they keep a guesser from working
    out which features the finder listed.
    """
    try:
        raw = await llm.complete_json(system, user, name, QUESTIONS_SCHEMA)
        candidates = raw.get("questions") if isinstance(raw.get("questions"), list) else []
    except Exception as exc:  # noqa: BLE001 - any failure here just means "use the fixed questions"
        print(f"question generation failed, using fixed questions: {type(exc).__name__}: {exc}")
        return []
    ids = {f"f{i + 1}": text for i, text in enumerate(aim_facts)}
    covered: set[str] = set()
    chosen: list[str] = []
    decoys = 0
    for item in candidates:
        # The model names the fact each question is about (or "decoy"); a bare string is also accepted.
        q, target = (item.get("question"), item.get("fact")) if isinstance(item, dict) else (item, None)
        if not isinstance(q, str):
            continue
        q = " ".join(q.split())
        # The leak check runs against ALL private facts, not only the unconfirmed ones.
        if not q or len(q) > MAX_QUESTION_CHARS or _norm(q) in taken or looks_yes_no(q) or leaks_private(q, all_facts, category):
            continue
        if target in ids:
            # One question per fact, and it must really be about that fact. Anything else is a decoy.
            if target in covered:
                continue
            if is_about_a_fact(q, [ids[target]]):
                covered.add(target)
            elif decoys >= max_decoys:
                continue
            else:
                decoys += 1
        elif not is_about_a_fact(q, aim_facts):
            if decoys >= max_decoys:
                continue
            decoys += 1
        taken.add(_norm(q))
        chosen.append(q)
        if len(chosen) == want:
            break
    return chosen


async def first_round(llm, category: str, private_details: str, rules: Rules = DEFAULT_RULES) -> list[str]:
    """Opening questions: tailored to the features behind the finder's details, topped up from the fixed bank.

    Falls back to the fixed bank alone when there is nothing to tailor on or the model fails.
    """
    facts = split_facts(private_details)
    taken: set[str] = set()
    chosen: list[str] = []
    if len(facts) >= rules.min_facts:
        chosen = await _generate(llm, START_SYSTEM, start_user_prompt(category, facts, FIRST_ROUND_TAILORED), "start", facts, category, taken, FIRST_ROUND_TAILORED, facts, MAX_DECOYS)
    # Top up from the fixed bank; its "where and when did you lose it?" question comes last on purpose.
    for q in predefined_questions(category):
        if len(chosen) == FIRST_ROUND_QUESTIONS:
            break
        if _norm(q) not in taken:
            taken.add(_norm(q))
            chosen.append(q)
    return chosen


async def _next_questions(llm, category, all_facts, unconfirmed, asked, rounds=()) -> list[str]:
    taken = {_norm(q) for q in asked}
    chosen = await _generate(
        llm,
        QUESTIONS_SYSTEM,
        questions_user_prompt(category, unconfirmed, asked, QUESTIONS_PER_ROUND, rounds),
        "questions",
        all_facts,
        category,
        taken,
        QUESTIONS_PER_ROUND,
        unconfirmed,
        1,
    )
    for q in FALLBACK_POOL:
        if len(chosen) == QUESTIONS_PER_ROUND:
            break
        if _norm(q) not in taken:
            taken.add(_norm(q))
            chosen.append(q)
    return chosen
