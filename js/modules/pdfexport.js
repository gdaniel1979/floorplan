// PDF-export: a rajzot egy nyomtatási ablakba tesszük ki, ahol a böngésző
// "Nyomtatás → Mentés PDF-be" funkciója írja ki a fájlt. Így az eredmény
// VEKTOROS marad (a méretszámok, feliratok élesek, nagyíthatók), és nincs
// szükség külső PDF-könyvtárra sem — az alkalmazás offline is működik.
//
// Két dolog kell ahhoz, hogy a lap olvasható legyen:
//
//  1. A feliratok és vonalvastagságok a képernyő-léptékből (px/cm) számolódnak,
//     ezért nem elég a mostani nézetet klónozni. Az export idejére a léptéket a
//     PAPÍRHOZ igazítjuk (setScaleOverride), így a szöveg pontosan akkora lesz,
//     ahány mm-t kértek — a rajz méretarányától függetlenül.
//  2. Egy teljes alaprajz minden feliratával együtt egy A4-en olvashatatlanul
//     zsúfolt. Ezért a párbeszéd megengedi, hogy mit vigyünk papírra; a
//     legsűrűbb rétegek (nyílászáró-méretek, belmagasság, falhosszak,
//     bútorfeliratok) alapból KI vannak kapcsolva.

import { getSvg, getViewBox, setViewBox, setScaleOverride } from './canvas.js';
import { getPlan } from './plan.js';
import { renderAll } from './render.js';
import { rotatedPoint } from './furniture.js';
import { ui } from './uistate.js';
import { showToast } from './toast.js';

// cm – ennyi levegő maradjon a rajz körül; a külső méretlánc 85 cm-re fut a
// faltól, annak (és a számainak) is ki kell férnie
const MARGIN = 150;
const MARGIN_TIGHT = { dims: 105, plain: 15 }; // cm – méretarányos lapon a szükséges minimum
const TITLE_H = 14; // mm – a lap alján a cím, a méretarány és a lépték helye

const PAPER = { A4: { w: 297, h: 210 }, A3: { w: 420, h: 297 } }; // fekvő mm
const PAGE_MARGIN = 10;   // mm
const LABEL_FONT = 11;    // a render.js alap betűmérete (px), erre méretezünk

const RATIOS = [50, 75, 100, 200];

const LAYER_KEYS = ['dimChains', 'wallLengths', 'openingSizes', 'roomName', 'roomArea', 'roomHeight', 'furnitureLabels'];

export function initPdfExport() {
  const dlg = document.getElementById('pdf-dialog');
  document.getElementById('pdf-cancel').addEventListener('click', () => { dlg.hidden = true; });
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.hidden = true; });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') dlg.hidden = true; });
  dlg.addEventListener('change', updateFit);
  document.getElementById('pdf-go').addEventListener('click', () => {
    dlg.hidden = true;
    runExport(readOptions());
  });
}

export function openPdfDialog() {
  const plan = getPlan();
  if (!plan || !plan.nodes.length) {
    showToast('Nincs mit exportálni — előbb rajzolj falakat.');
    return;
  }
  document.getElementById('pdf-dialog').hidden = false;
  updateFit();
}

function readOptions() {
  const paper = PAPER[document.getElementById('pdf-paper').value] || PAPER.A4;
  const layers = {};
  for (const key of LAYER_KEYS) {
    const box = document.querySelector(`[data-pdf-layer="${key}"]`);
    layers[key] = !!box?.checked;
  }
  return {
    paper,
    orient: document.getElementById('pdf-orient').value,
    ratio: parseFloat(document.getElementById('pdf-scale').value) || null, // null: lapra igazítva
    textMm: parseFloat(document.getElementById('pdf-text').value) || 2.6,
    layers,
  };
}

// a rajz (falak + a lapra kerülő tárgyak) befoglalója
function planBounds(plan) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (x, y) => {
    minX = Math.min(minX, x); minY = Math.min(minY, y);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  };
  for (const n of plan.nodes) add(n.x, n.y);
  for (const f of plan.furniture) {
    if (!ui.layerVisible[f.category]) continue;
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const p = rotatedPoint(f, x * f.w / 2, y * f.h / 2);
      add(p.x, p.y);
    }
  }
  return { minX, minY, maxX, maxY };
}

