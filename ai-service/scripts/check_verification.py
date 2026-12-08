"""Runs the REAL ownership-verification model on three made-up claims and prints what it decides.

Run from ai-service/:  python -m scripts.check_verification
Needs OPENROUTER_API_KEY and VERIFY_MODEL in ai-service/.env. Uses invented data only.
Expected: the true owner is verified (or asked more), the guesser is NOT verified, the person who
describes a different phone is rejected (or asked more). If not, the prompt or rules need work.
"""

import asyncio
import sys

import httpx

from app.config import get_settings
from app.verification import service
from app.verification.llm import OpenRouterLLM, VerificationError
from app.verification.questions import predefined_questions

PRIVATE = "dog photo on lock screen, IMEI ends 4417, small crack on the back glass, green silicone case"
QUESTIONS = predefined_questions("phone")  # what the claimant is really asked in round 1

CLAIMS = {
    "true owner": [
        "My lock screen is a photo of my dog, a brown labrador.",
        "It is in a green silicone case, with a loop on the corner.",
        "Library, yesterday afternoon.",
        "There is a small crack at the back, near the camera.",
    ],
    "guesser (generic answers)": [
        "I think it is just a normal wallpaper.",
        "A black case, probably.",
        "I lost it in the library yesterday.",
        "A few scratches, nothing special.",
    ],
    "someone describing a different phone": [
        "My lock screen is a photo of my cat.",
        "It has a red leather case.",
        "Canteen, two days ago.",
        "The screen is cracked at the top.",
    ],
}


async def main() -> int:
    settings = get_settings()
    if not (settings.openrouter_api_key.get_secret_value() and settings.verify_model):
        print("Set OPENROUTER_API_KEY and VERIFY_MODEL in ai-service/.env first.")
        return 1
    print(f"model={settings.verify_model} zdr={settings.openrouter_zdr}\n")
    async with httpx.AsyncClient() as client:
        llm = OpenRouterLLM(settings, client)
        for name, answers in CLAIMS.items():
            try:
                result = await service.evaluate(llm, "phone", PRIVATE, [(QUESTIONS, answers)], rounds_left=3)
            except VerificationError as exc:
                print(f"{name}: FAILED ({exc.status}): {exc}")
                return 1
            print(f"== {name}: {result.outcome} ({result.reason})")
            for f in result.facts:
                quote = f" <- {f['quote']!r}" if f["quote"] else ""
                print(f"   {f['status']:14s} {f['text']}{quote}")
            for q in result.next_questions:
                print(f"   next question: {q}")
            print()
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
