// Helyiség-felismerés: egy kattintott pontból induló, falakkal körbezárt terület
// megkeresése rács-alapú kitöltéssel (flood fill), majd a kontúr vektorizálása
// terület- és súlypont-számításhoz. A falak vastagsága a rácsba "beleég", így
// a kapott terület a valós belső (nettó) alapterületet adja, nem a faltengelyig
// mért méretet — és mindig szinkronban marad a falakkal, mert nincs külön,
// kézzel rajzolt határ: a helyiség alakja a falakból származik.
//
// A rács MINDIG a kattintott pont körül, helyileg épül fel (nem az egész
// alaprajz méretéhez igazodva) — így egy nagy, sok helyiséges lakásban is
// éles (2 cm-es) marad a felbontás akár egy apró fülkénél is. Ha a helyi rács
// nem elég nagy egy adott helyiséghez, egyre nagyobb sugárral újrapróbáljuk.
//
// FONTOS: a helyiség színe (color) csak adatként/jegyzetként tárolódik —
// a rajzon (vászon) NEM jelenik meg kitöltésként, csak a helyiség-szerkesztő
// buborékban választható, későbbi (pl. anyagszámítási) felhasználáshoz.

import { newId, notify } from './state.js';
import { round1, nodeById, wallFacePlanes, wallFingerprint } from './plan.js';
import { ui } from './uistate.js';
import * as R from './raster.js';

// A próbált rácsok: fél-oldalhossz és cellaméret (cm). Az első, ami körbezárja a
// helyiséget, nyer; a nagyok (udvar, telek) durvább cellával is pontosak, mert a
// kontúr a végén a valódi falsíkokra illeszkedik.
const GRIDS = [[300, 2], [500, 2], [1000, 2], [2000, 4], [5000, 10]];
export const DEFAULT_ROOM_HEIGHT = 270; // cm – belmagasság, felület-számításhoz (surfaces.js)

const DEFAULT_COLORS = ['#cfe8ff', '#ffe8cf', '#d9f2d0', '#f2d0e8', '#fff3b0', '#d0e8f2', '#e8d0f2', '#f2e0d0'];
let colorCursor = 0;
function nextDefaultColor() {
  const c = DEFAULT_COLORS[colorCursor % DEFAULT_COLORS.length];
  colorCursor++;
  return c;
}

// --- flood fill egy adott pontból, helyi (kattintott pont körüli) rácson ---

function floodFillRoom(plan, seed) {
  for (const [radius, cell] of GRIDS) {
    const res = tryFlood(plan, seed, radius, cell);
    if (res !== 'expand') return res;
  }
  return null; // a legnagyobb rácson is kifut: tényleg nyitott
}

function tryFlood(plan, seed, radius, cell) {
  const minX = seed.x - radius, minY = seed.y - radius;
  const cols = Math.ceil((radius * 2) / cell), rows = cols;

  const blocked = new Uint8Array(cols * rows);
  for (const wall of plan.walls) {
    if (!wallNearBox(plan, wall, minX, minY, cols * cell, rows * cell)) continue;
    R.rasterizeWall(blocked, cols, rows, minX, minY, cell, plan, wall);
  }
  R.blockNodeCorners(blocked, cols, rows, minX, minY, cell, plan);

  const sx = Math.floor((seed.x - minX) / cell), sy = Math.floor((seed.y - minY) / cell);
  if (blocked[sy * cols + sx]) return null; // a pont falon van

  const { filled, edge } = R.floodRegion(blocked, cols, rows, sy * cols + sx);
  if (edge) return 'expand'; // vagy nyitott, vagy csak a helyi rács volt kicsi

  const first = filled.indexOf(1);
  const poly = R.regionPolygon(filled, cols, rows, first % cols, Math.floor(first / cols), 1,
    minX, minY, cell, wallFacePlanes(plan));
  if (!poly) return null;

  const { area, cx, cy } = R.polygonAreaAndCentroid(poly);
  return { poly, areaM2: area / 10000, centroid: { x: cx, y: cy }, filled, cols, rows, minX, minY, cell };
}

