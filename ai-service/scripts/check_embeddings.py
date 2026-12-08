"""Calls the REAL Cloudflare Workers AI embedding model once to confirm the integration works.

Run from ai-service/:  python -m scripts.check_embeddings
Needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in ai-service/.env. Prints similarities only,
never a key. Uses a few generated images, so nothing needs to be uploaded anywhere.
"""

import asyncio
import base64
import struct
import sys
import zlib

import httpx

from app.config import get_settings
from app.embeddings import Embedder, EmbeddingError
from app.scoring.signals import cosine


def png(pixel, size=64) -> bytes:
    """A tiny PNG (standard library only). `pixel(x, y)` returns an (r, g, b) tuple."""
    raw = b"".join(
        b"\x00" + b"".join(bytes(pixel(x, y)) for x in range(size)) for y in range(size)
    )

    def chunk(kind: bytes, data: bytes) -> bytes:
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    header = struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


def data_uri(image: bytes) -> str:
    return "data:image/png;base64," + base64.b64encode(image).decode()


async def embed_image(embedder: Embedder, image: bytes) -> list[float]:
    message = [{"role": "user", "content": [{"type": "image_url", "image_url": {"url": data_uri(image)}}]}]
    return await embedder._run({"messages": [message]})


async def main() -> int:
    settings = get_settings()
    async with httpx.AsyncClient() as client:
        embedder = Embedder(settings, client)
        try:
            red = png(lambda x, y: (200, 30, 30))
            red_dots = png(lambda x, y: (200, 30, 30) if (x + y) % 9 else (180, 20, 20))
            blue_stripes = png(lambda x, y: (20, 40, 200) if (x // 8) % 2 else (240, 240, 240))
            v_red, v_red2, v_blue = [await embed_image(embedder, i) for i in (red, red_dots, blue_stripes)]
            texts = [  # same category on purpose: that is what matching compares
                "black iPhone with a cracked screen corner",
                "found a black smartphone, screen cracked at the corner",
                "white Samsung with a floral case, no cracks",
            ]
            t1, t2, t3 = [await embedder.embed_text(t) for t in texts]
        except EmbeddingError as exc:
            print(f"FAILED ({exc.status}): {exc}")
            return 1

    print(f"model={settings.embedding_model} dimensions={len(v_red)} (expected {settings.embedding_dimensions})")
    print(f"image  red vs red-with-dots : {cosine(v_red, v_red2):.3f}")
    print(f"image  red vs blue-stripes  : {cosine(v_red, v_blue):.3f}")
    print(f"text   same phone, reworded: {cosine(t1, t2):.3f}")
    print(f"text   phone vs other phone : {cosine(t1, t3):.3f}")
    print(f"cross  image red vs text    : {cosine(v_red, t3):.3f}  (not used by matching)")
    ok = cosine(v_red, v_red2) > cosine(v_red, v_blue) and cosine(t1, t2) > cosine(t1, t3)
    print("ORDERING OK" if ok else "ORDERING UNEXPECTED")
    return 0 if ok else 2


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
