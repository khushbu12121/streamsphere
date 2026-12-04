"""StreamSphere media & analytics service (FastAPI).

Bounded responsibilities: media validation/metadata/thumbnails/sample transcoding, recommendations and
viewing analytics. It owns no business data: the Express API (PostgreSQL) is the system of record and calls
this service with an internal token.
"""
from __future__ import annotations

import logging
import time
import uuid

from fastapi import Depends, FastAPI, Header, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from . import analytics, media, recommend
from .config import Settings, get_settings
from .errors import ServiceError
from .schemas import AnalyticsRequest, PathRequest, ProcessRequest, ProcessResponse, RecommendRequest, RecommendResponse, ThumbnailRequest, ValidationResult

logging.basicConfig(level=logging.INFO, format='{"time":"%(asctime)s","level":"%(levelname)s","service":"streamsphere-media","msg":"%(message)s"}')
log = logging.getLogger("streamsphere-media")

app = FastAPI(
    title="StreamSphere Media & Analytics Service",
    version="1.0.0",
    description="Internal service. All /v1 endpoints require the X-Internal-Token header.",
    telemetry={"logs": False},
)


def require_token(x_internal_token: str | None = Header(default=None), settings: Settings = Depends(get_settings)) -> Settings:
    if x_internal_token != settings.internal_token:
        raise ServiceError(401, "UNAUTHORIZED", "Missing or invalid internal token")
    return settings


@app.middleware("http")
async def request_context(request: Request, call_next):
    rid = request.headers.get("x-request-id") or str(uuid.uuid4())
    start = time.monotonic()
    response = await call_next(request)
    response.headers["x-request-id"] = rid
    if request.url.path not in ("/health",):
        log.info(f"{request.method} {request.url.path} {response.status_code} {int((time.monotonic() - start) * 1000)}ms rid={rid}")
    return response


@app.exception_handler(ServiceError)
async def service_error(_req: Request, exc: ServiceError):
    return JSONResponse(status_code=exc.status, content={"error": {"code": exc.code, "message": exc.message, "details": exc.details}})


@app.exception_handler(RequestValidationError)
async def validation_error(_req: Request, exc: RequestValidationError):
    details = [{"path": ".".join(str(p) for p in e["loc"][1:]), "message": e["msg"]} for e in exc.errors()]
    return JSONResponse(status_code=400, content={"error": {"code": "BAD_REQUEST", "message": "Validation failed", "details": details}})


@app.exception_handler(Exception)
async def unexpected(_req: Request, exc: Exception):
    log.exception("unhandled error")
    return JSONResponse(status_code=500, content={"error": {"code": "INTERNAL_ERROR", "message": "An unexpected error occurred"}})


@app.get("/health")
def health():
    return {"status": "ok", "service": "streamsphere-media"}


@app.get("/ready")
def ready(settings: Settings = Depends(get_settings)):
    settings.work_dir.mkdir(parents=True, exist_ok=True)
    return {"status": "ready", "ffmpeg": media.ffmpeg_available(settings), "work_dir_writable": True,
            "transcoder": "ffmpeg" if media.ffmpeg_available(settings) else "passthrough-fallback"}


@app.post("/v1/media/validate", response_model=ValidationResult)
def validate_media(body: PathRequest, settings: Settings = Depends(require_token)):
    return media.validate(settings, media.resolve(settings, body.path))


@app.post("/v1/media/probe")
def probe_media(body: PathRequest, settings: Settings = Depends(require_token)):
    return media.probe(settings, media.resolve(settings, body.path))


@app.post("/v1/media/thumbnail")
def thumbnail(body: ThumbnailRequest, settings: Settings = Depends(require_token)):
    src = media.resolve(settings, body.path)
    dest = media.resolve(settings, body.output_path)
    meta = media.probe(settings, src)
    if not media.make_thumbnail(settings, src, dest, body.at_sec, body.width, meta.duration_sec):
        raise ServiceError(503, "THUMBNAIL_UNAVAILABLE", "Thumbnail generation requires FFmpeg")
    return {"output_path": body.output_path, "size_bytes": dest.stat().st_size}


@app.post("/v1/media/process", response_model=ProcessResponse)
def process(body: ProcessRequest, settings: Settings = Depends(require_token)):
    return media.process(settings, body)


@app.get("/v1/media/jobs/{job_id}")
def job_status(job_id: str, settings: Settings = Depends(require_token)):
    if not job_id.replace("-", "").isalnum():
        raise ServiceError(400, "INVALID_JOB_ID", "Invalid job id")
    st = media.read_status(settings, job_id)
    if not st:
        raise ServiceError(404, "NOT_FOUND", "Job not found")
    return st


@app.post("/v1/recommendations", response_model=RecommendResponse)
def recommendations(body: RecommendRequest, _s: Settings = Depends(require_token)):
    return recommend.recommend(body)


@app.post("/v1/analytics/summary")
def analytics_summary(body: AnalyticsRequest, _s: Settings = Depends(require_token)):
    return analytics.summarize(body)
