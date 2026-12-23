const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');

const root = process.env.TEST_REPO || path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8').replace(/^\uFEFF/, '');
const app = read('js/app.js');
const admin = read('js/admin-console.js');
const mapSource = read('js/part-areas.js');

function declaration(source, name) {
  const start = new RegExp('^(?:async\\s+)?function\\s+' + name + '\\s*\\(', 'm').exec(source);
  if (!start) throw new Error('Missing function: ' + name);
  const rest = source.slice(start.index + start[0].length);
  const next = /^(?:async\s+)?function\s+\w+\s*\(/m.exec(rest);
  return source.slice(start.index, next ? start.index + start[0].length + next.index : source.length);
}

const ctx = vm.createContext({
  window: {}, DB_VERSION: 4,
  emptyDb: () => ({}), normalizeSettings: x => x,
  normalizeLabor: x => x, legacyLaborFromManpower: () => ({}),
  legacyLaborToManpower: () => ({}), normalizeMachinery: x => x,
  legacyMachinesFromMachinery: () => [], normalizeTask: x => x,
  normalizeManualIssues: x => x || [], renderCumulative: () => {},
});
ctx.globalThis = ctx.window;
vm.runInContext(mapSource, ctx, { filename: 'part-areas.js' });
// Stable fixtures model a real cross-area ID collision without depending on future model revisions.
ctx.window.PART_AREA_MAP = { '908488': 'PR-12-M1', '891776': 'PR-12-M1' };
ctx.window.PART_AREA_COLLISIONS = { '908488': [
  { areaId: 'PR-12-M1', mark: 'Lp-8', spec: 'L90×10' },
  { areaId: 'PR-12-M2', mark: 'Lp-18', spec: 'PL12×75' },
] };
const areaMap = ctx.window.PART_AREA_MAP;
for (const [source, names] of [
  [app, ['normalizePart', 'normalizeParts', 'normalizeIgnored', 'migrateDb']],
  [admin, ['partAreaOfAdmin', 'reviewGroups', 'loadCumulative']],
]) {
  for (const name of names) vm.runInContext(declaration(source, name), ctx, { filename: name + '.js' });
}

const M1 = 'PR-12-M1', M2 = 'PR-12-M2', M4 = 'PR-12-M4';
const models = {};
const id = '908488';
const fixtures = {
  [M1]: [{ id, mark: 'Lp-8', spec: 'L90×10', kind: 'angle', weight: 100 }],
  [M2]: [{ id, mark: 'Lp-18', spec: 'PL12×75', kind: 'plate', weight: 100 }],
  [M4]: [],
};
for (const [area, parts] of Object.entries(fixtures)) {
  models[area] = { partsJson: { parts }, byId: new Map(parts.map(p => [String(p.id), p])) };
}
const p2 = models[M2].byId.get(id);
if (!p2 || !models[M1].byId.has(id) || areaMap[id] !== M1) throw new Error('Expected real collision fixture is unavailable');
const oldP = () => { const p = { ...p2 }; delete p.areaId; return p; };
const work = (areaId, codes = []) => ({ areaId, codes });

test('explicit part area takes precedence over record and global map', () => {
  assert.equal(ctx.normalizePart({ ...oldP(), areaId: M4 }, M2).areaId, M4);
  assert.equal(ctx.partAreaOfAdmin({ ...oldP(), areaId: M4 }, M2), M4);
});
test('single record area takes precedence over a colliding global id', () => {
  assert.equal(ctx.normalizePart(oldP(), M2).areaId, M2);
  assert.equal(ctx.partAreaOfAdmin(oldP(), M2), M2);
});
test('unique IDs can use the global map without record context', () => {
  const uniqueId = '891776';
  assert.equal(areaMap[uniqueId], M1);
  assert.equal(ctx.normalizePart({ id: uniqueId }).areaId, M1);
  assert.equal(ctx.partAreaOfAdmin({ id: uniqueId }), M1);
  assert.equal(ctx.normalizePart({ id: uniqueId }, [M2]).areaId, '');
});
test('colliding IDs without enough information remain unresolved', () => {
  assert.equal(ctx.normalizePart({ id }).areaId, '');
  assert.equal(ctx.normalizePart({ id }, [M1, M2]).areaId, '');
  assert.equal(ctx.normalizePart({ ...oldP(), spec: 'unknown' }, [M1, M2]).areaId, '');
  assert.equal(ctx.normalizeParts([{ id }, { id }], [M1, M2]).length, 2);
});
test('part specifications tolerate spacing and multiplication symbols', () => {
  assert.equal(ctx.normalizePart({ ...oldP(), spec: 'PL12 x 75' }, [M1, M2]).areaId, M2);
});
test('migration uses the record area instead of the current UI area', () => {
  const db = ctx.migrateDb({ version: 3, settings: { currentArea: M4 }, records: [
    { works: [work(M2)], parts: [oldP()] },
  ], drafts: { '2026-12-22': { works: [work(M2)], parts: [oldP()] } } });
  assert.equal(db.records[0].parts[0].areaId, M2);
  assert.equal(db.drafts['2026-12-22'].parts[0].areaId, M2);
});
test('multi-area migration does not assign a legacy part to an unrelated area', () => {
  const db = ctx.migrateDb({ version: 3, settings: { currentArea: M4 }, records: [
    { works: [work(M2, ['C-26']), work(M4, ['B-1'])], parts: [oldP()] },
  ] });
  assert.equal(db.records[0].parts[0].areaId, M2);
});
test('same id in different areas is retained and same-area duplicates are removed', () => {
  const parts = ctx.normalizeParts([{ ...oldP(), areaId: M1 }, { ...oldP(), areaId: M2 }, { ...oldP(), areaId: M2 }]);
  assert.equal(parts.length, 2);
});
test('review candidate and conflict are grouped using the record area', () => {
  const groups = ctx.reviewGroups({ payload: { parts: [oldP()], works: [work(M2)] }, conflicts: [{ type: 'duplicate', key: id }] });
  assert.equal(groups.get(M2).candidate.has(id), true);
  assert.equal(groups.get(M2).conflict.has(id), true);
  assert.equal(groups.has(M1), false);
});
test('a conflict with a repeated ID is assigned using its mark and specification', () => {
  const p1 = models[M1].byId.get(id);
  const groups = ctx.reviewGroups({ payload: { parts: [{ ...p1, areaId: M1 }, { ...p2, areaId: M2 }] },
    conflicts: [{ type: 'duplicate', key: id, mark: p2.mark, spec: p2.spec }] });
  assert.equal(groups.get(M2).conflict.has(id), true);
  assert.equal(groups.get(M1).conflict.has(id), false);
});
test('legacy formal review data uses its own record area', () => {
  const groups = ctx.reviewGroups({
    payload: { parts: [{ ...oldP(), areaId: M2 }], works: [work(M2)] },
    formalPayload: { parts: [oldP()], works: [work(M2)] }, conflicts: [],
  });
  assert.equal(groups.get(M2).formal.has(id), true);
  assert.equal(groups.has(M1), false, 'formal part was incorrectly assigned to M1');
});

async function cumulative(payload) {
  const state = { cum: { loadedAt: 0, loading: false } };
  const overview = { projects: [{ code: 'PR-12', teams: [{ teamCode: '606' }], config: {
    areas: [M1, M2, M4].map(id => ({ id, totalTon: 100 })),
  } }] };
  ctx.state = state;
  ctx.api = async endpoint => endpoint.includes('overview') ? overview : { records: [{ teamCode: '606', payload }] };
  ctx.fetchFormalRecords = async () => ctx.api('/api/org/records?status=formal');
  ctx.loadModelData = async area => models[area];
  await ctx.loadCumulative(true);
  assert.equal(state.cum.error || '', '');
  return state.cum.installedByArea;
}
test('cumulative counts a single-area legacy record in the correct area', async () => {
  const installed = await cumulative({ parts: [oldP()], works: [work(M2, ['Lp-18'])] });
  assert.equal(installed[M1].has(id), false);
  assert.equal(installed[M2].has(id), true);
  assert.equal(installed[M2].size, 1);
});
test('multi-area legacy record does not count a colliding id outside its recorded areas', async () => {
  const installed = await cumulative({ parts: [oldP()], works: [work(M2, ['C-26']), work(M4, ['B-1'])] });
  assert.equal(installed[M1].has(id), false, 'global id map counted an M2 part in M1');
  assert.equal(installed[M2].has(id), true);
});
test('unresolved parts are excluded from cumulative counts and reported', async () => {
  const installed = await cumulative({ parts: [{ id }], works: [work(M1), work(M2)] });
  assert.equal(installed[M1].has(id), false);
  assert.equal(installed[M2].has(id), false);
  assert.equal(ctx.state.cum.projects['PR-12'].unresolvedPartCount, 1);
});
