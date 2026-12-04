import json
import threading

import pytest

from tests.conftest import HAS_FFMPEG

needs_ffmpeg = pytest.mark.skipif(not HAS_FFMPEG, reason="FFmpeg not installed")


def test_requires_internal_token(client):
    r = client.post("/v1/media/validate", json={"path": "x.mp4"})
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "UNAUTHORIZED"


def test_health_and_ready(client):
    assert client.get("/health").json()["status"] == "ok"
    body = client.get("/ready").json()
    assert body["status"] == "ready" and "transcoder" in body


def test_validate_valid_video(client, headers, sample_video):
    r = client.post("/v1/media/validate", json={"path": "job-0001/source.mp4"}, headers=headers)
    assert r.status_code == 200
    body = r.json()
    assert body["valid"] is True
    assert body["container"] == "mp4"
    assert body["metadata"]["duration_sec"] > 1
    assert body["metadata"]["width"] > 0


def test_validate_rejects_non_video(client, headers, work_dir):
    bad = work_dir / "bad.mp4"
    bad.write_bytes(b"definitely not a video file at all")
    r = client.post("/v1/media/validate", json={"path": "bad.mp4"}, headers=headers)
    assert r.status_code == 200
    body = r.json()
    assert body["valid"] is False
    assert any("signature" in e for e in body["errors"])


def test_validate_rejects_bad_extension_and_empty(client, headers, work_dir):
    (work_dir / "empty.txt").write_bytes(b"")
    body = client.post("/v1/media/validate", json={"path": "empty.txt"}, headers=headers).json()
    assert body["valid"] is False
    assert any("extension" in e for e in body["errors"]) and any("empty" in e for e in body["errors"])


@pytest.mark.parametrize("path", ["../etc/passwd", "/etc/passwd", "a/../../x.mp4"])
def test_path_traversal_blocked(client, headers, path):
    r = client.post("/v1/media/validate", json={"path": path}, headers=headers)
    assert r.status_code == 400


def test_missing_file_404(client, headers):
    r = client.post("/v1/media/probe", json={"path": "nope/missing.mp4"}, headers=headers)
    assert r.status_code == 404
    assert r.json()["error"]["code"] == "FILE_NOT_FOUND"


def test_fallback_probe_parses_mp4_boxes(fallback_client, headers, sample_video):
    r = fallback_client.post("/v1/media/probe", json={"path": "job-0001/source.mp4"}, headers=headers)
    assert r.status_code == 200
    meta = r.json()
    assert meta["format"].startswith("mp4 (fallback")
    assert 1 < meta["duration_sec"] < 30
    assert meta["width"] > 0 and meta["height"] > 0


@needs_ffmpeg
def test_process_transcodes_renditions_and_thumbnail(client, headers, sample_video, work_dir):
    r = client.post("/v1/media/process", headers=headers, json={"job_id": "job-0001", "source_path": "job-0001/source.mp4", "output_dir": "job-0001/out", "renditions": ["720p", "360p"]})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["transcoder"] == "ffmpeg"
    labels = {x["label"]: x for x in body["renditions"]}
    assert set(labels) == {"720p", "360p"}
    assert labels["360p"]["height"] == 360 and labels["720p"]["height"] == 360  # never upscales a 360p source
    assert all(not x["passthrough"] for x in body["renditions"])
    assert (work_dir / body["thumbnail_path"]).is_file()
    status = client.get("/v1/media/jobs/job-0001", headers=headers).json()
    assert status["state"] == "SUCCEEDED"


@needs_ffmpeg
def test_process_is_idempotent_for_retries(client, headers, sample_video):
    payload = {"job_id": "job-0001", "source_path": "job-0001/source.mp4", "output_dir": "job-0001/out", "renditions": ["360p"]}
    first = client.post("/v1/media/process", headers=headers, json=payload).json()
    second = client.post("/v1/media/process", headers=headers, json=payload).json()
    assert first["cached"] is False
    assert second["cached"] is True
    assert second["renditions"] == first["renditions"]


def test_process_fallback_is_flagged_as_passthrough(fallback_client, headers, sample_video):
    r = fallback_client.post("/v1/media/process", headers=headers, json={"job_id": "job-0001", "source_path": "job-0001/source.mp4", "output_dir": "job-0001/out", "renditions": ["360p"]})
    assert r.status_code == 200
    body = r.json()
    assert body["transcoder"] == "passthrough-fallback"
    assert body["renditions"][0]["passthrough"] is True
    assert body["thumbnail_path"] is None


def test_process_invalid_media_returns_422_and_failed_status(client, headers, work_dir):
    (work_dir / "job-0002").mkdir()
    (work_dir / "job-0002" / "source.mp4").write_bytes(b"\x00" * 64)
    r = client.post("/v1/media/process", headers=headers, json={"job_id": "job-0002", "source_path": "job-0002/source.mp4", "output_dir": "job-0002/out"})
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "INVALID_MEDIA"
    assert client.get("/v1/media/jobs/job-0002", headers=headers).json()["state"] == "FAILED"


def test_process_rejects_unknown_rendition_label(client, headers):
    r = client.post("/v1/media/process", headers=headers, json={"job_id": "job-0003", "source_path": "a.mp4", "output_dir": "o", "renditions": ["4k"]})
    assert r.status_code == 400


def test_duplicate_concurrent_processing_is_rejected(work_dir):
    from app.errors import ServiceError
    from app.media import job_lock
    from tests.conftest import make_settings

    s = make_settings(work_dir)
    errors = []
    with job_lock(s, "job-dup"):
        def other():
            try:
                with job_lock(s, "job-dup"):
                    pass
            except ServiceError as e:
                errors.append(e.code)
        t = threading.Thread(target=other)
        t.start(); t.join()
    assert errors == ["JOB_IN_PROGRESS"]


def test_job_status_unknown(client, headers):
    assert client.get("/v1/media/jobs/unknown-job", headers=headers).status_code == 404
    assert json.loads(client.get("/v1/media/jobs/bad$id", headers=headers).text)["error"]["code"] == "INVALID_JOB_ID"
