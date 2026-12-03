import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';

globalThis.__trafficOpt = { noTrains: true };
const { createTraffic } = await import('../src/traffic.js');
const lanes = await readFile(new URL('../public/data/lanes.bin', import.meta.url));
const laneData = () => lanes.buffer.slice(lanes.byteOffset, lanes.byteOffset + lanes.byteLength);

async function load() {
  const traffic = createTraffic({ fetchBin: async () => laneData() });
  traffic.ensure();
  await setImmediate();
  assert.ok(traffic.ready);
  return traffic;
}

// Fem aparèixer un únic turisme en un accés del graf real i controlem l'instant d'arribada.
async function approach(t, control, random) {
  t.mock.method(Math, 'random', () => random);
  const traffic = await load();
  const state = traffic._state(), { D } = state;
  const l = D.flags.findIndex((f, l) => ((f >> 2) & 3) === control && !(f & 128) && D.len[l] > 45
    && D.sCount[l] === 1 && !D.cCount[D.succ[D.sStart[l]]]);
  assert.ok(l >= 0);
  const a = D.ptStart[l], view = { x: D.px[a], z: D.pz[a] };
  D.cells.clear();
  D.cells.set(Math.floor(view.z / D.G) * D.gn + Math.floor(view.x / D.G), [l]);
  D.wt[l] = 255;
  if (control === 3) D.sigTwo[D.sig[l]] = 0;
  traffic.update(0, view, 450, 450);
  assert.equal(traffic.count, 1);
  D.cells.clear();
  const tick = () => traffic.update(0.05, view, 600, 600);
  // El turisme té una batalla del 60% de la llargada.
  const line = D.len[l] - state.clen[0] * 0.2;
  return { traffic, state, l, line, tick };
}

test('el morro frena abans del vermell fins i tot en una arribada tardana sense conflictes', async t => {
  const { state, l, line, tick } = await approach(t, 3, 0.74); // fase simple: t = 37 s, vermell fins a 45
  state.s[0] = line - 0.1;
  state.v[0] = 25;
  for (let k = 0; k < 150; k++) {
    tick();
    assert.equal(state.lane[0], l);
    assert.ok(state.s[0] <= line + 0.001);
  }
  for (let k = 0; k < 100; k++) tick();
  assert.notEqual(state.lane[0], l, 'reprèn la marxa en verd');
});

test('una reserva llunyana en verd no dona permís per entrar en vermell', async t => {
  const { state, l, line, tick } = await approach(t, 3, 0.59); // mig segon de verd
  state.s[0] = line - 60;
  state.v[0] = 16;
  tick();
  assert.equal(state.commit[0], -1);
  for (let k = 0; k < 220; k++) {
    tick();
    assert.equal(state.lane[0], l);
    assert.ok(state.s[0] <= line + 0.001);
  }
});

test('un stop exigeix una aturada completa i després deixa sortir el vehicle', async t => {
  const { state, line, l, tick } = await approach(t, 2, 0.74);
  state.s[0] = line - 0.1;
  state.v[0] = 12;
  let still = 0;
  for (let k = 0; k < 120 && state.commit[0] < 0 && state.lane[0] === l; k++) {
    tick();
    if (state.v[0] === 0) still++;
    assert.ok(state.s[0] <= line + 0.001);
  }
  assert.ok(still >= 24, '1,2 segons aturat');
  for (let k = 0; k < 80; k++) tick();
  assert.notEqual(state.lane[0], l);
});

test('una cua en un ramal només frena qui pren aquell ramal', async t => {
  let random = 0.74;
  t.mock.method(Math, 'random', () => random);
  const traffic = await load();
  const state = traffic._state(), { D } = state;
  // Bifurcació del graf amb una sortida recta i una altra lateral.
  const l = 487, straight = 11077, branch = 11078;
  assert.ok([straight, branch].every(c => D.pred[c] === l));
  const a = D.ptStart[l], view = { x: D.px[a], z: D.pz[a] };
  D.cells.clear();
  D.cells.set(Math.floor(view.z / D.G) * D.gn + Math.floor(view.x / D.G), [l]);
  D.wt[l] = 255;
  traffic.update(0, view, 450, 450);
  random = 0.24;
  traffic.update(0.05, view, 450, 450);
  assert.equal(traffic.count, 2);
  D.cells.clear();
  const speedAfter = (otherLane) => {
    state.s[0] = D.len[l] - state.clen[0] * 0.2 - 6;
    state.v[0] = 6;
    state.nxt[0] = straight;
    state.commit[0] = straight;
    state.lane[1] = otherLane;
    state.s[1] = state.clen[1] * 0.8 + 3;
    state.v[1] = 0;
    state.nxt[1] = D.succ[D.sStart[otherLane]];
    traffic.update(0.05, view, 600, 600);
    return state.v[0];
  };
  assert.ok(speedAfter(branch) > 6, 'la sortida pròpia és lliure');
  assert.ok(speedAfter(straight) < 6, 'la cua és al camí triat');
});

