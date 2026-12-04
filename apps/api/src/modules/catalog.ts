import { Router } from 'express';
import { z } from 'zod';
import { one, query, tx, type Db } from '../lib/db.js';
import { ah, ok, pageMeta, pageQuery, parse, uuid } from '../lib/http.js';
import { conflict, notFound, unprocessable } from '../lib/errors.js';
import { optionalAuth, requireAuth, requirePermission } from '../middleware/auth.js';
import { audit } from '../lib/audit.js';
import { cached, invalidate } from '../lib/redis.js';
import { can } from '../lib/permissions.js';

export const catalogRouter = Router();
export const adminCatalogRouter = Router();

// Popularity = distinct viewers over the last 30 days, rolled up from episodes to their series.
const POPULARITY_CTE = `
  pop AS (
    SELECT COALESCE(c.parent_id, c.id) AS cid, COUNT(DISTINCT h.user_id) AS viewers,
           COUNT(DISTINCT h.user_id) FILTER (WHERE h.last_at > now() - interval '7 days') AS viewers_7d
    FROM watch_history h JOIN content c ON c.id = h.content_id
    WHERE h.last_at > now() - interval '30 days'
    GROUP BY 1
  )`;

const CARD_COLUMNS = `
  c.id, c.type, c.title, c.slug, c.synopsis, c.release_year, c.maturity_rating, c.tier, c.status,
  c.duration_sec, c.poster_url, c.backdrop_url, c.featured, c.published_at, c.updated_at, c.version,
  c.parent_id, c.season_number, c.episode_number, c.cast_members, c.director, c.category_id, c.asset_id,
  cat.name AS category_name, cat.slug AS category_slug,
  COALESCE(pop.viewers, 0)::int AS popularity, COALESCE(pop.viewers_7d, 0)::int AS trending_score,
  COALESCE((SELECT json_agg(json_build_object('id', g.id, 'name', g.name, 'slug', g.slug) ORDER BY g.name)
            FROM content_genres cg JOIN genres g ON g.id = cg.genre_id WHERE cg.content_id = c.id), '[]') AS genres,
  (SELECT COUNT(*) FROM content e WHERE e.parent_id = c.id AND e.status = 'PUBLISHED')::int AS episode_count`;

export function mapContent(r: any) {
  if (!r) return r;
  return {
    id: r.id, type: r.type, title: r.title, slug: r.slug, synopsis: r.synopsis, releaseYear: r.release_year,
    maturityRating: r.maturity_rating, tier: r.tier, status: r.status, durationSec: r.duration_sec,
    posterUrl: r.poster_url, backdropUrl: r.backdrop_url, featured: r.featured, publishedAt: r.published_at,
    updatedAt: r.updated_at, version: r.version, parentId: r.parent_id, seasonNumber: r.season_number,
    episodeNumber: r.episode_number, cast: r.cast_members, director: r.director,
    category: r.category_id ? { id: r.category_id, name: r.category_name, slug: r.category_slug } : null,
    genres: r.genres ?? [], popularity: r.popularity ?? 0, trendingScore: r.trending_score ?? 0,
    episodeCount: r.episode_count ?? 0, hasMedia: Boolean(r.asset_id),
  };
}

const listQuery = pageQuery.extend({
  q: z.string().trim().max(100).optional(),
  type: z.enum(['MOVIE', 'SERIES', 'EPISODE']).optional(),
  genre: z.string().max(60).optional(),
  category: z.string().max(60).optional(),
  tier: z.enum(['FREE', 'PREMIUM']).optional(),
  status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).optional(),
  sort: z.enum(['recent', 'popular', 'trending', 'title', 'year']).default('recent'),
});

