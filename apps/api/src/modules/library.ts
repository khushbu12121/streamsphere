import { Router } from 'express';
import { z } from 'zod';
import { one, query, tx } from '../lib/db.js';
import { ah, ok, parse, uuid } from '../lib/http.js';
import { conflict, notFound } from '../lib/errors.js';
import { requireAuth } from '../middleware/auth.js';
import { mapContent } from './catalog.js';

export const libraryRouter = Router();
libraryRouter.use(requireAuth);

const CARD = `c.*, COALESCE((SELECT json_agg(json_build_object('id', g.id, 'name', g.name, 'slug', g.slug)) FROM content_genres cg JOIN genres g ON g.id=cg.genre_id WHERE cg.content_id=c.id), '[]') AS genres`;

// ---------- Favorites ("My List") ----------
libraryRouter.get('/favorites', ah(async (req, res) => {
  const rows = await query(`SELECT ${CARD}, f.created_at AS added_at FROM favorites f JOIN content c ON c.id=f.content_id WHERE f.user_id=$1 AND c.status='PUBLISHED' ORDER BY f.created_at DESC`, [req.user!.id]);
  ok(res, rows.map((r: any) => ({ ...mapContent(r), addedAt: r.added_at })));
}));

libraryRouter.put('/favorites/:contentId', ah(async (req, res) => {
  const id = parse(uuid, req.params.contentId);
  const c = await one(`SELECT id FROM content WHERE id=$1 AND status='PUBLISHED' AND type<>'EPISODE'`, [id]);
  if (!c) throw notFound('Content');
  await query(`INSERT INTO favorites (user_id, content_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [req.user!.id, id]);
  ok(res, { contentId: id, isFavorite: true });
}));

libraryRouter.delete('/favorites/:contentId', ah(async (req, res) => {
  await query(`DELETE FROM favorites WHERE user_id=$1 AND content_id=$2`, [req.user!.id, parse(uuid, req.params.contentId)]);
  ok(res, { contentId: req.params.contentId, isFavorite: false });
}));

// ---------- Playlists ----------
const playlistInput = z.object({ name: z.string().trim().min(1).max(80), description: z.string().max(300).default('') });

async function ownPlaylist(userId: string, id: string) {
  const p = await one(`SELECT * FROM playlists WHERE id=$1`, [id]);
  // Resource-level authorization: other users' playlists are indistinguishable from missing ones.
  if (!p || p.user_id !== userId) throw notFound('Playlist');
  return p;
}

libraryRouter.get('/playlists', ah(async (req, res) => {
  const rows = await query(
    `SELECT p.id, p.name, p.description, p.created_at AS "createdAt", p.updated_at AS "updatedAt", COUNT(i.content_id)::int AS "itemCount",
       (SELECT c.poster_url FROM playlist_items pi JOIN content c ON c.id=pi.content_id WHERE pi.playlist_id=p.id ORDER BY pi.position LIMIT 1) AS "coverUrl"
     FROM playlists p LEFT JOIN playlist_items i ON i.playlist_id=p.id WHERE p.user_id=$1 GROUP BY p.id ORDER BY p.updated_at DESC`, [req.user!.id]);
  ok(res, rows);
}));

libraryRouter.post('/playlists', ah(async (req, res) => {
  const body = parse(playlistInput, req.body);
  const count = await one(`SELECT COUNT(*)::int n FROM playlists WHERE user_id=$1`, [req.user!.id]);
  if (count!.n >= 50) throw conflict('Playlist limit reached (50)', 'PLAYLIST_LIMIT');
  const exists = await one(`SELECT 1 FROM playlists WHERE user_id=$1 AND name=$2`, [req.user!.id, body.name]);
  if (exists) throw conflict('You already have a playlist with that name', 'PLAYLIST_EXISTS');
  const p = await one(`INSERT INTO playlists (user_id, name, description) VALUES ($1,$2,$3) RETURNING id, name, description, created_at AS "createdAt"`, [req.user!.id, body.name, body.description]);
  ok(res, { ...p, itemCount: 0 }, undefined, 201);
}));

libraryRouter.get('/playlists/:id', ah(async (req, res) => {
  const p = await ownPlaylist(req.user!.id, parse(uuid, req.params.id));
  const items = await query(`SELECT ${CARD}, i.position, i.added_at FROM playlist_items i JOIN content c ON c.id=i.content_id WHERE i.playlist_id=$1 ORDER BY i.position`, [p.id]);
  ok(res, { id: p.id, name: p.name, description: p.description, createdAt: p.created_at, items: items.map((r: any) => ({ ...mapContent(r), position: r.position, addedAt: r.added_at })) });
}));

libraryRouter.patch('/playlists/:id', ah(async (req, res) => {
  const p = await ownPlaylist(req.user!.id, parse(uuid, req.params.id));
  const body = parse(playlistInput.partial(), req.body);
  const u = await one(`UPDATE playlists SET name=COALESCE($2,name), description=COALESCE($3,description), updated_at=now() WHERE id=$1 RETURNING id, name, description`, [p.id, body.name ?? null, body.description ?? null]);
  ok(res, u);
}));

libraryRouter.delete('/playlists/:id', ah(async (req, res) => {
  const p = await ownPlaylist(req.user!.id, parse(uuid, req.params.id));
  await query(`DELETE FROM playlists WHERE id=$1`, [p.id]);
  res.status(204).end();
}));

libraryRouter.post('/playlists/:id/items', ah(async (req, res) => {
  const p = await ownPlaylist(req.user!.id, parse(uuid, req.params.id));
  const body = parse(z.object({ contentId: z.string().uuid() }), req.body);
  const item = await tx(async (c) => {
    await c.query(`SELECT 1 FROM playlists WHERE id=$1 FOR UPDATE`, [p.id]);
    const content = (await c.query(`SELECT id FROM content WHERE id=$1 AND status='PUBLISHED'`, [body.contentId])).rows[0];
    if (!content) throw notFound('Content');
    const n = (await c.query(`SELECT COUNT(*)::int n, COALESCE(MAX(position),0) m FROM playlist_items WHERE playlist_id=$1`, [p.id])).rows[0];
    if (n.n >= 200) throw conflict('Playlist is full (200 items)', 'PLAYLIST_FULL');
    const r = await c.query(`INSERT INTO playlist_items (playlist_id, content_id, position) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING *`, [p.id, body.contentId, n.m + 1]);
    if (!r.rowCount) throw conflict('Title is already in this playlist', 'ALREADY_IN_PLAYLIST');
    await c.query(`UPDATE playlists SET updated_at=now() WHERE id=$1`, [p.id]);
    return r.rows[0];
  });
  ok(res, { playlistId: p.id, contentId: item.content_id, position: item.position }, undefined, 201);
}));

libraryRouter.delete('/playlists/:id/items/:contentId', ah(async (req, res) => {
  const p = await ownPlaylist(req.user!.id, parse(uuid, req.params.id));
  const r = await query(`DELETE FROM playlist_items WHERE playlist_id=$1 AND content_id=$2 RETURNING content_id`, [p.id, parse(uuid, req.params.contentId)]);
  if (!r.length) throw notFound('Playlist item');
  res.status(204).end();
}));

libraryRouter.put('/playlists/:id/order', ah(async (req, res) => {
  const p = await ownPlaylist(req.user!.id, parse(uuid, req.params.id));
  const body = parse(z.object({ contentIds: z.array(z.string().uuid()).max(200) }), req.body);
  await tx(async (c) => {
    const current = (await c.query(`SELECT content_id FROM playlist_items WHERE playlist_id=$1 FOR UPDATE`, [p.id])).rows.map((r: any) => r.content_id).sort();
    if (JSON.stringify(current) !== JSON.stringify([...body.contentIds].sort())) throw conflict('Order must contain exactly the playlist items', 'ORDER_MISMATCH');
    for (const [i, cid] of body.contentIds.entries()) await c.query(`UPDATE playlist_items SET position=$3 WHERE playlist_id=$1 AND content_id=$2`, [p.id, cid, i + 1]);
  });
  ok(res, { reordered: true });
}));
