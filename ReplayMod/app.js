'use strict';

// ── Helpers ───────────────────────────────────────────────────

function fmt(t) {
  const ms  = Math.floor(t * 100) % 100;
  const s   = Math.floor(t) % 60;
  const min = Math.floor(t / 60);
  return `${min}:${String(s).padStart(2,'0')}.${String(ms).padStart(2,'0')}`;
}

async function copyWithFeedback(btn, text, origLabel) {
  try { await navigator.clipboard.writeText(text); } catch {
    const el = Object.assign(document.createElement('textarea'),
      { value: text, style: 'position:fixed;opacity:0' });
    document.body.appendChild(el); el.select();
    document.execCommand('copy'); document.body.removeChild(el);
  }
  btn.textContent = '✓';
  btn.classList.add('btn-ok');
  setTimeout(() => { btn.textContent = origLabel; btn.classList.remove('btn-ok'); }, 1800);
}

function sanitizeFilename(str) {
  return str.replace(/[^a-z0-9_\-]/gi, '_').slice(0, 48);
}

// ── State ─────────────────────────────────────────────────────
let allRooms      = [];
let selectedScene = null;
let selectedRoom  = null;

// ── DOM refs ──────────────────────────────────────────────────
const importScreen   = document.getElementById('import-screen');
const viewerScreen   = document.getElementById('viewer-screen');
const dropZone       = document.getElementById('drop-zone');
const pasteInput     = document.getElementById('paste-input');
const fileInput      = document.getElementById('file-input');
const loadBtn        = document.getElementById('load-btn');
const errorLine      = document.getElementById('error-line');
const topStats       = document.getElementById('top-stats');
const sceneListEl    = document.getElementById('scene-list');
const entryListEl    = document.getElementById('entry-list');
const entrySceneEl   = document.getElementById('entry-list-scene');
const exportSceneBtn = document.getElementById('export-scene-btn');
const detailEmpty    = document.getElementById('detail-empty');
const detailContent  = document.getElementById('detail-content');
const vizCanvas      = document.getElementById('viz');

// share bar
const dlAllBtn    = document.getElementById('dl-all-btn');
const dlSceneBtn  = document.getElementById('dl-scene-btn');

// ── Import ────────────────────────────────────────────────────

function showError(msg) {
  dropZone.classList.add('has-error');
  errorLine.style.display = 'block';
  errorLine.textContent   = msg;
}
function clearError() {
  dropZone.classList.remove('has-error');
  errorLine.style.display = 'none';
}

function loadString(str) {
  clearError();
  if (!str.trim()) return;
  let rooms;
  try { rooms = decodeShareString(str); }
  catch (e) { showError(e.message); return; }
  activate(rooms, str.trim());
}

function loadFile(file) {
  const reader = new FileReader();
  reader.onload = e => loadString(e.target.result);
  reader.readAsText(file);
}

function activate(rooms, str) {
  allRooms      = rooms;
  selectedScene = null;
  selectedRoom  = null;
  buildViewer();
  importScreen.style.display = 'none';
  viewerScreen.style.display = 'flex';
  // Single-entry URL: put hash in address bar so the link is shareable
  if (rooms.length === 1) {
    history.replaceState(null, '', '#' + encodeSingle(rooms[0]));
  } else {
    // Collections: clean URL, share via file download only
    history.replaceState(null, '', location.pathname);
  }
}

loadBtn.addEventListener('click', () => loadString(pasteInput.value));
pasteInput.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); loadString(pasteInput.value); }
});

// Paste anywhere
document.addEventListener('paste', e => {
  const text = (e.clipboardData || window.clipboardData).getData('text');
  if (!text.trim() || viewerScreen.style.display === 'flex') return;
  if (document.activeElement === pasteInput) {
    setTimeout(() => loadString(pasteInput.value), 0);
  } else {
    pasteInput.value = text;
    loadString(text);
  }
});

