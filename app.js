'use strict';
const $ = id => document.getElementById(id);

// The drawing on the "All done" screen
const DONE_FIGURE = '<svg viewBox="16 8 172 140" aria-hidden="true"><path class="mat" d="M24 144H180"/><path class="far" d="M118 66L132 82L112 92"/>' +
  '<path d="M93 92L88 138M107 92L112 138"/><path class="body" d="M100 86Q101 70 113 59"/><path d="M108 54Q116 18 158 24"/><circle class="head" cx="131" cy="41" r="13"/></svg>';

// ---------- Saved on this phone only ----------
const state = { routines: null, gap: 5, cue: '', voice: true };
try { Object.assign(state, JSON.parse(localStorage.getItem('stretch') || '{}')); } catch { /* start fresh */ }
// How the timer signals: 'spoken' words that dip other apps' music, or 'chimes' that go on in other apps
const CUES = ['spoken', 'chimes', 'none'];
const cueOf = s => (CUES.includes(s.cue) ? s.cue : s.sound === false ? 'none' : 'spoken');   // `sound` is from older versions
state.cue = cueOf(state);
delete state.sound;
if (!state.routines) {
  // First run starts empty. A routine saved by the first version of the app is carried over.
  const lower = ['quad', 'fold', 'lunge', 'seated'];
  const items = state.items?.map(({ pose, ...it }) => ({ ...it, photo: '', area: lower.includes(pose) ? 'lower' : 'upper' }));
  state.routines = items ? [{ name: 'My routine', items }] : [];
  delete state.items; delete state.sample; delete state.days;
}
// My stretches: each saved stretch has an id, and a stretch in a routine points to it with `lib`.
// Name, area, reminder and photo are shared. Time and sides belong to each routine.
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const SHARED = ['name', 'area', 'note', 'photo'];
if (!state.library) {
  state.library = [];
  for (const it of state.routines.flatMap(r => r.items)) {
    let kept = state.library.find(l => l.name === it.name && l.photo === it.photo);
    if (!kept) state.library.push(kept = { ...it, id: newId() });
    it.lib = kept.id;
  }
}
function share(id, it) {
  const kept = state.library.find(l => l.id === id);
  if (!kept) return;
  for (const x of [kept, ...state.routines.flatMap(r => r.items).filter(i => i.lib === id)]) {
    for (const k of SHARED) x[k] = it[k];
  }
}
function save() {
  try { localStorage.setItem('stretch', JSON.stringify(state)); } catch { /* storage is off */ }
}

// ---------- Photos added by the user, kept in the phone's own database ----------
const photos = new Map();   // id -> { src, credit }
const openDb = new Promise((done, fail) => {
  const r = indexedDB.open('stretch', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('photos');
  r.onsuccess = () => done(r.result);
  r.onerror = () => fail(r.error);
});
async function loadPhotos() {
  const store = (await openDb).transaction('photos', 'readwrite').objectStore('photos');
  const used = new Set([...state.library, ...state.routines.flatMap(r => r.items)].map(it => it.photo));
  await new Promise((done, fail) => {
    const r = store.openCursor();
    r.onerror = () => fail(r.error);
    r.onsuccess = () => {
      const c = r.result;
      if (!c) return done();
      if (used.has(c.key)) photos.set(c.key, c.value); else c.delete();   // photo no stretch uses any more
      c.continue();
    };
  });
}
async function writePhotos(entries) {
  const tx = (await openDb).transaction('photos', 'readwrite');
  for (const [id, photo] of entries) tx.objectStore('photos').put(photo, id);
  await new Promise((done, fail) => { tx.oncomplete = done; tx.onabort = () => fail(tx.error); });
}
function storePhoto(photo) {
  const id = `p-${newId()}`;
  photos.set(id, photo);
  writePhotos([[id, photo]]).catch(() => {
    $('storage').textContent = 'A photo could not be saved, so it will be gone next time. Your phone may be low on storage.';
    $('storage').hidden = false;
  });
  return id;
}
const photoOf = id => photos.get(id);
function photoImg(photo, alt = '') {
  if (!photo) return '';
  const img = new Image();
  img.className = 'photo';
  img.alt = alt;
  img.referrerPolicy = 'no-referrer';
  img.onerror = () => img.remove();   // a photo that needs internet, with no internet
  img.src = photo.src;
  return img;
}
// Shrinks any picture to a sensible size for a phone
async function shrink(blob) {
  const url = URL.createObjectURL(blob), img = new Image();
  try {
    img.src = url;
    await img.decode();
    const k = Math.min(1, 1000 / Math.max(img.naturalWidth, img.naturalHeight));
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(img.naturalWidth * k));
    cv.height = Math.max(1, Math.round(img.naturalHeight * k));
    const g = cv.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, cv.width, cv.height);
    g.drawImage(img, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/jpeg', 0.82);
  } finally { URL.revokeObjectURL(url); }
}

