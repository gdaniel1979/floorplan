// A falak alakjának és külső sziluettjének felismerése, és az ebből képzett
// láncolt méretvonalak (szakaszonkénti + teljes hossz), ahogy egy
// építészeti tervrajzon szokás — a méretek a KÜLSŐ falsíkhoz igazodnak.
//
// A rács itt az egész alaprajzra épül fel (nem helyiségenként, mint a
// rooms.js-ben), ezért gyorsítótárazva fut csak újra, ha a falak tényleg
// változtak (lásd getDimensionChains).

import { nodeById, wallFacePlanes, wallFingerprint } from './plan.js';
import * as G from './geometry.js';
import * as R from './raster.js';
import { ui } from './uistate.js';

const CELL = 2; // cm
const MARGIN = 100; // cm – ennyivel nagyobb rácsot építünk az épület befoglaló téglalapjánál
// ilyen közel eső csomópont számít "ráillesztett" töréspontnak — vastag (pl. 30 cm-es)
// külső falnál egy T-elágazás csomópontja kb. fél-vastagságnyira (itt akár 15 cm) esik
// a fal külső síkjától, ezért ennek a tűrésnek ezt is bőven le kell fednie
const BREAK_TOL = 20;
const MIN_SEG = 3; // cm – ennél közelebb az él végéhez nem keresünk töréspontot
// cm – ennél közelebbi töréspontokat EGYNEK vesszük. Az ennél rövidebb szakasz
// úgysem olvasható ki a rajzról, viszont a kivezető vonalai egymásra torlódnak.
const MIN_BREAK_GAP = 12;
// cm – ennél rövidebb sziluett-élre nem teszünk méretláncot (rács-zaj)
const MIN_CHAIN_LEN = 12;
const CORNER_TOL = 40; // cm – ilyen közelségben lévő valódi csomópont számít az él saját sarkának
                       // (ezt ki kell zárni a töréspont-keresésből, mert a tengelyponton van,
                       // nem a fal-síkon — máskülönben minden sarok mellett egy hamis "törés" jönne)

const DRAG_CELL = 4; // cm – húzás közben durvább rács: minden egérmozdulatra újraszámolódik
const MAX_CELLS = 4_000_000;

// A falak sraffozott alakja. A teljes alaprajzra rácsot építünk, beleégetjük a
// falakat, és MINDEN összefüggő falcsoport körvonalát, valamint minden, falakkal
// körülzárt üres foltot kikeresünk belőle — így a háztól külön álló melléképület,
// kerítés vagy egy szoba közepén kezdett válaszfal is megjelenik.
//   outlines    – az összes falcsoport körvonala
//   silhouettes – ezek közül a kívülről látszók (nem egy helyiségen belül állnak)
//   holes       – a körülzárt foltok (helyiség-szerű lyukak), függetlenül attól,
//                 hogy a felhasználó létrehozott-e már ott helyiséget
function buildWallShape(plan) {
  const shape = { outlines: [], silhouettes: [], holes: [] };
  if (!plan.walls.length || plan.nodes.length < 2) return shape;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of plan.nodes) {
    minX = Math.min(minX, n.x); minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x); maxY = Math.max(maxY, n.y);
  }
  for (const w of plan.walls) { // az íves fal hasa kilóghat a csomópontok közül
    if (!w.bulge) continue;
    const m = G.arcMidpoint(nodeById(plan, w.a), nodeById(plan, w.b), w.bulge);
    minX = Math.min(minX, m.x); minY = Math.min(minY, m.y);
    maxX = Math.max(maxX, m.x); maxY = Math.max(maxY, m.y);
  }
  minX -= MARGIN; minY -= MARGIN; maxX += MARGIN; maxY += MARGIN;
  // nagyon nagy rajznál (telek kerítéssel) durvább rács — a falsíkokra illesztés
  // után a körvonal így is pontos
  let cell = ui.dragging ? DRAG_CELL : CELL;
  while ((maxX - minX) / cell * ((maxY - minY) / cell) > MAX_CELLS) cell += 1;
  const cols = Math.ceil((maxX - minX) / cell), rows = Math.ceil((maxY - minY) / cell);

  const blocked = new Uint8Array(cols * rows);
  for (const w of plan.walls) R.rasterizeWall(blocked, cols, rows, minX, minY, cell, plan, w);
  R.blockNodeCorners(blocked, cols, rows, minX, minY, cell, plan);

  const planes = wallFacePlanes(plan);
  const empty = R.labelRegions(blocked, cols, rows, 0);
  const solid = R.labelRegions(blocked, cols, rows, 1, true);
  const polygon = (grid, r) => R.regionPolygon(grid, cols, rows, r.x, r.y, r.id, minX, minY, cell, planes);

  for (const r of empty.regions) {
    if (r.edge) continue; // a házon kívüli terület
    const poly = polygon(empty.labels, r);
    if (poly) shape.holes.push(poly);
  }
  for (const r of solid.regions) {
    const poly = polygon(solid.labels, r);
    if (!poly) continue;
    shape.outlines.push(poly);
    // a bal-felső cellától balra lévő üres terület: ha az a külvilág, kívülről látszik
    const left = empty.labels[r.y * cols + r.x - 1];
    if (empty.regions[left - 1]?.edge) shape.silhouettes.push(poly);
  }
  return shape;
}

