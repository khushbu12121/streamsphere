# StreamSphere media & analytics service (FastAPI)

A bounded, internal service. It **owns no business data**: the Express API (PostgreSQL) is the system of record. The worker
places files in a shared work directory (`MEDIA_WORK_DIR`, the `mediawork` Docker volume) and calls this service; the API sends
it the data needed for ranking and analytics. Every `/v1` endpoint requires `X-Internal-Token: $MEDIA_SERVICE_TOKEN`.

| Endpoint | Purpose |
|---|---|
| `GET /health` · `GET /ready` | liveness · readiness (`ffmpeg` availability, active transcoder) |
| `POST /v1/media/validate` | extension, size, empty file, magic bytes, decodability, duration & resolution limits |
| `POST /v1/media/probe` | metadata via ffprobe (fallback: pure-Python MP4/MOV box parser) |
| `POST /v1/media/thumbnail` | JPEG frame grab |
| `POST /v1/media/process` | full job: validate → probe → renditions → thumbnail; idempotent & locked per job |
| `GET /v1/media/jobs/{job_id}` | processing status (`RUNNING` / `SUCCEEDED` / `FAILED` + error) |
| `POST /v1/recommendations` | personalised ranking with popularity fallback |
| `POST /v1/analytics/summary` | most-watched, genres, watch time, active viewers, completion |

Run locally: `pip install -r requirements-dev.txt && MEDIA_WORK_DIR=../../.data/work uvicorn app.main:app --port 8000` · Tests: `python -m pytest` · Benchmark: `python -m benchmarks.bench`

Configuration: `MEDIA_WORK_DIR`, `MEDIA_SERVICE_TOKEN`, `MAX_MEDIA_FILE_MB` (500), `MAX_MEDIA_DURATION_SEC` (14400), `FFMPEG_TIMEOUT_SEC` (600),
`FFMPEG_MODE` (`auto` | `off` to force the fallback), `FFMPEG_BIN`, `FFPROBE_BIN`.

## Media processing
* **Transcoding (real, FFmpeg):** H.264 `veryfast` + AAC, `+faststart`, target bitrates 720p 2.5 Mbps / 360p 0.7 Mbps, `scale=-2:min(ih,H)` so a
  rendition is **never upscaled**. Timeouts per rendition.
* **Fallback without FFmpeg (documented mock):** metadata from the MP4 `mvhd`/`tkhd` boxes; renditions are byte-for-byte copies flagged
  `passthrough: true` and the response says `transcoder: "passthrough-fallback"`. Non-MP4 sources fail with `503 TRANSCODER_UNAVAILABLE`.
  This exists so the pipeline is demonstrable on machines without FFmpeg; it is not presented as transcoding (the admin UI labels it).
* **Retry safety:** an exclusive `fcntl` lock per `job_id` (`409 JOB_IN_PROGRESS` for a concurrent duplicate); `result.json` keyed by the
  source SHA-256 makes repeated calls return the cached result (`cached: true`); invalid media → `422 INVALID_MEDIA` (the worker does not retry it).
* **Safety:** all paths are relative to the work dir and resolved with traversal checks; errors never include stack traces or absolute paths.

### Sample request / response
```http
POST /v1/media/process
X-Internal-Token: dev-internal-token
{"job_id":"demo-job-0001","source_path":"demo/source.mp4","output_dir":"demo/out","renditions":["720p","360p"]}
```
```json
{"job_id":"demo-job-0001","status":"SUCCEEDED","transcoder":"ffmpeg",
 "metadata":{"duration_sec":16.0,"width":1280,"height":720,"video_codec":"h264","audio_codec":"aac","size_bytes":263387,"format":"mov,mp4,m4a,3gp,3g2,mj2","bitrate_kbps":131,"frame_rate":24.0},
 "thumbnail_path":"demo/out/thumbnail.jpg",
 "renditions":[{"label":"720p","width":1280,"height":720,"bitrate_kbps":2537,"path":"demo/out/720p.mp4","size_bytes":5074257,"passthrough":false},
               {"label":"360p","width":640,"height":360,"bitrate_kbps":794,"path":"demo/out/360p.mp4","size_bytes":1589209,"passthrough":false}],
 "cached":false,"elapsed_ms":4305}
```
Invalid input examples:
```json
// POST /v1/media/validate {"path":"../etc/passwd"}  -> 400
{"error":{"code":"BAD_REQUEST","message":"Validation failed","details":[{"path":"path","message":"String should match pattern ..."}]}}
// POST /v1/media/process on a non-video file -> 422
{"error":{"code":"INVALID_MEDIA","message":"Media validation failed","details":{"errors":["file signature is not a supported video container"]}}}
```

## Recommendations
1. Build a **genre profile** from history: each watched title adds `log1p(watched_minutes) · exp(−age_days / 14)` to each of its genres; normalise to max = 1.
2. Score every *unwatched* candidate: `0.55 · genre_affinity + 0.25 · popularity + 0.20 · freshness`
   where `genre_affinity = Σ profile[g] / √(#genres)` (clipped to 1), `popularity = viewers_30d / max`, `freshness = exp(−days_since_publish / 60)`.
3. **New users / no history → fallback** `0.7 · popularity + 0.3 · freshness` (`strategy: "popularity-fallback"`).
4. Ties broken by id (deterministic). Each item carries human-readable `reasons` (“Because you watch Sci Fi”, “Popular on StreamSphere”, “New arrival”).

The API adds a second fallback: if this service errors or exceeds 2.5 s, it ranks by SQL popularity (`source: "api-fallback"`).

```http
POST /v1/recommendations
{"user_id":"u1","limit":3,
 "history":[{"content_id":"a","genres":["sci-fi"],"watched_sec":3600,"last_watched_at":"2026-12-01T10:00:00Z"}],
 "candidates":[{"content_id":"b","genres":["sci-fi","thriller"],"popularity":12,"published_at":"2026-11-28T00:00:00Z"},
               {"content_id":"c","genres":["comedy"],"popularity":30,"published_at":"2026-06-01T00:00:00Z"},
               {"content_id":"d","genres":["drama"],"popularity":2,"published_at":"2025-01-01T00:00:00Z"}]}
```
```json
{"strategy":"personalized","profile":{"sci-fi":1.0},
 "items":[{"content_id":"b","score":0.6713,"reasons":["Because you watch Sci Fi","New arrival"]},
          {"content_id":"c","score":0.2591,"reasons":["Popular on StreamSphere"]},
          {"content_id":"d","score":0.0167,"reasons":["Picked for you"]}]}
```

## Viewing analytics
`POST /v1/analytics/summary` with watch events (user, title, watched seconds, duration, genres, timestamp) returns total watch minutes,
active viewers, views, minutes per viewer, top-10 content (unique viewers, views, watch minutes, average completion), watch minutes by genre
and a daily active-viewer series. The API sends events for the selected window and joins titles for display.

## Benchmark (performance + correctness)
`python -m benchmarks.bench` plants a favourite genre in synthetic histories (80 % of views) and measures latency and precision@10 over
5 000 candidates × 200 history items × 20 trials. Result in this build: **p50 ≈ 28 ms, p95 ≈ 36 ms, precision@10 = 1.0**
(`docs/evidence/recommendation-benchmark.txt`). `tests/test_benchmark.py` asserts precision ≥ 0.9 and a latency budget in CI.