const tint = it => (it?.area === 'lower' ? 'var(--lower)' : 'var(--upper)');
const sideCount = it => (it.sides ? 2 : 1);
function minutes(secs) {
  const m = Math.round(secs / 60);
  return m < 1 ? 'under a minute' : m === 1 ? 'about 1 minute' : `about ${m} minutes`;
}
const totalSecs = items => items.reduce((t, it) => t + sideCount(it) * (it.secs + state.gap), 0);
const summary = items => `${items.length} ${items.length === 1 ? 'stretch' : 'stretches'}, ${minutes(totalSecs(items))}`;

// ---------- Home: the list of routines ----------
let current = 0;   // which routine is open
const routine = () => state.routines[current];

// The first stretch that has a photo stands for its routine
const cover = items => items.find(it => photoOf(it.photo)) || items[0];

function row(it, title, detail, action, onclick) {
  const li = document.createElement('li');
  li.innerHTML = '<button><i></i><span><strong></strong><small></small></span><small></small></button>';
  const [pic, text, end] = li.firstChild.children;
  pic.style.background = tint(it);
  pic.append(photoImg(photoOf(it?.photo)));
  text.firstChild.textContent = title;
  text.lastChild.textContent = detail;
  end.textContent = action;
  li.firstChild.onclick = onclick;
  return li;
}
function renderHome() {
  $('no-routines').hidden = state.routines.length > 0;
  $('routines').replaceChildren(...state.routines.map((r, i) => row(cover(r.items), r.name,
    r.items.length ? summary(r.items) : 'No stretches yet', 'Open', () => openRoutine(i))));
}
function openRoutine(i) {
  current = i;
  show('routine');
  scrollTo(0, 0);
}

// ---------- One routine ----------
function renderRoutine() {
  const { name, items } = routine();
  $('routine-name').textContent = name;
  $('hero-figure').replaceChildren(photoImg(photoOf(cover(items)?.photo)));
  $('start').disabled = !items.length;
  $('total').textContent = items.length ? summary(items) : 'Add a stretch to begin';
  $('hint').hidden = items.length < 2;
  $('list').replaceChildren(...items.map((it, i) => row(it, it.name,
    holdText(it), 'Edit', () => openEditor(i))));
}
function changed() { save(); renderRoutine(); }
$('to-routines').onclick = $('from-library').onclick = () => show('home');

let naming = -1;
function nameRoutine(i) {
  naming = i;
  $('routine-title').textContent = i < 0 ? 'New routine' : 'Edit routine';
  $('r-name').value = i < 0 ? '' : state.routines[i].name;
  $('r-remove').hidden = $('r-copy').hidden = i < 0;
  $('routine-editor').showModal();
}
$('new-routine').onclick = () => nameRoutine(-1);
$('edit-routine').onclick = () => nameRoutine(current);
$('r-cancel').onclick = () => $('routine-editor').close();
$('routine-editor').querySelector('form').onsubmit = () => {
  const name = $('r-name').value.trim() || 'Routine';
  if (naming < 0) naming = state.routines.push({ name, items: [] }) - 1;
  else state.routines[naming].name = name;
  save();
  openRoutine(naming);
};
// A copy has its own order, times and sides. Its stretches still come from My stretches.
function copyName(name) {
  const base = name.replace(/ copy( \d+)?$/, '').slice(0, 32), taken = state.routines.map(r => r.name);
  let next = `${base} copy`;
  for (let n = 2; taken.includes(next); n++) next = `${base} copy ${n}`;
  return next;
}
$('r-copy').onclick = () => {
  const from = state.routines[naming], copy = { ...structuredClone(from), name: copyName(from.name) };
  $('routine-editor').close();
  state.routines.splice(naming + 1, 0, copy);
  save();
  openRoutine(naming + 1);
  offerUndo(`Made ${copy.name}`, () => { state.routines = state.routines.filter(r => r !== copy); save(); show('home'); });
};
$('r-remove').onclick = () => {
  const at = naming, [gone] = state.routines.splice(at, 1);
  $('routine-editor').close();
  save();
  show('home');
  offerUndo(`Deleted ${gone.name}`, () => { state.routines.splice(at, 0, gone); save(); show('home'); });
};

// ---------- My stretches ----------
const holdText = it => `${it.secs} seconds${it.sides ? ' each side' : ''}`;
function renderLibrary() {
  $('no-stretches').hidden = state.library.length > 0;
  $('library-hint').hidden = !state.library.length;
  $('library-list').replaceChildren(...state.library.map((it, i) => row(it, it.name, holdText(it), 'Edit', () => openEditor(i, true))));
}
$('open-library').onclick = () => { show('library'); scrollTo(0, 0); };
$('library-add').onclick = () => openEditor(-1, true);
$('add').onclick = () => {
  if (!state.library.length) return openEditor(-1);
  $('picker-list').replaceChildren(...state.library.map(({ id, ...it }) => row(it, it.name, holdText(it), 'Add', () => {
    routine().items.push({ ...it, lib: id });
    $('picker').close();
    changed();
  })));
  $('picker').showModal();
  $('picker').scrollTop = 0;
};
$('picker-new').onclick = () => { $('picker').close(); openEditor(-1); };
$('picker-close').onclick = () => $('picker').close();