// Gyorsítótár: a rács-építés a drága rész, ezért csak akkor fut újra, ha a
// falak ténylegesen változtak (pl. helyiség átnevezése nem számít).
let shapeCache = null; // { key, outlines, silhouettes, holes }

function getWallShape(plan) {
  const key = `${wallFingerprint(plan)}|${ui.dragging}`;
  if (shapeCache?.key !== key) shapeCache = { key, ...buildWallShape(plan) };
  return shapeCache;
}

// az épület(ek) kívülről látszó körvonalai
export function exteriorSilhouettes(plan) { return getWallShape(plan).silhouettes; }

// a falak sraffozott alakjának összes határvonala (render.js, measure.js)
export function wallShapePolygons(plan) {
  const { outlines, holes } = getWallShape(plan);
  return [...outlines, ...holes];
}

// a sziluett minden élére kiszámolja a méretezéshez szükséges töréspontokat
// (a más falaktól odacsatlakozó csomópontok vetületét) és a kifelé mutató irányt
function dimensionChains(plan, silhouette) {
  // egyetlen falból álló csoport: ott a falra írt hossz-címke a hasznos szám
  if (!silhouette || nodesInBounds(plan, silhouette) < 3) return [];
  // A körüljárási irányból tudjuk, merre van KIFELÉ. (A súlyponthoz mért irány
  // U vagy L alakú háznál téved: a beugró méretvonala a falakra kerülne.)
  let area = 0;
  silhouette.forEach((p, i) => {
    const q = silhouette[(i + 1) % silhouette.length];
    area += p.x * q.y - q.x * p.y;
  });
  const outward = area > 0 ? -1 : 1;
  const n = silhouette.length;
  const arcs = plan.walls.some(w => w.bulge);
  const chains = [];

  for (let i = 0; i < n; i++) {
    const p1 = silhouette[i], p2 = silhouette[(i + 1) % n];
    const len = G.dist(p1, p2);
    // A sziluett minden éle KÜLÖN méretláncot kap. A rács-alapú felismerés
    // apró (néhány centis) éleket is hagyhat a csatlakozásoknál — főleg ott,
    // ahol eltérő vastagságú falak találkoznak. Ezek saját "0,0x"-es
    // méretláncként jelentek meg, egymásra torlódó kivezető vonalakkal.
    // Ilyen rövid szakaszt nem méretezünk.
    if (len < MIN_CHAIN_LEN) continue;
    if (arcs && !besideStraightWall(plan, G.mid(p1, p2))) continue; // az ív lépcsős rács-éle
    const dir = G.unit(p1, p2);
    const rawNormal = G.normal(p1, p2);
    const normal = { x: rawNormal.x * outward, y: rawNormal.y * outward };

    // az él két végéhez legközelebbi valódi csomópontok — ezek a "sarok" tengelypontjai,
    // nem tényleges töréspontok (a fal félvastagsága miatt csúsznak el a sziluett-végponttól)
    const cornerStart = nearestNode(plan, p1, CORNER_TOL);
    const cornerEnd = nearestNode(plan, p2, CORNER_TOL);

    // töréspontok: a plan összes (nem sarok-) csomópontja, ami erre az élre esik (T-elágazás)
    const breaks = new Set([0, len]);
    for (const node of plan.nodes) {
      if (node === cornerStart || node === cornerEnd) continue;
      const t = (node.x - p1.x) * dir.x + (node.y - p1.y) * dir.y;
      if (t < MIN_SEG || t > len - MIN_SEG) continue;
      const perp = Math.abs((node.x - p1.x) * rawNormal.x + (node.y - p1.y) * rawNormal.y);
      if (perp <= BREAK_TOL) breaks.add(Math.round(t));
    }
    // Az egymáshoz közel eső töréspontok összevonása. Enélkül két, néhány
    // centire lévő csomópont (tipikusan eltérő vastagságú falak találkozásánál,
    // vagy miután egy fal vastagságát átállították) külön-külön töréspontot
    // kapott, és a lánc 0,0x-es szemét-szakaszokra esett szét, egymásra
    // torlódó kivezető vonalakkal. A két végpontot mindig megtartjuk, hogy a
    // lánc ne rövidüljön meg.
    const merged = [0];
    for (const t of [...breaks].sort((a, b) => a - b)) {
      if (t <= 0 || t >= len) continue;
      if (t - merged[merged.length - 1] < MIN_BREAK_GAP) continue;
      if (len - t < MIN_BREAK_GAP) continue;
      merged.push(t);
    }
    merged.push(len);

    const points = merged.map(t => ({ x: p1.x + dir.x * t, y: p1.y + dir.y * t, t }));

    chains.push({ p1, p2, dir, normal, len, points });
  }
  return chains;
}

