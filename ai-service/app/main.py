import hmac
from contextlib import asynccontextmanager
from typing import Annotated

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException

from .config import Settings, get_settings
from .embeddings import Embedder, EmbeddingError
from .schemas import (
    EmbedRequest,
    EmbedResponse,
    EvaluateRequest,
    EvaluateResponse,
    FactOut,
    MatchOut,
    MatchRequest,
    MatchResponse,
    SignalOut,
    VerifyStartRequest,
    VerifyStartResponse,
)
from .scoring.matcher import rank
from .scoring.params import ScoringParams, load_params
from .verification import service as verification
from .verification.llm import OpenRouterLLM, VerificationError


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.http = httpx.AsyncClient()
    app.state.params = load_params()
    yield
    await app.state.http.aclose()


app = FastAPI(title="Lost & Found AI Service", lifespan=lifespan)


def require_internal_token(
    settings: Annotated[Settings, Depends(get_settings)],
    x_internal_token: Annotated[str | None, Header()] = None,
) -> None:
    expected = settings.internal_token.get_secret_value()
    # An unset secret must never mean "open": fail closed.
    if not expected or not x_internal_token or not hmac.compare_digest(x_internal_token, expected):
        raise HTTPException(status_code=401, detail="Unauthorized")


def get_params() -> ScoringParams:
    return app.state.params


def get_embedder(settings: Annotated[Settings, Depends(get_settings)]) -> Embedder:
    return Embedder(settings, app.state.http)


def get_llm(settings: Annotated[Settings, Depends(get_settings)]) -> OpenRouterLLM:
    return OpenRouterLLM(settings, app.state.http)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "ai-service"}


@app.post("/embed", response_model=EmbedResponse, dependencies=[Depends(require_internal_token)])
async def embed(
    body: EmbedRequest,
    settings: Annotated[Settings, Depends(get_settings)],
    embedder: Annotated[Embedder, Depends(get_embedder)],
) -> EmbedResponse:
    if not body.image_url and not (body.text and body.text.strip()):
        raise HTTPException(status_code=400, detail="Provide an image_url or text")
    try:
        image = await embedder.embed_image(body.image_url) if body.image_url else None
        text = await embedder.embed_text(body.text.strip()) if body.text and body.text.strip() else None
    except EmbeddingError as exc:
        raise HTTPException(status_code=exc.status, detail=str(exc)) from exc
    return EmbedResponse(image_embedding=image, text_embedding=text, dimensions=settings.embedding_dimensions)


@app.post("/match", response_model=MatchResponse, dependencies=[Depends(require_internal_token)])
def match(
    body: MatchRequest,
    settings: Annotated[Settings, Depends(get_settings)],
    params: Annotated[ScoringParams, Depends(get_params)],
) -> MatchResponse:
    if len(body.candidates) > settings.max_candidates:
        raise HTTPException(status_code=413, detail="Too many candidates")
    wanted = settings.embedding_dimensions
    for r in [body.query, *body.candidates]:
        for vec in (r.image_embedding, r.text_embedding):
            if vec is not None and len(vec) != wanted:
                raise HTTPException(status_code=400, detail="Embedding has the wrong size")
    opposite = "found" if body.query.kind == "lost" else "lost"
    if any(c.kind != opposite for c in body.candidates):
        raise HTTPException(status_code=400, detail="Candidates must be the opposite kind")

    results = rank(body.query, body.candidates, body.nearby_areas, params, body.top_k, body.min_score)
    matches = [
        MatchOut(
            id=r.id,
            score=round(r.score, 4),
            label=r.label,
            time_factor=round(r.time_factor, 4),
            coverage=round(r.coverage, 4),
            signals=[
                SignalOut(
                    name=s.name,
                    available=s.available,
                    value=None if s.value is None else round(s.value, 4),
                    weight=r.weights[s.name],
                    detail=s.detail,
                )
                for s in r.signals
            ],
        )
        for r in results
    ]
    return MatchResponse(
        matches=matches,
        calibration={"image": params.image_curve.source, "text": params.text_curve.source},
    )

@app.post("/verify/start", response_model=VerifyStartResponse, dependencies=[Depends(require_internal_token)])
async def verify_start(
    body: VerifyStartRequest,
    settings: Annotated[Settings, Depends(get_settings)],
    llm: Annotated[OpenRouterLLM, Depends(get_llm)],
) -> VerifyStartResponse:
    # Opening questions aimed at the features behind the finder's details; the fixed bank if the model fails.
    return VerifyStartResponse(questions=await verification.first_round(llm, body.category, body.private_details))


@app.post("/verify/evaluate", response_model=EvaluateResponse, dependencies=[Depends(require_internal_token)])
async def verify_evaluate(
    body: EvaluateRequest,
    settings: Annotated[Settings, Depends(get_settings)],
    llm: Annotated[OpenRouterLLM, Depends(get_llm)],
) -> EvaluateResponse:
    for r in body.rounds:
        if any(len(a) > settings.max_answer_chars for a in r.answers):
            raise HTTPException(status_code=400, detail="An answer is too long")
    rounds = [(r.questions, r.answers) for r in body.rounds]
    try:
        result = await verification.evaluate(llm, body.category, body.private_details, rounds, body.rounds_left)
    except VerificationError as exc:
        raise HTTPException(status_code=exc.status, detail=str(exc)) from exc
    return EvaluateResponse(
        outcome=result.outcome,
        reason=result.reason,
        facts=[FactOut(**f) for f in result.facts],
        next_questions=result.next_questions,
        model=settings.verify_model,
        prompt_version=result.prompt_version,
    )
