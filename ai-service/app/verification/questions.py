"""Fixed question bank. Round 1 uses these (no LLM); later rounds fall back to them if needed."""

GENERIC = [
    "Describe any scratches, marks, stickers or damage on the item.",
    "Where and roughly when did you lose it?",
]

BY_CATEGORY = {
    "phone": ["What is on the lock screen or wallpaper?", "Describe the case, cover or anything attached to the phone."],
    "laptop_tablet": ["What stickers, skins or marks are on the outside?", "What does the wallpaper or login screen look like?"],
    "wallet_purse": ["What cards or papers are inside, and in which pockets?", "Describe the material and any wear on it."],
    "keys": ["How many keys are there, and what do they look like?", "What is attached to the keyring?"],
    "bag": ["What items are inside, and in which compartments?", "Describe any tags, patches or repairs."],
    "id_cards": ["What name and institution are printed on it?", "What else was kept together with the card?"],
    "clothing": ["What size, brand or label does it have?", "Describe any stains, tears or repairs, and where they are."],
    "jewellery_accessories": ["Describe any engraving, stones or clasp.", "Is there any damage or repair?"],
    "books_stationery": ["What name or notes are written inside?", "Describe any highlighting, bookmarks or loose papers."],
    "other_electronics": ["What brand and model is it, and what marks does it have?", "Which accessories or cables go with it?"],
    "water_bottle": ["What stickers, dents or marks does it have?", "What does the lid or cap look like?"],
    "other": ["Describe features only the owner would know.", "What was inside, attached to or stored with it?"],
}

# Used to top up adaptive rounds when the model's questions are unusable. Order matters: the first
# ones not asked yet are used.
FALLBACK_POOL = [
    "Describe any other feature of the item that was not visible in the listing photo.",
    "What was inside, attached to or stored with the item?",
    "Describe any wear, repair or damage in as much detail as you can.",
    "Describe anything written, printed or engraved on it.",
    "When did you last use it, and what were you doing?",
    "Is there anything unusual about it that someone else would not notice?",
]


def predefined_questions(category: str) -> list[str]:
    return [*BY_CATEGORY.get(category, BY_CATEGORY["other"]), *GENERIC]


def topic_vocabulary(category: str) -> str:
    """Every word a legitimate question may use, even if the finder's private text uses it too."""
    return " ".join([*predefined_questions(category), *FALLBACK_POOL, category.replace("_", " ")])
