// A nézet igazítása az aktív szint teljes rajzára: a fejléc gombjával, betöltéskor,
// és szintváltáskor, ha az új szint rajza kívül esne a látható területen.

import { fitToBounds, getViewBox } from './canvas.js';
import { getPlan } from './plan.js';
import { activeLevel, onChange } from './state.js';

let shownLevelId = null;

export function initViewFit() {
  document.getElementById('fit-view-btn').addEventListener('click', fit);

  onChange(() => {
    const id = activeLevel()?.id;
    if (id === shownLevelId) return;
    const first = shownLevelId === null;
    shownLevelId = id;
    if (first || !mostlyVisible()) fit();
  });
}

function fit() {
  const b = planBounds();
  if (b) fitToBounds(b.minX, b.minY, b.maxX, b.maxY);
}

// a falak és a tárgyak befoglaló téglalapja; null, ha a szint üres
function planBounds() {
  const plan = getPlan();
  if (!plan) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (x, y, r = 0) => {
    minX = Math.min(minX, x - r); minY = Math.min(minY, y - r);
    maxX = Math.max(maxX, x + r); maxY = Math.max(maxY, y + r);
  };
  for (const n of plan.nodes) add(n.x, n.y);
  for (const f of plan.furniture) add(f.x, f.y, Math.max(f.w, f.h) / 2);
  return minX <= maxX ? { minX, minY, maxX, maxY } : null;
}

// a rajz legalább kétharmada a képernyőn van, és nem elenyészően kicsi — ilyenkor
// a felhasználó beállított nézete marad (pl. két szint összevetésekor)
function mostlyVisible() {
  const b = planBounds();
  if (!b) return true;
  const v = getViewBox();
  const w = Math.max(1, b.maxX - b.minX), h = Math.max(1, b.maxY - b.minY);
  const seenW = Math.min(b.maxX, v.x + v.w) - Math.max(b.minX, v.x);
  const seenH = Math.min(b.maxY, v.y + v.h) - Math.max(b.minY, v.y);
  if (seenW <= 0 || seenH <= 0) return false;
  return (seenW * seenH) / (w * h) > 0.66 && Math.max(w / v.w, h / v.h) > 0.15;
}
