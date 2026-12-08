"""Checks that do not trust the model: its quotes must be real, and its questions must not leak."""

import re

from .questions import topic_vocabulary
from .rules import CONTRADICTED, NOT_ADDRESSED, SUPPORTED

_STOP = frozenset(
    ["that", "this", "with", "what", "were", "have", "your", "there", "which", "about", "would", "could", "their", "other", "item", "items", "describe", "please", "when", "where", "whose", "from", "into", "than", "then", "them", "they", "been", "does", "did", "not", "any", "also", "only", "some", "more", "most", "such", "very", "much", "many", "each"]
)


def normalize(text: str) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", text.casefold()))


def quote_is_real(quote: str | None, answers_text: str) -> bool:
    q = normalize(quote or "")
    return len(q) >= 3 and q in normalize(answers_text)


def apply_quote_check(
    statuses: dict[str, tuple[str, str | None]], answers_text: str, facts: dict[str, str]
) -> dict[str, str]:
    """A 'supported' or 'contradicted' finding needs evidence, or it is downgraded to not_addressed.

    The evidence is a quote that (1) really appears in the claimant's answers and (2) is about the fact:
    it must share a distinctive word or number with it. (1) stops invented evidence; (2) stops a model
    that was talked into agreeing from "proving" a fact by quoting the injected instruction itself.
    The price is that a pure synonym ("puppy" for "dog") is not accepted, which only ever sends a
    claim to another round or to an admin, never to a wrong verdict.
    """
    out = {}
    for fact_id, (status, quote) in statuses.items():
        if status not in (SUPPORTED, CONTRADICTED):
            out[fact_id] = NOT_ADDRESSED
        elif quote_is_real(quote, answers_text) and content_tokens(quote or "") & content_tokens(facts.get(fact_id, "")):
            out[fact_id] = status
        else:
            out[fact_id] = NOT_ADDRESSED
    return out


def _stem(word: str) -> str:
    """Crude folding of plurals and -ed/-ing: puppies -> puppy, keys -> key, cracked -> crack, glass stays glass."""
    if len(word) > 5 and word.endswith("ing"):
        return word[:-3]
    if len(word) > 5 and word.endswith("ed"):
        return word[:-2]
    if len(word) > 4 and word.endswith("ies"):
        return word[:-3] + "y"
    if len(word) > 4 and word.endswith("s") and not word.endswith("ss"):
        return word[:-1]
    return word


def content_tokens(text: str) -> set[str]:
    tokens = set()
    for w in re.findall(r"[a-z0-9]+", text.casefold()):
        has_digit = any(c.isdigit() for c in w)
        if (has_digit and len(w) >= 3) or (w.isalpha() and len(w) >= 4 and w not in _STOP):
            tokens.add(_stem(w))
    return tokens


_STOP3 = frozenset(
    ["the", "and", "for", "are", "was", "you", "your", "how", "who", "why", "can", "has", "had", "but", "our", "out", "all", "one", "its", "not", "any", "did", "does", "use", "any", "off", "too", "she", "him", "her", "his", "yes", "may"]
)


def leak_tokens(text: str) -> set[str]:
    """Like content_tokens, but also keeps 3-letter words: "dog", "red" and "cat" are exactly the values
    a question must not give away. Only a short list of function words is ignored."""
    tokens = set()
    for w in re.findall(r"[a-z0-9]+", text.casefold()):
        has_digit = any(c.isdigit() for c in w)
        if (has_digit and len(w) >= 3) or (w.isalpha() and len(w) >= 3 and w not in _STOP and w not in _STOP3):
            tokens.add(_stem(w))
    return tokens


_YES_NO_START = re.compile(r"^(is|are|was|were|do|does|did|has|have|had|can|could|will|would|should)\b", re.IGNORECASE)


def looks_yes_no(question: str) -> bool:
    """A yes/no question tells a guesser what to say and proves little: reject them."""
    return bool(_YES_NO_START.match(question.strip()))


def is_about_a_fact(question: str, facts: list[str]) -> bool:
    """True if the question shares a word with one of the facts (after leaks are ruled out elsewhere, such a
    shared word is a feature name like "lock screen"). Questions that are not are decoys or off-topic."""
    return bool(leak_tokens(question) & set().union(*(leak_tokens(f) for f in facts))) if facts else False


def leaks_private(question: str, facts: list[str], category: str) -> bool:
    """True if the question uses a distinctive word or number from the private facts.

    Words that belong to the topic ("lock screen", "case") are allowed; they come from the fixed question
    bank. A false alarm only costs a fallback question, so this errs on the side of blocking.
    """
    secret = set().union(*(leak_tokens(f) for f in facts)) if facts else set()
    secret -= leak_tokens(topic_vocabulary(category))
    return bool(leak_tokens(question) & secret)
