from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

RELATIVE_PATH = r"^[A-Za-z0-9][A-Za-z0-9/_.-]{0,250}$"
LABELS = {"1080p": 1080, "720p": 720, "480p": 480, "360p": 360, "240p": 240}


class PathRequest(BaseModel):
    path: str = Field(pattern=RELATIVE_PATH, description="Path relative to MEDIA_WORK_DIR")


class ThumbnailRequest(PathRequest):
    output_path: str = Field(pattern=RELATIVE_PATH)
    at_sec: float = Field(default=2.0, ge=0, le=86400)
    width: int = Field(default=640, ge=64, le=1920)


class MediaMetadata(BaseModel):
    duration_sec: float
    width: int
    height: int
    video_codec: str | None
    audio_codec: str | None
    size_bytes: int
    format: str
    bitrate_kbps: int | None = None
    frame_rate: float | None = None


class ValidationResult(BaseModel):
    valid: bool
    container: str | None
    errors: list[str] = []
    metadata: MediaMetadata | None = None


class ProcessRequest(BaseModel):
    job_id: str = Field(pattern=r"^[A-Za-z0-9-]{8,64}$")
    source_path: str = Field(pattern=RELATIVE_PATH)
    output_dir: str = Field(pattern=RELATIVE_PATH)
    renditions: list[str] = Field(default_factory=lambda: ["720p", "360p"], min_length=1, max_length=5)
    thumbnail_at_sec: float = Field(default=3.0, ge=0)

    @field_validator("renditions")
    @classmethod
    def known_labels(cls, v: list[str]) -> list[str]:
        unknown = [x for x in v if x not in LABELS]
        if unknown:
            raise ValueError(f"unsupported rendition labels: {unknown}")
        return list(dict.fromkeys(v))


class RenditionOut(BaseModel):
    label: str
    width: int
    height: int
    bitrate_kbps: int | None
    path: str
    size_bytes: int
    passthrough: bool


class ProcessResponse(BaseModel):
    job_id: str
    status: Literal["SUCCEEDED"]
    transcoder: Literal["ffmpeg", "passthrough-fallback"]
    metadata: MediaMetadata
    thumbnail_path: str | None
    renditions: list[RenditionOut]
    cached: bool
    elapsed_ms: int


class HistoryItem(BaseModel):
    content_id: str = Field(min_length=1, max_length=64)
    genres: list[str] = Field(default_factory=list, max_length=20)
    watched_sec: int = Field(ge=0)
    last_watched_at: datetime


class Candidate(BaseModel):
    content_id: str = Field(min_length=1, max_length=64)
    genres: list[str] = Field(default_factory=list, max_length=20)
    popularity: int = Field(ge=0, default=0)
    published_at: datetime | None = None


class RecommendRequest(BaseModel):
    user_id: str | None = None
    history: list[HistoryItem] = Field(default_factory=list, max_length=1000)
    candidates: list[Candidate] = Field(max_length=5000)
    limit: int = Field(default=12, ge=1, le=50)
    now: datetime | None = None


class RecommendItem(BaseModel):
    content_id: str
    score: float
    reasons: list[str]


class RecommendResponse(BaseModel):
    strategy: Literal["personalized", "popularity-fallback"]
    items: list[RecommendItem]
    profile: dict[str, float]


class ViewEvent(BaseModel):
    user_id: str
    content_id: str
    watched_sec: int = Field(ge=0)
    duration_sec: int = Field(ge=0)
    genres: list[str] = Field(default_factory=list)
    watched_at: datetime


class AnalyticsRequest(BaseModel):
    window_days: int = Field(default=30, ge=1, le=365)
    events: list[ViewEvent] = Field(max_length=100000)