// Lap és nézet a választott beállításokhoz. `fits`: ráfér-e a rajz a lapra a
// kért méretarányban (lapra igazítva mindig).
function layoutPage(plan, opt) {
  const { minX, minY, maxX, maxY } = planBounds(plan);
  const w = maxX - minX, h = maxY - minY;
  const margin = !opt.ratio ? MARGIN : opt.layers.dimChains ? MARGIN_TIGHT.dims : MARGIN_TIGHT.plain;
  const planW = w + 2 * margin, planH = h + 2 * margin;

  // tájolás: automatikusnál a rajz alakja dönt
  const p = opt.paper;
  const landscape = opt.orient === 'landscape' || (opt.orient === 'auto' && planW >= planH);
  const page = landscape ? { w: p.w, h: p.h } : { w: p.h, h: p.w };
  const useW = page.w - 2 * PAGE_MARGIN, useH = page.h - 2 * PAGE_MARGIN - TITLE_H;

  // méretarányos lapon 1 cm a valóságban 10/arány mm a papíron
  const mmPerCm = opt.ratio ? 10 / opt.ratio : Math.min(useW / planW, useH / planH);
  const vbW = useW / mmPerCm, vbH = useH / mmPerCm;
  return {
    page, useW, useH, mmPerCm,
    fits: planW <= vbW + 0.01 && planH <= vbH + 0.01,
    view: { x: (minX + maxX - vbW) / 2, y: (minY + maxY - vbH) / 2, w: vbW, h: vbH },
  };
}

// a párbeszéd jelzi, ha a rajz nem fér el, és mi az, amiben igen
function updateFit() {
  const plan = getPlan();
  if (!plan?.nodes.length) return;
  const opt = readOptions();
  const ok = layoutPage(plan, opt).fits;
  const msg = document.getElementById('pdf-fit');
  msg.hidden = ok;
  document.getElementById('pdf-go').disabled = !ok;
  if (ok) return;

  const fits = change => layoutPage(plan, { ...opt, ...change }).fits;
  const tips = [];
  if (opt.orient !== 'auto' && fits({ orient: 'auto' })) tips.push('automatikus tájolással');
  if (opt.paper !== PAPER.A3 && fits({ paper: PAPER.A3 })) tips.push('A3-as lapon');
  const ratio = RATIOS.find(r => r > opt.ratio && fits({ ratio: r }));
  if (ratio) tips.push(`1:${ratio} méretarányban`);
  msg.textContent = `1:${opt.ratio} méretarányban a rajz nem fér erre a lapra.`
    + (tips.length ? ` Elfér ${tips.join(' vagy ')}.` : '');
}

function runExport(opt) {
  const plan = getPlan();
  const svg = getSvg();
  const { page, useW, useH, mmPerCm, view } = layoutPage(plan, opt);

  // a papírhoz igazított lépték: a 11 px-es alapbetű pont `textMm` legyen
  const scale = LABEL_FONT * mmPerCm / opt.textMm;

  const saved = {
    view: getViewBox(),
    sel: {
      wall: ui.selectedWallId, room: ui.selectedRoomId,
      object: ui.selectedObjectId, furniture: ui.selectedFurnitureId,
    },
    layers: { ...ui.layerVisible },
    measure: ui.measure, ghost: ui.ghostLevelId,
  };

  ui.selectedWallId = ui.selectedRoomId = ui.selectedObjectId = ui.selectedFurnitureId = null;
  ui.ghostLevelId = null; // a háttérben mutatott másik szint is
  ui.measure = null; // a Mérés eszköz vonala segédvonal, nem a rajz része
  for (const key of LAYER_KEYS) ui.layerVisible[key] = opt.layers[key];
  setScaleOverride(scale);
  setViewBox(view);
  renderAll();
  const clone = svg.cloneNode(true);

  // minden visszaáll: a felhasználó ott folytatja, ahol volt
  setScaleOverride(null);
  ui.layerVisible = saved.layers;
  ui.measure = saved.measure;
  ui.ghostLevelId = saved.ghost;
  ui.selectedWallId = saved.sel.wall;
  ui.selectedRoomId = saved.sel.room;
  ui.selectedObjectId = saved.sel.object;
  ui.selectedFurnitureId = saved.sel.furniture;
  setViewBox(saved.view);
  renderAll();

  prepareClone(clone, useW, useH);
  openPrintWindow(clone, page, planTitle(), titleBlock(opt.ratio, mmPerCm));
}