// gyors előszűrés: kihagyja azokat a falakat, amik biztosan nem érnek bele a helyi rácsba
function wallNearBox(plan, wall, minX, minY, w, h) {
  const half = wall.thickness / 2 + 5;
  const maxX = minX + w, maxY = minY + h;
  const a = nodeById(plan, wall.a), b = nodeById(plan, wall.b);
  if (!a || !b) return false;
  const wMinX = Math.min(a.x, b.x) - half, wMaxX = Math.max(a.x, b.x) + half;
  const wMinY = Math.min(a.y, b.y) - half, wMaxY = Math.max(a.y, b.y) + half;
  return !(wMaxX < minX || wMinX > maxX || wMaxY < minY || wMinY > maxY);
}

export function polygonToPathD(poly) {
  return 'M ' + poly.map(p => `${p.x} ${p.y}`).join(' L ') + ' Z';
}

// --- helyiség-cache ---
//
// A kitöltés drága (helyiségenként negyedmillió cella), a rajz viszont minden
// nagyításkor és kijelöléskor újrarajzolódik. Ezért csak akkor számolunk újra, ha
// a falak vagy a helyiség pontja változott; húzás közben az utolsó alak marad.
const traceCache = new Map(); // roomId -> { key, trace }

export function getRoomTrace(plan, room) {
  const hit = traceCache.get(room.id);
  if (ui.dragging && hit) return hit.trace;
  const key = `${wallFingerprint(plan)}|${room.seed.x}|${room.seed.y}`;
  if (hit?.key === key) return hit.trace;
  const trace = floodFillRoom(plan, room.seed);
  traceCache.set(room.id, { key, trace });
  return trace;
}

// beleesik-e egy pont a nyomvonal területébe
export function isPointInTrace(trace, x, y) {
  const gx = Math.floor((x - trace.minX) / trace.cell);
  const gy = Math.floor((y - trace.minY) / trace.cell);
  if (gx < 0 || gy < 0 || gx >= trace.cols || gy >= trace.rows) return false;
  return !!trace.filled[gy * trace.cols + gx];
}

// A helyiséget egyetlen belső pont azonosítja. Ha az a pont a fal közelében van
// (oda kattintottak), egy fal arrébb húzása könnyen átlépi, és a helyiség eltűnne,
// vagy a szomszédba ugrana. Ezért falmozgatás ELŐTT a pontot a helyiség közepére
// tesszük. Közös területen (kitörölt válaszfal) nem, mert akkor a fal
// visszarajzolása után mindkét helyiség ugyanarra az oldalra kerülne.
export function centerRoomSeeds(plan) {
  for (const room of plan.rooms) {
    const trace = getRoomTrace(plan, room);
    if (!trace || !isPointInTrace(trace, trace.centroid.x, trace.centroid.y)) continue;
    if (plan.rooms.some(r => r !== room && isPointInTrace(trace, r.seed.x, r.seed.y))) continue;
    room.seed = { x: round1(trace.centroid.x), y: round1(trace.centroid.y) };
  }
}

// --- helyiség CRUD ---

// új helyiség létrehozása egy kattintott pontból; ha a pont egy már létező
// helyiség belsejébe esik, azt adja vissza duplikátum-létrehozás helyett
export function addRoomAt(plan, seed) {
  const trace = floodFillRoom(plan, seed);
  if (!trace) return { ok: false, reason: 'not-enclosed' };

  for (const r of plan.rooms) {
    if (isPointInTrace(trace, r.seed.x, r.seed.y)) return { ok: true, room: r, existing: true };
  }

  const room = {
    id: newId(),
    name: `Helyiség ${plan.rooms.length + 1}`,
    color: nextDefaultColor(),
    height: DEFAULT_ROOM_HEIGHT,
    seed: { x: round1(seed.x), y: round1(seed.y) },
  };
  plan.rooms.push(room);
  notify();
  return { ok: true, room, existing: false };
}

export function renameRoom(plan, id, name) {
  const r = plan.rooms.find(r => r.id === id);
  if (r && name) { r.name = name; notify(); }
}

export function recolorRoom(plan, id, color) {
  const r = plan.rooms.find(r => r.id === id);
  if (r) { r.color = color; notify(); }
}

export function setRoomHeight(plan, id, height) {
  const r = plan.rooms.find(r => r.id === id);
  if (r && height > 0) { r.height = round1(height); notify(); }
}

export function deleteRoom(plan, id) {
  plan.rooms = plan.rooms.filter(r => r.id !== id);
  traceCache.delete(id);
  notify();
}