export async function listContent(input: z.infer<typeof listQuery>, opts: { publicOnly: boolean }) {
  const where: string[] = [];
  const params: unknown[] = [];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  if (opts.publicOnly) where.push(`c.status = 'PUBLISHED'`);
  else if (input.status) where.push(`c.status = ${p(input.status)}`);
  if (input.type) where.push(`c.type = ${p(input.type)}`);
  else if (opts.publicOnly) where.push(`c.type IN ('MOVIE','SERIES')`);
  if (input.tier) where.push(`c.tier = ${p(input.tier)}`);
  if (input.category) where.push(`cat.slug = ${p(input.category)}`);
  if (input.genre) where.push(`EXISTS (SELECT 1 FROM content_genres cg JOIN genres g ON g.id=cg.genre_id WHERE cg.content_id=c.id AND g.slug=${p(input.genre)})`);
  if (input.q) {
    const tsq = p(input.q);
    const like = p(`%${input.q}%`);
    where.push(`(c.search_vector @@ websearch_to_tsquery('simple', ${tsq}) OR c.title ILIKE ${like} OR array_to_string(c.cast_members, ' ') ILIKE ${like})`);
  }
  const order = {
    recent: 'c.published_at DESC NULLS LAST, c.created_at DESC',
    popular: 'popularity DESC, c.published_at DESC NULLS LAST',
    trending: 'trending_score DESC, popularity DESC',
    title: 'c.title ASC',
    year: 'c.release_year DESC NULLS LAST, c.title',
  }[input.sort];
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const base = `WITH ${POPULARITY_CTE} SELECT ${CARD_COLUMNS} FROM content c LEFT JOIN categories cat ON cat.id=c.category_id LEFT JOIN pop ON pop.cid=c.id ${whereSql}`;
  const [rows, countRow] = await Promise.all([
    query(`${base} ORDER BY ${order} LIMIT ${p(input.pageSize)} OFFSET ${p((input.page - 1) * input.pageSize)}`, params),
    one(`SELECT COUNT(*)::int AS n FROM content c LEFT JOIN categories cat ON cat.id=c.category_id ${whereSql}`, params.slice(0, params.length - 2)),
  ]);
  return { items: rows.map(mapContent), meta: pageMeta(input.page, input.pageSize, countRow!.n) };
}

export async function getContentRow(idOrSlug: string, db?: Db) {
  const isId = uuid.safeParse(idOrSlug).success;
  return one(
    `WITH ${POPULARITY_CTE} SELECT ${CARD_COLUMNS} FROM content c LEFT JOIN categories cat ON cat.id=c.category_id LEFT JOIN pop ON pop.cid=c.id WHERE ${isId ? 'c.id' : 'c.slug'} = $1`,
    [idOrSlug], db,
  );
}

// ---------------- Public catalog ----------------
catalogRouter.get('/genres', ah(async (_req, res) => {
  ok(res, await cached('catalog:genres', 300, () => query(`SELECT g.id, g.name, g.slug, COUNT(c.id)::int AS "titleCount" FROM genres g LEFT JOIN content_genres cg ON cg.genre_id=g.id LEFT JOIN content c ON c.id=cg.content_id AND c.status='PUBLISHED' AND c.type<>'EPISODE' GROUP BY g.id ORDER BY g.name`)));
}));

catalogRouter.get('/categories', ah(async (_req, res) => {
  ok(res, await cached('catalog:categories', 300, () => query(`SELECT id, name, slug, description FROM categories ORDER BY name`)));
}));

catalogRouter.get('/content', ah(async (req, res) => {
  const q = parse(listQuery.omit({ status: true }), req.query);
  const key = `catalog:list:${JSON.stringify(q)}`;
  const r = await cached(key, 60, () => listContent(q, { publicOnly: true }));
  ok(res, r.items, r.meta);
}));

