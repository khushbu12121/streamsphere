// Generates postman/StreamSphere.postman_collection.json from apps/api/openapi.yaml so the
// collection always matches the documented (and test-verified) endpoints.  Run: node scripts/generate-postman.mjs
import fs from 'node:fs';
import YAML from 'yaml';

const spec = YAML.parse(fs.readFileSync('apps/api/openapi.yaml', 'utf8'));
const folders = new Map();
const sampleIds = { id: '{{contentId}}', idOrSlug: 'neon-monsoon', contentId: '{{contentId}}', sessionId: '{{sessionId}}', assetId: '{{assetId}}', label: '720p', slug: 'neon-monsoon', kind: 'poster.svg', name: 'example.jpg' };

for (const [path, ops] of Object.entries(spec.paths)) {
  for (const [method, op] of Object.entries(ops)) {
    if (method === 'parameters') continue;
    const tag = op.tags?.[0] ?? 'Other';
    const pathParams = path.replace(/\{(\w+)\}/g, (_, n) => sampleIds[n] ?? `{{${n}}}`);
    const query = (op.parameters ?? []).filter((p) => p.in === 'query').map((p) => ({ key: p.name, value: p.name === 'token' ? '{{playbackToken}}' : String(p.example ?? p.schema?.default ?? ''), disabled: !p.required }));
    const headers = [];
    if ((op.parameters ?? []).some((p) => p.$ref?.endsWith('IdempotencyKey'))) headers.push({ key: 'Idempotency-Key', value: '{{$guid}}' });
    const content = op.requestBody?.content ?? {};
    const json = content['application/json'];
    let body;
    if (json) { headers.push({ key: 'Content-Type', value: 'application/json' }); body = { mode: 'raw', raw: JSON.stringify(json.example ?? {}, null, 2) }; }
    else if (content['multipart/form-data']) body = { mode: 'formdata', formdata: [{ key: 'file', type: 'file', src: '' }] };
    else if (content['application/octet-stream']) body = { mode: 'file', file: { src: 'sample-media/sample-aurora.mp4' } };
    const isPublic = Array.isArray(op.security) && (op.security.length === 0 || op.security.some((s) => Object.keys(s).length === 0));
    const item = {
      name: `${method.toUpperCase()} ${path}`,
      request: {
        method: method.toUpperCase(), description: op.summary,
        header: headers, ...(body ? { body } : {}),
        url: { raw: `{{baseUrl}}${pathParams}`, host: ['{{baseUrl}}'], path: pathParams.split('/').filter(Boolean), query },
        ...(isPublic ? { auth: { type: 'noauth' } } : {}),
      },
    };
    if (path === '/auth/login') item.event = [{ listen: 'test', script: { exec: ["const d = pm.response.json().data; if (d) { pm.collectionVariables.set('accessToken', d.accessToken); }"] } }];
    if (path === '/playback/sessions' && method === 'post') item.event = [{ listen: 'test', script: { exec: ["const d = pm.response.json().data; if (d) { pm.collectionVariables.set('sessionId', d.sessionId); pm.collectionVariables.set('playbackToken', d.token); }"] } }];
    if (!folders.has(tag)) folders.set(tag, []);
    folders.get(tag).push(item);
  }
}

const collection = {
  info: { name: 'StreamSphere API', description: `${spec.info.description}\n\nRun "Auth > POST /auth/login" first (stores {{accessToken}}). Set {{contentId}} from a catalog response.`, schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
  auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{accessToken}}', type: 'string' }] },
  variable: [
    { key: 'baseUrl', value: 'http://localhost:4000/api/v1' }, { key: 'accessToken', value: '' }, { key: 'contentId', value: '' },
    { key: 'sessionId', value: '' }, { key: 'playbackToken', value: '' }, { key: 'assetId', value: '' },
  ],
  item: [...folders.entries()].map(([name, item]) => ({ name, item })),
};
fs.mkdirSync('postman', { recursive: true });
fs.writeFileSync('postman/StreamSphere.postman_collection.json', JSON.stringify(collection, null, 2));
console.log(`wrote ${[...folders.values()].reduce((n, f) => n + f.length, 0)} requests in ${folders.size} folders`);
