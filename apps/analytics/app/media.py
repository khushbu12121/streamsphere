"""Media validation, metadata extraction, thumbnails and sample transcoding.

FFmpeg/ffprobe are used when installed. Without them the service degrades safely:
  * metadata comes from a small pure-Python ISO-BMFF (MP4/MOV) box parser,
  * thumbnails are skipped,
  * "transcoding" becomes an explicit *passthrough* (the source MP4 is copied per rendition and every
    rendition is flagged ``passthrough=True``; the response says ``transcoder="passthrough-fallback"``).
This fallback is a development convenience and is never presented as real transcoding.
"""
from __future__ import annotations

import fcntl
import hashlib
import json
import shutil
import struct
import subprocess
import time
from contextlib import contextmanager
from pathlib import Path

from .config import Settings
from .errors import ServiceError, invalid_media
from .schemas import LABELS, MediaMetadata, ProcessRequest, ProcessResponse, RenditionOut, ValidationResult

ALLOWED_EXT = {".mp4", ".m4v", ".mov", ".webm", ".mkv"}
TARGET_BITRATE = {1080: 4500, 720: 2500, 480: 1200, 360: 700, 240: 400}


def resolve(settings: Settings, rel: str) -> Path:
    """Resolve a client-supplied relative path inside the work dir (blocks traversal / absolute paths)."""
    root = settings.work_dir.resolve()
    p = (root / rel).resolve()
    if p != root and root not in p.parents:
        raise ServiceError(400, "INVALID_PATH", "Path must stay inside the media work directory")
    return p


def ffmpeg_available(settings: Settings) -> bool:
    if settings.ffmpeg_mode == "off":
        return False
    return shutil.which(settings.ffmpeg_bin) is not None and shutil.which(settings.ffprobe_bin) is not None


def sniff_container(head: bytes) -> str | None:
    if len(head) >= 12 and head[4:8] in (b"ftyp", b"moov", b"mdat", b"free", b"wide"):
        brand = head[8:12]
        return "mov" if brand == b"qt  " else "mp4"
    if head[:4] == b"\x1a\x45\xdf\xa3":
        return "matroska/webm"
    return None


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


# ---------------------------------------------------------------- metadata
def _probe_ffprobe(settings: Settings, path: Path) -> MediaMetadata:
    try:
        out = subprocess.run(
            [settings.ffprobe_bin, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)],
            capture_output=True, timeout=60, check=False,
        )
    except subprocess.TimeoutExpired as e:
        raise ServiceError(504, "PROBE_TIMEOUT", "Metadata extraction timed out") from e
    if out.returncode != 0:
        raise invalid_media("File could not be decoded as media")
    data = json.loads(out.stdout or b"{}")
    streams = data.get("streams", [])
    video = next((s for s in streams if s.get("codec_type") == "video"), None)
    audio = next((s for s in streams if s.get("codec_type") == "audio"), None)
    if not video:
        raise invalid_media("No video stream found")
    fmt = data.get("format", {})
    duration = float(fmt.get("duration") or video.get("duration") or 0)
    fr = video.get("avg_frame_rate", "0/1")
    try:
        num, den = (int(x) for x in fr.split("/"))
        frame_rate = round(num / den, 3) if den else None
    except ValueError:
        frame_rate = None
    return MediaMetadata(
        duration_sec=round(duration, 2), width=int(video.get("width") or 0), height=int(video.get("height") or 0),
        video_codec=video.get("codec_name"), audio_codec=audio.get("codec_name") if audio else None,
        size_bytes=path.stat().st_size, format=fmt.get("format_name", "unknown"),
        bitrate_kbps=int(int(fmt["bit_rate"]) / 1000) if fmt.get("bit_rate") else None, frame_rate=frame_rate,
    )


def _iter_boxes(f, start: int, end: int):
    pos = start
    while pos + 8 <= end:
        f.seek(pos)
        header = f.read(8)
        if len(header) < 8:
            return
        size, kind = struct.unpack(">I4s", header)
        hdr = 8
        if size == 1:
            size = struct.unpack(">Q", f.read(8))[0]
            hdr = 16
        elif size == 0:
            size = end - pos
        if size < hdr:
            return
        yield kind, pos + hdr, pos + size
        pos += size