catalogRouter.get('/home', ah(async (_req, res) => {
  const data = await cached('catalog:home', 60, async () => {
    const base = { page: 1, pageSize: 12 } as const;
    const [featured, trending, popular, recent, genres] = await Promise.all([
      query(`WITH ${POPULARITY_CTE} SELECT ${CARD_COLUMNS} FROM content c LEFT JOIN categories cat ON cat.id=c.category_id LEFT JOIN pop ON pop.cid=c.id WHERE c.status='PUBLISHED' AND c.featured AND c.type<>'EPISODE' ORDER BY c.published_at DESC LIMIT 5`),
      listContent({ ...base, sort: 'trending' }, { publicOnly: true }),
      listContent({ ...base, sort: 'popular' }, { publicOnly: true }),
      listContent({ ...base, sort: 'recent' }, { publicOnly: true }),
      query(`SELECT g.slug, g.name FROM genres g JOIN content_genres cg ON cg.genre_id=g.id JOIN content c ON c.id=cg.content_id AND c.status='PUBLISHED' AND c.type<>'EPISODE' GROUP BY g.id HAVING COUNT(*)>=3 ORDER BY COUNT(*) DESC LIMIT 4`),
    ]);
    const genreRows = await Promise.all(genres.map(async (g: any) => ({
      slug: g.slug, name: g.name, items: (await listContent({ ...base, genre: g.slug, sort: 'popular' }, { publicOnly: true })).items,
    })));
    return { featured: featured.map(mapContent), trending: trending.items, popular: popular.items, recentlyAdded: recent.items, genreRows: genreRows };
  });
  ok(res, data);
}));

catalogRouter.get('/content/:idOrSlug', optionalAuth, ah(async (req, res) => {
  const row = await getContentRow(String(req.params.idOrSlug));
  const canSeeDrafts = req.user && can(req.user.role, 'content:read-drafts');
  if (!row || (row.status !== 'PUBLISHED' && !canSeeDrafts)) throw notFound('Content');
  const item: any = mapContent(row);
  if (row.type === 'SERIES') {
    const eps = await query(
      `SELECT ${CARD_COLUMNS} FROM content c LEFT JOIN categories cat ON cat.id=c.category_id LEFT JOIN (SELECT NULL::uuid cid, 0 viewers, 0 viewers_7d) pop ON false
       WHERE c.parent_id=$1 ${canSeeDrafts ? '' : `AND c.status='PUBLISHED'`} ORDER BY c.season_number, c.episode_number`, [row.id]);
    item.episodes = eps.map(mapContent);
  }
  if (row.type === 'EPISODE' && row.parent_id) {
    const parent = await one(`SELECT id, title, slug FROM content WHERE id=$1`, [row.parent_id]);
    item.series = parent;
  }
  if (req.user) {
    const ids = [row.id, ...(item.episodes ?? []).map((e: any) => e.id)];
    const [fav, progress] = await Promise.all([
      one(`SELECT 1 FROM favorites WHERE user_id=$1 AND content_id=$2`, [req.user.id, row.id]),
      query(`SELECT content_id AS "contentId", position_sec AS "positionSec", duration_sec AS "durationSec", completed, updated_at AS "updatedAt" FROM watch_progress WHERE user_id=$1 AND content_id = ANY($2::uuid[])`, [req.user.id, ids]),
    ]);
    item.isFavorite = Boolean(fav);
    item.progress = progress;
  }
  ok(res, item);
}));

