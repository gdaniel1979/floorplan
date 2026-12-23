// Az aktív szint rajzának (plan) műveletei: csomópontok és falak.
// A falak közös csomópontokra hivatkoznak, így a sarkok együtt mozognak.

import { activeLevel, newId, notify } from './state.js';
import * as G from './geometry.js';
import { pinOpenings, objectGeometry, offsetOnWall } from './objects.js';

export function getPlan() {
  const level = activeLevel();
  if (!level) return null;
  const p = (level.plan ??= {}); // kézzel szerkesztett / régi importban a szintnek lehet, hogy nincs rajza
  p.nodes ??= [];
  p.walls ??= [];
  p.rooms ??= [];
  p.rooms = p.rooms.filter(r => r.seed && typeof r.seed.x === 'number'); // korábbi (kézzel rajzolt) helyiség-formátum eldobása
  for (const r of p.rooms) r.height ??= 270; // korábbi mentésekben még nincs belmagasság (lásd rooms.js DEFAULT_ROOM_HEIGHT)
  p.objects ??= [];
  p.furniture ??= [];
  return p;
}

export function nodeById(plan, id) { return plan.nodes.find(n => n.id === id); }
export function wallById(plan, id) { return plan.walls.find(w => w.id === id); }

export function findNodeNear(plan, p, tol, excludeId = null) {
  // a LEGKÖZELEBBI, nem az első: kis nagyításnál több csomópont is a tűrésen belül lehet
  let best, bestD = tol;
  for (const n of plan.nodes) {
    if (n.id === excludeId) continue;
    const d = Math.hypot(n.x - p.x, n.y - p.y);
    if (d <= bestD) { best = n; bestD = d; }
  }
  return best;
}

export function addNode(plan, p) {
  const n = { id: newId(), x: round1(p.x), y: round1(p.y) };
  plan.nodes.push(n);
  return n;
}

export function addWall(plan, aId, bId, thickness, bulge = 0) {
  if (aId === bId) return null;
  const w = { id: newId(), a: aId, b: bId, thickness, bulge };
  plan.walls.push(w);
  notify();
  return w;
}

export function deleteWall(plan, id) {
  const gone = wallById(plan, id);
  plan.walls = plan.walls.filter(w => w.id !== id);
  plan.objects = plan.objects.filter(o => o.wallId !== id); // a falba ágyazott nyílászárók is törlődnek
  if (gone) for (const nodeId of [gone.a, gone.b]) joinStraightWalls(plan, nodeId);
  cleanupOrphanNodes(plan);
  notify();
}

// A T-elágazás a becsatlakozásnál kettévágja az átmenő falat. Ha a becsatlakozó
// falat törlik, a két fél már semmi miatt nincs külön: egy fallá olvad vissza
// (különben a fal darabokban maradna kijelölhető és húzható).
function joinStraightWalls(plan, nodeId) {
  const walls = plan.walls.filter(w => w.a === nodeId || w.b === nodeId);
  if (walls.length !== 2) return;
  const [keep, drop] = walls;
  if (throughPartner(plan, nodeId, keep.id) !== drop) return;

  const openings = plan.objects.filter(o => o.wallId === keep.id || o.wallId === drop.id)
    .map(o => ({ o, center: objectGeometry(plan, o)?.center }));
  const far = drop.a === nodeId ? drop.b : drop.a;
  if (keep.a === nodeId) keep.a = far; else keep.b = far;
  plan.walls = plan.walls.filter(w => w !== drop);
  for (const { o, center } of openings) {
    o.wallId = keep.id;
    if (center) o.offset = round1(offsetOnWall(plan, keep, center));
  }
}

// két csomópont összevonása (végpont másik pontra ejtésekor)
export function mergeNodes(plan, keepId, dropId) {
  if (keepId === dropId) return;
  for (const w of plan.walls) {
    if (w.a === dropId) w.a = keepId;
    if (w.b === dropId) w.b = keepId;
  }
  // elfajult (önmagába érő) falak eltávolítása, a beléjük ágyazott
  // nyílászárókkal együtt (ahogy a deleteWall és a wallrepair is teszi)
  const dead = new Set(plan.walls.filter(w => w.a === w.b).map(w => w.id));
  if (dead.size) {
    plan.walls = plan.walls.filter(w => !dead.has(w.id));
    plan.objects = plan.objects.filter(o => !dead.has(o.wallId));
  }
  cleanupOrphanNodes(plan);
}