let undo, toastTimer;
function offerUndo(text, fn) {
  undo = fn;
  $('toast').firstChild.textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 7000);
}
$('undo').onclick = () => { $('toast').hidden = true; undo(); };

// ---------- Press and hold to move a stretch ----------
// The held row follows the finger, and its neighbours hop over it in the page.
let drag = null, holdTimer, quiet = false;
const list = $('list');
function endHold() { clearTimeout(holdTimer); holdTimer = 0; }
list.addEventListener('pointerdown', e => {
  const li = e.target.closest('li');
  if (!li || drag || e.button > 0) return;
  quiet = false;
  const x = e.clientX, y = e.clientY;
  endHold();
  list.press = { x, y };
  holdTimer = setTimeout(() => {
    holdTimer = 0;
    drag = { li, id: e.pointerId, y, start: y, scroll: scrollY, was: [...list.children] };
    li.classList.add('held');
    dragLoop();
  }, 350);
});
addEventListener('pointermove', e => {
  if (holdTimer && Math.hypot(e.clientX - list.press.x, e.clientY - list.press.y) > 8) endHold();
  if (drag && e.pointerId === drag.id) drag.y = e.clientY;
});
// Stops the page scrolling under a row that is being moved
addEventListener('touchmove', e => { if (drag) e.preventDefault(); }, { passive: false });
list.addEventListener('contextmenu', e => e.preventDefault());
list.addEventListener('dragstart', e => e.preventDefault());
list.addEventListener('click', e => { if (quiet) { e.stopPropagation(); quiet = false; } }, true);
function dragLoop() {
  if (!drag) return;
  const { li, y } = drag;
  if (y < 90) scrollBy(0, -8); else if (y > innerHeight - 90) scrollBy(0, 8);
  const place = () => { li.style.transform = `translateY(${drag.y - drag.start + scrollY - drag.scroll}px)`; };
  place();
  const box = li.getBoundingClientRect(), mid = box.top + box.height / 2;
  const hop = (other, before) => {
    const top = li.offsetTop;
    if (before) li.before(other); else li.after(other);
    drag.start += li.offsetTop - top;   // stay under the finger
    place();
  };
  const up = li.previousElementSibling, down = li.nextElementSibling;
  if (up && mid < up.getBoundingClientRect().bottom - up.offsetHeight / 2) hop(up, false);
  else if (down && mid > down.getBoundingClientRect().top + down.offsetHeight / 2) hop(down, true);
  requestAnimationFrame(dragLoop);
}
function drop(e) {
  endHold();
  if (!drag || e.pointerId !== drag.id) return;
  const { was } = drag, order = [...list.children].map(li => was.indexOf(li));
  drag = null;
  quiet = true;   // letting go is not a tap
  setTimeout(() => { quiet = false; }, 80);
  if (order.some((n, i) => n !== i)) {
    routine().items = order.map(n => routine().items[n]);
    changed();
  } else renderRoutine();
}
addEventListener('pointerup', drop);
addEventListener('pointercancel', drop);