// a klónból kikerül minden, ami csak a szerkesztést segíti
function prepareClone(clone, useW, useH) {
  clone.removeAttribute('id');    // a #canvas elrendezési szabályai ne vonatkozzanak rá
  clone.removeAttribute('class');
  clone.removeAttribute('style');
  clone.querySelector('#grid-rect')?.remove();
  clone.querySelector('#origin-cross')?.remove();
  clone.setAttribute('width', `${useW}mm`);
  clone.setAttribute('height', `${useH}mm`);
  clone.setAttribute('preserveAspectRatio', 'xMidYMid meet');
}

// a lap alján: cím balra, méretarány + dátum középen, léptékvonalzó jobbra
function titleBlock(ratio, mmPerCm) {
  const mmPerM = mmPerCm * 100;
  const meters = [10, 5, 2, 1].find(m => m * mmPerM <= 70) || 1;
  const len = meters * mmPerM, n = meters === 10 ? 5 : meters === 5 ? 5 : 2;
  let bar = '';
  for (let i = 0; i < n; i++) {
    bar += `<rect x="${3 + len * i / n}" y="1" width="${len / n}" height="1.6" fill="${i % 2 ? '#fff' : '#222'}" stroke="#222" stroke-width="0.2"/>`;
  }
  const w = len + 12;
  return `<div class="title-block">
  <strong>${escapeHtml(planTitle())}</strong>
  <span>${ratio ? `M 1:${ratio}` : 'Lapra igazítva'} · ${new Date().toLocaleDateString('hu-HU')}</span>
  <svg width="${w}mm" height="7mm" viewBox="0 0 ${w} 7" font-size="2.8" font-family="Arial, sans-serif">${bar}
    <text x="3" y="6" text-anchor="middle">0</text><text x="${3 + len}" y="6" text-anchor="middle">${meters} m</text></svg>
</div>`;
}

function planTitle() {
  const t = document.getElementById('property-title')?.textContent?.trim();
  return t && !t.startsWith('–') ? t : 'Alaprajz';
}

function openPrintWindow(clone, page, title, footer) {
  const win = window.open('', '_blank');
  if (!win) {
    showToast('A böngésző letiltotta a felugró ablakot — engedélyezd, és próbáld újra.');
    return;
  }

  const css = new URL('css/style.css', document.baseURI).href;
  win.document.write(`<!doctype html>
<html lang="hu"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="${css}">
<style>
  @page { size: ${page.w}mm ${page.h}mm; margin: ${PAGE_MARGIN}mm; }
  html, body { margin: 0; padding: 0; background: #fff; color: #222; }
  body { font-family: "Segoe UI", Roboto, Arial, sans-serif; }
  svg { display: block; margin: 0 auto; }
  .title-block { box-sizing: border-box; width: ${page.w - 2 * PAGE_MARGIN}mm; height: ${TITLE_H - 1}mm; padding-top: 2mm;
    display: flex; align-items: center; justify-content: space-between; gap: 6mm;
    border-top: 0.3mm solid #222; font-size: 3.4mm; }
  .title-block strong { font-size: 4.4mm; }
  .title-block svg { margin: 0; flex: none; }
  .print-hint { padding: 8px 12px; font-size: 13px; }
  @media print { .print-hint { display: none; } }
</style></head>
<body>
  <p class="print-hint">A nyomtatási ablakban válaszd a „Mentés PDF-ként” célt. A pontos méretarányhoz a méretezés maradjon 100%.</p>
</body></html>`);
  win.document.close();
  // a klón a MI dokumentumunkhoz tartozik — a másik ablakba importálni kell
  win.document.body.appendChild(win.document.importNode(clone, true));
  win.document.body.insertAdjacentHTML('beforeend', footer);

  // A nyomtatás csak a külső stíluslap betöltése után induljon, különben
  // stílus nélküli rajz kerülne a lapra. A `load` esemény már el is sülhetett,
  // mire feliratkozunk, ezért van időzített tartalék — de csak egyszer nyomtatunk.
  let printed = false;
  const print = () => {
    if (printed || !win || win.closed) return;
    printed = true;
    win.focus();
    win.print();
  };
  win.addEventListener('load', print);
  setTimeout(print, 1500);
}

function escapeHtml(s) {
  return s.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
}