export function cleanupOrphanNodes(plan) {
  const used = new Set();
  for (const w of plan.walls) { used.add(w.a); used.add(w.b); }
  plan.nodes = plan.nodes.filter(n => used.has(n.id));
}

// a fal hossza; ívnél az ívhossz
export function wallLengthOf(plan, w) {
  const a = nodeById(plan, w.a), b = nodeById(plan, w.b);
  return G.wallLength(a, b, w.bulge || 0);
}

// a fal hosszának beállítása: a b végpont csúszik az a felől nézett irányban
// (ívnél a húr skálázódik, a görbület aránya marad)
// --- belső (nettó) hosszak ---
//
// A csomópontok a falak TENGELYÉN ülnek, a felhasználó viszont belméretben
// gondolkodik: egy 4 m-es szoba fala legyen 4 m SZABAD hosszú. Ezért a
// hossz-bevitel és a rajzon látható hossz-címkék is belméretet használnak
// (a külső, láncolt méretvonalak maradnak külső méretek, ahogy tervrajzon
// szokás). Levonás csak ott van, ahol tényleg csatlakozik egy MÁSIK fal, ami
// belevág ebbe a falba: a szabad (nyitott) végen nincs levonás, és az
// egyenesen továbbfutó (kollineáris) szomszéd sem számít, mert nem keresztezi.

// mennyivel rövidebb a belső hossz a csomópontnál, ha onnan `dir` irányba
// indul a fal (excludeWallId: maga a vizsgált fal, azt nem nézzük)
export function endDeductionAt(plan, node, dir, excludeWallId) {
  if (!node) return 0;
  let max = 0;
  for (const o of plan.walls) {
    if (o.id === excludeWallId) continue;
    if (o.a !== node.id && o.b !== node.id) continue;
    const other = nodeById(plan, o.a === node.id ? o.b : o.a);
    if (!other) continue;
    const oDir = G.unit(node, other);
    if (Math.abs(dir.x * oDir.x + dir.y * oDir.y) > 0.999) continue; // egyenes folytatás
    max = Math.max(max, o.thickness / 2);
  }
  // T-csatlakozás KÖZÖS CSOMÓPONT NÉLKÜL: a fal vége egy másik fal testébe
  // fut, de nem pontosan a tengelyére (pl. pár centivel mellé), ezért a
  // wallrepair nem vágta ott ketté azt a falat. Ilyenkor is a falsíkig mérünk:
  // a levonás a csomóponttól a `dir` felé eső falsíkig tartó távolság.
  for (const o of plan.walls) {
    if (o.id === excludeWallId || o.bulge) continue;
    if (o.a === node.id || o.b === node.id) continue;
    const a = nodeById(plan, o.a), b = nodeById(plan, o.b);
    if (!a || !b) continue;
    const len = G.dist(a, b);
    if (len < 1e-6) continue;
    const half = o.thickness / 2;
    const u = G.unit(a, b);
    const along = (node.x - a.x) * u.x + (node.y - a.y) * u.y;
    if (along < -half || along > len + half) continue;
    let nrm = G.normal(a, b);
    let cos = nrm.x * dir.x + nrm.y * dir.y;
    if (Math.abs(cos) < 0.5) continue; // nagyjából párhuzamos: nem vág bele
    if (cos < 0) { nrm = { x: -nrm.x, y: -nrm.y }; cos = -cos; }
    const t = (node.x - a.x) * nrm.x + (node.y - a.y) * nrm.y; // eltérés a tengelytől, `dir` felé
    if (Math.abs(t) > half) continue; // nincs a fal testében
    max = Math.max(max, (half - t) / cos);
  }
  return max;
}

// a fal egyik végén (nodeId) levonandó félvastagság
export function endDeduction(plan, w, nodeId) {
  const node = nodeById(plan, nodeId);
  const far = nodeById(plan, nodeId === w.a ? w.b : w.a);
  if (!node || !far) return 0;
  return endDeductionAt(plan, node, G.unit(node, far), w.id);
}

// a fal belső (nettó) hossza
export function wallInteriorLengthOf(plan, w) {
  const len = wallLengthOf(plan, w) - endDeduction(plan, w, w.a) - endDeduction(plan, w, w.b);
  return Math.max(0, len);
}

// a belső hossz beállítása: visszaszámoljuk tengelyhosszra, azt állítjuk be
export function setWallInteriorLength(plan, w, interior, grow = 'auto') {
  if (!(interior > 0)) return;
  setWallLength(plan, w, interior + endDeduction(plan, w, w.a) + endDeduction(plan, w, w.b), grow);
}