// ---------- Editor ----------
let editing = -1, moveTo = -1, inLibrary = false, draft = null;   // draft: { id } for a saved photo, { fresh } for a new one, null for none
function drawPhoto() {
  const p = draft && (draft.fresh || photoOf(draft.id));
  $('photo').replaceChildren(photoImg(p, 'Photo of this stretch') || 'No photo yet');
  $('credit').textContent = p?.online ? 'This website does not allow saving a copy, so this photo only shows when you have internet.' : p?.credit || '';
  $('drop-photo').hidden = !p;
}
const editList = () => (inLibrary ? state.library : routine().items);
function openEditor(i, library = false) {
  editing = moveTo = i;
  inLibrary = library;
  const it = editList()[i] || { name: '', area: 'upper', secs: 60, sides: false, note: '', photo: '' };
  $('editor-title').textContent = i < 0 ? 'New stretch' : 'Edit stretch';
  $('f-name').value = it.name;
  $(it.area === 'lower' ? 'f-lower' : 'f-upper').checked = true;
  $('f-secs').value = it.secs;
  $('f-sides').checked = it.sides;
  $('f-note').value = it.note;
  draft = it.photo ? { id: it.photo } : null;
  linkRun++;
  linkBusy = null;
  $('f-link').value = '';
  linkSay('');
  drawPhoto();
  $('existing').hidden = i < 0;
  $('up').hidden = $('down').hidden = library;
  $('up').disabled = i <= 0;
  $('down').disabled = i >= editList().length - 1;
  $('editor').showModal();
  $('editor').scrollTop = 0;
}
const clampSecs = v => Math.min(600, Math.max(5, Math.round(Number(v) || 60)));
$('less').onclick = () => { $('f-secs').value = clampSecs($('f-secs').value - 5); };
$('more').onclick = () => { $('f-secs').value = clampSecs(Number($('f-secs').value) + 5); };
function readForm() {
  if (draft?.fresh) draft = { id: storePhoto(draft.fresh) };
  return {
    name: $('f-name').value.trim() || 'Stretch', area: $('f-lower').checked ? 'lower' : 'upper',
    secs: clampSecs($('f-secs').value), sides: $('f-sides').checked, note: $('f-note').value.trim(), photo: draft?.id || '',
  };
}
// Puts the form's answers back where they came from, and keeps My stretches in step
function keep() {
  const it = readForm(), items = editList(), old = items[editing];
  if (inLibrary) {
    it.id = old?.id || newId();
    if (old) items[editing] = it; else items.push(it);
    share(it.id, it);
    save();
    renderLibrary();
    return;
  }
  it.lib = old ? old.lib : newId();
  if (old) { items.splice(editing, 1); items.splice(moveTo, 0, it); } else { items.push(it); state.library.push({ ...it, id: it.lib, lib: undefined }); }
  share(it.lib, it);
  changed();
}
$('editor').querySelector('form').onsubmit = async e => {
  if (!linkBusy && !$('f-link').value.trim()) return keep();
  e.preventDefault();   // an address was pasted: wait for its photo before saving
  const run = linkBusy ? linkRun : linkRun + 1;
  if (await (linkBusy || useLink()) && run === linkRun && $('editor').open) { keep(); $('editor').close(); }
};
// Moving, like everything else in the editor, takes effect on Save
function move(by) {
  const { length } = routine().items;
  moveTo += by;
  $('up').disabled = moveTo === 0;
  $('down').disabled = moveTo === length - 1;
  $('editor-title').textContent = `Edit stretch (${moveTo + 1} of ${length})`;
}
$('up').onclick = () => move(-1);
$('down').onclick = () => move(1);
$('cancel').onclick = () => $('editor').close();
$('remove').onclick = () => {
  const items = editList(), at = editing, page = inLibrary ? 'library' : 'routine', [gone] = items.splice(at, 1);
  $('editor').close();
  save();
  show(page);
  offerUndo(`Deleted ${gone.name}`, () => { items.splice(at, 0, gone); save(); show(page); });
};

// ---------- Choosing a photo ----------
$('drop-photo').onclick = () => { linkRun++; draft = null; linkSay(''); drawPhoto(); };
// A pasted address: keep a copy on this device if the website allows it, otherwise show it from the website.
let linkRun = 0, linkBusy = null;   // linkBusy: resolves to true once the photo is in place
const linkSay = text => { $('link-status').textContent = text; };
function imageAddress(text) {
  let t = text.trim();
  if (/^data:image\//i.test(t)) return t;
  if (!/^[a-z][a-z\d+.-]*:/i.test(t)) t = `https://${t}`;
  try {
    let u = new URL(t);
    const inner = /(^|\.)google\./.test(u.hostname) && u.searchParams.get('imgurl');   // a Google Images result
    if (inner) u = new URL(inner);
    if (u.protocol === 'http:') u.protocol = 'https:';
    return u.protocol === 'https:' && u.hostname.includes('.') ? u.href : '';
  } catch { return ''; }
}
function useLink() {
  const mine = ++linkRun, url = imageAddress($('f-link').value);
  if (!url) {
    linkSay('That is not an image address. It should start with https://');
    return Promise.resolve(false);
  }
  linkSay('Getting the photo…');
  const job = getLink(url, () => mine === linkRun);
  linkBusy = job;
  job.finally(() => { if (linkBusy === job) linkBusy = null; });
  return job;
}
async function getLink(url, current) {
  const done = (photo, text) => {
    if (!current()) return false;
    if (photo) { draft = { fresh: photo }; $('f-link').value = ''; drawPhoto(); }
    linkSay(text);
    return !!photo;
  };
  let blob;
  try {
    const r = await fetch(url, { referrerPolicy: 'no-referrer', credentials: 'omit', signal: AbortSignal.timeout(15000) });
    if (!r.ok) return done(null, 'No photo was found at that address.');
    blob = await r.blob();
  } catch { /* the website does not allow copies, or cannot be reached */ }
  if (blob) {
    try { return done({ src: await shrink(blob), credit: '' }, 'Photo added. It will work offline.'); } catch {
      return done(null, 'That address is not a picture. On a computer, right-click the picture itself and choose Copy image address.');
    }
  }
  const shows = await new Promise(answer => {
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.onload = () => answer(true);
    img.onerror = () => answer(false);
    setTimeout(() => answer(false), 15000);
    img.src = url;
  });
  if (shows) return done({ src: url, credit: '', online: true }, '');
  return done(null, navigator.onLine ? 'No picture could be loaded from that address. Try a different one.'
    : 'You need internet to add a photo from an address.');
}
$('use-link').onclick = useLink;
$('f-link').addEventListener('paste', () => setTimeout(useLink));
$('f-link').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); useLink(); } };