// ---------------- Admin catalog ----------------
const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'title';
const urlOrPath = z.string().max(500).refine((v) => v.startsWith('/') || /^https?:\/\//.test(v), 'Must be a URL or absolute path');

const contentInputBase = z.object({
  type: z.enum(['MOVIE', 'SERIES', 'EPISODE']),
  title: z.string().trim().min(1).max(200),
  slug: z.string().regex(/^[a-z0-9-]+$/).max(100).optional(),
  synopsis: z.string().max(4000).default(''),
  releaseYear: z.number().int().min(1888).max(2100).nullable().optional(),
  maturityRating: z.string().max(20).default('U/A 13+'),
  tier: z.enum(['FREE', 'PREMIUM']).default('PREMIUM'),
  durationSec: z.number().int().min(0).max(60 * 60 * 12).nullable().optional(),
  posterUrl: urlOrPath.nullable().optional(),
  backdropUrl: urlOrPath.nullable().optional(),
  cast: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
  director: z.string().max(120).nullable().optional(),
  categoryId: z.string().uuid().nullable().optional(),
  genreIds: z.array(z.string().uuid()).max(10).default([]),
  featured: z.boolean().default(false),
  parentId: z.string().uuid().optional(),
  seasonNumber: z.number().int().min(1).max(100).optional(),
  episodeNumber: z.number().int().min(1).max(1000).optional(),
});

const contentInput = contentInputBase.superRefine((v, ctx) => {
  if (v.type === 'EPISODE' && (!v.parentId || !v.seasonNumber || !v.episodeNumber)) ctx.addIssue({ code: 'custom', path: ['parentId'], message: 'Episodes require parentId, seasonNumber and episodeNumber' });
  if (v.type !== 'EPISODE' && v.parentId) ctx.addIssue({ code: 'custom', path: ['parentId'], message: 'Only episodes can have a parent' });
});

async function setGenres(c: Db, contentId: string, genreIds: string[]) {
  await c.query(`DELETE FROM content_genres WHERE content_id=$1`, [contentId]);
  if (genreIds.length) await c.query(`INSERT INTO content_genres (content_id, genre_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`, [contentId, genreIds]);
}

adminCatalogRouter.use(requireAuth);

adminCatalogRouter.get('/content', requirePermission('content:read-drafts'), ah(async (req, res) => {
  const q = parse(listQuery, req.query);
  const r = await listContent(q, { publicOnly: false });
  ok(res, r.items, r.meta);
}));

adminCatalogRouter.get('/content/:id', requirePermission('content:read-drafts'), ah(async (req, res) => {
  const row = await getContentRow(parse(uuid, req.params.id));
  if (!row) throw notFound('Content');
  const item: any = mapContent(row);
  item.assets = await query(`SELECT id, status, original_filename AS "originalFilename", size_bytes AS "sizeBytes", duration_sec AS "durationSec", width, height, error, created_at AS "createdAt" FROM media_assets WHERE content_id=$1 ORDER BY created_at DESC`, [row.id]);
  if (row.type === 'SERIES') item.episodes = (await query(`SELECT ${CARD_COLUMNS} FROM content c LEFT JOIN categories cat ON cat.id=c.category_id LEFT JOIN (SELECT NULL::uuid cid, 0 viewers, 0 viewers_7d) pop ON false WHERE c.parent_id=$1 ORDER BY season_number, episode_number`, [row.id])).map(mapContent);
  ok(res, item);
}));

adminCatalogRouter.post('/content', requirePermission('content:write'), ah(async (req, res) => {
  const body = parse(contentInput, req.body);
  const created = await tx(async (c) => {
    if (body.parentId) {
      const parent = (await c.query(`SELECT type FROM content WHERE id=$1`, [body.parentId])).rows[0];
      if (!parent || parent.type !== 'SERIES') throw unprocessable('parentId must reference a series', 'INVALID_PARENT');
    }
    let slug = body.slug ?? slugify(body.type === 'EPISODE' ? `${body.title}-s${body.seasonNumber}e${body.episodeNumber}` : body.title);
    if ((await c.query(`SELECT 1 FROM content WHERE slug=$1`, [slug])).rowCount) {
      if (body.slug) throw conflict('Slug already in use', 'SLUG_TAKEN');
      slug = `${slug}-${Math.random().toString(36).slice(2, 6)}`;
    }
    const row = (await c.query(
      `INSERT INTO content (type, parent_id, season_number, episode_number, title, slug, synopsis, release_year, maturity_rating, tier,
         duration_sec, poster_url, backdrop_url, cast_members, director, category_id, featured, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`,
      [body.type, body.parentId ?? null, body.seasonNumber ?? null, body.episodeNumber ?? null, body.title, slug, body.synopsis,
        body.releaseYear ?? null, body.maturityRating, body.tier, body.durationSec ?? null, body.posterUrl ?? null, body.backdropUrl ?? null,
        body.cast, body.director ?? null, body.categoryId ?? null, body.featured, req.user!.id],
    )).rows[0];
    await setGenres(c, row.id, body.genreIds);
    await audit({ actorId: req.user!.id, action: 'content.created', entityType: 'content', entityId: row.id, details: { title: body.title, type: body.type }, req }, c);
    return getContentRow(row.id, c);
  });
  await invalidate('catalog:');
  ok(res, mapContent(created), undefined, 201);
}));

adminCatalogRouter.patch('/content/:id', requirePermission('content:write'), ah(async (req, res) => {
  const id = parse(uuid, req.params.id);
  const body = parse(z.object({ version: z.number().int().min(1) }).and(contentInputBase.partial().omit({ type: true, parentId: true })), req.body);
  const updated = await tx(async (c) => {
    const cur = (await c.query(`SELECT * FROM content WHERE id=$1 FOR UPDATE`, [id])).rows[0];
    if (!cur) throw notFound('Content');
    // Optimistic concurrency: editors working on stale copies get a 409 instead of silently overwriting.
    if (cur.version !== body.version) throw conflict('This title was modified by someone else. Reload and try again.', 'VERSION_CONFLICT', { currentVersion: cur.version });
    const map: Record<string, [string, unknown]> = {
      title: ['title', body.title], slug: ['slug', body.slug], synopsis: ['synopsis', body.synopsis], releaseYear: ['release_year', body.releaseYear],
      maturityRating: ['maturity_rating', body.maturityRating], tier: ['tier', body.tier], durationSec: ['duration_sec', body.durationSec],
      posterUrl: ['poster_url', body.posterUrl], backdropUrl: ['backdrop_url', body.backdropUrl], cast: ['cast_members', body.cast],
      director: ['director', body.director], categoryId: ['category_id', body.categoryId], featured: ['featured', body.featured],
      seasonNumber: ['season_number', body.seasonNumber], episodeNumber: ['episode_number', body.episodeNumber],
    };
    const sets: string[] = []; const params: unknown[] = [id];
    for (const [k, [col, val]] of Object.entries(map)) {
      if (k in body && (body as any)[k] !== undefined) { params.push(val); sets.push(`${col}=$${params.length}`); }
    }
    await c.query(`UPDATE content SET ${[...sets, 'version=version+1', 'updated_at=now()'].join(', ')} WHERE id=$1`, params);
    if (body.genreIds) await setGenres(c, id, body.genreIds);
    await audit({ actorId: req.user!.id, action: 'content.updated', entityType: 'content', entityId: id, details: { fields: Object.keys(body).filter((k) => k !== 'version') }, req }, c);
    return getContentRow(id, c);
  });
  await invalidate('catalog:');
  ok(res, mapContent(updated));
}));

async function transition(id: string, to: 'PUBLISHED' | 'DRAFT' | 'ARCHIVED', req: any) {
  const row = await tx(async (c) => {
    const cur = (await c.query(`SELECT * FROM content WHERE id=$1 FOR UPDATE`, [id])).rows[0];
    if (!cur) throw notFound('Content');
    if (to === 'PUBLISHED') {
      if (cur.type === 'SERIES') {
        const playable = (await c.query(`SELECT 1 FROM content e JOIN media_assets a ON a.id=e.asset_id AND a.status='READY' WHERE e.parent_id=$1 LIMIT 1`, [id])).rowCount;
        if (!playable) throw unprocessable('A series needs at least one episode with ready media before publishing', 'NOT_PUBLISHABLE');
      } else {
        const ready = cur.asset_id && (await c.query(`SELECT 1 FROM media_assets WHERE id=$1 AND status='READY'`, [cur.asset_id])).rowCount;
        if (!ready) throw unprocessable('Upload and process media before publishing this title', 'NOT_PUBLISHABLE');
      }
    }
    await c.query(`UPDATE content SET status=$2::content_status, published_at = CASE WHEN $2::text='PUBLISHED' THEN COALESCE(published_at, now()) ELSE published_at END, version=version+1, updated_at=now() WHERE id=$1`, [id, to]);
    if (to !== 'PUBLISHED') {
      // Unpublishing stops active playback immediately.
      await c.query(`UPDATE playback_sessions SET status='REVOKED', revoke_reason='CONTENT_UNPUBLISHED', ended_at=now() WHERE status='ACTIVE' AND (content_id=$1 OR content_id IN (SELECT id FROM content WHERE parent_id=$1))`, [id]);
    }
    await audit({ actorId: req.user.id, action: `content.${to.toLowerCase()}`, entityType: 'content', entityId: id, details: { from: cur.status, to }, req }, c);
    return getContentRow(id, c);
  });
  await invalidate('catalog:');
  return mapContent(row);
}

adminCatalogRouter.post('/content/:id/publish', requirePermission('content:publish'), ah(async (req, res) => ok(res, await transition(parse(uuid, req.params.id), 'PUBLISHED', req))));
adminCatalogRouter.post('/content/:id/unpublish', requirePermission('content:publish'), ah(async (req, res) => ok(res, await transition(parse(uuid, req.params.id), 'DRAFT', req))));
adminCatalogRouter.post('/content/:id/archive', requirePermission('content:publish'), ah(async (req, res) => ok(res, await transition(parse(uuid, req.params.id), 'ARCHIVED', req))));

adminCatalogRouter.delete('/content/:id', requirePermission('content:write'), ah(async (req, res) => {
  const id = parse(uuid, req.params.id);
  await tx(async (c) => {
    const cur = (await c.query(`SELECT status FROM content WHERE id=$1 FOR UPDATE`, [id])).rows[0];
    if (!cur) throw notFound('Content');
    if (cur.status === 'PUBLISHED') throw conflict('Unpublish this title before deleting it', 'CONTENT_PUBLISHED');
    await c.query(`DELETE FROM content WHERE id=$1`, [id]);
    await audit({ actorId: req.user!.id, action: 'content.deleted', entityType: 'content', entityId: id, severity: 'WARN', req }, c);
  });
  await invalidate('catalog:');
  res.status(204).end();
}));

// Taxonomy
const taxonomyInput = z.object({ name: z.string().trim().min(2).max(60), description: z.string().max(300).optional() });
for (const table of ['genres', 'categories'] as const) {
  adminCatalogRouter.post(`/${table}`, requirePermission('taxonomy:write'), ah(async (req, res) => {
    const body = parse(taxonomyInput, req.body);
    const row = table === 'genres'
      ? await one(`INSERT INTO genres (name, slug) VALUES ($1,$2) RETURNING *`, [body.name, slugify(body.name)])
      : await one(`INSERT INTO categories (name, slug, description) VALUES ($1,$2,$3) RETURNING *`, [body.name, slugify(body.name), body.description ?? null]);
    await audit({ actorId: req.user!.id, action: `${table}.created`, entityType: table, entityId: row.id, req });
    await invalidate('catalog:');
    ok(res, row, undefined, 201);
  }));
  adminCatalogRouter.patch(`/${table}/:id`, requirePermission('taxonomy:write'), ah(async (req, res) => {
    const body = parse(taxonomyInput, req.body);
    const row = await one(`UPDATE ${table} SET name=$2, slug=$3 ${table === 'categories' ? ', description=$4' : ''} WHERE id=$1 RETURNING *`,
      table === 'categories' ? [parse(uuid, req.params.id), body.name, slugify(body.name), body.description ?? null] : [parse(uuid, req.params.id), body.name, slugify(body.name)]);
    if (!row) throw notFound(table === 'genres' ? 'Genre' : 'Category');
    await invalidate('catalog:');
    ok(res, row);
  }));
  adminCatalogRouter.delete(`/${table}/:id`, requirePermission('taxonomy:write'), ah(async (req, res) => {
    const r = await query(`DELETE FROM ${table} WHERE id=$1 RETURNING id`, [parse(uuid, req.params.id)]);
    if (!r.length) throw notFound(table === 'genres' ? 'Genre' : 'Category');
    await audit({ actorId: req.user!.id, action: `${table}.deleted`, entityType: table, entityId: String(req.params.id), req });
    await invalidate('catalog:');
    res.status(204).end();
  }));
}