// egy körvonal-pont egyenes fal síkján fekszik-e
function besideStraightWall(plan, p) {
  return plan.walls.some(w => !w.bulge
    && G.distToSegment(p, nodeById(plan, w.a), nodeById(plan, w.b)) <= w.thickness / 2 + CELL);
}

function nodesInBounds(plan, poly) {
  const xs = poly.map(p => p.x), ys = poly.map(p => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  return plan.nodes.filter(n => n.x >= x0 && n.x <= x1 && n.y >= y0 && n.y <= y1).length;
}

function nearestNode(plan, p, tol) {
  let best = null, bestD = tol;
  for (const n of plan.nodes) {
    const d = Math.hypot(n.x - p.x, n.y - p.y);
    if (d < bestD) { bestD = d; best = n; }
  }
  return best;
}

// a láncok a sziluettel együtt, falváltozáskor számolódnak újra
let cache = null; // { key, chains }

export function getDimensionChains(plan) {
  const shape = getWallShape(plan);
  if (cache?.key !== shape.key) {
    cache = { key: shape.key, chains: shape.silhouettes.flatMap(s => dimensionChains(plan, s)) };
  }
  return cache.chains;
}

// igaz, ha egy fal (mindkét végpontja) egy méretlánc élére illeszkedik —
// ilyenkor a régi, falra írt hossz-címke elhagyható (a lánc már jelzi)
export function wallOnChains(plan, wall, chains) {
  const a = nodeById(plan, wall.a), b = nodeById(plan, wall.b);
  if (!a || !b) return false;
  return chains.some(ch => onLine(a, ch) && onLine(b, ch));
}

function onLine(p, chain) {
  const t = (p.x - chain.p1.x) * chain.dir.x + (p.y - chain.p1.y) * chain.dir.y;
  if (t < -BREAK_TOL || t > chain.len + BREAK_TOL) return false;
  const perp = (p.x - chain.p1.x) * chain.normal.x + (p.y - chain.p1.y) * chain.normal.y;
  return Math.abs(perp) <= BREAK_TOL;
}
