from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field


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