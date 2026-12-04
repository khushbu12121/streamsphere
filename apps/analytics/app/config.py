import os
from dataclasses import dataclass, field
from pathlib import Path


@dataclass(frozen=True)
class Settings:
    work_dir: Path = field(default_factory=lambda: Path(os.getenv("MEDIA_WORK_DIR", "./.data/work")).resolve())
    internal_token: str = os.getenv("MEDIA_SERVICE_TOKEN", "dev-internal-token")
    max_file_mb: int = int(os.getenv("MAX_MEDIA_FILE_MB", "500"))
    max_duration_sec: int = int(os.getenv("MAX_MEDIA_DURATION_SEC", str(4 * 3600)))
    ffmpeg_timeout_sec: int = int(os.getenv("FFMPEG_TIMEOUT_SEC", "600"))
    # "auto" uses FFmpeg when present; "off" forces the documented passthrough fallback.
    ffmpeg_mode: str = os.getenv("FFMPEG_MODE", "auto")
    ffmpeg_bin: str = os.getenv("FFMPEG_BIN", "ffmpeg")
    ffprobe_bin: str = os.getenv("FFPROBE_BIN", "ffprobe")


def get_settings() -> Settings:
    return Settings()