// File input
fileInput.addEventListener('change', e => {
  if (e.target.files[0]) loadFile(e.target.files[0]);
});

// Drag-and-drop onto drop zone
dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.classList.add('drag-over'); });
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
dropZone.addEventListener('drop', e => {
  e.preventDefault();
  dropZone.classList.remove('drag-over');
  const file = e.dataTransfer.files[0];
  if (file) loadFile(file);
});

// Reset / New
document.getElementById('reset-btn').addEventListener('click', () => {
  allRooms = []; selectedScene = null; selectedRoom = null;
  pasteInput.value = '';
  fileInput.value  = '';
  clearError();
  viewerScreen.style.display = 'none';
  importScreen.style.display = 'flex';
  history.replaceState(null, '', location.pathname);
});

// ── Viewer: scene list ────────────────────────────────────────

function buildViewer() {
  const scenes = [...new Set(allRooms.map(r => r.sceneName))].sort();
  topStats.innerHTML =
    `<strong>${allRooms.length}</strong> replays · <strong>${scenes.length}</strong> scenes`;

  // Rebuild scene list (keep header node)
  const hdr = sceneListEl.querySelector('.col-header');
  sceneListEl.innerHTML = '';
  sceneListEl.appendChild(hdr);

  for (const scene of scenes) {
    const count = allRooms.filter(r => r.sceneName === scene).length;
    const row   = document.createElement('div');
    row.className    = 'scene-row';
    row.dataset.scene = scene;
    row.innerHTML    =
      `<span class="scene-name">${scene}</span>` +
      `<span class="scene-badge">${count}</span>`;
    row.addEventListener('click', () => selectScene(scene));
    sceneListEl.appendChild(row);
  }

  clearEntries();
  clearDetail();
  dlAllBtn.disabled   = allRooms.length === 0;
  dlSceneBtn.disabled = true;
}

function selectScene(name) {
  selectedScene = name;
  selectedRoom  = null;

  sceneListEl.querySelectorAll('.scene-row').forEach(r =>
    r.classList.toggle('active', r.dataset.scene === name));

  entrySceneEl.textContent   = name;
  exportSceneBtn.disabled    = false;
  dlSceneBtn.disabled        = false;

  // Rebuild entry list (keep header)
  const hdr = entryListEl.querySelector('.entry-list-header');
  entryListEl.innerHTML = '';
  entryListEl.appendChild(hdr);

  const entries = allRooms
    .filter(r => r.sceneName === name)
    .sort((a, b) => a.totalTime - b.totalTime);

  if (entries.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'No entries for this scene';
    entryListEl.appendChild(empty);
    clearDetail();
    return;
  }

  for (const room of entries) {
    const from = room.entryFromScene || 'spawn';
    const to   = room.exitToScene   || '?';
    const row  = document.createElement('div');
    row.className = 'entry-row';
    row.innerHTML =
      `<div class="entry-route">
         <div class="entry-from">${from}</div>
         <div class="entry-arrow">→ ${to}</div>
       </div>
       <div class="entry-time">${fmt(room.totalTime)}</div>
       <button class="btn btn-sm btn-ghost entry-action" title="Copy link">↗</button>`;
    row.querySelector('.entry-action').addEventListener('click', e => {
      e.stopPropagation();
      const url = `${location.origin}${location.pathname}#${encodeSingle(room)}`;
      copyWithFeedback(e.currentTarget, url, '↗');
    });
    row.addEventListener('click', () => selectEntry(room, row));
    entryListEl.appendChild(row);
  }

  clearDetail();
}

function clearEntries() {
  entrySceneEl.textContent  = 'Select a scene';
  exportSceneBtn.disabled   = true;
  const hdr = entryListEl.querySelector('.entry-list-header');
  entryListEl.innerHTML = '';
  entryListEl.appendChild(hdr);
  const empty = document.createElement('div');
  empty.className = 'empty-state';
  empty.textContent = '← Pick a scene';
  entryListEl.appendChild(empty);
}