// Melyik végpont mozduljon el a hossz módosításakor.
//   'a' | 'b' — az adott végpont mozog, a másik marad
//   'auto'    — a kevésbé beépített vég mozog; azonos fokszámnál a rajz
//               közepétől TÁVOLABBI, hogy az épület kifelé nőjön, és a
//               belső szerkezet maradjon a helyén
function growingEnd(plan, w, grow = 'auto') {
  if (grow === 'a' || grow === 'b') return grow;
  const deg = nodeDegrees(plan);
  const da = deg.get(w.a) || 0, db = deg.get(w.b) || 0;
  if (da !== db) return da < db ? 'a' : 'b';

  const a = nodeById(plan, w.a), b = nodeById(plan, w.b);
  if (!a || !b || !plan.nodes.length) return 'b';
  let cx = 0, cy = 0;
  for (const n of plan.nodes) { cx += n.x; cy += n.y; }
  cx /= plan.nodes.length; cy /= plan.nodes.length;
  return G.dist(a, { x: cx, y: cy }) > G.dist(b, { x: cx, y: cy }) ? 'a' : 'b';
}

// A hossz módosításakor az egyik végpont marad, a másik elmozdul. Az elmozduló
// végponttal EGYÜTT MOZOGNAK azok a falak, amik MERŐLEGESEK az elmozdulásra:
// azok csak eltolódnak, nem ferdülnek meg. Enélkül a mozduló sarkon lógó
// szomszédos falak megdőltek, és a derékszögű szoba trapézzá torzult.
//
// Az elmozdulással PÁRHUZAMOS falak nem terjesztik tovább a mozgást, csak
// megnyúlnak/rövidülnek — így egy téglalap alakú szoba téglalap marad, csak
// abban az irányban lesz nagyobb.
//
// Ferde (se nem párhuzamos, se nem merőleges) szomszédnál nincs mit tenni:
// az ilyen fal a mozgatástól szükségszerűen elfordul.
function setWallLength(plan, w, len, grow = 'auto') {
  const a = nodeById(plan, w.a), b = nodeById(plan, w.b);
  if (!a || !b) return;
  const current = G.wallLength(a, b, w.bulge || 0);
  if (!(len > 0) || !(current > 0)) return;

  const movingId = growingEnd(plan, w, grow) === 'a' ? w.a : w.b;
  const moving = nodeById(plan, movingId);
  const fixed = movingId === w.a ? b : a;

  const dirX = (moving.x - fixed.x) / current, dirY = (moving.y - fixed.y) / current;
  const delta = len - current;
  if (Math.abs(delta) < 1e-6) return;
  const d = { x: dirX * delta, y: dirY * delta };
  const dLen = Math.hypot(d.x, d.y);
  const dHat = { x: d.x / dLen, y: d.y / dLen };

  // ívnél nincs mit merevíteni, marad a régi, egyszerű nyújtás
  if (w.bulge) {
    const restore = pinOpenings(plan, [movingId]);
    moving.x = round1(fixed.x + dirX * len);
    moving.y = round1(fixed.y + dirY * len);
    restore();
    notify();
    return;
  }

  // az elmozdulásra merőleges falakon át terjed a mozgás
  const move = new Set([movingId]);
  const queue = [movingId];
  while (queue.length) {
    const id = queue.pop();
    const node = nodeById(plan, id);
    for (const o of plan.walls) {
      if (o.bulge) continue;
      if (o.a !== id && o.b !== id) continue;
      const otherId = o.a === id ? o.b : o.a;
      if (move.has(otherId)) continue;
      const other = nodeById(plan, otherId);
      if (!other) continue;
      const oLen = G.dist(node, other);
      if (oLen < 1e-6) continue;
      const dot = ((other.x - node.x) * dHat.x + (other.y - node.y) * dHat.y) / oLen;
      if (Math.abs(dot) > 1e-3) continue; // nem merőleges: nem visz tovább
      move.add(otherId);
      queue.push(otherId);
    }
  }
  // ha a mozgás visszaérne a rögzített véghez, a merevítés önellentmondó —
  // ilyenkor inkább csak a végpontot mozgatjuk (a régi viselkedés)
  if (move.has(fixed.id)) move.clear(), move.add(movingId);

  const restore = pinOpenings(plan, move);
  for (const id of move) {
    const n = nodeById(plan, id);
    n.x = round1(n.x + d.x);
    n.y = round1(n.y + d.y);
  }
  restore();
  notify();
}

