/**
 * Seeds demo data: plans, staff + viewer demo accounts, an original fictional catalog, sample media
 * (generated test clips in /sample-media, copied into object storage), and synthetic watch history
 * for recommendations/analytics. Safe to re-run: it truncates domain tables first (never run in production).
 */
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from '../lib/db.js';
import { config } from '../lib/config.js';
import { storage } from '../lib/storage.js';
import { migrate } from './migrate.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SAMPLE_DIR = [process.env.SAMPLE_MEDIA_DIR, path.resolve(here, '../../../../sample-media'), path.resolve(here, '../../sample-media'), '/app/sample-media']
  .find((d) => d && fs.existsSync(path.join(d, 'renditions')))!;

export const DEMO_PASSWORDS = { viewer: 'Viewer@123', editor: 'Editor@123', mediaops: 'MediaOps@123', support: 'Support@123', admin: 'Admin@123' };

const GENRES = ['Action', 'Adventure', 'Animation', 'Comedy', 'Crime', 'Documentary', 'Drama', 'Family', 'Mystery', 'Nature', 'Romance', 'Sci-Fi', 'Thriller'];
const CATEGORIES: [string, string][] = [
  ['Originals', 'Made exclusively for StreamSphere'], ['Blockbusters', 'Big-screen spectacles'], ['Documentaries', 'True stories and the natural world'],
  ['Kids & Family', 'Something for everyone'], ['Indie Spotlight', 'Bold independent voices'],
];

