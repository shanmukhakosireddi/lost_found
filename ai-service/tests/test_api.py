import base64
import json

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.config import Settings, get_settings
from app.embeddings import TEXT_PREFIX, Embedder, EmbeddingError, check_image_url
from app.main import app


@pytest.fixture
def anyio_backend():
    return "asyncio"  # trio is not installed


TOKEN = "t" * 40
CLOUD = "democloud"
IMG_URL = f"https://res.cloudinary.com/{CLOUD}/image/upload/lost-found/v1/abc.jpg"
DIMS = 8
PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 32


def make_settings(**over) -> Settings:
    base = {
        "cloudflare_account_id": "acct",
        "cloudflare_api_token": SecretStr("cf-secret-token"),
        "internal_token": SecretStr(TOKEN),
        "cloudinary_cloud_name": CLOUD,
        "embedding_dimensions": DIMS,
    }
    base.update(over)
    return Settings(_env_file=None, **base)


class FakeCloud:
    """Stands in for both Cloudinary (GET) and Cloudflare (POST)."""

    def __init__(self, cf_status=200, image_status=200, image_type="image/png", image=PNG, vec=None):
        self.calls: list[httpx.Request] = []
        self.cf_status, self.image_status = cf_status, image_status
        self.image_type, self.image = image_type, image
        self.vec = vec if vec is not None else [0.1] * DIMS

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(request)
        if request.url.host == "res.cloudinary.com":
            return httpx.Response(
                self.image_status, content=self.image, headers={"content-type": self.image_type}
            )
        if self.cf_status != 200:
            return httpx.Response(self.cf_status, json={"errors": [{"message": "echo cf-secret-token"}]})
        return httpx.Response(200, json={"result": {"data": [{"embedding": self.vec}]}, "success": True})


@pytest.fixture
def cloud():
    return FakeCloud()


@pytest.fixture
def client(cloud):
    settings = make_settings()
    app.dependency_overrides[get_settings] = lambda: settings
    with TestClient(app) as c:
        app.state.http = httpx.AsyncClient(transport=httpx.MockTransport(cloud))
        yield c
    app.dependency_overrides.clear()


AUTH = {"X-Internal-Token": TOKEN}


def test_endpoints_need_the_internal_token(client):
    for path, body in [("/embed", {"text": "hi"}), ("/match", {})]:
        assert client.post(path, json=body).status_code == 401
        assert client.post(path, json=body, headers={"X-Internal-Token": "wrong"}).status_code == 401
    assert client.get("/health").status_code == 200  # health stays open for the host's probes


def test_unset_internal_token_fails_closed(cloud):
    settings = make_settings(internal_token=SecretStr(""))
    app.dependency_overrides[get_settings] = lambda: settings
    with TestClient(app) as c:
        assert c.post("/embed", json={"text": "hi"}, headers={"X-Internal-Token": ""}).status_code == 401
        assert c.post("/embed", json={"text": "hi"}).status_code == 401
    app.dependency_overrides.clear()


def test_embed_text_request_shape(client, cloud):
    res = client.post("/embed", json={"text": "  black wallet  "}, headers=AUTH)
    assert res.status_code == 200
    assert res.json() == {"image_embedding": None, "text_embedding": [0.1] * DIMS, "dimensions": DIMS}
    req = cloud.calls[0]
    assert req.url.path == "/client/v4/accounts/acct/ai/run/@cf/google/embeddinggemma-2"
    assert req.headers["authorization"] == "Bearer cf-secret-token"
    body = json.loads(req.content)
    assert body == {"input": [TEXT_PREFIX + "black wallet"], "dimensions": DIMS}


def test_embed_image_sends_base64_data_uri_without_prefix(client, cloud):
    res = client.post("/embed", json={"image_url": IMG_URL}, headers=AUTH)
    assert res.status_code == 200 and res.json()["image_embedding"] == [0.1] * DIMS
    fetch, call = cloud.calls
    assert fetch.url == IMG_URL
    body = json.loads(call.content)
    assert body["dimensions"] == DIMS
    part = body["messages"][0][0]["content"][0]
    assert part["type"] == "image_url"
    assert part["image_url"]["url"] == "data:image/png;base64," + base64.b64encode(PNG).decode()


def test_embed_both_makes_two_provider_calls(client, cloud):
    res = client.post("/embed", json={"image_url": IMG_URL, "text": "keys"}, headers=AUTH)
    body = res.json()
    assert body["image_embedding"] and body["text_embedding"]
    assert len(cloud.calls) == 3  # image fetch + image embed + text embed


def test_embed_requires_something(client):
    assert client.post("/embed", json={}, headers=AUTH).status_code == 400
    assert client.post("/embed", json={"text": "   "}, headers=AUTH).status_code == 400
    assert client.post("/embed", json={"text": "x" * 2001}, headers=AUTH).status_code == 422


@pytest.mark.parametrize(
    "url",
    [
        f"http://res.cloudinary.com/{CLOUD}/a.jpg",  # not https
        f"https://res.cloudinary.com.evil.com/{CLOUD}/a.jpg",  # look-alike host
        f"https://evil.com/{CLOUD}/a.jpg",
        "https://res.cloudinary.com/othercloud/a.jpg",  # someone else's account
        f"https://user@res.cloudinary.com/{CLOUD}/a.jpg",
        f"https://res.cloudinary.com:8443/{CLOUD}/a.jpg",
        f"https://res.cloudinary.com/{CLOUD}/../othercloud/a.jpg",
        "http://169.254.169.254/latest/meta-data",
        "http://localhost:4000/api/auth/me",
        "file:///etc/passwd",
    ],
)
def test_image_url_allowlist_blocks_ssrf(client, cloud, url):
    res = client.post("/embed", json={"image_url": url}, headers=AUTH)
    assert res.status_code == 400
    assert cloud.calls == []  # nothing was fetched