// --- szabad távolság a fal két oldalán lévő szomszédos falig ---
//
// A legközelebbi PÁRHUZAMOS fal síkjáig mért távolság mindkét oldalon — ez az,
// amit a felhasználó "a helyiség mérete"-ként lát. Tisztán analitikus, ezért
// húzás közben is újraszámolható (a helyiség-nyomvonalak raszterezése nem az).
export function wallClearances(plan, w) {
  const a = nodeById(plan, w.a), b = nodeById(plan, w.b);
  if (!a || !b || w.bulge) return null;
  const len = G.dist(a, b);
  if (len < 1) return null;

  const dir = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  const nrm = { x: -dir.y, y: dir.x };
  const half = w.thickness / 2;

  // a fallal párhuzamos falak, a saját tengelyünkre vetítve
  const par = [];
  for (const o of plan.walls) {
    if (o.id === w.id || o.bulge) continue;
    const oa = nodeById(plan, o.a), ob = nodeById(plan, o.b);
    if (!oa || !ob) continue;
    const oLen = G.dist(oa, ob);
    if (oLen < 1) continue;
    const oDir = { x: (ob.x - oa.x) / oLen, y: (ob.y - oa.y) / oLen };
    if (Math.abs(dir.x * oDir.y - dir.y * oDir.x) > 1e-3) continue; // nem párhuzamos

    // csak akkor szomszéd, ha a hossza mentén át is fedik egymást
    const t0 = (oa.x - a.x) * dir.x + (oa.y - a.y) * dir.y;
    const t1 = (ob.x - a.x) * dir.x + (ob.y - a.y) * dir.y;
    if (Math.min(t0, t1) > len - 1 || Math.max(t0, t1) < 1) continue;

    const offset = (oa.x - a.x) * nrm.x + (oa.y - a.y) * nrm.y;
    const clear = Math.abs(offset) - half - o.thickness / 2;
    if (clear < 0.5) continue; // egy vonalban vagy átfedésben, nincs mit mérni

    par.push({ id: o.id, lo: Math.min(t0, t1), hi: Math.max(t0, t1), offset, clear });
  }
  if (!par.length) return null;

  // Mintavételezés a fal mentén: minden pontban oldalanként a LEGKÖZELEBBI
  // szomszédot vesszük. Egy hosszú fal több helyiséget is határolhat, ezért a
  // "legközelebbi átfedő fal" önmagában kevés: a mérővonal könnyen egy másik
  // helyiség fölé kerülne (ott a szám nem is igaz), a másik oldal pedig
  // olvashatatlanul takarásba került. A mintákból oldalanként a leghosszabb
  // ÖSSZEFÜGGŐ, ugyanahhoz a falhoz tartozó szakaszt választjuk.
  const hits = { neg: [], pos: [] };
  for (let i = 0; i < CLEAR_SAMPLES; i++) {
    const t = len * (i + 0.5) / CLEAR_SAMPLES;
    for (const key of ['neg', 'pos']) {
      const sign = key === 'neg' ? -1 : 1;
      let best = null;
      for (const p of par) {
        if (Math.sign(p.offset) !== sign || t < p.lo || t > p.hi) continue;
        if (!best || p.clear < best.clear) best = p;
      }
      hits[key].push(best);
    }
  }

  // a két oldal címkéje a szakaszán belül eltérő helyre kerül, hogy a fal
  // ugyanazon pontján ne fedjék egymást (és a helyiség-feliratot se)
  const neg = longestRun(hits.neg, len, 0.34);
  const pos = longestRun(hits.pos, len, 0.66);
  if (!neg && !pos) return null;
  return { a, dir, nrm, half, neg, pos };
}

const CLEAR_SAMPLES = 64;

// a minták leghosszabb, egyazon szomszéd falhoz tartozó összefüggő szakasza;
// a mérővonal ezen belül `frac` arányban áll
function longestRun(samples, len, frac) {
  let best = null;
  for (let i = 0; i < samples.length;) {
    const cur = samples[i];
    if (!cur) { i++; continue; }
    let j = i;
    while (j + 1 < samples.length && samples[j + 1]?.id === cur.id) j++;
    const n = j - i + 1;
    if (!best || n > best.n) best = { n, side: cur, lo: i / samples.length, hi: (j + 1) / samples.length };
    i = j + 1;
  }
  if (!best) return null;
  return {
    offset: best.side.offset, clear: best.side.clear,
    overlapAt: len * (best.lo + (best.hi - best.lo) * frac),
  };
}