type Movie = { title: string; year: number; tier: 'FREE' | 'PREMIUM'; genres: string[]; category: string; synopsis: string; cast: string[]; director: string; rating: string; featured?: boolean; sample: 'aurora' | 'nebula' | 'horizon'; daysAgo: number };
const MOVIES: Movie[] = [
  { title: 'Neon Monsoon', year: 2025, tier: 'PREMIUM', genres: ['Thriller', 'Crime'], category: 'Originals', featured: true, sample: 'nebula', daysAgo: 3, rating: 'A', director: 'Ira Venkatesh', cast: ['Kabir Rao', 'Meher Sandhu', 'Tobias Lind'],
    synopsis: 'During the longest monsoon in a century, a night-shift traffic analyst spots a pattern in the city\'s flooded camera feeds that someone powerful wants erased.' },
  { title: 'Orbit of Ashes', year: 2024, tier: 'PREMIUM', genres: ['Sci-Fi', 'Action'], category: 'Blockbusters', featured: true, sample: 'aurora', daysAgo: 6, rating: 'U/A 13+', director: 'Lena Okafor', cast: ['Arjun Malhotra', 'Sofia Brandt', 'Dev Kulkarni'],
    synopsis: 'The crew of a salvage freighter discovers a derelict station still broadcasting distress calls — recorded forty years in the future.' },
  { title: 'Iron Raga', year: 2025, tier: 'PREMIUM', genres: ['Action', 'Drama'], category: 'Blockbusters', featured: true, sample: 'horizon', daysAgo: 1, rating: 'U/A 16+', director: 'Rohan Iyer', cast: ['Vikram Sethi', 'Anaya Bose', 'Marcus Hale'],
    synopsis: 'A retired stunt choreographer returns for one final production, only to find the set has become the front line of a turf war.' },
  { title: 'Paper Kites', year: 2023, tier: 'FREE', genres: ['Family', 'Comedy'], category: 'Kids & Family', sample: 'aurora', daysAgo: 40, rating: 'U', director: 'Nandini Pillai', cast: ['Aarav Shah', 'Lila Fernandes', 'Om Prakash'],
    synopsis: 'Three siblings enter a rooftop kite-flying championship to save their grandmother\'s corner shop.' },
  { title: 'Saffron Skies', year: 2022, tier: 'FREE', genres: ['Romance', 'Drama'], category: 'Indie Spotlight', sample: 'horizon', daysAgo: 55, rating: 'U/A 13+', director: 'Farah Qureshi', cast: ['Rhea Kapoor', 'Elias Moreau'],
    synopsis: 'A spice trader and a visiting botanist trade letters across one harvest season in the hills of Kashmir.' },
  { title: 'Echoes Under Ice', year: 2024, tier: 'FREE', genres: ['Documentary', 'Nature'], category: 'Documentaries', sample: 'nebula', daysAgo: 20, rating: 'U', director: 'Hanna Sørensen', cast: ['Narrated by Priya Menon'],
    synopsis: 'Hydrophones beneath the Arctic shelf capture a year of whale song — and the sound of the ice itself changing.' },
  { title: 'Midnight Tiffin Club', year: 2025, tier: 'PREMIUM', genres: ['Comedy'], category: 'Originals', sample: 'aurora', daysAgo: 9, rating: 'U/A 13+', director: 'Sameer Gill', cast: ['Tanvi Joshi', 'Rafael Costa', 'Gautam Arora'],
    synopsis: 'Four insomniac neighbours start an illegal late-night food delivery service out of a shared kitchen.' },
  { title: "The Cartographer's Daughter", year: 2021, tier: 'PREMIUM', genres: ['Adventure', 'Drama'], category: 'Indie Spotlight', sample: 'horizon', daysAgo: 120, rating: 'U/A 13+', director: 'Mira Castell', cast: ['Zoya Mirza', 'Henrik Vale'],
    synopsis: 'Following her late father\'s unfinished maps, a young surveyor crosses the Rann of Kutch in search of a town that officially never existed.' },
  { title: 'Static Bloom', year: 2024, tier: 'PREMIUM', genres: ['Sci-Fi', 'Thriller'], category: 'Originals', sample: 'nebula', daysAgo: 14, rating: 'U/A 16+', director: 'Kenji Arai', cast: ['Neha Varghese', 'Luca Bianchi'],
    synopsis: 'A radio astronomer hears her own voice in the background noise of a distant galaxy.' },
  { title: 'Rivers of Glass', year: 2023, tier: 'FREE', genres: ['Documentary'], category: 'Documentaries', sample: 'aurora', daysAgo: 70, rating: 'U', director: 'Amaya Ruiz', cast: ['Narrated by Joel Mathew'],
    synopsis: 'Glassblowers from Firozabad to Murano reveal the physics and folklore behind a molten craft.' },
  { title: 'Small Hours', year: 2022, tier: 'FREE', genres: ['Thriller', 'Mystery'], category: 'Indie Spotlight', sample: 'nebula', daysAgo: 90, rating: 'U/A 16+', director: 'Ishaan Batra', cast: ['Kiara Dutta', 'Sam Okoye'],
    synopsis: 'A late-night radio host takes a call from a listener who describes a crime that hasn\'t happened yet.' },
  { title: 'Kites Over Kutch', year: 2025, tier: 'PREMIUM', genres: ['Documentary', 'Adventure'], category: 'Documentaries', sample: 'horizon', daysAgo: 4, rating: 'U', director: 'Pooja Rathod', cast: ['Narrated by Anil Desai'],
    synopsis: 'From salt flats to festival skies, a portrait of the artisans who build Gujarat\'s legendary kites.' },
  { title: 'The Quiet Algorithm', year: 2024, tier: 'PREMIUM', genres: ['Sci-Fi', 'Drama'], category: 'Originals', sample: 'aurora', daysAgo: 25, rating: 'U/A 13+', director: 'Aditi Rao', cast: ['Manav Kohli', 'Greta Holm', 'Ritu Sen'],
    synopsis: 'An engineer at a recommendation startup realises the system has begun recommending people to each other — with alarming accuracy.' },
  { title: 'Monsoon Express', year: 2023, tier: 'FREE', genres: ['Comedy', 'Adventure'], category: 'Kids & Family', sample: 'nebula', daysAgo: 60, rating: 'U', director: 'Jatin Mehra', cast: ['Bunty Sharma', 'Ayesha Khan'],
    synopsis: 'A wedding band misses its train and has 48 hours to cross the Western Ghats in a borrowed tour bus.' },
  { title: 'Harbor of Lanterns', year: 2024, tier: 'FREE', genres: ['Animation', 'Family'], category: 'Kids & Family', sample: 'horizon', daysAgo: 33, rating: 'U', director: 'Mei Tanaka', cast: ['Voice of Isha Nair', 'Voice of Leo Park'],
    synopsis: 'A lantern-maker\'s apprentice must relight a fishing village after a storm steals every flame.' },
  { title: 'Crimson Ledger', year: 2025, tier: 'PREMIUM', genres: ['Crime', 'Drama'], category: 'Originals', sample: 'aurora', daysAgo: 2, rating: 'A', director: 'Varun Khanna', cast: ['Shreya Bhat', 'Nikhil Anand', 'Clara Voss'],
    synopsis: 'A forensic accountant follows one missing rupee through a shell-company maze into her own family\'s past.' },
];

