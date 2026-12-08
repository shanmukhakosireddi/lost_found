from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, model_validator


class Coordinates(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)


class Location(BaseModel):
    area_id: str | None = None
    zone_id: str | None = None
    coordinates: Coordinates | None = None


class ReportIn(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    kind: Literal["lost", "found"]
    occurred_at: datetime
    location: Location = Location()
    image_embedding: list[float] | None = Field(default=None, max_length=1024)
    text_embedding: list[float] | None = Field(default=None, max_length=1024)


class MatchRequest(BaseModel):
    query: ReportIn
    candidates: list[ReportIn] = Field(max_length=500)
    # areaId -> ids of areas next to it
    nearby_areas: dict[str, list[str]] = {}
    top_k: int = Field(default=10, ge=1, le=50)
    min_score: float = Field(default=0.25, ge=0, le=1)


class SignalOut(BaseModel):
    name: Literal["image", "text", "location"]
    available: bool
    value: float | None = None
    weight: float
    detail: str | None = None


class MatchOut(BaseModel):
    id: str
    score: float
    label: Literal["strong", "possible", "weak"]
    signals: list[SignalOut]
    time_factor: float
    coverage: float


class MatchResponse(BaseModel):
    matches: list[MatchOut]
    calibration: dict[str, str]  # which curves are defaults vs fitted


class EmbedRequest(BaseModel):
    image_url: str | None = Field(default=None, max_length=500)
    text: str | None = Field(default=None, max_length=2000)


class EmbedResponse(BaseModel):
    image_embedding: list[float] | None = None
    text_embedding: list[float] | None = None
    dimensions: int

# ---- ownership verification -------------------------------------------------------------


class VerifyStartRequest(BaseModel):
    category: str = Field(min_length=1, max_length=40)
    # The finder's private details, used only to aim the questions at the right features. Never returned.
    private_details: str = Field(default="", max_length=2000)


class VerifyStartResponse(BaseModel):
    questions: list[str]


class RoundIn(BaseModel):
    questions: list[str] = Field(min_length=1, max_length=6)
    answers: list[str] = Field(min_length=1, max_length=6)

    @model_validator(mode="after")
    def _same_length_and_not_blank(self):
        if len(self.questions) != len(self.answers):
            raise ValueError("every question needs an answer")
        if any(not a.strip() for a in self.answers) or any(len(q) > 300 for q in self.questions):
            raise ValueError("answers must not be empty")
        return self


class EvaluateRequest(BaseModel):
    category: str = Field(min_length=1, max_length=40)
    private_details: str = Field(default="", max_length=1000)
    rounds: list[RoundIn] = Field(min_length=1, max_length=4)
    rounds_left: int = Field(ge=0, le=3)  # adaptive rounds still available after these


class FactOut(BaseModel):
    id: str
    text: str
    status: Literal["supported", "contradicted", "not_addressed"]
    quote: str | None = None


class EvaluateResponse(BaseModel):
    outcome: Literal["verified", "rejected", "inconclusive", "needs_more"]
    reason: str
    facts: list[FactOut]
    next_questions: list[str]
    model: str
    prompt_version: str