// A fal ELTOLÁSA önmagára merőlegesen úgy, hogy a megadott oldalon a szabad
// távolság pontosan `value` legyen. A fal két végpontja együtt mozdul; a
// végein csatlakozó (az elmozdulással párhuzamos) falak csak megnyúlnak vagy
// rövidülnek — a derékszögek megmaradnak.
export function setWallClearance(plan, w, sideKey, value) {
  const c = wallClearances(plan, w);
  const side = c && c[sideKey];
  if (!side || !(value > 0)) return;

  const delta = value - side.clear;
  if (Math.abs(delta) < 0.01) return;
  const dirSign = -Math.sign(side.offset); // a szomszédtól ELFELÉ növelünk
  const a = nodeById(plan, w.a), b = nodeById(plan, w.b);
  const restore = pinOpenings(plan, [w.a, w.b]);
  for (const n of [a, b]) {
    n.x = round1(n.x + c.nrm.x * dirSign * delta);
    n.y = round1(n.y + c.nrm.y * dirSign * delta);
  }
  restore();
  notify();
}

// A fal vastagságának módosítása FALSÍK-IGAZÍTÁSSAL.
//
// A falak a tengelyükre szimmetrikusak, ezért vastagság-váltáskor alapból
// mindkét síkjuk elmozdul a felével. Ha viszont az egyik síkot a helyén
// akarjuk tartani (pl. egy lelépcsőző fal felső síkja végig egyvonalban
// maradjon), a tengelyt el kell tolni a különbség felével.
//
//   align: 'center' — a tengely marad (alapértelmezés, a régi viselkedés)
//          'plus'   — a normál (+) irányú falsík marad a helyén
//          'minus'  — a másik falsík marad a helyén
//
// Az eltolás merőleges a falra: a két végpont EGYÜTT mozdul, a végein
// csatlakozó (az elmozdulással párhuzamos) falak csak megnyúlnak — a
// derékszögek megmaradnak, ahogy a setWallClearance-nél is.
export function setWallThickness(plan, w, thickness, align = 'center') {
  if (!(thickness > 0)) return;
  const delta = thickness - w.thickness;
  w.thickness = thickness;

  if (align !== 'plus' && align !== 'minus') { notify(); return; }
  const a = nodeById(plan, w.a), b = nodeById(plan, w.b);
  if (!a || !b || w.bulge || Math.abs(delta) < 0.01) { notify(); return; }

  const n = G.normal(a, b);
  const shift = (align === 'plus' ? -1 : 1) * delta / 2;
  const restore = pinOpenings(plan, [w.a, w.b]);
  for (const node of [a, b]) {
    node.x = round1(node.x + n.x * shift);
    node.y = round1(node.y + n.y * shift);
  }
  restore();
  notify();
}

// A falak VALÓDI síkjai, tengelyre merőlegesen bontva. A rács-alapú
// alak-felismerés (raster.js) 2 cm-es cellákkal dolgozik, ezért a kontúr
// legfeljebb egy cellányit tévedhet: a falsík hol pont a helyére, hol 1 cm-rel
// mellé esik. Ez eltérő vastagságú falak találkozásánál apró lépcsőként is
// kilátszik. A nyers kontúrt ezekre a síkokra illesztjük vissza.
//
// Csak a tengelyirányú (vízszintes/függőleges) falakkal foglalkozunk — ferde
// falnál nincs egyetlen x/y sík, amire illeszteni lehetne.
export function wallFacePlanes(plan) {
  const xs = new Set(), ys = new Set();
  for (const w of plan.walls) {
    if (w.bulge) continue;
    const a = nodeById(plan, w.a), b = nodeById(plan, w.b);
    if (!a || !b) continue;
    const half = w.thickness / 2;
    if (Math.abs(a.y - b.y) < 0.01) {        // vízszintes fal
      ys.add(a.y - half); ys.add(a.y + half);
      xs.add(a.x); xs.add(b.x);              // a fal lapos vége
    } else if (Math.abs(a.x - b.x) < 0.01) { // függőleges fal
      xs.add(a.x - half); xs.add(a.x + half);
      ys.add(a.y); ys.add(b.y);
    }
  }
  return { xs: [...xs], ys: [...ys] };
}

