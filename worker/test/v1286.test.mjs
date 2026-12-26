import worker from '../worker.js';
import { MockD1 } from './mock-d1.mjs';
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('PASS ' + n); } else { fail++; console.log('FAIL ' + n + ' ' + JSON.stringify(x === undefined ? '' : x)); } };
const env = { DB: new MockD1(), ALLOWED_ORIGINS: '*' };
const BASE = 'https://workload-cloud.example.workers.dev';
function req(method, path, o = {}) { const h = {}; if (o.team) h['X-Team-Code'] = encodeURIComponent(o.team); let body; if (o.body !== undefined) { body = JSON.stringify(o.body); h['Content-Type'] = 'application/json'; } return new Request(BASE + path, { method, headers: h, body }); }
async function call(method, path, o) { const r = await worker.fetch(req(method, path, o), env); const t = await r.text(); let d = null; try { d = JSON.parse(t); } catch (e) {} return { status: r.status, data: d }; }
let r = await call('POST', '/api/admin/init', { body: { teamCode: '606', adminPassword: 'secret6', teamName: '606队' } });
ok('init', r.status === 200);
const big = { id: 'rec-big', date: '2026-12-26', team: '606', payload: { id: 'rec-big', date: '2026-12-26', parts: Array.from({ length: 1503 }, (_, i) => ({ id: 'p' + i, mark: 'B-' + i, kind: 'beam', spec: 'HN400×200×8×13', len: 5606, qty: 1, mainId: 'm' + (i % 300), via: 'column', source: 'model', areaId: 'PR-05-M1', note: 'sample-note-padding-0123456789' })) } };
const json = JSON.stringify(big.payload);
console.log('payload bytes', Buffer.byteLength(json));
r = await call('POST', '/api/submit', { team: '606', body: { records: [{ id: 'rec-big', date: '2026-12-26', updatedAt: 1000, payload: big.payload }] } });
ok('>200KB PR-05-class full record accepted', Buffer.byteLength(json) > 200 * 1024 && Buffer.byteLength(json) < 512 * 1024 && r.status === 200 && r.data && r.data.results && r.data.results[0].status === 'pending', { bytes: Buffer.byteLength(json), res: r });
const tooBig = { id: 'rec-too-big', date: '2026-12-26', payload: { id: 'rec-too-big', date: '2026-12-26', blob: 'x'.repeat(530 * 1024) } };
r = await call('POST', '/api/submit', { team: '606', body: { records: [{ id: 'rec-too-big', date: '2026-12-26', payload: tooBig.payload }] } });
ok('>512KB record rejected 413 RECORD_TOO_LARGE', r.status === 413 && r.data && r.data.code === 'RECORD_TOO_LARGE', r);
console.log(`PASS ${pass} FAIL ${fail}`);
process.exit(fail ? 1 : 0);
