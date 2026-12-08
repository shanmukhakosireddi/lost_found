"""Shows the opening and follow-up questions the real model writes, for invented items.

Run from ai-service/ with the venv:  python -m scripts.check_questions
Needs OPENROUTER_API_KEY and VERIFY_MODEL in .env. Costs a few model calls. No real data is used.
"""

import asyncio

import httpx

from app.config import get_settings
from app.verification import service
from app.verification.facts import split_facts
from app.verification.guards import leaks_private
from app.verification.llm import OpenRouterLLM

ITEMS = [
    ("phone", "dog photo on lock screen, IMEI ends 4417, small crack on the back glass, green silicone case"),
    ("id_cards", "red lanyard with a small brass bell, card holder has a folded 10 rupee note, photo shows a boy with glasses"),
    ("keys", "three keys, one with blue rubber cap, tiny silver compass keychain, Hyundai fob with a chipped corner"),
    ("bag", "black backpack, left strap torn and stitched with white thread, inside a yellow notebook and a steel bottle, name tag says R Verma"),
]


async def main() -> None:
    async with httpx.AsyncClient() as http:
        llm = OpenRouterLLM(get_settings(), http)
        for category, details in ITEMS:
            facts = split_facts(details)
            qs = await service.first_round(llm, category, details)
            print(f"\n== {category}: {len(qs)} opening questions")
            for q in qs:
                print("  -", q)
            assert not any(leaks_private(q, facts, category) for q in qs), "a question leaks a value"
        # a vague claimant: what does round 2 look like?
        category, details = ITEMS[0]
        rounds = [(["What is on the lock screen or wallpaper?", "Describe the case, cover or anything attached to the phone."], ["A picture of something nice", "Just a normal case"])]
        result = await service.evaluate(llm, category, details, rounds, 3)
        print(f"\n== phone, vague answers -> {result.outcome}; follow-ups:")
        for q in result.next_questions:
            print("  -", q)


asyncio.run(main())