// ---------- Settings ----------
function explainCue() {
  $('cue-help').textContent = {
    spoken: 'Says Go, 3, 2, 1 and Done. Your music gets quieter while it speaks. You won\'t hear it while you\'re in another app.',
    chimes: 'Chimes keep sounding on silent and while you\'re in another app, but other music stops.',
    none: 'The timer stays silent. It still keeps time while you\'re in another app.',
  }[state.cue];
}
$('open-settings').onclick = () => {
  $('s-gap').value = state.gap;
  $('s-cue').value = state.cue;
  explainCue();
  $('s-voice').checked = state.voice;
  $('settings').showModal();
};
$('settings').onchange = () => {
  state.gap = Number($('s-gap').value);
  state.cue = $('s-cue').value;
  explainCue();
  state.voice = $('s-voice').checked;
  save();
  renderHome();
};

// ---------- Back up to a file, and restore from one ----------
const BACKUP_HELP = $('backup-status').textContent;
$('open-settings').addEventListener('click', () => { $('backup-status').textContent = BACKUP_HELP; });
$('backup').onclick = async () => {
  const used = new Set([...state.library, ...state.routines.flatMap(r => r.items)].map(it => it.photo));
  const now = new Date(), two = n => String(n).padStart(2, '0');
  const day = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  const text = JSON.stringify({ app: 'stretch', version: 1, day, state, photos: Object.fromEntries([...photos].filter(([id]) => used.has(id))) });
  const file = new File([text], `stretch-backup-${day}.json`, { type: 'application/json' });
  // On an iPhone the share sheet offers "Save to Files". Elsewhere the file is downloaded.
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      $('backup-status').textContent = 'Backup made. Keep the file somewhere safe.';
      return;
    } catch (err) {
      if (err.name === 'AbortError') return;   // closed without saving
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  $('backup-status').textContent = `Look for ${file.name} in your downloads.`;
};

// Only takes what the app understands from a file, so a damaged or edited one can't break it
function readBackup(text) {
  const b = JSON.parse(text);
  if (b?.app !== 'stretch' || !Array.isArray(b.state?.routines) || !Array.isArray(b.state.library)) throw new Error('not a backup');
  const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
  const pics = Object.entries(b.photos || {})
    .filter(([, p]) => /^(data:image\/(jpeg|png|webp);base64,|https:\/\/)/.test(p?.src))
    .map(([id, p]) => [id, { src: p.src, credit: str(p.credit, 200), online: p.src.startsWith('https:') }]);
  const known = new Set(pics.map(([id]) => id));
  const stretch = it => ({
    name: str(it?.name, 40) || 'Stretch', area: it?.area === 'lower' ? 'lower' : 'upper', secs: clampSecs(it?.secs),
    sides: it?.sides === true, note: str(it?.note, 90), photo: known.has(it?.photo) ? it.photo : '',
  });
  const gap = Number(b.state.gap);
  return {
    day: str(b.day, 10), pics,
    state: {
      routines: b.state.routines.map(r => ({
        name: str(r?.name, 40) || 'Routine',
        items: (Array.isArray(r?.items) ? r.items : []).map(it => ({ ...stretch(it), lib: str(it?.lib, 40) })),
      })),
      library: b.state.library.map(it => ({ ...stretch(it), id: str(it?.id, 40) || newId() })),
      gap: [3, 5, 10, 15, 20].includes(gap) ? gap : 5, cue: cueOf(b.state), voice: b.state.voice !== false,
    },
  };
}
let incoming = null;
$('restore').onclick = () => $('restore-file').click();
$('restore-file').onchange = async () => {
  const file = $('restore-file').files[0];
  $('restore-file').value = '';
  if (!file) return;
  try { incoming = readBackup(await file.text()); } catch {
    $('backup-status').textContent = 'That file is not a Stretch backup. Nothing was changed.';
    return;
  }
  const { routines, library } = incoming.state, count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  $('restore-text').textContent = `This backup${incoming.day ? ` from ${incoming.day}` : ''} has ${count(routines.length, 'routine', 'routines')} and ` +
    `${count(library.length, 'saved stretch', 'saved stretches')}. It will replace the routines, stretches and settings on this device.`;
  $('restore-ask').showModal();
};
$('restore-no').onclick = () => $('restore-ask').close();
$('restore-ask').querySelector('form').onsubmit = async () => {
  const { pics, state: next } = incoming, before = structuredClone(state);
  try { await writePhotos(pics); } catch {
    $('backup-status').textContent = 'The photos could not be saved, so nothing was changed. This device may be low on storage.';
    return;
  }
  for (const [id, p] of pics) photos.set(id, p);
  Object.assign(state, next);
  save();
  $('settings').close();
  show('home');
  offerUndo('Backup restored', () => { Object.assign(state, before); save(); show('home'); });
};