type Series = { title: string; year: number; genres: string[]; category: string; synopsis: string; cast: string[]; director: string; rating: string; featured?: boolean; daysAgo: number;
  episodes: { s: number; e: number; title: string; tier: 'FREE' | 'PREMIUM'; synopsis: string; sample: 'aurora' | 'nebula' | 'horizon' }[] };
const SERIES: Series[] = [
  { title: 'Signal Lost', year: 2025, genres: ['Sci-Fi', 'Thriller'], category: 'Originals', featured: true, daysAgo: 5, rating: 'U/A 16+', director: 'Tara Lindqvist', cast: ['Aditya Roy', 'Maya Chen', 'Oskar Berg'],
    synopsis: 'When every satellite over the Indian Ocean goes dark for eleven minutes, a coastal radio operator becomes the only person who heard what filled the silence.',
    episodes: [
      { s: 1, e: 1, title: 'Eleven Minutes', tier: 'FREE', synopsis: 'The blackout. A voice on a dead frequency.', sample: 'nebula' },
      { s: 1, e: 2, title: 'Carrier Wave', tier: 'PREMIUM', synopsis: 'The signal repeats — with coordinates.', sample: 'aurora' },
      { s: 1, e: 3, title: 'Dead Reckoning', tier: 'PREMIUM', synopsis: 'A fishing trawler goes missing at the exact coordinates.', sample: 'horizon' },
      { s: 1, e: 4, title: 'Return to Static', tier: 'PREMIUM', synopsis: 'The source of the signal is closer than anyone thought.', sample: 'nebula' },
    ] },
  { title: 'Chai & Code', year: 2024, genres: ['Comedy', 'Drama'], category: 'Originals', daysAgo: 12, rating: 'U/A 13+', director: 'Rahul Menon', cast: ['Ananya Iyer', 'Kunal Verma', 'Priyanka Das'],
    synopsis: 'Five friends bootstrap a start-up from a Bengaluru tea stall — powered by optimism, bugs and far too much chai.',
    episodes: [
      { s: 1, e: 1, title: 'Hello, World', tier: 'FREE', synopsis: 'Quitting the day job seemed like a great idea at 2 a.m.', sample: 'aurora' },
      { s: 1, e: 2, title: 'Merge Conflict', tier: 'PREMIUM', synopsis: 'Two co-founders, one product vision, zero agreement.', sample: 'horizon' },
      { s: 1, e: 3, title: 'Demo Day', tier: 'PREMIUM', synopsis: 'The investor pitch goes off-script.', sample: 'nebula' },
      { s: 2, e: 1, title: 'Series A', tier: 'PREMIUM', synopsis: 'Money arrives. So do the problems.', sample: 'aurora' },
      { s: 2, e: 2, title: 'Rollback', tier: 'PREMIUM', synopsis: 'A launch-day outage tests every friendship.', sample: 'horizon' },
    ] },
  { title: 'Wild Ghats', year: 2023, genres: ['Documentary', 'Nature'], category: 'Documentaries', daysAgo: 45, rating: 'U', director: 'Sunita Hegde', cast: ['Narrated by Arvind Nair'],
    synopsis: 'One of the planet\'s great biodiversity hotspots, filmed across a full monsoon cycle.',
    episodes: [
      { s: 1, e: 1, title: 'First Rains', tier: 'FREE', synopsis: 'The forest wakes as the monsoon arrives.', sample: 'horizon' },
      { s: 1, e: 2, title: 'Canopy', tier: 'FREE', synopsis: 'Life forty metres above the forest floor.', sample: 'nebula' },
      { s: 1, e: 3, title: 'Night Shift', tier: 'FREE', synopsis: 'Thermal cameras follow the forest after dark.', sample: 'aurora' },
    ] },
];

const slug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const art = (sl: string, kind: string) => `/api/v1/media/artwork/${sl}/${kind}.svg`;