def _probe_isobmff(path: Path) -> MediaMetadata:
    """Pure-Python fallback: reads duration (mvhd) and dimensions (tkhd) from MP4/MOV boxes."""
    size = path.stat().st_size
    duration = 0.0
    width = height = 0
    with path.open("rb") as f:
        for kind, s, e in _iter_boxes(f, 0, size):
            if kind != b"moov":
                continue
            for k2, s2, e2 in _iter_boxes(f, s, e):
                if k2 == b"mvhd":
                    f.seek(s2)
                    version = f.read(1)[0]
                    f.read(3)
                    if version == 1:
                        f.read(16)
                        timescale, dur = struct.unpack(">IQ", f.read(12))
                    else:
                        f.read(8)
                        timescale, dur = struct.unpack(">II", f.read(8))
                    duration = dur / timescale if timescale else 0
                elif k2 == b"trak":
                    for k3, s3, e3 in _iter_boxes(f, s2, e2):
                        if k3 == b"tkhd":
                            f.seek(e3 - 8)
                            w, h = struct.unpack(">II", f.read(8))
                            if w and h and not width:
                                width, height = w >> 16, h >> 16
    if duration <= 0 or not width:
        raise invalid_media("Could not read duration/resolution (no moov/tkhd boxes)")
    return MediaMetadata(duration_sec=round(duration, 2), width=width, height=height, video_codec=None, audio_codec=None,
                         size_bytes=size, format="mp4 (fallback parser)")


def probe(settings: Settings, path: Path) -> MediaMetadata:
    if not path.is_file():
        raise ServiceError(404, "FILE_NOT_FOUND", "Media file not found")
    if ffmpeg_available(settings):
        return _probe_ffprobe(settings, path)
    with path.open("rb") as f:
        container = sniff_container(f.read(16))
    if container not in ("mp4", "mov"):
        raise ServiceError(503, "PROBE_UNAVAILABLE", "ffprobe is not installed; only MP4/MOV can be inspected in fallback mode")
    return _probe_isobmff(path)


# ---------------------------------------------------------------- validation
def validate(settings: Settings, path: Path) -> ValidationResult:
    errors: list[str] = []
    if not path.is_file():
        raise ServiceError(404, "FILE_NOT_FOUND", "Media file not found")
    size = path.stat().st_size
    if path.suffix.lower() not in ALLOWED_EXT:
        errors.append(f"extension {path.suffix or '(none)'} is not allowed")
    if size == 0:
        errors.append("file is empty")
    if size > settings.max_file_mb * 1024 * 1024:
        errors.append(f"file exceeds {settings.max_file_mb} MB")
    with path.open("rb") as f:
        container = sniff_container(f.read(16))
    if not container:
        errors.append("file signature is not a supported video container")
    metadata = None
    if not errors:
        try:
            metadata = probe(settings, path)
            if metadata.duration_sec <= 0:
                errors.append("media has zero duration")
            if metadata.duration_sec > settings.max_duration_sec:
                errors.append(f"media longer than {settings.max_duration_sec} seconds")
            if metadata.width < 16 or metadata.height < 16:
                errors.append("video resolution is too small")
        except ServiceError as e:
            if e.status == 422:
                errors.append(e.message)
            else:
                raise
    return ValidationResult(valid=not errors, container=container, errors=errors, metadata=metadata)


# ---------------------------------------------------------------- thumbnails
def make_thumbnail(settings: Settings, src: Path, dest: Path, at_sec: float, width: int = 640, duration: float | None = None) -> bool:
    if not ffmpeg_available(settings):
        return False
    if duration:
        at_sec = min(at_sec, max(0.0, duration / 2))
    dest.parent.mkdir(parents=True, exist_ok=True)
    cmd = [settings.ffmpeg_bin, "-v", "error", "-y", "-ss", f"{at_sec:.2f}", "-i", str(src), "-frames:v", "1", "-vf", f"scale={width}:-2", str(dest)]
    try:
        r = subprocess.run(cmd, capture_output=True, timeout=60, check=False)
    except subprocess.TimeoutExpired as e:
        raise ServiceError(504, "THUMBNAIL_TIMEOUT", "Thumbnail generation timed out") from e
    return r.returncode == 0 and dest.is_file()


# ---------------------------------------------------------------- jobs
def _status_path(settings: Settings, job_id: str) -> Path:
    p = settings.work_dir / ".jobs" / f"{job_id}.json"
    p.parent.mkdir(parents=True, exist_ok=True)
    return p


def write_status(settings: Settings, job_id: str, state: str, **extra) -> None:
    _status_path(settings, job_id).write_text(json.dumps({"job_id": job_id, "state": state, "updated_at": time.time(), **extra}))


def read_status(settings: Settings, job_id: str) -> dict | None:
    p = _status_path(settings, job_id)
    return json.loads(p.read_text()) if p.exists() else None