test('els conflictes de la cruïlla són recíprocs i tenen alguna capa en comú', async () => {
  const { D } = (await load())._state();
  let rampConflicts = 0;
  for (let c = D.nSeg; c < D.N; c++) {
    for (const other of D.conf.subarray(D.cStart[c], D.cStart[c] + D.cCount[c])) {
      assert.ok(D.conf.subarray(D.cStart[other], D.cStart[other] + D.cCount[other]).includes(c));
      const a = D.layer[c], b = D.layer[D.pred[c]], x = D.layer[other], y = D.layer[D.pred[other]];
      assert.ok(Math.max(a, b) >= Math.min(x, y) && Math.max(x, y) >= Math.min(a, b));
      if (a !== x) rampConflicts++;
    }
  }
  assert.ok(rampConflicts > 0);
});

test('un tall de xarxa permet recuperar els carrils i limita els reintents', async t => {
  let now = 0, requests = 0;
  t.mock.method(performance, 'now', () => now);
  t.mock.method(console, 'warn', () => {});
  const traffic = createTraffic({ fetchBin: async () => {
    if (++requests === 1) throw Error('sense connexió');
    return laneData();
  } });
  traffic.ensure();
  await setImmediate();
  for (let i = 0; i < 60; i++) traffic.ensure();
  assert.equal(requests, 1);
  now = 6000;
  traffic.ensure();
  traffic.ensure();
  await setImmediate();
  assert.equal(requests, 2);
  assert.ok(traffic.ready);
});

test('els trens circulen mentre els carrils de carretera encara es descarreguen', async t => {
  const options = globalThis.__trafficOpt;
  options.noTrains = false;
  options.simTrains = true;
  t.after(() => { options.noTrains = true; delete options.simTrains; });
  let finishRoads;
  const roads = new Promise(resolve => { finishRoads = resolve; });
  const rails = await readFile(new URL('../public/data/rails.bin', import.meta.url));
  const traffic = createTraffic({ fetchBin: async name => name === 'rails.bin'
    ? rails.buffer.slice(rails.byteOffset, rails.byteOffset + rails.byteLength) : roads });
  traffic.ensure();
  await setImmediate();
  assert.ok(traffic.ready && traffic.trains.ready);
  assert.equal(traffic._state().D, null);
  for (let k = 0; k < 100; k++) traffic.update(0.05, { x: 6529, z: 5390 }, 900, 600);
  assert.ok(traffic.trains.count > 0);
  finishRoads(laneData());
  await setImmediate();
  assert.ok(traffic._state().D);
});

for (const [area, x, z] of [
  ['centre', 6650, 5250], ['Sant Joan', 6402, 2918], ['Valldoreix', 5692, 6489], ['Volpelleres', 6109, 3932],
]) {
  test('dos minuts de circulació (' + area + ')', async t => {
    let seed = 125;
    t.mock.method(Math, 'random', () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296));
    const traffic = await load(), view = { x, z };
    for (let k = 0; k < 2400; k++) {
      traffic.update(0.05, view, 150, 120);
      const d = traffic.debug();
      assert.equal(d.overlaps, 0, 'carrosseries superposades al pas ' + k);
      assert.ok(d.meanV > 0 && Number.isFinite(d.meanV));
    }
    assert.ok(traffic.count > 30);
    traffic.reset();
    assert.equal(traffic.count, 0);
    assert.equal(traffic.debug().reserved, 0);
    traffic.update(0, view, 150, 120);
    assert.ok(traffic.count > 0);
  });
}
