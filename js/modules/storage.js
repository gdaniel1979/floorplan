// Tárolás: automatikus mentés localStorage-ba, JSON export/import fájlba.
// Az export az aktív ingatlant menti; az import hozzáadja (azonos id esetén
// rákérdezve felülírja), és a régi, teljes-állapot formátumot is elfogadja.

import { getState, setState, initialState, onChange, activeProperty, normalizeActive, notify } from './state.js';
import { snapshot, checkpoint, clearHistory } from './history.js';
import { ui } from './uistate.js';
import { showToast } from './toast.js';
import { repairAllPlans, repairPropertyPlans } from './wallrepair.js';

const KEY = 'floorplan.v1';

export function load() {
  let data = null, raw = null;
  try {
    raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (isFullState(parsed)) { repairAllPlans(parsed); data = parsed; }
    }
  } catch (e) {
    console.error('A mentett adat nem olvasható, új állapot indul.', e);
  }
  // Olvashatatlan mentésnél üres rajz indul, és az automatikus mentés hamarosan
  // felülírja a tárolót — az eredetit ezért előbb félretesszük.
  if (raw && !data) {
    try { localStorage.setItem(`${KEY}.serult`, raw); } catch { /* nincs hely */ }
    showToast('A mentett rajz nem olvasható. Az eredeti adat félretéve, nem veszett el.');
  }

  // A setState a RAJZOLÁST is elindítja, ezért szándékosan a try-n KÍVÜL van.
  // Ha a rajzolás hibázik, az a kód hibája, nem az adaté — korábban viszont
  // ugyanaz a catch kapta el, üres állapotra váltott, és az automatikus mentés
  // rá is írta a tárolóra: egyetlen rajzoló hiba VÉGLEG kitörölte a felhasználó
  // alaprajzát. Így a memóriában mindenképp a betöltött adat marad.
  setState(data || initialState());
}

let saveTimer = null;
let syncing = false; // épp egy másik lap mentését vesszük át

export function initAutosave() {
  // húzás közben minden egérmozdulat változást jelez — a mentést késleltetjük
  onChange(() => {
    if (syncing) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 300);
  });
  // a lap bezárásakor / háttérbe kerülésekor a függő mentés azonnal megtörténik,
  // különben az utolsó módosítás elveszne
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
  window.addEventListener('storage', onOtherTabSaved);
}

function flush() { if (saveTimer) saveNow(); }

function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  try {
    localStorage.setItem(KEY, JSON.stringify(getState()));
  } catch (e) {
    console.error('A mentés nem sikerült (localStorage).', e);
    showToast('Az automatikus mentés nem sikerült! Mentsd a rajzot fájlba: Mentés → Exportálás JSON.');
  }
}

// Két lapon megnyitva a régebbi lap a következő módosításával felülírta volna a
// másikon végzett munkát. Ezért a másik lap mentését azonnal átvesszük (az itt
// nézett szint marad), hacsak itt is nincs épp függő módosítás.
function onOtherTabSaved(e) {
  if (e.key !== KEY || !e.newValue || saveTimer || ui.dragging) return;
  let data;
  try { data = JSON.parse(e.newValue); } catch { return; }
  const cur = getState();
  if (!isFullState(data) || JSON.stringify(data.properties) === JSON.stringify(cur.properties)) return;
  data.active = cur.active;
  syncing = true;
  try { setState(data); } finally { syncing = false; }
  clearHistory();
}

function isFullState(data) {
  return data && data.version === 1 && Array.isArray(data.properties);
}

function isProperty(p) {
  return p && typeof p.id === 'string' && typeof p.name === 'string' && Array.isArray(p.levels);
}

export function exportJson() {
  const prop = activeProperty();
  if (!prop) return;
  const data = { version: 1, type: 'property', property: prop };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });

  const now = new Date(); // helyi dátum (az UTC éjfél után még az előző napot adná)
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('.');
  const safeName = prop.name.replace(/[\\/:*?"<>|]/g, '-').trim();

  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${safeName} - alaprajz - ${date}.json`;
  a.click();
  // azonnali visszavonásnál egyes böngészők (Firefox, Safari) megszakítják a letöltést
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function importJson(file) {
  const reader = new FileReader();
  reader.onload = () => {
    let data;
    try {
      data = JSON.parse(reader.result);
    } catch {
      alert('A fájl nem érvényes JSON.');
      return;
    }

    let incoming;
    if (data && data.type === 'property' && isProperty(data.property)) {
      incoming = [data.property];
    } else if (isFullState(data) && data.properties.every(isProperty)) {
      incoming = data.properties;
    } else {
      alert('A fájl nem alaprajz-mentés (hiányzó vagy ismeretlen formátum).');
      return;
    }

    try {
      incoming.forEach(repairPropertyPlans);
    } catch (e) {
      console.error(e);
      alert('A fájlban lévő rajz hibás, nem tölthető be. A mostani rajzaid nem változtak.');
      return;
    }

    const before = snapshot();
    const state = getState();
    let lastImported = null;
    for (const p of incoming) {
      const i = state.properties.findIndex(q => q.id === p.id);
      if (i >= 0) {
        if (!confirm(`A(z) „${state.properties[i].name}” ingatlan már létezik. Felülírjam a fájlban lévővel („${p.name}”)? A Mégse kihagyja.`)) continue;
        state.properties[i] = p;
      } else {
        state.properties.push(p);
      }
      lastImported = p;
    }

    if (!lastImported) return;
    state.active = { propertyId: lastImported.id, levelId: lastImported.levels[0]?.id };
    normalizeActive();
    notify();
    checkpoint(before);
  };
  reader.readAsText(file);
}
