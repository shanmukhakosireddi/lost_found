"""Question bank and vocabulary. The bank is the fallback when the model is unavailable or its questions
are unusable; it is also used to top up a tailored first round."""

GENERIC = [
    "Describe any scratches, marks, stickers or damage on the item, and where they are.",
    "Where and roughly when did you lose it?",
]

BY_CATEGORY = {
    "phone": [
        "What is on the lock screen or wallpaper?",
        "Describe the case, cover or anything attached to the phone.",
        "What is the make and colour of the phone, and is there a screen protector?",
        "What are the last four digits of the IMEI or serial number, if you know them?",
    ],
    "laptop_tablet": [
        "What stickers, skins or marks are on the outside?",
        "What does the wallpaper or login screen look like?",
        "What make and colour is it, and what size is the screen?",
        "Which charger, sleeve or accessories were with it?",
    ],
    "wallet_purse": [
        "What cards or papers are inside, and in which pockets?",
        "Describe the material and any wear on it.",
        "What colour and brand is it, and how does it close?",
        "Roughly how much cash or which coins were inside?",
    ],
    "keys": [
        "How many keys are there, and what do they look like?",
        "What is attached to the keyring?",
        "What do the keys open, and are any of them marked or colour coded?",
        "Describe the keyring itself: its shape, material and colour.",
    ],
    "bag": [
        "What items are inside, and in which compartments?",
        "Describe any tags, patches or repairs.",
        "What colour, brand and size is the bag?",
        "Describe the zips, straps or handles, and any wear on them.",
    ],
    "id_cards": [
        "What name and institution are printed on it?",
        "What else was kept together with the card?",
        "What does the photo or the layout of the card look like?",
        "Is there a lanyard, holder or cover with it, and what does it look like?",
    ],
    "clothing": [
        "What size, brand or label does it have?",
        "Describe any stains, tears or repairs, and where they are.",
        "What colour, pattern and fabric is it?",
        "What was in the pockets, or attached to it?",
    ],
    "jewellery_accessories": [
        "Describe any engraving, stones or clasp.",
        "Is there any damage or repair?",
        "What metal or material is it, and what colour?",
        "What is its shape and size, and how is it worn?",
    ],
    "books_stationery": [
        "What name or notes are written inside?",
        "Describe any highlighting, bookmarks or loose papers.",
        "What is the title or subject, and what does the cover look like?",
        "Describe the condition: wear, stains, torn pages or stickers.",
    ],
    "other_electronics": [
        "What brand and model is it, and what marks does it have?",
        "Which accessories or cables go with it?",
        "What colour is it, and are there any stickers or labels?",
        "What is the serial number, or any number printed on it, if you know it?",
    ],
    "water_bottle": [
        "What stickers, dents or marks does it have?",
        "What does the lid or cap look like?",
        "What colour, brand and size is the bottle?",
        "What material is it, and is there a strap or handle?",
    ],
    "other": [
        "Describe features only the owner would know.",
        "What was inside, attached to or stored with it?",
        "What colour, size and material is it?",
        "Describe any brand, label, writing or number on it.",
    ],
}

# Used to top up adaptive rounds when the model's questions are unusable. Order matters: the first
# ones not asked yet are used.
FALLBACK_POOL = [
    "Describe any other feature of the item that was not visible in the listing photo.",
    "What was inside, attached to or stored with the item?",
    "Describe any wear, repair or damage in as much detail as you can.",
    "Describe anything written, printed or engraved on it.",
    "What colour is it exactly, and are there any other colours on it?",
    "When did you last use it, and what were you doing?",
    "Is there anything unusual about it that someone else would not notice?",
]

# Words that NAME a feature of an item (not its value). A question may use these even when the finder's
# private text does too: "What is on the lock screen?" is fine, "Is it a dog?" is not, because "dog" is a
# value. Colours, brands, names and numbers are deliberately absent, so they stay protected.
ATTRIBUTE_WORDS = ["colour", "color", "brand", "make", "model", "size", "shape", "material", "pattern", "design", "logo", "label", "tag", "sticker", "skin", "case", "cover", "protector", "screen", "wallpaper", "lock", "home", "login", "keychain", "keyring", "charm", "strap", "lanyard", "holder", "clip", "zip", "zipper", "pocket", "compartment", "lining", "handle", "buckle", "button", "stitching", "engraving", "engraved", "initials", "name", "number", "digits", "serial", "imei", "scratch", "repair", "damage", "wear", "mark", "writing", "text", "printed", "cable", "charger", "earphones", "sleeve", "accessories", "contents", "photo", "picture", "image", "glass", "back", "front", "side", "corner", "edge", "top", "bottom", "inside", "outside", "condition", "battery", "SIM", "memory", "storage", "password"]


def predefined_questions(category: str) -> list[str]:
    return [*BY_CATEGORY.get(category, BY_CATEGORY["other"]), *GENERIC]


def topic_vocabulary(category: str) -> str:
    """Every word a legitimate question may use, even if the finder's private text uses it too."""
    return " ".join([*predefined_questions(category), *FALLBACK_POOL, category.replace("_", " "), *ATTRIBUTE_WORDS])
