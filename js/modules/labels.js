// Feliratok szétrendezése: a rajz minden felirata ide kerül be a lehetséges
// helyeivel együtt, és fontossági sorrendben mindegyik a legkevésbé zavaró
// helyét kapja. Ha a megszokott helye szabad, ott marad. Ami sehol nem fér el
// olvashatóan, az kimarad — nagyításkor (több hely) magától visszatér.

const PAD = 1.5;          // px – ennyi levegő maradjon két felirat között
const HIDE_OVERLAP = 0.2; // a felirat ekkora hányadának takarásánál már inkább elhagyjuk
const WALL_WEIGHT = 0.3;  // falra írni kisebb baj, mint másik feliratra

// becsült szövegszélesség (a mérés, getBBox, minden rajzoláskor túl drága lenne)
export function textWidth(text, size, factor = 0.58) {
  return text.length * size * factor;
}

// a `deg` fokkal elforgatott w×h téglalap befoglalója (cx, cy) körül
export function boxAt(cx, cy, w, h, deg = 0) {
  const r = deg * Math.PI / 180, c = Math.abs(Math.cos(r)), n = Math.abs(Math.sin(r));
  const hw = (w * c + h * n) / 2, hh = (w * n + h * c) / 2;
  return { x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh };
}

function overlap(a, b) {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return w > 0 && h > 0 ? w * h : 0;
}

export function createLabelLayout(s) {
  const taken = [], walls = [];
  const pad = PAD / s;

  // [hányad más feliraton, hányad falon] – a felirat területéhez képest
  function cover(box) {
    const area = (box.x1 - box.x0) * (box.y1 - box.y0) || 1;
    let text = 0, wall = 0;
    for (const t of taken) text += overlap(box, t);
    for (const w of walls) wall += overlap(box, w);
    return [text / area, wall / area];
  }

  return {
    block(box) { taken.push(box); },
    wall(box) { walls.push(box); },

    // A jelöltek közül a legjobb; a sorrendjük a preferencia. `hide`: ha sehol
    // nincs elég hely, null (a felirat elhagyható). A jelölt: { box, ... }
    pick(candidates, { hide = false } = {}) {
      let best = null, bestCost = Infinity, bestText = 0;
      for (let i = 0; i < candidates.length; i++) {
        const b = candidates[i].box;
        const [text, wall] = cover({ x0: b.x0 - pad, y0: b.y0 - pad, x1: b.x1 + pad, y1: b.y1 + pad });
        // a megszokott hely (0.) falon is jó: a falra fektetett szám szándékos
        const cost = text + (i ? wall * WALL_WEIGHT + 0.002 * i : 0);
        if (cost < bestCost) { best = candidates[i]; bestCost = cost; bestText = text; }
        if (cost === 0) break;
      }
      if (!best || (hide && bestText > HIDE_OVERLAP)) return null;
      taken.push(best.box);
      return best;
    },

    isFree(box) { return cover(box)[0] === 0; },
  };
}

// a kész (elforgatott) felirat arrébb tolása a transform elé írt eltolással
export function shiftNode(node, dx, dy) {
  if (!dx && !dy) return;
  node.setAttribute('transform', `translate(${dx} ${dy}) ${node.getAttribute('transform') || ''}`);
}