// ---------- Sound, voice, screen ----------
// The chimes for a whole routine are one long audio track, silent in between, because an
// iPhone keeps a playing track going when you switch apps but stops ordinary timers and beeps.
const RATE = 8000;
const track = new Audio();
let lock;
// 'playback' makes an iPhone treat the chimes like music, so they sound with the ringer off (iOS 17 or later)
function mediaSound(on) {
  try { if (navigator.audioSession) navigator.audioSession.type = on ? 'playback' : 'auto'; } catch { /* not supported */ }
}
function tone(freq, secs) {
  const out = new Int16Array(Math.round(secs * RATE)), rise = 0.02;
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE;
    const vol = t < rise ? 0.0001 * 4000 ** (t / rise) : 0.4 * 4000 ** -((t - rise) / (secs - rise));
    out[i] = Math.sin(2 * Math.PI * freq * t) * vol * 32767;
  }
  return out;
}
// Every chime in a routine as { at, freq, secs }, in order.
function chimesFor(phases) {
  return phases.filter(p => p.phase === 'hold').flatMap(p => {
    const end = p.begin + p.length;
    return [{ at: p.begin, freq: 660, secs: 0.5 },
      ...[3, 2, 1].filter(n => n < p.length).map(n => ({ at: end - n, freq: 520, secs: 0.15 })),
      { at: end, freq: 880, secs: 0.9 }];
  });
}
function buildTrack(phases, total) {
  const size = Math.round((total + 1.5) * RATE), second = new Int16Array(RATE), parts = [];
  let pos = 0;
  const silence = until => {
    while (pos < until) { const n = Math.min(RATE, until - pos); parts.push(second.subarray(0, n)); pos += n; }
  };
  const list = chimesFor(phases);
  list.forEach((c, i) => {
    silence(Math.round(c.at * RATE));
    const room = i + 1 < list.length ? Math.round(list[i + 1].at * RATE) - pos : Infinity;
    const sound = tone(c.freq, c.secs).subarray(0, room);
    parts.push(sound);
    pos += sound.length;
  });
  silence(size);
  const head = new DataView(new ArrayBuffer(44));
  const text = (at, str) => [...str].forEach((ch, i) => head.setUint8(at + i, ch.charCodeAt(0)));
  text(0, 'RIFF'); head.setUint32(4, 36 + size * 2, true); text(8, 'WAVEfmt ');
  head.setUint32(16, 16, true); head.setUint16(20, 1, true); head.setUint16(22, 1, true);
  head.setUint32(24, RATE, true); head.setUint32(28, RATE * 2, true);
  head.setUint16(32, 2, true); head.setUint16(34, 16, true);
  text(36, 'data'); head.setUint32(40, size * 2, true);
  return new Blob([head, ...parts], { type: 'audio/wav' });
}
function unloadTrack() {
  if (track.src) URL.revokeObjectURL(track.src);
  track.pause();
  track.removeAttribute('src');
  track.load();
}
function playTrack() {
  if (!run?.sound) return;
  if (Math.abs(track.currentTime - position()) > 0.3) track.currentTime = position();
  track.play().catch(() => { /* the next tap tries again */ });
}
// Name, Pause and Skip on the lock screen
function lockScreen(on) {
  const media = navigator.mediaSession;
  if (!media) return;
  const does = { play: () => pause(false), pause: () => pause(true), nexttrack: skip, previoustrack: back };
  for (const [name, fn] of Object.entries(does)) {
    try { media.setActionHandler(name, on ? fn : null); } catch { /* not supported */ }
  }
  if (!on) { media.metadata = null; media.playbackState = 'none'; }
}
function say(text) {
  if (!('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  if (text) speechSynthesis.speak(new SpeechSynthesisUtterance(text));
}
async function keepAwake(on) {
  try {
    if (!on) { const old = lock; lock = null; await old?.release(); return; }
    if (lock && !lock.released) return;
    const fresh = await navigator.wakeLock.request('screen');
    if (run && !run.paused) lock = fresh; else fresh.release();
  } catch { /* older iPhones: the screen may dim */ }
}

// ---------- Player ----------
// The real clock decides where the routine is, so it is still right after time in another app.
// run.base is the position in seconds at the moment run.since; it only moves on while not paused.
let run = null, frame, ticker;
function start() {
  const steps = routine().items.flatMap((it, i) =>
    (it.sides ? ['Left side', 'Right side'] : ['']).map(side => ({ ...it, side, i })));
  const phases = [];
  let total = 0;
  steps.forEach((s, at) => {
    for (const phase of ['ready', 'hold']) {
      const length = phase === 'ready' ? state.gap : s.secs;
      phases.push({ at, phase, begin: total, length });
      total += length;
    }
  });
  run = { steps, phases, total, now: null, base: 0, since: Date.now(), paused: false, shown: null, sound: state.cue === 'chimes', spoken: state.cue === 'spoken', heard: 0, sought: 0 };
  $('bars').replaceChildren(...routine().items.map(() => {
    const bar = document.createElement('i');
    bar.append(document.createElement('b'));
    return bar;
  }));
  run.spans = routine().items.map((_, i) => {
    const mine = phases.filter(p => steps[p.at].i === i), last = mine.at(-1);
    return { begin: mine[0].begin, end: last.begin + last.length };
  });
  $('toast').hidden = true;   // the Undo bar must not cover the controls
  show('player');
  unloadTrack();
  if (run.sound) {
    mediaSound(true);
    track.src = URL.createObjectURL(buildTrack(phases, total));
    lockScreen(true);
    playTrack();
  }
  refresh();
  keepAwake(true);
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(tick);
  clearInterval(ticker);
  ticker = setInterval(refresh, 250);   // animation frames stop while another app is open
}
function position() {
  return run.base + (run.paused ? 0 : Math.max(0, Date.now() - run.since) / 1000);
}
function setClock(pos) {
  Object.assign(run, { base: pos, since: Date.now() });
}
function enter(now) {
  const before = run.now, newStep = before?.at !== now.at, s = run.steps[now.at];
  // True when the timer ran on into this part, not after Skip, Back or time in another app
  const ranOn = before && run.phases.indexOf(now) === run.phases.indexOf(before) + 1 && position() - now.begin < 1;
  Object.assign(run, { now, shown: null });
  const colour = s.area === 'lower' ? '#c7ddec' : '#ffbea9';   // lighter than the lists, as it fills the screen
  $('player').style.setProperty('--tint', colour);
  barColour(colour, true);
  $('progress').textContent = `${s.i + 1} of ${routine().items.length}`;
  $('phase').textContent = now.phase === 'hold' ? s.side : s.side ? `Get ready, ${s.side.toLowerCase()}` : 'Get ready';
  $('name').textContent = s.name;
  $('note').textContent = s.note;
  const pic = photoImg(photoOf(s.photo), s.name);
  if (pic) pic.onload = () => pic.style.setProperty('--shape', pic.naturalWidth / pic.naturalHeight || 1);
  $('figure').replaceChildren(pic);
  const n = run.steps[now.at + 1];
  $('next').textContent = !n ? 'Last one' : n.i === s.i ? 'Next: right side' : `Next: ${n.name}`;
  const words = [];
  if (run.spoken && ranOn) words.push(now.phase === 'hold' ? 'Go' : 'Done');
  // An iPhone only lets the app speak later if it first speaks when Start is tapped
  if (run.spoken && !state.voice && !before && now === run.phases[0]) words.push('Get ready');
  if (state.voice && (now.phase === 'ready' || newStep)) words.push(s.side === 'Right side' ? '' : s.name, s.side);
  if (words.some(Boolean)) say(words.filter(Boolean).join('. '));
  if (run.sound && 'mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: s.name, artist: $('phase').textContent || $('progress').textContent, album: routine().name });
  }
}
// Whole routine, including the time to get into position
function timeLeft(secs) {
  const n = Math.ceil(secs);
  return n >= 60 ? `${Math.ceil(n / 60)} min left` : `${n} sec left`;
}
function draw(left) {
  const pos = run.now.begin + run.now.length - left;
  $('time-left').textContent = timeLeft(run.total - pos);
  run.spans.forEach(({ begin, end }, i) => {
    $('bars').children[i].firstChild.style.transform = `scaleX(${Math.min(1, Math.max(0, (pos - begin) / (end - begin)))})`;
  });
  const n = Math.max(0, Math.ceil(left));
  // The ring fills clockwise during a stretch, and is empty while getting ready
  const filled = run.now.phase === 'hold' ? Math.min(1, Math.max(0, 1 - left / run.now.length)) : 0;
  $('ring').style.strokeDasharray = `${filled * 100} 200`;
  $('ring').style.opacity = filled ? 1 : 0;   // a round line end would show as a dot
  if (n === run.shown) return;
  if (run.spoken && run.now.phase === 'hold' && n > 0 && n <= 3 && run.shown === n + 1) say(String(n));
  run.shown = n;
  $('count').textContent = n;
  $('count').classList.toggle('long', n > 99);
}
// Small differences follow the track, so chimes and numbers match. Big ones move the track to the clock.
function matchTrack() {
  const heard = track.currentTime, moving = heard !== run.heard;
  run.heard = heard;
  if (!run.sound || run.paused || track.paused || track.seeking || !moving) return;
  const gap = Math.abs(position() - heard);
  if (gap > 1.5) {
    if (Date.now() - run.sought > 2000) { run.sought = Date.now(); track.currentTime = position(); }
  } else if (gap > 0.15) setClock(Math.max(heard, run.now?.begin ?? 0));
}
function refresh() {
  if (!run) return;
  matchTrack();
  const pos = position();
  if (pos >= run.total) { complete(); return; }
  const now = run.phases.findLast(p => p.begin <= pos);
  if (now !== run.now) enter(now);
  draw(now.begin + now.length - pos);
}
function tick() {
  refresh();
  if (run) frame = requestAnimationFrame(tick);
}
function goTo(at) {
  if (at >= run.steps.length) { complete(); return; }
  setClock(run.phases[at * 2].begin);
  run.now = null;
  if (run.sound) { track.currentTime = run.base; playTrack(); }
  refresh();
}
function pause(on) {
  if (!run || run.paused === on) return;
  setClock(position());
  run.paused = on;
  $('pause').textContent = on ? 'Resume' : 'Pause';
  $('player').classList.toggle('paused', on);
  if (on) { say(''); track.pause(); } else playTrack();
  if (run.sound && navigator.mediaSession) navigator.mediaSession.playbackState = on ? 'paused' : 'playing';
  keepAwake(!on);
}
function skip() {
  if (!run) return;
  pause(false);
  goTo(run.now.at + 1);
}
function back() {
  if (!run) return;
  pause(false);
  const early = run.now.phase === 'ready' || position() - run.now.begin < 3;
  goTo(early ? Math.max(0, run.now.at - 1) : run.now.at);
}
function stop() {
  if (track.currentTime < run.total - 0.5) track.pause();   // otherwise the last chime is still ringing
  run = null;
  cancelAnimationFrame(frame);
  clearInterval(ticker);
  $('pause').textContent = 'Pause';
  $('player').classList.remove('paused');
  keepAwake(false);
  setTimeout(() => {   // once the last chime has rung, let other apps have the sound back
    if (run) return;
    unloadTrack();
    lockScreen(false);
    mediaSound(false);
  }, 1500);
}
function complete() {
  const speak = state.voice || run.spoken;
  stop();
  if (speak) say('All done');
  $('done-figure').innerHTML = DONE_FIGURE;
  $('done-text').textContent = `${routine().items.length} ${routine().items.length === 1 ? 'stretch' : 'stretches'} finished.`;
  show('done');
}
// The strip behind the clock and battery. An iPhone takes its colour from #cap, but only looks again when
// a fixed element is added, so each new colour needs a new element. `clear` keeps it invisible in the page.
let barNow = '';
function barColour(colour, clear) {
  if (barNow === colour + clear) return;
  barNow = colour + clear;
  document.querySelector('meta[name=theme-color]').content = colour;
  const cap = document.createElement('div');
  cap.id = 'cap';
  cap.classList.toggle('clear', !!clear);
  cap.style.backgroundColor = colour;
  $('cap').replaceWith(cap);
}
function show(id) {
  if (id !== 'player') barColour(id === 'done' ? '#ffd35c' : '#ffb3c7', id === 'done');
  for (const s of ['home', 'routine', 'library', 'player', 'done']) $(s).hidden = s !== id;
  if (id === 'home') renderHome();
  if (id === 'routine') renderRoutine();
  if (id === 'library') renderLibrary();
}
$('start').onclick = start;
$('pause').onclick = () => pause(!run.paused);
$('skip').onclick = skip;
$('back').onclick = back;
$('quit').onclick = () => { stop(); say(''); show('routine'); };
$('finish').onclick = () => show('routine');
// Switching apps doesn't pause. Coming back catches up with the clock.
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !run) return;
  refresh();
  if (run && !run.paused) { playTrack(); keepAwake(true); }
});
document.addEventListener('pointerdown', () => {
  if (run?.sound && !run.paused && track.paused && !track.ended) playTrack();
});
// The iPhone stopped the sound while the app is on screen, such as headphones coming out: pause too.
track.addEventListener('pause', () => setTimeout(() => {
  if (run?.sound && !run.paused && track.paused && !track.ended && !document.hidden) pause(true);
}, 1000));

// ---------- Offline ----------
const installed = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
$('install').hidden = installed || !/iPhone|iPad/.test(navigator.userAgent);
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {
    if (!navigator.serviceWorker.controller) $('offline').textContent = 'Offline use is not set up yet. Open this once with internet.';
  });
  navigator.serviceWorker.ready.then(() => { $('offline').textContent = 'Ready to use offline'; });
}
navigator.storage?.persist?.();
save();
loadPhotos().catch(() => {}).then(renderHome);
