import shutil
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.main import app

TOKEN = "test-token"
SAMPLE_DIR = Path(__file__).resolve().parents[3] / "sample-media"
HAS_FFMPEG = shutil.which("ffmpeg") is not None and shutil.which("ffprobe") is not None


@pytest.fixture()
def work_dir(tmp_path: Path) -> Path:
    d = tmp_path / "work"
    d.mkdir()
    return d


def make_settings(work_dir: Path, ffmpeg_mode: str = "auto") -> Settings:
    return Settings(work_dir=work_dir, internal_token=TOKEN, ffmpeg_mode=ffmpeg_mode, max_file_mb=50)


@pytest.fixture()
def client(work_dir: Path):
    app.dependency_overrides[get_settings] = lambda: make_settings(work_dir)
    yield TestClient(app)
    app.dependency_overrides.clear()


@pytest.fixture()
def fallback_client(work_dir: Path):
    app.dependency_overrides[get_settings] = lambda: make_settings(work_dir, "off")
    yield TestClient(app)
    app.dependency_overrides.clear()


@pytest.fixture()
def sample_video(work_dir: Path) -> Path:
    """A short synthetic test clip (generated with FFmpeg if available, else the committed sample)."""
    dest = work_dir / "job-0001" / "source.mp4"
    dest.parent.mkdir(parents=True)
    if HAS_FFMPEG:
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=24:duration=3",
                        "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-shortest", "-c:v", "libx264", "-preset", "ultrafast",
                        "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", str(dest)], check=True)
    else:
        shutil.copyfile(SAMPLE_DIR / "sample-horizon.mp4", dest)
    return dest


@pytest.fixture()
def headers():
    return {"X-Internal-Token": TOKEN}