def test_check_image_url_needs_a_configured_cloud_name():
    with pytest.raises(EmbeddingError):
        check_image_url(IMG_URL, "")


def test_provider_errors_are_mapped_and_never_leak_the_body(cloud):
    for status, expected in [(429, 503), (500, 502), (401, 502)]:
        cloud.cf_status = status
        settings = make_settings()
        app.dependency_overrides[get_settings] = lambda s=settings: s
        with TestClient(app) as c:
            app.state.http = httpx.AsyncClient(transport=httpx.MockTransport(cloud))
            res = c.post("/embed", json={"text": "hi"}, headers=AUTH)
            assert res.status_code == expected
            assert "cf-secret-token" not in res.text
    app.dependency_overrides.clear()


def test_not_configured_provider_is_503():
    settings = make_settings(cloudflare_account_id="", cloudflare_api_token=SecretStr(""))
    app.dependency_overrides[get_settings] = lambda: settings
    with TestClient(app) as c:
        assert c.post("/embed", json={"text": "hi"}, headers=AUTH).status_code == 503
    app.dependency_overrides.clear()


@pytest.mark.parametrize(
    "kwargs, expected",
    [
        ({"image_type": "text/html"}, 502),  # stored file isn't an image
        ({"image_status": 404}, 502),
        ({"image": b"0" * (5 * 1024 * 1024 + 1)}, 413),  # too big
        ({"vec": [0.1] * (DIMS + 1)}, 502),  # provider returned the wrong size
    ],
)
def test_bad_images_and_vectors(kwargs, expected):
    settings = make_settings()
    app.dependency_overrides[get_settings] = lambda: settings
    with TestClient(app) as c:
        app.state.http = httpx.AsyncClient(transport=httpx.MockTransport(FakeCloud(**kwargs)))
        assert c.post("/embed", json={"image_url": IMG_URL}, headers=AUTH).status_code == expected
    app.dependency_overrides.clear()


@pytest.mark.anyio
async def test_redirects_are_not_followed():
    def handler(request):
        return httpx.Response(302, headers={"location": "http://169.254.169.254/"})

    embedder = Embedder(make_settings(), httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    with pytest.raises(EmbeddingError):
        await embedder.fetch_image(IMG_URL)


@pytest.mark.anyio
async def test_timeout_maps_to_504():
    def handler(request):
        raise httpx.ReadTimeout("slow", request=request)

    embedder = Embedder(make_settings(), httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    with pytest.raises(EmbeddingError) as err:
        await embedder.embed_text("hi")
    assert err.value.status == 504


# ---- /match ----------------------------------------------------------------


def rep(id, kind, **over):
    base = {"id": id, "kind": kind, "occurred_at": "2026-03-01T12:00:00Z"}
    base.update(over)
    return base


def vec(x, y):
    return [x, y] + [0.0] * (DIMS - 2)


def test_match_ranks_and_explains(client):
    body = {
        "query": rep("q", "lost", image_embedding=vec(1, 0), location={"area_id": "lib"}),
        "candidates": [
            rep("far", "found", image_embedding=vec(0, 1), location={"area_id": "gym"}),
            rep("near", "found", image_embedding=vec(1, 0), location={"area_id": "lib"}),
        ],
        "min_score": 0,
    }
    res = client.post("/match", json=body, headers=AUTH)
    assert res.status_code == 200
    data = res.json()
    assert [m["id"] for m in data["matches"]] == ["near", "far"]
    top = data["matches"][0]
    assert top["label"] in {"strong", "possible"}
    names = {s["name"]: s for s in top["signals"]}
    assert names["image"]["available"] and names["location"]["detail"] == "same_area"
    assert names["text"]["available"] is False and names["text"]["value"] is None
    assert data["calibration"] == {"image": "default", "text": "default"}


def test_match_never_returns_embeddings_or_coordinates(client):
    body = {
        "query": rep("q", "lost", image_embedding=vec(1, 0), location={"coordinates": {"lat": 1, "lng": 2}}),
        "candidates": [rep("c", "found", image_embedding=vec(1, 0), location={"coordinates": {"lat": 1, "lng": 2}})],
        "min_score": 0,
    }
    text = client.post("/match", json=body, headers=AUTH).text
    assert "embedding" not in text.replace("image_embedding_", "")  # no vector fields
    assert '"lat"' not in text and '"lng"' not in text
    assert "very_close" in text  # only a coarse bucket


def test_match_validation(client):
    q = rep("q", "lost", image_embedding=vec(1, 0))
    same_kind = {"query": q, "candidates": [rep("c", "lost")]}
    assert client.post("/match", json=same_kind, headers=AUTH).status_code == 400
    wrong_size = {"query": rep("q", "lost", image_embedding=[1.0, 0.0]), "candidates": []}
    assert client.post("/match", json=wrong_size, headers=AUTH).status_code == 400
    assert client.post("/match", json={"query": q}, headers=AUTH).status_code == 422
    bad_coords = {"query": rep("q", "lost", location={"coordinates": {"lat": 99, "lng": 0}}), "candidates": []}
    assert client.post("/match", json=bad_coords, headers=AUTH).status_code == 422
    too_many = {"query": q, "candidates": [rep(f"c{i}", "found") for i in range(201)]}
    assert client.post("/match", json=too_many, headers=AUTH).status_code == 413


def test_match_with_no_candidates_is_empty(client):
    res = client.post("/match", json={"query": rep("q", "lost"), "candidates": []}, headers=AUTH)
    assert res.status_code == 200 and res.json()["matches"] == []
