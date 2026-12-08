"""Fits the PHOTO calibration curve from your own labelled photos and writes calibration.json.

Layout (kept out of git, see .gitignore):
    calibration-data/
        black-phone/   a.jpg  b.jpg  c.jpg     <- several photos of ONE item, from different angles
        blue-bottle/   1.jpg  2.jpg
        keys/          x.jpg  y.jpg
        ...            (at least 2 items, each with at least 2 photos)

Photos of the same item are "match" pairs; photos of different items are "non-match" pairs.
Run from ai-service/:   python -m scripts.fit_calibration calibration-data [--write]
Without --write it only prints the fitted curve. Only the two fitted numbers are ever committed.
"""

import argparse
import asyncio
import base64
import itertools
import json
import sys
from pathlib import Path

import httpx

from app.config import get_settings
from app.embeddings import Embedder, EmbeddingError
from app.scoring.fit import fit_logistic
from app.scoring.params import CALIBRATION_FILE
from app.scoring.signals import cosine

MIME = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}


def build_pairs(vectors: dict[str, list[list[float]]]) -> tuple[list[float], list[int]]:
    """vectors maps an item name to the embeddings of its photos. Returns (similarities, labels)."""
    xs: list[float] = []
    ys: list[int] = []
    for photos in vectors.values():
        for a, b in itertools.combinations(photos, 2):
            xs.append(cosine(a, b))
            ys.append(1)
    for (_, photos_a), (_, photos_b) in itertools.combinations(vectors.items(), 2):
        for a, b in itertools.product(photos_a, photos_b):
            xs.append(cosine(a, b))
            ys.append(0)
    return xs, ys


def find_photos(root: Path) -> dict[str, list[Path]]:
    items = {}
    for folder in sorted(p for p in root.iterdir() if p.is_dir()):
        photos = sorted(p for p in folder.iterdir() if p.suffix.lower() in MIME)
        if len(photos) >= 2:
            items[folder.name] = photos
    return items


async def embed_photo(embedder: Embedder, path: Path) -> list[float]:
    uri = f"data:{MIME[path.suffix.lower()]};base64,{base64.b64encode(path.read_bytes()).decode()}"
    message = [{"role": "user", "content": [{"type": "image_url", "image_url": {"url": uri}}]}]
    return await embedder._run({"messages": [message]})


async def main(folder: str, write: bool) -> int:
    items = find_photos(Path(folder))
    if len(items) < 2:
        print("Need at least 2 item folders, each with at least 2 photos.")
        return 1
    settings = get_settings()
    vectors: dict[str, list[list[float]]] = {}
    async with httpx.AsyncClient() as client:
        embedder = Embedder(settings, client)
        try:
            for name, photos in items.items():
                vectors[name] = [await embed_photo(embedder, p) for p in photos]
        except EmbeddingError as exc:
            print(f"Embedding failed ({exc.status}): {exc}")
            return 1
    xs, ys = build_pairs(vectors)
    same = [x for x, y in zip(xs, ys, strict=True) if y]
    diff = [x for x, y in zip(xs, ys, strict=True) if not y]
    print(f"{len(items)} items, {len(same)} match pairs, {len(diff)} non-match pairs")
    print(f"same item:      min {min(same):.3f}  mean {sum(same) / len(same):.3f}")
    print(f"different item: max {max(diff):.3f}  mean {sum(diff) / len(diff):.3f}")
    if len(same) < 10 or len(diff) < 10:
        print("Warning: fewer than 10 pairs of either kind; the fit will be rough.")
    try:
        curve = fit_logistic(xs, ys)
    except ValueError as exc:
        print(f"Could not fit: {exc}")
        return 1
    print(f"fitted image curve: k={curve.k:.2f}  c={curve.c:.3f}  (50% point at cosine {curve.c:.3f})")
    if write:
        data = json.loads(CALIBRATION_FILE.read_text(encoding="utf-8"))
        data["image"] = {"k": round(curve.k, 3), "c": round(curve.c, 4), "source": "fitted"}
        CALIBRATION_FILE.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
        print(f"wrote {CALIBRATION_FILE.name}")
    else:
        print("Dry run: pass --write to save it.")
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("folder")
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    sys.exit(asyncio.run(main(args.folder, args.write)))