// ── Viewer: detail panel ──────────────────────────────────────

function selectEntry(room, rowEl) {
  selectedRoom = room;
  entryListEl.querySelectorAll('.entry-row').forEach(r => r.classList.remove('active'));
  rowEl.classList.add('active');
  showDetail(room);
}

function showDetail(room) {
  const from = room.entryFromScene || 'spawn';
  const to   = room.exitToScene    || '?';

  document.getElementById('d-scene').textContent = room.sceneName;
  document.getElementById('d-route').innerHTML =
    `<strong>${from}</strong> → <strong>${to}</strong>`;
  document.getElementById('d-time').textContent = fmt(room.totalTime);

  // Wrap each stat in a div so the flex gap only applies BETWEEN the stats, 
  // not between the numbers and their labels.
  const meta = document.getElementById('d-meta');
  meta.innerHTML =
    `<div><span>${room.frames.length}</span> frames</div>` +
    `<div><span>30</span> fps</div>`;

  detailEmpty.style.display   = 'none';
  detailContent.style.display = 'block';
  detailContent.style.animation = 'none';
  void detailContent.offsetWidth;
  detailContent.style.animation = '';

  requestAnimationFrame(() => drawViz(room.frames, vizCanvas));
}

function clearDetail() {
  selectedRoom = null;
  detailEmpty.style.display   = 'flex';
  detailContent.style.display = 'none';
}

// ── Detail action buttons ─────────────────────────────────────

document.getElementById('detail-link-btn').addEventListener('click', e => {
  if (!selectedRoom) return;
  const url = `${location.origin}${location.pathname}#${encodeSingle(selectedRoom)}`;
  copyWithFeedback(e.currentTarget, url, 'Copy Link');
});

document.getElementById('detail-copy-str-btn').addEventListener('click', e => {
  if (!selectedRoom) return;
  copyWithFeedback(e.currentTarget, encodeSingle(selectedRoom), 'Copy String');
});

// ── Share bar ─────────────────────────────────────────────────

// Download all replays as .rtmc file
dlAllBtn.addEventListener('click', () => {
  downloadRtmc(allRooms, 'all_replays.rtmc');
});

// Download current scene as .rtmc file
exportSceneBtn.addEventListener('click', () => {
  if (!selectedScene) return;
  const rooms = allRooms.filter(r => r.sceneName === selectedScene);
  downloadRtmc(rooms, `${sanitizeFilename(selectedScene)}.rtmc`);
});

dlSceneBtn.addEventListener('click', () => {
  if (!selectedScene) return;
  const rooms = allRooms.filter(r => r.sceneName === selectedScene);
  downloadRtmc(rooms, `${sanitizeFilename(selectedScene)}.rtmc`);
});

// ── Auto-load from URL hash (single entry only) ───────────────
window.addEventListener('DOMContentLoaded', () => {
  const hash = location.hash.slice(1);
  if (hash.length > 10) {
    pasteInput.value = hash;
    loadString(hash);
  }
});

const fileDropArea = document.querySelector('.file-drop-area');

fileDropArea.addEventListener('click', () => {
  fileInput.click();
});

document.addEventListener('click', (e) => {

  const sceneList  = document.getElementById('scene-list');
  const entryList  = document.getElementById('entry-list');
  const detailPane = document.querySelector('.detail-panel');

  const clickedInside =
    sceneList.contains(e.target) ||
    entryList.contains(e.target) ||
    detailPane.contains(e.target);

  if (!clickedInside) {
    selectedScene = null;
    selectedRoom  = null;

    sceneList.querySelectorAll('.scene-row')
      .forEach(r => r.classList.remove('active'));

    entryList.querySelectorAll('.entry-row')
      .forEach(r => r.classList.remove('active'));

    clearEntries();
    clearDetail();
  }
});