// A falakból számolt alakzatok (exterior.js, rooms.js) gyorsítótárának kulcsa: 32 BITES EGÉSZ hash (FNV-1a), Math.imul-lal.
//
// A korábbi változat lebegőpontosan halmozott (h = h * 33 + ...), ami kb. 12
// csomópont fölött túlnőtt a double 15-16 értékes jegyén: onnantól a KÉSŐBBI
// csomópontok koordinátái egyszerűen elvesztek a kerekítésben. Az ujjlenyomat
// így nem változott akkor sem, amikor a rajz igen — a fal-alak és a méretlánc
// a régi geometriával maradt a gyorsítótárban. A tünet: a falat elhúzva és
// elengedve a sraffozott fal a régi helyén maradt, és csak a (közvetlenül a
// csomópontokból rajzolt) kijelölés ugrott az új helyre.
//
// A fal végpontjait is bele kell keverni, nem csak a vastagságát: egyébként a
// falak ÁTKÖTÉSE (ugyanannyi csomópont és fal, más összeköttetéssel) sem
// látszana meg.
export function wallFingerprint(plan) {
  let h = 2166136261;
  const mix = v => { h = Math.imul(h ^ (v | 0), 16777619); };

  mix(plan.nodes.length);
  mix(plan.walls.length);

  const idx = new Map();
  plan.nodes.forEach((n, i) => {
    idx.set(n.id, i);
    mix(Math.round(n.x * 10));
    mix(Math.round(n.y * 10));
  });
  for (const w of plan.walls) {
    mix(idx.has(w.a) ? idx.get(w.a) : -1);
    mix(idx.has(w.b) ? idx.get(w.b) : -1);
    mix(Math.round(w.thickness * 10));
    mix(Math.round((w.bulge || 0) * 100));
  }
  return h;
}

// csomópontok fokszáma (hány fal csatlakozik)
function nodeDegrees(plan) {
  const deg = new Map();
  for (const w of plan.walls) {
    deg.set(w.a, (deg.get(w.a) || 0) + 1);
    deg.set(w.b, (deg.get(w.b) || 0) + 1);
  }
  return deg;
}

export function round1(v) { return Math.round(v * 10) / 10; }

// az adott fal `nodeId` végén lévő "átmenő" párja: egy másik, pontosan
// ellentétes irányú, azonos vastagságú fal — vagyis vizuálisan egyenesen
// folytatódik ugyanabban a falban (T-elágazás-szétvágás miatt két külön
// fal-objektum reprezentál egy folytonos falat). null, ha a csomópont
// valódi sarok, vég, vagy nem passzoló vastagságú elágazás. Íves falra
// sosem illeszkedik (a húr-irány csak közelítő lenne).
export function throughPartner(plan, nodeId, wallId) {
  const n = nodeById(plan, nodeId);
  const w = wallById(plan, wallId);
  if (!n || !w || w.bulge) return null;
  const dir = G.unit(n, nodeById(plan, w.a === nodeId ? w.b : w.a));
  for (const c of plan.walls) {
    if (c.id === wallId || c.bulge || c.thickness !== w.thickness) continue;
    if (c.a !== nodeId && c.b !== nodeId) continue;
    const cDir = G.unit(n, nodeById(plan, c.a === nodeId ? c.b : c.a));
    if (dir.x * cDir.x + dir.y * cDir.y < -0.999) return c;
  }
  return null;
}

// A falon át egyenesen végigfutó falsor (T-elágazásoknál több fal-darab):
// a darabok és a csomópontok sorrendben, egyik végétől a másikig
export function straightRun(plan, w) {
  const walls = [w], nodeIds = [w.a, w.b], seen = new Set([w.id]);
  const walk = (nodeId, addWall, addNodeId) => {
    let cur = w, partner;
    while ((partner = throughPartner(plan, nodeId, cur.id)) && !seen.has(partner.id)) {
      seen.add(partner.id);
      nodeId = partner.a === nodeId ? partner.b : partner.a;
      addWall(partner);
      addNodeId(nodeId);
      cur = partner;
    }
  };
  walk(w.a, x => walls.unshift(x), id => nodeIds.unshift(id));
  walk(w.b, x => walls.push(x), id => nodeIds.push(id));
  return { walls, nodeIds };
}

// Csatlakozik-e más fal a megadott falakhoz (a csomópontjaikon át)? Az ilyen fal
// csak önmagára merőlegesen tolható, különben a szomszédai megferdülnének.
export function hasNeighbours(plan, walls, nodeIds) {
  const own = new Set(walls), ids = new Set(nodeIds);
  return plan.walls.some(o => !own.has(o) && (ids.has(o.a) || ids.has(o.b)));
}