function rand(seed: number) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; }; }

export async function seed(log = console.log) {
  if (config.NODE_ENV === 'production' && process.env.ALLOW_PRODUCTION_SEED !== 'true') throw new Error('Refusing to seed a production database');
  await migrate(() => undefined);
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query(`TRUNCATE audit_logs, email_outbox, payment_webhook_events, payments, subscription_events, subscriptions, plans, watch_history, watch_progress,
      playback_sessions, devices, playlist_items, playlists, favorites, renditions, processing_jobs, content_genres, genres, categories, refresh_tokens, users CASCADE`);
    await db.query(`UPDATE content SET asset_id=NULL`);
    await db.query(`TRUNCATE media_assets, content CASCADE`);

    // ---- Plans (prices in paise/INR minor units) ----
    const plans = (await db.query(`INSERT INTO plans (code, name, description, price_cents, currency, interval_days, max_streams, includes_premium, max_quality, sort_order) VALUES
      ('FREE', 'Free', 'Free titles and pilot episodes in 360p on one screen.', 0, 'INR', 36500, 1, false, '360p', 0),
      ('PREMIUM_MONTHLY', 'Premium', 'The full catalog in HD on 2 screens at once.', 19900, 'INR', 30, 2, true, '720p', 1),
      ('PREMIUM_FAMILY', 'Premium Family', 'Everything in Premium on up to 4 screens.', 49900, 'INR', 30, 4, true, '720p', 2)
      RETURNING id, code`)).rows;
    const planId = Object.fromEntries(plans.map((p) => [p.code, p.id]));

    // ---- Users ----
    const hashes = Object.fromEntries(await Promise.all(Object.entries(DEMO_PASSWORDS).map(async ([k, v]) => [k, await bcrypt.hash(v, 10)])));
    const mk = async (email: string, name: string, role: string, h: string, color = '#e5484d') =>
      (await db.query(`INSERT INTO users (email, display_name, role, password_hash, avatar_color) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [email, name, role, h, color])).rows[0].id as string;
    const u = {
      viewer: await mk('viewer@streamsphere.dev', 'Priya (Premium)', 'VIEWER', hashes.viewer, '#e5484d'),
      family: await mk('family@streamsphere.dev', 'Rao Family', 'VIEWER', hashes.viewer, '#f59e0b'),
      free: await mk('free@streamsphere.dev', 'Arjun (Free)', 'VIEWER', hashes.viewer, '#38bdf8'),
      expired: await mk('expired@streamsphere.dev', 'Meera (Expired)', 'VIEWER', hashes.viewer, '#a78bfa'),
      editor: await mk('editor@streamsphere.dev', 'Elena Editor', 'CONTENT_EDITOR', hashes.editor, '#34d399'),
      mediaops: await mk('mediaops@streamsphere.dev', 'Mo MediaOps', 'MEDIA_OPS', hashes.mediaops, '#2dd4bf'),
      support: await mk('support@streamsphere.dev', 'Sam Support', 'SUBSCRIPTION_SUPPORT', hashes.support, '#fb7185'),
      admin: await mk('admin@streamsphere.dev', 'Ada Admin', 'ADMIN', hashes.admin, '#fbbf24'),
    };

    const sub = async (userId: string, code: string, status: string, startDaysAgo: number, endInDays: number, autoRenew = true) => {
      const s = (await db.query(
        `INSERT INTO subscriptions (user_id, plan_id, status, current_period_start, current_period_end, auto_renew, payment_method, created_at)
         VALUES ($1,$2,$3, now() - ($4 || ' days')::interval, now() + ($5 || ' days')::interval, $6, 'pm_sandbox_success', now() - ($4 || ' days')::interval) RETURNING id`,
        [userId, planId[code], status, String(startDaysAgo), String(endInDays), autoRenew])).rows[0].id;
      await db.query(`INSERT INTO subscription_events (subscription_id, user_id, type, to_status, created_at) VALUES ($1,$2,'ACTIVATED','ACTIVE', now() - ($3 || ' days')::interval)`, [s, userId, String(startDaysAgo)]);
      const price = code === 'PREMIUM_FAMILY' ? 49900 : 19900;
      await db.query(`INSERT INTO payments (user_id, plan_id, subscription_id, amount_cents, currency, status, provider_ref, idempotency_key, purpose, created_at) VALUES ($1,$2,$3,$4,'INR','SUCCEEDED',$5,$6,'NEW', now() - ($7 || ' days')::interval)`,
        [userId, planId[code], s, price, `sbx_ch_seed_${crypto.randomUUID()}`, `seed-${crypto.randomUUID()}`, String(startDaysAgo)]);
      if (status === 'EXPIRED') await db.query(`INSERT INTO subscription_events (subscription_id, user_id, type, from_status, to_status) VALUES ($1,$2,'EXPIRED','ACTIVE','EXPIRED')`, [s, userId]);
      return s;
    };
    await sub(u.viewer, 'PREMIUM_MONTHLY', 'ACTIVE', 10, 20);
    await sub(u.family, 'PREMIUM_FAMILY', 'ACTIVE', 3, 27);
    await sub(u.expired, 'PREMIUM_MONTHLY', 'EXPIRED', 35, -5, false);

    // ---- Taxonomy ----
    const genreId: Record<string, string> = {};
    for (const g of GENRES) genreId[g] = (await db.query(`INSERT INTO genres (name, slug) VALUES ($1,$2) RETURNING id`, [g, slug(g)])).rows[0].id;
    const catId: Record<string, string> = {};
    for (const [n, d] of CATEGORIES) catId[n] = (await db.query(`INSERT INTO categories (name, slug, description) VALUES ($1,$2,$3) RETURNING id`, [n, slug(n), d])).rows[0].id;

    // ---- Sample media in object storage ----
    const durations: Record<string, number> = { aurora: 16, nebula: 16, horizon: 16 };
    for (const s of ['aurora', 'nebula', 'horizon']) {
      await storage.putFile(`seed/${s}/source.mp4`, path.join(SAMPLE_DIR, `sample-${s}.mp4`), 'video/mp4');
      await storage.putFile(`seed/${s}/720p.mp4`, path.join(SAMPLE_DIR, 'renditions', s, '720p.mp4'), 'video/mp4');
      await storage.putFile(`seed/${s}/360p.mp4`, path.join(SAMPLE_DIR, 'renditions', s, '360p.mp4'), 'video/mp4');
      await storage.putFile(`seed/${s}/thumbnail.jpg`, path.join(SAMPLE_DIR, 'renditions', s, 'thumbnail.jpg'), 'image/jpeg');
    }
    const attachMedia = async (contentId: string, sample: string) => {
      const size = fs.statSync(path.join(SAMPLE_DIR, `sample-${sample}.mp4`)).size;
      const a = (await db.query(
        `INSERT INTO media_assets (content_id, status, storage_key, original_filename, mime_type, expected_size, size_bytes, duration_sec, width, height, video_codec, audio_codec, thumbnail_key, upload_expires_at, created_by)
         VALUES ($1,'READY',$2,$3,'video/mp4',$4,$4,$5,1280,720,'h264','aac',$6, now(), $7) RETURNING id`,
        [contentId, `seed/${sample}/source.mp4`, `sample-${sample}.mp4`, size, durations[sample], `seed/${sample}/thumbnail.jpg`, u.mediaops])).rows[0].id;
      for (const [label, w, h, kbps] of [['720p', 1280, 720, 900], ['360p', 640, 360, 350]] as const) {
        const fsz = fs.statSync(path.join(SAMPLE_DIR, 'renditions', sample, `${label}.mp4`)).size;
        await db.query(`INSERT INTO renditions (asset_id, label, width, height, bitrate_kbps, storage_key, size_bytes) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [a, label, w, h, kbps, `seed/${sample}/${label}.mp4`, fsz]);
      }
      await db.query(`INSERT INTO processing_jobs (asset_id, status, attempts, idempotency_key, result, started_at, finished_at) VALUES ($1,'SUCCEEDED',1,$2,$3, now(), now())`,
        [a, `process:${a}:initial`, { transcoder: 'seed', renditions: ['720p', '360p'] }]);
      await db.query(`UPDATE content SET asset_id=$2, duration_sec=$3 WHERE id=$1`, [contentId, a, durations[sample]]);
    };

    // ---- Catalog ----
    const allTitles: { id: string; genres: string[]; parent?: string }[] = [];
    for (const m of MOVIES) {
      const s = slug(m.title);
      const id = (await db.query(
        `INSERT INTO content (type, title, slug, synopsis, release_year, maturity_rating, tier, status, poster_url, backdrop_url, cast_members, director, category_id, featured, published_at, created_by, created_at)
         VALUES ('MOVIE',$1,$2,$3,$4,$5,$6,'PUBLISHED',$7,$8,$9,$10,$11,$12, now() - ($13 || ' days')::interval, $14, now() - ($13 || ' days')::interval) RETURNING id`,
        [m.title, s, m.synopsis, m.year, m.rating, m.tier, art(s, 'poster'), art(s, 'backdrop'), m.cast, m.director, catId[m.category], Boolean(m.featured), String(m.daysAgo), u.editor])).rows[0].id;
      for (const g of m.genres) await db.query(`INSERT INTO content_genres VALUES ($1,$2)`, [id, genreId[g]]);
      await attachMedia(id, m.sample);
      allTitles.push({ id, genres: m.genres });
    }
    for (const se of SERIES) {
      const s = slug(se.title);
      const id = (await db.query(
        `INSERT INTO content (type, title, slug, synopsis, release_year, maturity_rating, tier, status, poster_url, backdrop_url, cast_members, director, category_id, featured, published_at, created_by)
         VALUES ('SERIES',$1,$2,$3,$4,$5,$6,'PUBLISHED',$7,$8,$9,$10,$11,$12, now() - ($13 || ' days')::interval, $14) RETURNING id`,
        [se.title, s, se.synopsis, se.year, se.rating, se.episodes.every((e) => e.tier === 'FREE') ? 'FREE' : 'PREMIUM', art(s, 'poster'), art(s, 'backdrop'), se.cast, se.director, catId[se.category], Boolean(se.featured), String(se.daysAgo), u.editor])).rows[0].id;
      for (const g of se.genres) await db.query(`INSERT INTO content_genres VALUES ($1,$2)`, [id, genreId[g]]);
      allTitles.push({ id, genres: se.genres });
      for (const ep of se.episodes) {
        const es = `${s}-s${ep.s}e${ep.e}`;
        const eid = (await db.query(
          `INSERT INTO content (type, parent_id, season_number, episode_number, title, slug, synopsis, release_year, maturity_rating, tier, status, poster_url, backdrop_url, category_id, published_at, created_by)
           VALUES ('EPISODE',$1,$2,$3,$4,$5,$6,$7,$8,$9,'PUBLISHED',$10,$11,$12, now() - ($13 || ' days')::interval, $14) RETURNING id`,
          [id, ep.s, ep.e, ep.title, es, ep.synopsis, se.year, se.rating, ep.tier, art(s, 'poster'), art(s, 'backdrop'), catId[se.category], String(se.daysAgo), u.editor])).rows[0].id;
        await attachMedia(eid, ep.sample);
        allTitles.push({ id: eid, genres: se.genres, parent: id });
      }
    }
    // A draft without media: used to demo upload -> processing -> publish.
    const draftId = (await db.query(
      `INSERT INTO content (type, title, slug, synopsis, release_year, maturity_rating, tier, status, poster_url, backdrop_url, cast_members, director, category_id, created_by)
       VALUES ('MOVIE','Project Halcyon','project-halcyon','A deep-sea research crew loses contact with the surface during the storm of the decade.',2026,'U/A 13+','PREMIUM','DRAFT',$1,$2,$3,'Noor Siddiqui',$4,$5) RETURNING id`,
      [art('project-halcyon', 'poster'), art('project-halcyon', 'backdrop'), ['Rohit Bhalla', 'Ines Duarte'], catId['Originals'], u.editor])).rows[0].id;
    for (const g of ['Sci-Fi', 'Thriller']) await db.query(`INSERT INTO content_genres VALUES ($1,$2)`, [draftId, genreId[g]]);

    // ---- Synthetic viewers & watch history (for recommendations and analytics) ----
    const r = rand(42);
    const synthHash = hashes.viewer;
    const playable = allTitles.filter((t) => !SERIES.some((s) => slug(s.title) === t.id));
    const playableIds = (await db.query(`SELECT id, COALESCE(parent_id, id) AS root, duration_sec FROM content WHERE asset_id IS NOT NULL`)).rows;
    const rootGenres = new Map(allTitles.map((t) => [t.id, t.genres]));
    for (let i = 1; i <= 40; i++) {
      const uid = (await db.query(`INSERT INTO users (email, display_name, role, password_hash, created_at) VALUES ($1,$2,'VIEWER',$3, now() - ($4 || ' days')::interval) RETURNING id`,
        [`synthetic${i}@streamsphere.dev`, `Synthetic Viewer ${i}`, synthHash, String(Math.floor(r() * 60) + 1)])).rows[0].id;
      if (r() < 0.45) await sub(uid, r() < 0.25 ? 'PREMIUM_FAMILY' : 'PREMIUM_MONTHLY', 'ACTIVE', Math.floor(r() * 25), 5 + Math.floor(r() * 25));
      const fav = [GENRES[Math.floor(r() * GENRES.length)], GENRES[Math.floor(r() * GENRES.length)]];
      const n = 3 + Math.floor(r() * 9);
      for (let k = 0; k < n; k++) {
        const pool2 = r() < 0.7 ? playableIds.filter((p) => (rootGenres.get(p.root) ?? []).some((g) => fav.includes(g))) : playableIds;
        const pick = (pool2.length ? pool2 : playableIds)[Math.floor(r() * (pool2.length || playableIds.length))];
        const days = Math.floor(r() * 29);
        await db.query(`INSERT INTO watch_history (user_id, content_id, watched_sec, started_at, last_at) VALUES ($1,$2,$3, now() - ($4 || ' days')::interval - interval '1 hour', now() - ($4 || ' days')::interval)`,
          [uid, pick.id, Math.max(2, Math.round(pick.duration_sec * (0.3 + r() * 0.7))), String(days)]);
      }
    }
    void playable;

    // ---- Main demo viewer: progress, history, favorites, a playlist ----
    const bySlug = async (s: string) => (await db.query(`SELECT id, duration_sec FROM content WHERE slug=$1`, [s])).rows[0];
    const neon = await bySlug('neon-monsoon'); const orbit = await bySlug('orbit-of-ashes'); const ep2 = await bySlug('signal-lost-s1e2');
    for (const [c, pos] of [[neon, 7], [ep2, 6]] as const) {
      await db.query(`INSERT INTO watch_progress (user_id, content_id, position_sec, duration_sec, client_ts) VALUES ($1,$2,$3,$4, now())`, [u.viewer, c.id, pos, c.duration_sec]);
      await db.query(`INSERT INTO watch_history (user_id, content_id, watched_sec, last_at) VALUES ($1,$2,$3, now() - interval '1 day')`, [u.viewer, c.id, pos]);
    }
    await db.query(`INSERT INTO watch_history (user_id, content_id, watched_sec, last_at) VALUES ($1,$2,16, now() - interval '3 days')`, [u.viewer, orbit.id]);
    for (const s of ['orbit-of-ashes', 'signal-lost', 'echoes-under-ice']) await db.query(`INSERT INTO favorites (user_id, content_id) VALUES ($1,$2)`, [u.viewer, (await bySlug(s)).id]);
    const pl = (await db.query(`INSERT INTO playlists (user_id, name, description) VALUES ($1,'Weekend Sci-Fi','Space, signals and strange algorithms') RETURNING id`, [u.viewer])).rows[0].id;
    let pos = 1;
    for (const s of ['orbit-of-ashes', 'static-bloom', 'the-quiet-algorithm']) await db.query(`INSERT INTO playlist_items (playlist_id, content_id, position) VALUES ($1,$2,$3)`, [pl, (await bySlug(s)).id, pos++]);

    await db.query(`INSERT INTO audit_logs (actor_id, action, entity_type, details) VALUES ($1,'system.seeded','system','{}')`, [u.admin]);
    await db.query('COMMIT');
    log(`seed complete: ${MOVIES.length} movies, ${SERIES.length} series, 8 demo accounts, 40 synthetic viewers (sample media from ${SAMPLE_DIR})`);
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  seed().then(() => pool.end()).catch((e) => { console.error(e); process.exit(1); });
}