@contextmanager
def job_lock(settings: Settings, job_id: str):
    """Process-level exclusive lock: two concurrent deliveries of the same job cannot both transcode."""
    lock_path = settings.work_dir / ".jobs" / f"{job_id}.lock"
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    fh = lock_path.open("w")
    try:
        try:
            fcntl.flock(fh, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as e:
            raise ServiceError(409, "JOB_IN_PROGRESS", "This job is already being processed") from e
        yield
    finally:
        fcntl.flock(fh, fcntl.LOCK_UN)
        fh.close()


def _transcode(settings: Settings, src: Path, dest: Path, height: int) -> None:
    kbps = TARGET_BITRATE.get(height, 1000)
    cmd = [
        settings.ffmpeg_bin, "-v", "error", "-y", "-i", str(src),
        "-vf", f"scale=-2:'min(ih,{height})'", "-c:v", "libx264", "-preset", "veryfast", "-b:v", f"{kbps}k",
        "-maxrate", f"{int(kbps * 1.2)}k", "-bufsize", f"{kbps * 2}k", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", str(dest),
    ]
    try:
        r = subprocess.run(cmd, capture_output=True, timeout=settings.ffmpeg_timeout_sec, check=False)
    except subprocess.TimeoutExpired as e:
        raise ServiceError(504, "TRANSCODE_TIMEOUT", f"Transcoding to {height}p timed out") from e
    if r.returncode != 0 or not dest.is_file():
        raise ServiceError(500, "TRANSCODE_FAILED", f"FFmpeg failed to produce {height}p rendition")


def process(settings: Settings, req: ProcessRequest) -> ProcessResponse:
    started = time.monotonic()
    src = resolve(settings, req.source_path)
    out_dir = resolve(settings, req.output_dir)
    with job_lock(settings, req.job_id):
        write_status(settings, req.job_id, "RUNNING")
        try:
            checksum = sha256_file(src) if src.is_file() else None
            manifest = out_dir / "result.json"
            if checksum and manifest.exists():
                cached = json.loads(manifest.read_text())
                if cached.get("source_sha256") == checksum and all((settings.work_dir / r["path"]).is_file() for r in cached["renditions"]):
                    write_status(settings, req.job_id, "SUCCEEDED", cached=True)
                    return ProcessResponse(**{**cached["response"], "cached": True, "elapsed_ms": int((time.monotonic() - started) * 1000)})

            result = validate(settings, src)
            if not result.valid:
                raise invalid_media("Media validation failed", {"errors": result.errors})
            meta = result.metadata
            assert meta is not None
            out_dir.mkdir(parents=True, exist_ok=True)
            use_ffmpeg = ffmpeg_available(settings)
            if not use_ffmpeg and result.container not in ("mp4", "mov"):
                raise ServiceError(503, "TRANSCODER_UNAVAILABLE", "FFmpeg is not installed and the source is not browser-playable MP4")

            renditions: list[RenditionOut] = []
            for label in sorted(req.renditions, key=lambda x: -LABELS[x]):
                target_h = LABELS[label]
                dest = out_dir / f"{label}.mp4"
                if use_ffmpeg:
                    _transcode(settings, src, dest, target_h)
                    h = min(meta.height, target_h)
                    w = int(round(meta.width * h / meta.height / 2) * 2) if meta.height else 0
                else:
                    shutil.copyfile(src, dest)
                    w, h = meta.width, meta.height
                size = dest.stat().st_size
                kbps = int(size * 8 / 1000 / meta.duration_sec) if meta.duration_sec else None
                renditions.append(RenditionOut(label=label, width=w, height=h, bitrate_kbps=kbps,
                                               path=str(dest.relative_to(settings.work_dir)), size_bytes=size, passthrough=not use_ffmpeg))

            thumb = out_dir / "thumbnail.jpg"
            has_thumb = make_thumbnail(settings, src, thumb, req.thumbnail_at_sec, duration=meta.duration_sec)
            response = ProcessResponse(
                job_id=req.job_id, status="SUCCEEDED", transcoder="ffmpeg" if use_ffmpeg else "passthrough-fallback", metadata=meta,
                thumbnail_path=str(thumb.relative_to(settings.work_dir)) if has_thumb else None, renditions=renditions, cached=False,
                elapsed_ms=int((time.monotonic() - started) * 1000),
            )
            manifest.write_text(json.dumps({"source_sha256": checksum, "renditions": [r.model_dump() for r in renditions], "response": response.model_dump()}))
            write_status(settings, req.job_id, "SUCCEEDED", transcoder=response.transcoder)
            return response
        except ServiceError as e:
            write_status(settings, req.job_id, "FAILED", error=e.message, code=e.code)
            raise
