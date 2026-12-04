'use client';
import Link from 'next/link';
import { use, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { ArrowLeft, Crown, Loader2, Maximize, Minimize, MonitorSmartphone, Pause, Play, RotateCcw, RotateCw, SkipForward, Volume2, VolumeX } from 'lucide-react';
import { ApiError, api, errorMessage, tokenStore } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { getDeviceId, getDeviceName } from '@/lib/device';
import { fmtClock, relTime } from '@/lib/format';
import type { Content, PlaybackGrant } from '@/lib/types';
import { RequireAuth } from '@/components/require-auth';

type Blocked = { code: string; message: string; details?: any };

function Player({ id }: { id: string }) {
  const router = useRouter();
  const { ready } = useAuth();
  const video = useRef<HTMLVideoElement>(null);
  const shell = useRef<HTMLDivElement>(null);
  const grantRef = useRef<PlaybackGrant | null>(null);
  const [grant, setGrant] = useState<PlaybackGrant | null>(null);
  const [blocked, setBlocked] = useState<Blocked | null>(null);
  const [quality, setQuality] = useState<string>('');
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffering, setBuffering] = useState(true);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const [controls, setControls] = useState(true);
  const [ended, setEnded] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const recoverTries = useRef(0);
  const idleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const deviceId = useRef('');

  // 1) Authorize playback on the server
  useEffect(() => {
    if (!ready) return;
    deviceId.current = getDeviceId();
    let cancelled = false;
    setBlocked(null); setGrant(null);
    api<PlaybackGrant>('/playback/sessions', { method: 'POST', body: { contentId: id, deviceId: deviceId.current, deviceName: getDeviceName() } })
      .then((r) => { if (cancelled) return; grantRef.current = r.data; setGrant(r.data); setQuality(r.data.renditions[0]?.label ?? ''); })
      .catch((e) => { if (!cancelled) setBlocked(e instanceof ApiError ? { code: e.code, message: e.message, details: e.details } : { code: 'ERROR', message: errorMessage(e) }); });
    return () => { cancelled = true; };
  }, [id, ready, attempt]);

  const parent = useQuery({ queryKey: ['title', grant?.content.parentId], enabled: Boolean(grant?.content.parentId), queryFn: () => api<Content>(`/catalog/content/${grant!.content.parentId}`).then((r) => r.data) });
  const nextEp = (() => {
    const eps = parent.data?.episodes; if (!eps) return null;
    const i = eps.findIndex((e) => e.id === id); return i >= 0 ? eps[i + 1] ?? null : null;
  })();

  const progressBody = useCallback(() => ({ positionSec: Number((video.current?.currentTime ?? 0).toFixed(2)), durationSec: Number((video.current?.duration || grantRef.current?.content.durationSec || 0).toFixed(2)), clientTs: new Date().toISOString() }), []);

  // 2) Heartbeat: progress sync + token refresh + live entitlement check
  const heartbeat = useCallback(async () => {
    const g = grantRef.current; if (!g) return null;
    try {
      const r = await api<PlaybackGrant & { progress: unknown }>(`/playback/sessions/${g.sessionId}/heartbeat`, { method: 'POST', body: { ...progressBody(), deviceId: deviceId.current, playing: !video.current?.paused } });
      const next = { ...g, token: r.data.token, tokenExpiresAt: r.data.tokenExpiresAt, renditions: r.data.renditions };
      grantRef.current = next; setGrant(next);
      return next;
    } catch (e) {
      if (e instanceof ApiError && (e.status === 403 || e.status === 404)) {
        video.current?.pause();
        setBlocked({ code: e.code, message: e.code === 'ENTITLEMENT_REQUIRED' ? 'Your subscription no longer includes this title, so playback was stopped.' : e.message, details: e.details });
      }
      return null;
    }
  }, [progressBody]);

  useEffect(() => {
    if (!grant?.sessionId) return;
    const t = setInterval(() => void heartbeat(), (grant.heartbeatIntervalSec || 30) * 1000);
    return () => clearInterval(t);
  }, [grant?.sessionId, grant?.heartbeatIntervalSec, heartbeat]);

  // 3) End the session when leaving the page
  useEffect(() => () => {
    const g = grantRef.current; if (!g) return;
    const token = tokenStore.get();
    void fetch(`/api/v1/playback/sessions/${g.sessionId}/end`, { method: 'POST', keepalive: true, credentials: 'include', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(progressBody()) }).catch(() => undefined);
  }, [progressBody]);

  const src = grant?.renditions.find((r) => r.label === quality)?.url ?? grant?.renditions[0]?.url;
  const srcRef = useRef<string | undefined>(undefined);
  // Attach source only when session/quality changes (token refreshes must not interrupt playback).
  useEffect(() => {
    const v = video.current; if (!v || !grant || !quality) return;
    const url = grant.renditions.find((r) => r.label === quality)?.url; if (!url) return;
    const base = url.split('?')[0];
    if (srcRef.current?.split('?')[0] === base) return;
    const at = srcRef.current ? v.currentTime : grant.resumePositionSec;
    const wasPlaying = srcRef.current ? !v.paused : true;
    srcRef.current = url; v.src = url;
    v.onloadedmetadata = () => { if (at && at < v.duration - 3) v.currentTime = at; if (wasPlaying) v.play().catch(() => undefined); };
  }, [grant, quality, src]);

  // 4) Recover from expired tokens mid-stream: fetch a fresh token and resume at the same position.
  const onVideoError = async () => {
    if (recoverTries.current >= 3) { setBlocked({ code: 'PLAYBACK_ERROR', message: 'Playback failed. Please try again.' }); return; }
    recoverTries.current++;
    const at = video.current?.currentTime ?? 0;
    const g = await heartbeat(); if (!g || !video.current) return;
    const url = g.renditions.find((r) => r.label === quality)?.url ?? g.renditions[0]?.url;
    if (!url) return;
    srcRef.current = url; video.current.src = url;
    video.current.onloadedmetadata = () => { video.current!.currentTime = at; video.current!.play().catch(() => undefined); };
  };

  const toggle = () => { const v = video.current; if (!v) return; if (v.paused) { v.play().catch(() => undefined); } else v.pause(); };
  const seek = (d: number) => { const v = video.current; if (v) v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + d)); };
  const toggleFs = () => { if (!document.fullscreenElement) shell.current?.requestFullscreen?.(); else document.exitFullscreen?.(); };
  const poke = () => { setControls(true); clearTimeout(idleTimer.current); idleTimer.current = setTimeout(() => setControls(false), 3000); };

  useEffect(() => {
    const onFs = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'SELECT' || (e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.key === ' ' || e.key === 'k') { e.preventDefault(); toggle(); } else if (e.key === 'ArrowRight') seek(10); else if (e.key === 'ArrowLeft') seek(-10);
      else if (e.key === 'f') toggleFs(); else if (e.key === 'm' && video.current) { video.current.muted = !video.current.muted; setMuted(video.current.muted); }
      poke();
    };
    window.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('fullscreenchange', onFs); window.removeEventListener('keydown', onKey); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (blocked) return <BlockedScreen blocked={blocked} onRetry={() => { setAttempt((a) => a + 1); recoverTries.current = 0; }} onBack={() => router.back()} />;

  return (
    <div ref={shell} className={clsx('fixed inset-0 z-[60] bg-black', !controls && playing && 'cursor-none')} onMouseMove={poke} onTouchStart={poke}>
      <video ref={video} className="h-full w-full" playsInline preload="auto" aria-label={grant?.content.title ?? 'Video player'}
        onPlay={() => { setPlaying(true); setEnded(false); poke(); }} onPause={() => { setPlaying(false); setControls(true); }}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)} onDurationChange={(e) => setDuration(e.currentTarget.duration)}
        onWaiting={() => setBuffering(true)} onPlaying={() => { setBuffering(false); recoverTries.current = 0; }} onCanPlay={() => setBuffering(false)}
        onEnded={() => { setEnded(true); void heartbeat(); }} onError={onVideoError} onClick={toggle} />

      {(buffering || !grant) && !ended && <div className="pointer-events-none absolute inset-0 flex items-center justify-center"><Loader2 className="h-12 w-12 animate-spin text-white/80" aria-label="Loading video" /></div>}

      {ended && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black/70 text-center">
          <p className="font-display text-3xl text-white">{nextEp ? 'Up next' : 'Thanks for watching'}</p>
          {nextEp && <p className="text-zinc-300">S{nextEp.seasonNumber}:E{nextEp.episodeNumber} · {nextEp.title}</p>}
          <div className="flex gap-3">
            <button className="btn-ghost" onClick={() => { if (video.current) { video.current.currentTime = 0; video.current.play(); } }}><RotateCcw className="h-4 w-4" />Watch again</button>
            {nextEp && <Link href={`/watch/${nextEp.id}`} className="btn-light"><SkipForward className="h-4 w-4" />Next episode</Link>}
          </div>
        </div>
      )}

      <div className={clsx('absolute inset-0 flex flex-col justify-between transition-opacity duration-300', controls || !playing ? 'opacity-100' : 'pointer-events-none opacity-0')}>
        <div className="flex items-center gap-4 bg-gradient-to-b from-black/80 to-transparent p-4 sm:p-6">
          <button aria-label="Back" onClick={() => router.back()} className="rounded-full p-2 text-white hover:bg-white/10"><ArrowLeft className="h-6 w-6" /></button>
          <div>
            {parent.data && <p className="text-xs uppercase tracking-widest text-zinc-400">{parent.data.title}</p>}
            <h1 className="font-display text-lg text-white sm:text-2xl">{grant?.content.title}</h1>
          </div>
          {grant?.content.tier === 'PREMIUM' && <span className="ml-auto inline-flex items-center gap-1 text-xs font-bold uppercase text-gold"><Crown className="h-4 w-4" />Premium</span>}
        </div>

        <div className="bg-gradient-to-t from-black/90 to-transparent p-4 sm:p-6">
          <div className="flex items-center gap-3 text-xs tabular-nums text-zinc-300">
            <span>{fmtClock(time)}</span>
            <input type="range" min={0} max={duration || 0} step={0.1} value={Math.min(time, duration || 0)} aria-label="Seek"
              onChange={(e) => { if (video.current) video.current.currentTime = Number(e.target.value); }}
              className="h-1 flex-1 cursor-pointer accent-[#e5484d]" />
            <span>{fmtClock(duration)}</span>
          </div>
          <div className="mt-3 flex items-center gap-2 sm:gap-4">
            <button aria-label={playing ? 'Pause' : 'Play'} onClick={toggle} className="rounded-full p-2 text-white hover:bg-white/10">{playing ? <Pause className="h-7 w-7 fill-current" /> : <Play className="h-7 w-7 fill-current" />}</button>
            <button aria-label="Back 10 seconds" onClick={() => seek(-10)} className="rounded-full p-2 text-white hover:bg-white/10"><RotateCcw className="h-6 w-6" /></button>
            <button aria-label="Forward 10 seconds" onClick={() => seek(10)} className="rounded-full p-2 text-white hover:bg-white/10"><RotateCw className="h-6 w-6" /></button>
            <button aria-label={muted ? 'Unmute' : 'Mute'} onClick={() => { if (video.current) { video.current.muted = !muted; setMuted(!muted); } }} className="rounded-full p-2 text-white hover:bg-white/10">{muted || volume === 0 ? <VolumeX className="h-6 w-6" /> : <Volume2 className="h-6 w-6" />}</button>
            <input type="range" min={0} max={1} step={0.05} value={muted ? 0 : volume} aria-label="Volume" className="hidden w-24 accent-white sm:block"
              onChange={(e) => { const v = Number(e.target.value); setVolume(v); if (video.current) { video.current.volume = v; video.current.muted = v === 0; setMuted(v === 0); } }} />
            <div className="ml-auto flex items-center gap-2">
              {nextEp && <Link href={`/watch/${nextEp.id}`} className="btn-ghost btn-sm hidden sm:inline-flex"><SkipForward className="h-4 w-4" />Next</Link>}
              <label className="sr-only" htmlFor="quality">Quality</label>
              <select id="quality" value={quality} onChange={(e) => setQuality(e.target.value)} className="rounded-md border border-white/20 bg-black/60 px-2 py-1 text-xs text-white">
                {grant?.renditions.map((r) => <option key={r.label} value={r.label}>{r.label}</option>)}
              </select>
              <button aria-label={fullscreen ? 'Exit full screen' : 'Full screen'} onClick={toggleFs} className="rounded-full p-2 text-white hover:bg-white/10">{fullscreen ? <Minimize className="h-6 w-6" /> : <Maximize className="h-6 w-6" />}</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function BlockedScreen({ blocked, onRetry, onBack }: { blocked: Blocked; onRetry: () => void; onBack: () => void }) {
  const isEnt = blocked.code === 'ENTITLEMENT_REQUIRED';
  const isLimit = blocked.code === 'CONCURRENT_STREAM_LIMIT';
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-ink-950 p-6">
      <div className="card w-full max-w-lg p-8 text-center" role="alert">
        {isEnt ? <Crown className="mx-auto mb-4 h-10 w-10 text-gold" /> : <MonitorSmartphone className="mx-auto mb-4 h-10 w-10 text-brand" />}
        <h1 className="font-display text-2xl text-white">{isEnt ? 'Premium required' : isLimit ? 'Too many screens' : 'Playback unavailable'}</h1>
        <p className="mt-2 text-sm text-zinc-400">{blocked.message}</p>
        {isLimit && blocked.details?.activeSessions?.length > 0 && (
          <ul className="mt-5 space-y-2 text-left text-sm">
            {blocked.details.activeSessions.map((s: any) => (
              <li key={s.id} className="flex items-center justify-between rounded-md bg-white/5 px-3 py-2"><span className="text-zinc-200">{s.deviceName}</span><span className="text-zinc-500">{s.title} · {relTime(s.lastHeartbeatAt)}</span></li>
            ))}
          </ul>
        )}
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button className="btn-outline" onClick={onBack}><ArrowLeft className="h-4 w-4" />Go back</button>
          {isEnt && <Link href="/subscription" className="btn-primary">See plans</Link>}
          {isLimit && <Link href="/account" className="btn-outline">Manage devices</Link>}
          {!isEnt && <button className="btn-primary" onClick={onRetry}>Try again</button>}
        </div>
      </div>
    </div>
  );
}

export default function WatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <RequireAuth><Player id={id} /></RequireAuth>;
}
