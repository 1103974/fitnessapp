// Schritt 2: Workouts mitschreiben.
// Ein laufendes Training liegt in state.active und wird bei jeder Eingabe gespeichert,
// damit nichts verloren geht, wenn die App im Studio geschlossen wird.

const RECOVERY = {
  green: { label: 'Grün', range: '67–100 %', hint: 'Steigern, wenn die Doppelprogression es hergibt.' },
  yellow: { label: 'Gelb', range: '34–66 %', hint: 'Gewichte halten.' },
  red: { label: 'Rot', range: '0–33 %', hint: 'Sätze um ein Drittel kürzen.' },
};

const parseNum = (v) => {
  if (v === '' || v == null) return null;
  const n = Number(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};
const fmtNum = (n) => (n == null || n === '' ? '' : String(Math.round(n * 100) / 100).replace('.', ','));

function repRange(reps) {
  const m = String(reps).match(/(\d+)\s*[-–]\s*(\d+)/);
  if (m) return [Number(m[1]), Number(m[2])];
  const one = String(reps).match(/\d+/);
  return one ? [Number(one[0]), Number(one[0])] : [8, 12];
}

function isCardio(ex, item) {
  return (ex && ex.group === 'Cardio') || /min/i.test(String(item && item.reps));
}

// Gewichtssprung für die Doppelprogression
function weightStep(name, weight) {
  if (/\bKH\b|Kurzhantel/i.test(name)) return 2;
  return weight >= 100 ? 5 : 2.5;
}

// ---------- Verfügbare Gewichte je Übung (Gerät, Hanteln, Steckgewichte) ----------
// ex.equip = { min, max, step } oder { list: [..] } für unregelmäßige Stufen
function weightOptions(ex) {
  const e = ex && ex.equip;
  if (!e) return null;
  if (e.list && e.list.length) return [...e.list].sort((a, b) => a - b);
  if (e.min == null || e.max == null || !e.step) return null;
  const out = [];
  for (let w = e.min; w <= e.max + 1e-9 && out.length < 1000; w = Math.round((w + e.step) * 1000) / 1000) out.push(w);
  return out;
}
// Nächstes verfügbares Gewicht über w; null = Maximum erreicht
function nextWeight(ex, w) {
  const o = weightOptions(ex);
  if (!o) return w + weightStep(ex ? ex.name : '', w);
  const n = o.find((x) => x > w + 1e-9);
  return n == null ? null : n;
}
function snapWeight(ex, w) {
  const o = weightOptions(ex);
  if (!o || w == null) return w;
  return o.reduce((b, x) => (Math.abs(x - w) < Math.abs(b - w) ? x : b), o[0]);
}
function equipText(ex) {
  const e = ex && ex.equip;
  if (!e) return '';
  if (e.list && e.list.length) return 'Gewichte: ' + e.list.map(fmtNum).join(', ') + ' kg';
  if (e.min == null) return '';
  return `Gewichte: ${fmtNum(e.min)}–${fmtNum(e.max)} kg in ${fmtNum(e.step)}er-Schritten`;
}
function equipFieldsHtml(ex) {
  const e = (ex && ex.equip) || {};
  return `<div class="section-title" style="margin-top:16px">Verfügbare Gewichte (optional)</div>
    <div class="row">
      <div><label>Kleinstes (kg)</label><input name="eqMin" inputmode="decimal" value="${fmtNum(e.min)}" placeholder="z. B. 5"></div>
      <div><label>Größtes (kg)</label><input name="eqMax" inputmode="decimal" value="${fmtNum(e.max)}" placeholder="z. B. 100"></div>
      <div><label>Schritt (kg)</label><input name="eqStep" inputmode="decimal" value="${fmtNum(e.step)}" placeholder="z. B. 2,5"></div>
    </div>
    <label>Oder unregelmäßige Stufen als Liste</label>
    <input name="eqList" value="${e.list ? e.list.map(fmtNum).join('; ') : ''}" placeholder="z. B. 5; 7,5; 10; 12,5; 15; 20">
    <p class="muted small">Gilt für diese Übung in allen Plänen. Vorschläge werden auf diese Gewichte gerundet, und am Maximum schlägt die App mehr Wiederholungen vor.</p>`;
}
// Liest die Felder aus einem Formular-Ergebnis; gibt eine Fehlermeldung zurück oder ''
function saveEquip(ex, r) {
  if (!ex || !('eqMin' in r)) return '';
  const list = String(r.eqList || '').split(/[;\s]+/).map(parseNum).filter((n) => n != null && n >= 0);
  const min = parseNum(r.eqMin), max = parseNum(r.eqMax), step = parseNum(r.eqStep);
  if (list.length) { ex.equip = { list: [...new Set(list)].sort((a, b) => a - b) }; return ''; }
  if (min == null && max == null && step == null) { delete ex.equip; return ''; }
  if (min == null || max == null || !step || step <= 0 || max < min) return 'Bitte kleinstes, größtes Gewicht und Schritt angeben (größtes ≥ kleinstes, Schritt > 0).';
  ex.equip = { min, max, step };
  return '';
}
async function equipSheet(ex) {
  const r = await sheet(`<h2>${esc(ex.name)}</h2>${equipFieldsHtml(ex)}
    <button class="btn-block btn-primary" name="action" value="save">Speichern</button>
    <button class="btn-block" value="cancel">Abbrechen</button>`);
  if (!r) return false;
  const err = saveEquip(ex, r);
  if (err) { await sheet(`<h2>${esc(err)}</h2><button class="btn-block" value="cancel">OK</button>`); return false; }
  DB.save();
  return true;
}

// Letzter Eintrag dieser Übung mit erledigten Sätzen
function lastEntry(exerciseId) {
  const ws = DB.get().workouts;
  for (let i = ws.length - 1; i >= 0; i--) {
    const e = ws[i].entries.find((x) => x.exerciseId === exerciseId && x.sets.some((s) => s.done));
    if (e) return { workout: ws[i], entry: e };
  }
  return null;
}

// Vorschlag nach Doppelprogression + WHOOP-Ampel
function suggest(item, ex, recovery) {
  const [lo, hi] = repRange(item.reps);
  const last = lastEntry(item.exerciseId);
  let weight = parseNum(item.weight);
  let reps = lo;
  let reason = last ? '' : 'Startwert aus dem Plan';
  const goal = String(item.note || '').match(/Ziel\s+(\d+)\s*Wdh/);
  if (goal) reps = Math.min(hi, Math.max(lo, Number(goal[1])));
  const done = last ? last.entry.sets.filter((s) => s.done && s.reps != null && !s.drop) : [];
  if (last && done.length) {
    const lastW = Math.max(...done.map((s) => s.weight ?? 0));
    weight = lastW || weight;
    const allTop = done.length >= (item.sets || 1) && done.every((s) => s.reps >= hi);
    if (allTop && recovery !== 'yellow' && recovery !== 'red') {
      const nw = nextWeight(ex, weight);
      if (nw == null) {
        reps = Math.max(...done.map((s) => s.reps)) + 1;
        reason = `Gerätemaximum (${fmtNum(weight)} kg) → über Wdh steigern`;
      } else {
        reason = `Alle Sätze am oberen Ende (${hi}) → +${fmtNum(Math.round((nw - weight) * 100) / 100)} kg`;
        weight = nw;
        reps = lo;
      }
    } else {
      const best = Math.min(hi, Math.max(...done.map((s) => s.reps)) + (allTop ? 0 : 1));
      reps = Math.max(lo, best);
      reason = allTop ? 'Ampel gelb/rot → Gewicht halten' : 'Gleiches Gewicht, 1 Wdh mehr anpeilen';
    }
  }
  if (weight != null) weight = snapWeight(ex, weight);
  let sets = item.sets || 1;
  if (recovery === 'red') sets = Math.max(1, Math.round(sets * 2 / 3));
  return { weight, reps, sets, reason };
}

function startWorkout(planId, dayId, recovery, recoveryPct) {
  const s = DB.get();
  const plan = DB.plan(planId);
  const day = plan && plan.days.find((d) => d.id === dayId);
  const entries = (day ? day.items : []).map((item) => {
    const ex = DB.exercise(item.exerciseId);
    const cardio = isCardio(ex, item);
    const sg = suggest(item, ex, recovery);
    return {
      id: DB.uid(), exerciseId: item.exerciseId, name: ex ? ex.name : 'Übung',
      target: { sets: item.sets, reps: item.reps, weight: item.weight, rest: item.rest || defaultRest(ex), note: item.note },
      suggestion: cardio ? null : sg,
      cardio: cardio ? { device: '', minutes: null, hr: null, done: false } : null,
      sets: cardio ? [] : Array.from({ length: sg.sets }, () => ({ weight: null, reps: null, rir: null, done: false })),
    };
  });
  // Supersätze: Übung mit "superset" ist mit der nächsten verbunden
  let g = null;
  entries.forEach((en, i) => {
    const link = day && day.items[i].superset && i < entries.length - 1;
    if (g || link) { g = g || DB.uid(); en.ss = g; }
    if (!link) g = null;
  });
  if (recoveryPct != null) logBody({ whoop: recoveryPct });
  s.active = {
    id: DB.uid(), startedAt: new Date().toISOString(),
    planId, planName: plan ? plan.name : '', dayId, dayName: day ? day.name : 'Freies Training',
    recovery: recovery || null, recoveryPct: recoveryPct ?? null, notes: '', entries,
  };
  DB.save();
  location.hash = '#/workout';
  route();
}

// Standardpause, wenn im Plan keine steht: Grundübungen länger, Isolation kürzer
const COMPOUND = /Kniebeuge|Kreuzheben|Bankdrücken|Rudern|Klimmzug|Schulterdrücken|Overhead|Beinpresse|Hip Thrust|Dips|Rumänisch/i;
function defaultRest(ex) {
  if (!ex) return 90;
  if (ex.group === 'Cardio') return 0;
  return equipKind(ex, { name: ex.name }) === 'barbell' || COMPOUND.test(ex.name) ? 150 : 90;
}
const restOf = (en) => (en && en.target && en.target.rest) || defaultRest(en && DB.exercise(en.exerciseId));

// Pausenzeit einer Übung ändern und im Plan merken
function setEntryRest(a, en, sec) {
  en.target = { ...(en.target || {}), rest: sec };
  const plan = a.planId && DB.plan(a.planId);
  const day = plan && plan.days.find((d) => d.id === a.dayId);
  const item = day && day.items.find((i) => i.exerciseId === en.exerciseId);
  if (item) item.rest = sec;
  DB.save();
  return !!item;
}

// ---------- Ton ----------
// iOS spielt Töne nur, wenn der Audiokanal einmal durch einen Tipp freigeschaltet wurde
const Sound = {
  ctx: null,
  on() { return DB.get().settings.sound !== false; },
  unlock() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        if (navigator.audioSession) { try { navigator.audioSession.type = 'transient'; } catch {} }
        this.ctx = new AC();
        const b = this.ctx.createBuffer(1, 1, 22050), src = this.ctx.createBufferSource();
        src.buffer = b; src.connect(this.ctx.destination); src.start(0);
      }
      if (this.ctx.state !== 'running') this.ctx.resume();
    } catch {}
  },
  tone(freq, at, dur, vol) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.value = freq; o.connect(g); g.connect(c.destination);
    const t = c.currentTime + at;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.start(t); o.stop(t + dur + 0.05);
  },
  tick() { if (this.on() && this.ctx) try { this.tone(1046, 0, 0.09, 0.18); } catch {} },
  gong() {
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
    if (!this.on()) return;
    this.unlock();
    if (!this.ctx) return;
    try { [[659, 0], [880, 0.16], [1319, 0.32]].forEach(([f, t]) => this.tone(f, t, 0.9, 0.35)); } catch {}
  },
};
['pointerdown', 'touchend'].forEach((ev) => document.addEventListener(ev, () => Sound.unlock(), { passive: true }));

// ---------- Pausentimer (Anzeige in der Kopfzeile) ----------
const Rest = {
  end: 0, total: 0, tick: null,
  start(sec) {
    if (!sec) return;
    this.total = sec;
    this.end = Date.now() + sec * 1000;
    clearInterval(this.tick);
    this.tick = setInterval(() => this.render(), 250);
    this.persist();
    this.render();
  },
  // Pause im laufenden Training merken, damit sie ein Schließen der App übersteht
  persist() { const a = DB.get().active; if (a) { a.restEnd = this.end; a.restTotal = this.total; DB.save(); } },
  resume() {
    const a = DB.get().active;
    if (!this.end && a && a.restEnd > Date.now()) {
      this.end = a.restEnd; this.total = a.restTotal || 90;
      clearInterval(this.tick); this.tick = setInterval(() => this.render(), 250);
    }
  },
  add(sec) { if (this.end) { this.end = Math.max(Date.now(), this.end + sec * 1000); this.total = Math.max(1, this.total + sec); this.persist(); this.render(); } },
  stop() { clearInterval(this.tick); this.end = 0; this.persist(); this.render(); },
  running() { return this.end > Date.now(); },
  left() { return Math.max(0, Math.ceil((this.end - Date.now()) / 1000)); },
  render() {
    const pill = $('#rest-pill');
    if (this.end && this.left() <= 0) { clearInterval(this.tick); this.end = 0; this.lastTick = null; beep(); }
    else if (this.end) { const l = this.left(); if (l <= 3 && l >= 1 && this.lastTick !== l) { this.lastTick = l; Sound.tick(); } }
    if (!pill) return;
    const run = this.end > 0;
    const sec = run ? this.left() : Number(pill.dataset.rest || 0);
    pill.classList.toggle('running', run);
    $('.rest-txt', pill).textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    const ring = $('.rest-ring', pill);
    if (ring) ring.style.setProperty('--p', run && this.total ? (this.left() / this.total) : 0);
  },
};

// ---------- Icons je Gerät (eigene, schlichte Symbole) ----------
const EQUIP_ICONS = {
  dumbbell: '<rect x="6" y="20" width="6" height="24" rx="2"/><rect x="12" y="25" width="5" height="14" rx="1.5"/><rect x="17" y="30" width="30" height="4" rx="2"/><rect x="47" y="25" width="5" height="14" rx="1.5"/><rect x="52" y="20" width="6" height="24" rx="2"/>',
  barbell: '<rect x="3" y="30" width="58" height="4" rx="2"/><rect x="9" y="16" width="5" height="32" rx="2"/><rect x="15" y="21" width="4" height="22" rx="1.5"/><rect x="45" y="21" width="4" height="22" rx="1.5"/><rect x="50" y="16" width="5" height="32" rx="2"/>',
  cable: '<rect x="10" y="6" width="5" height="52" rx="2"/><rect x="10" y="6" width="40" height="5" rx="2"/><circle cx="46" cy="16" r="4"/><rect x="45" y="20" width="2" height="22"/><rect x="38" y="42" width="16" height="4" rx="2"/><rect x="17" y="36" width="9" height="20" rx="2" opacity=".6"/>',
  machine: '<rect x="8" y="6" width="5" height="52" rx="2"/><rect x="8" y="52" width="48" height="5" rx="2"/><rect x="22" y="30" width="22" height="5" rx="2"/><rect x="38" y="16" width="5" height="19" rx="2"/><rect x="18" y="36" width="5" height="16" rx="2"/><rect x="46" y="10" width="10" height="20" rx="2" opacity=".6"/>',
  body: '<circle cx="32" cy="11" r="6"/><rect x="28" y="19" width="8" height="20" rx="3"/><rect x="14" y="21" width="36" height="5" rx="2.5"/><rect x="26" y="38" width="5" height="20" rx="2.5"/><rect x="33" y="38" width="5" height="20" rx="2.5"/>',
  cardio: '<path d="M32 54 C10 40 6 28 10 20 C14 11 26 10 32 20 C38 10 50 11 54 20 C58 28 54 40 32 54Z"/><path d="M14 32 h10 l4 -8 l6 16 l4 -8 h12" fill="none" stroke="#0f1115" stroke-width="3"/>',
};
// Farbe je Muskelgruppe (für die Symbolleiste)
const GROUP_COLORS = { Brust: '#ff7a7a', Rücken: '#5b9bff', Beine: '#3ccf7a', Schultern: '#f2cf4a', Arme: '#b48cff', Rumpf: '#ff9f43', Cardio: '#ff5c8a', Eigene: '#7fd6e0' };
const groupColor = (ex) => GROUP_COLORS[(ex && ex.group) || 'Eigene'] || '#7fd6e0';

const EQUIP_LABEL = { dumbbell: 'Kurzhanteln', barbell: 'Langhantel', cable: 'Kabelzug', machine: 'Maschine', body: 'Körpergewicht', cardio: 'Cardio' };

function equipKind(ex, en) {
  const n = (ex ? ex.name : en.name) || '';
  if ((ex && ex.group === 'Cardio') || en.cardio) return 'cardio';
  if (/\bKH\b|Kurzhantel|Hammer Curls|Bulgarian/i.test(n)) return 'dumbbell';
  if (/Kabel|Seil|Latzug|Latziehen|Face Pull|Pullover/i.test(n)) return 'cable';
  if (/Maschine|presse|Beinbeuger|Beinstrecker|Butterfly|Multipresse|Adduktor|Wadendr/i.test(n)) return 'machine';
  if (/Langhantel|\bLH\b|Kreuzheben|Kniebeuge|SZ|Stange/i.test(n)) return 'barbell';
  return 'body';
}
const iconSvg = (kind) => `<svg viewBox="0 0 64 64" class="eq-icon" aria-hidden="true">${EQUIP_ICONS[kind]}</svg>`;

// Name aufteilen: "Schrägbankdrücken KH" → Titel + Untertitel
function splitName(name, kind) {
  let title = name.replace(/\s*\b(KH|LH)\b\s*/g, ' ').replace(/\s+/g, ' ').trim();
  let sub = EQUIP_LABEL[kind];
  const m = title.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  if (m) { title = m[1]; sub = m[2]; }
  return { title, sub };
}

// Voraussichtliches Ende: offene Sätze × (45 s Satz + Pause), Cardio nach Planminuten,
// plus fester Wechsel zwischen zwei offenen Übungen
const SWITCH_SEC = 120;
function workoutEta(a) {
  let sec = 0, lastRest = 0, openEntries = 0;
  a.entries.forEach((x) => {
    if (x.cardio) { if (!x.cardio.done) { openEntries++; sec += (parseInt(String((x.target && x.target.reps) || '').match(/\d+/)?.[0], 10) || 20) * 60; } return; }
    const open = x.sets.filter((y) => !y.done).length;
    if (open) { openEntries++; lastRest = restOf(x); sec += open * (45 + lastRest); }
  });
  sec = Math.max(0, sec - lastRest) + Math.max(0, openEntries - 1) * SWITCH_SEC;
  if (Rest.running()) sec += Rest.left();
  if (!sec) return '';
  return 'fertig ca. ' + new Date(Date.now() + sec * 1000).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}

const entryDone = (en) => (en.cardio ? en.cardio.done : en.sets.length > 0 && en.sets.every((x) => x.done));

function viewActive() {
  const s = DB.get();
  const a = s.active;
  if (a.current == null || a.current >= a.entries.length) a.current = Math.max(0, a.entries.findIndex((en) => !entryDone(en)));
  const ci = a.current;
  const en = a.entries[ci];

  // eigene Kopfzeile statt der normalen
  resetTop();
  setHeader('', {});
  const top = $('.topbar');
  top.classList.add('workout-top');
  $('#title').innerHTML = `<span id="clock">${elapsed(a.startedAt)}</span><span id="eta">${workoutEta(a)}</span>`;
  $('#back').hidden = true;
  $('#top-action').innerHTML = `<button class="rest-pill" id="rest-pill" data-rest="${en ? restOf(en) : 0}">
      <span class="rest-ring"></span><span class="rest-txt"></span></button>`;
  top.insertAdjacentHTML('afterbegin', '<button class="round-btn" id="w-menu" aria-label="Menü">☰</button>');
  clearInterval(window._clock);
  window._clock = setInterval(() => {
    const c = $('#clock');
    if (c && DB.get().active) { c.textContent = elapsed(a.startedAt); const et = $('#eta'); if (et) et.textContent = workoutEta(a); } else clearInterval(window._clock);
  }, 1000);

  const total = a.entries.reduce((n, x) => n + (x.cardio ? 1 : x.sets.length), 0);
  const doneCount = a.entries.reduce((n, x) => n + (x.cardio ? (x.cardio.done ? 1 : 0) : x.sets.filter((y) => y.done).length), 0);
  const allDone = a.entries.length > 0 && a.entries.every(entryDone);
  const rec = a.recovery ? RECOVERY[a.recovery] : null;

  view.innerHTML = `
    <div class="ex-strip" id="ex-strip">
      ${a.entries.map((x, i) => `<button class="ex-tile ${i === ci ? 'active' : ''} ${entryDone(x) ? 'done' : ''} ${x.ss ? 'ss' : ''} ${x.ss && a.entries[i + 1] && a.entries[i + 1].ss === x.ss ? 'ss-link' : ''} ${window._popTile === x.id ? 'pop' : ''}" style="--gc:${groupColor(DB.exercise(x.exerciseId))}" data-act="goto" data-i="${i}" aria-label="${esc(x.name)}">
        ${iconSvg(equipKind(DB.exercise(x.exerciseId), x))}${entryDone(x) ? '<span class="tick">✓</span>' : ''}</button>`).join('')}
      <button class="ex-tile add" data-act="add-ex" aria-label="Übung hinzufügen">＋</button>
    </div>
    <div class="ex-page ${window._lastIdx == null || window._lastIdx === ci ? '' : window._lastIdx < ci ? 'from-right' : 'from-left'}">
    ${en ? currentHtml(en, ci, a) : '<div class="empty">Keine Übungen. Füge eine über ＋ hinzu.</div>'}
    </div>
    ${rec && ci === 0 && !doneCount ? `<div class="card rec-card rec-${a.recovery}"><strong>WHOOP ${rec.label}${a.recoveryPct != null ? ' · ' + a.recoveryPct + ' %' : ''}</strong><div class="small">${rec.hint}</div></div>` : ''}
    <div class="ex-nav">
      <button class="btn" data-act="prev" ${ci === 0 ? 'disabled' : ''}>‹ Zurück</button>
      ${allDone ? '<button class="btn btn-primary" data-act="finish">Training beenden</button>'
        : `<button class="btn" data-act="next" ${ci >= a.entries.length - 1 ? 'disabled' : ''}>Weiter ›</button>`}
    </div>
    <div style="height:${quickSet(en) >= 0 ? 100 : 28}px"></div>
    ${quickSet(en) >= 0 ? `<button class="quick-done" data-act="quick">${quickLabel(en)}</button>` : ''}
    <div class="w-progress"><div style="width:${window._lastProg ?? 0}%"></div></div>`;
  // Fortschritt und Animationen: vom alten Stand aus weiterlaufen lassen
  const prog = total ? (100 * doneCount) / total : 0;
  requestAnimationFrame(() => { const pb = $('.w-progress div'); if (pb) pb.style.width = prog + '%'; });
  window._lastProg = prog;
  window._lastIdx = ci;
  window._popTile = null;
  window._popSet = null;
  keepAwake(true);
  Rest.resume();
  Rest.render();
  const act = $('.ex-tile.active');
  if (act) act.scrollIntoView({ inline: 'center', block: 'nearest' });

  const go = (i) => { a.current = Math.max(0, Math.min(a.entries.length - 1, i)); DB.save(); viewActive(); };

  // Eingaben direkt speichern
  view.oninput = (e) => {
    const t = e.target;
    const x = a.entries[t.dataset.e];
    if (!x) return;
    if (t.dataset.c) x.cardio[t.dataset.c] = t.dataset.c === 'device' ? t.value : parseNum(t.value);
    else x.sets[t.dataset.s][t.dataset.f] = parseNum(t.value);
    DB.save();
    const q = $('.quick-done'); if (q && x === en) q.innerHTML = quickLabel(en);
  };

  // Wischen zum Blättern
  let sx = null, sy = null;
  view.ontouchstart = (e) => { sx = null; if (e.target.closest('.ex-strip, .chips, input')) return; sx = e.touches[0].clientX; sy = e.touches[0].clientY; };
  view.ontouchend = (e) => {
    if (sx == null) return;
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    sx = null;
    if (Math.abs(dx) > 70 && Math.abs(dx) > 2 * Math.abs(dy)) go(ci + (dx < 0 ? 1 : -1));
  };

  $('#rest-pill').onclick = async () => {
    const cur = en ? restOf(en) : 90;
    const r = await sheet(`<h2>Pause</h2>
      <div class="row"><button name="a" value="-15">−15 s</button><button name="a" value="15">+15 s</button></div>
      ${Rest.running() ? '<button class="btn-block btn-primary" name="a" value="stop">Pause beenden</button>' : `<button class="btn-block btn-primary" name="a" value="start">Pause starten (${fmtRest(cur)})</button>`}
      ${en && !en.cardio ? `<p class="small muted" style="margin:14px 0 6px">Pausenzeit für ${esc(en.name)} (wird im Plan gemerkt)</p>
      <div class="rest-pick">${[60, 90, 120, 150, 180, 240].map((v) => `<button name="r" value="${v}" class="${v === cur ? 'btn-primary' : ''}">${fmtRest(v).replace(' min', '')}</button>`).join('')}</div>` : ''}
      <button class="btn-block" value="cancel">Schließen</button>`);
    if (!r) return;
    if (r.r) { setEntryRest(a, en, Number(r.r)); viewActive(); return; }
    if (r.a === 'stop') Rest.stop();
    else if (r.a === 'start') Rest.start(cur);
    else Rest.add(Number(r.a));
  };

  $('#w-menu').onclick = async () => {
    const r = await sheet(`<h2>${esc(a.dayName)}</h2>
      <button class="btn-block btn-primary" name="a" value="finish">Training beenden</button>
      <button class="btn-block" name="a" value="notes">Notiz zum Training</button>
      <button class="btn-block" name="a" value="add">Übung hinzufügen</button>
      <button class="btn-block btn-danger" name="a" value="discard">Training verwerfen</button>
      <button class="btn-block" value="cancel">Schließen</button>`);
    if (!r) return;
    if (r.a === 'finish') finishWorkout();
    if (r.a === 'notes') notesSheet();
    if (r.a === 'add') addExercise();
    if (r.a === 'discard') {
      if (!(await confirmSheet('Training verwerfen? Alle Eingaben gehen verloren.', 'Verwerfen'))) return;
      Rest.stop(); delete s.active; DB.save(); resetTop(); route();
    }
  };

  async function notesSheet() {
    const r = await sheet(`<h2>Notiz zum Training</h2><textarea name="notes" rows="4" placeholder="z. B. Schulter etwas gezwickt">${esc(a.notes)}</textarea>
      <button class="btn-block btn-primary" value="ok">Speichern</button><button class="btn-block" value="cancel">Abbrechen</button>`);
    if (r) { a.notes = r.notes; DB.save(); }
  }

  async function addExercise() {
    const id = await pickExercise();
    if (!id) return;
    const ex = DB.exercise(id);
    const item = { exerciseId: id, sets: 3, reps: '8-12', weight: '', rest: defaultRest(ex) };
    const cardio = isCardio(ex, item);
    const sg = suggest(item, ex, a.recovery);
    a.entries.push({
      id: DB.uid(), exerciseId: id, name: ex.name, target: { ...item, note: '' },
      suggestion: cardio ? null : sg,
      cardio: cardio ? { device: '', minutes: null, hr: null, done: false } : null,
      sets: cardio ? [] : Array.from({ length: 3 }, () => ({ weight: null, reps: null, rir: null, done: false })),
    });
    go(a.entries.length - 1);
  }

  async function finishWorkout() {
    const open = a.entries.reduce((n, x) => n + x.sets.filter((y) => !y.done).length, 0);
    if (open && !(await confirmSheet(`${open} Satz/Sätze nicht abgehakt. Trotzdem beenden? Nicht abgehakte Sätze werden nicht gespeichert.`, 'Beenden'))) return;
    Rest.stop();
    const w = structuredClone(a);
    delete w.current;
    w.finishedAt = new Date().toISOString();
    w.entries = w.entries
      .map((x) => ({ ...x, sets: x.sets.filter((y) => y.done) }))
      .filter((x) => x.sets.length || (x.cardio && (x.cardio.done || x.cardio.minutes)));
    s.workouts.push(w);
    delete s.active;
    DB.save();
    if (typeof Backup !== 'undefined') Backup.afterWorkout();
    resetTop();
    location.hash = `#/history/${w.id}`;
    if (typeof showFinishScreen === 'function') setTimeout(() => showFinishScreen(w), 50);
  }

  view.onclick = async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'goto') return go(Number(b.dataset.i));
    if (act === 'prev') return go(ci - 1);
    if (act === 'next') return go(ci + 1);
    if (act === 'finish') return finishWorkout();
    if (act === 'add-ex') return addExercise();
    if (!en) return;
    if (act === 'quick') {
      const c = view.querySelector(`[data-act="done"][data-s="${quickSet(en)}"]`);
      if (c) c.click();
      return;
    }
    if (act === 'done') {
      const si = Number(b.dataset.s);
      const set = en.sets[si];
      if (!set.done) {
        const prev = en.sets[si - 1];
        if (set.weight == null) set.weight = prev && prev.weight != null ? prev.weight : en.suggestion?.weight ?? null;
        if (set.reps == null) set.reps = en.suggestion?.reps ?? null;
        set.done = true;
        window._popSet = `${ci}-${si}`;
        if (entryDone(en)) window._popTile = en.id;
        DB.save();
        const mem = ssMembers(a, en);
        if (mem.length > 1) {
          const k = mem.indexOf(ci);
          const open = (i) => a.entries[i].sets.some((y) => !y.done);
          const later = mem.slice(k + 1).find(open);
          if (later != null) { viewActive(); setTimeout(() => { if (DB.get().active && a.current === ci) go(later); }, 450); return; }
          const first = mem.find(open);
          if (first != null) { Rest.start(restOf(en)); viewActive(); setTimeout(() => { if (DB.get().active && a.current === ci) go(first); }, 700); return; }
        }
        if (entryDone(en)) {
          // Übung fertig → zur nächsten offenen Übung blättern
          const next = a.entries.findIndex((x, i) => i > ci && !entryDone(x));
          const any = next >= 0 ? next : a.entries.findIndex((x) => !entryDone(x));
          if (any >= 0) Rest.start(restOf(en));
          viewActive();
          if (any >= 0) setTimeout(() => { if (DB.get().active && a.current === ci) go(any); }, 700);
          return;
        }
        Rest.start(restOf(en));
      } else set.done = false;
    } else if (act === 'rir') {
      const si = Number(b.dataset.s);
      const cur = en.sets[si].rir;
      const r = await sheet(`<h2>RIR Satz ${si + 1}</h2><p class="muted small">Wie viele Wiederholungen wären noch gegangen?</p>
        <div class="rir-pick">${[0, 1, 2, 3, 4, 5].map((n) => `<button name="v" value="${n}" class="${cur === n ? 'btn-primary' : ''}">${n}${n === 5 ? '+' : ''}</button>`).join('')}</div>
        <button class="btn-block" name="v" value="">Leeren</button>
        <button class="btn-block" value="cancel">Abbrechen</button>`);
      if (!r) return;
      en.sets[si].rir = r.v === '' ? null : Number(r.v);
    } else if (act === 'deload') {
      if (en.suggestion && en.suggestion.weight) {
        const ex = DB.exercise(en.exerciseId);
        const lw = snapWeight(ex, Math.round(en.suggestion.weight * 0.9 * 2) / 2);
        en.suggestion = { ...en.suggestion, weight: lw, reason: 'Deload −10 %' };
        en.sets.forEach((x) => { if (!x.done) x.weight = null; });
      }
      en.deload = true;
    } else if (act === 'drop') {
      const x = en.sets[Number(b.dataset.s)];
      x.drop = !x.drop;
    } else if (act === 'exnote') {
      const ex = DB.exercise(en.exerciseId);
      if (!ex) return;
      const r = await sheet(`<h2>Notiz zu ${esc(ex.name)}</h2><p class="muted small">Wird bei jedem Training dieser Übung angezeigt, in allen Plänen.</p>
        <textarea name="note" rows="3" placeholder="z. B. Sitzhöhe 4, Griff Position 2">${esc(ex.note || '')}</textarea>
        <button class="btn-block btn-primary" value="ok">Speichern</button><button class="btn-block" value="cancel">Abbrechen</button>`);
      if (!r) return;
      ex.note = r.note.trim();
    } else if (act === 'add-set') {
      const last = en.sets[en.sets.length - 1];
      en.sets.push({ weight: last ? last.weight : null, reps: null, rir: null, done: false });
    } else if (act === 'del-set') {
      en.sets.pop();
    } else if (act === 'cardio-done') {
      en.cardio.done = !en.cardio.done;
      if (en.cardio.done) {
        DB.save(); viewActive();
        const next = a.entries.findIndex((x) => !entryDone(x));
        if (next >= 0) setTimeout(() => go(next), 700);
        return;
      }
    } else if (act === 'info') {
      const ex = DB.exercise(en.exerciseId);
      const t = en.target || {};
      await sheet(`<h2>${esc(en.name)}</h2>
        <p class="small">Plan: ${esc(t.sets ? t.sets + ' × ' + t.reps : '–')}${t.weight !== '' && t.weight != null ? ' · ' + fmtNum(t.weight) + ' kg' : ''}${t.rest ? ' · Pause ' + fmtRest(t.rest) : ''}</p>
        ${t.note ? `<p class="small">${esc(t.note)}</p>` : ''}
        ${equipText(ex) ? `<p class="small muted">${esc(equipText(ex))}</p>` : ''}
        ${en.suggestion ? `<p class="small suggestion">Vorschlag: ${fmtNum(en.suggestion.weight)} kg × ${en.suggestion.reps} · ${esc(en.suggestion.reason)}</p>` : ''}
        <button class="btn-block" value="cancel">Schließen</button>`);
      return;
    } else if (act === 'history') {
      const rows = [];
      const ws = DB.get().workouts;
      for (let i = ws.length - 1; i >= 0 && rows.length < 6; i--) {
        const x = ws[i].entries.find((y) => y.exerciseId === en.exerciseId && y.sets.length);
        if (x) rows.push(`<div class="card"><div class="muted small">${new Date(ws[i].startedAt).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' })} · ${esc(ws[i].dayName)}</div>
          <div class="small">${x.sets.map((y) => `${fmtNum(y.weight)}×${y.reps}${y.rir != null ? ' @' + y.rir : ''}`).join(' · ')}</div></div>`);
      }
      await sheet(`<h2>Historie: ${esc(en.name)}</h2>${rows.join('') || '<p class="muted">Noch keine Daten.</p>'}<button class="btn-block" value="cancel">Schließen</button>`);
      return;
    } else if (act === 'notes') {
      return notesSheet();
    } else if (act === 'menu' || act === 'equip' || act === 'swap') {
      let action = act;
      if (act === 'menu') {
        const r = await sheet(`<h2>${esc(en.name)}</h2>
          ${ci > 0 ? '<button class="btn-block" name="action" value="up">Weiter nach vorne</button>' : ''}
          ${ci < a.entries.length - 1 ? '<button class="btn-block" name="action" value="down">Weiter nach hinten</button>' : ''}
          ${en.ss ? '<button class="btn-block" name="action" value="unss">Aus dem Supersatz lösen</button>'
            : ci < a.entries.length - 1 ? '<button class="btn-block" name="action" value="ss">Supersatz mit nächster Übung</button>' : ''}
          <button class="btn-block" name="action" value="notes">Notiz zum Training</button>
          <button class="btn-block btn-danger" name="action" value="remove">Aus diesem Training entfernen</button>
          <button class="btn-block" value="cancel">Abbrechen</button>`);
        if (!r) return;
        action = r.action;
      }
      if (action === 'up') { [a.entries[ci - 1], a.entries[ci]] = [a.entries[ci], a.entries[ci - 1]]; a.current = ci - 1; }
      if (action === 'down') { [a.entries[ci + 1], a.entries[ci]] = [a.entries[ci], a.entries[ci + 1]]; a.current = ci + 1; }
      if (action === 'remove') a.entries.splice(ci, 1);
      if (action === 'notes') return notesSheet();
      if (action === 'ss') { const nx = a.entries[ci + 1]; const gid = nx.ss || DB.uid(); en.ss = gid; nx.ss = gid; }
      if (action === 'unss') {
        const gid = en.ss; delete en.ss;
        const rest = a.entries.filter((x) => x.ss === gid);
        if (rest.length < 2) rest.forEach((x) => delete x.ss);
      }
      if (action === 'equip') {
        const ex = DB.exercise(en.exerciseId);
        if (!ex || !(await equipSheet(ex))) return;
        if (en.suggestion) en.suggestion = suggest({ ...en.target, exerciseId: en.exerciseId }, ex, a.recovery);
      }
      if (action === 'swap' && !(await swapExercise(a, ci))) return;
    } else return;
    DB.save();
    viewActive();
  };
}

// ---------- Übung tauschen ----------
// Alternativen für dieselben Hauptmuskeln (bzw. dieselbe Muskelgruppe), bereits trainierte zuerst.
function swapCandidates(ex, a) {
  const used = new Set(a.entries.map((x) => x.exerciseId));
  const mus = (e) => (typeof exerciseMuscles === 'function' ? exerciseMuscles(e) : []);
  const prim = new Set(mus(ex).filter(([, f]) => f >= 1).map(([m]) => m));
  const all = new Set(mus(ex).map(([m]) => m));
  const cardio = ex && ex.group === 'Cardio';
  return DB.get().exercises
    .filter((e) => e.id !== ex.id && !used.has(e.id) && (e.group === 'Cardio') === cardio)
    .map((e) => {
      let score = e.group === ex.group ? 1 : 0;
      for (const [m, f] of mus(e)) {
        if (f >= 1 && prim.has(m)) score += 3;
        else if (all.has(m)) score += 0.3;
      }
      return { e, score, last: lastEntry(e.id) };
    })
    .filter((c) => c.score >= 1)
    .sort((x, y) => y.score - x.score || !!y.last - !!x.last || x.e.name.localeCompare(y.e.name, 'de'))
    .slice(0, 8);
}

async function swapExercise(a, ci) {
  const en = a.entries[ci];
  const ex = DB.exercise(en.exerciseId) || { id: en.exerciseId, name: en.name, group: '' };
  const plan = a.planId && DB.plan(a.planId);
  const day = plan && plan.days.find((d) => d.id === a.dayId);
  const item = day && day.items.find((i) => i.exerciseId === en.exerciseId);
  const cands = swapCandidates(ex, a);
  const lastShort = (l) => {
    if (!l) return 'noch nicht trainiert';
    const s = l.entry.sets.filter((x) => x.done && !x.drop);
    const top = s.reduce((b, x) => (b == null || (x.weight ?? 0) > (b.weight ?? 0) ? x : b), null);
    return top ? `zuletzt ${fmtNum(top.weight)} kg × ${top.reps}` : '';
  };
  const r = await sheet(`<h2>${esc(en.name)} tauschen</h2>
    <p class="muted small">Gerät besetzt? Alternativen für dieselben Muskeln. Sätze und Wdh. bleiben, der Vorschlag kommt aus dem Verlauf der neuen Übung.</p>
    <div class="picker-list swap-list">
      ${cands.map((c) => `<button type="button" data-id="${c.e.id}"><span>${esc(c.e.name)}</span><small class="muted">${esc(lastShort(c.last))}</small></button>`).join('')
        || '<p class="muted small">Keine passende Alternative gefunden.</p>'}
      <button type="button" data-id="other" class="swap-other">Andere Übung wählen …</button>
    </div>
    ${item ? `<label class="check-row"><input type="checkbox" name="keep" value="1"> Auch im Plan dauerhaft ersetzen</label>` : ''}
    <button class="btn-block" value="cancel">Abbrechen</button>`, {
    onOpen(form, done) {
      $('.swap-list', form).onclick = (e) => {
        const b = e.target.closest('button[data-id]');
        if (b) done({ id: b.dataset.id, keep: !!(form.keep && form.keep.checked) });
      };
    },
  });
  if (!r) return false;
  let id = r.id;
  if (id === 'other') { id = await pickExercise(); if (!id) return false; }
  const nex = DB.exercise(id);
  if (!nex || id === en.exerciseId) return false;

  // Ohne Verlauf der neuen Übung passt das Plangewicht der alten nicht → leer lassen
  const target = { ...(en.target || {}), weight: lastEntry(id) ? (en.target || {}).weight : '' };
  const cardio = isCardio(nex, target);
  const sg = cardio ? null : suggest({ ...target, exerciseId: id }, nex, a.recovery);
  const done = en.sets.filter((x) => x.done);
  const openCount = Math.max(1, en.sets.length - done.length);
  const fresh = {
    exerciseId: id, name: nex.name, swappedFrom: en.swappedFrom || en.name, target, suggestion: sg,
    cardio: cardio ? { device: '', minutes: null, hr: null, done: false } : null,
    sets: cardio ? [] : Array.from({ length: openCount }, () => ({ weight: null, reps: null, rir: null, done: false })),
  };
  if (done.length) {
    // Bereits gemachte Sätze bleiben bei der alten Übung, der Rest läuft mit der neuen weiter
    en.sets = done;
    a.entries.splice(ci + 1, 0, { id: DB.uid(), ...fresh, ...(en.ss ? { ss: en.ss } : {}) });
    a.current = ci + 1;
  } else {
    Object.assign(en, fresh);
    if (!cardio) delete en.deload;
  }
  if (r.keep && item) {
    item.exerciseId = id;
    if (!lastEntry(id)) item.weight = '';
  }
  return true;
}

// Kopfzeile nach dem Training wieder normal machen
// Bildschirm wach halten, solange ein Training läuft (Screen Wake Lock API)
let _wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && !_wakeLock && 'wakeLock' in navigator && document.visibilityState === 'visible') {
      _wakeLock = await navigator.wakeLock.request('screen');
      _wakeLock.addEventListener('release', () => { _wakeLock = null; });
    } else if (!on && _wakeLock) { await _wakeLock.release(); _wakeLock = null; }
  } catch { _wakeLock = null; }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && DB.get().active && location.hash.startsWith('#/workout')) keepAwake(true);
});

// Einhand-Knopf: nächster offener Satz mit den Werten, die beim Abhaken gespeichert würden
const quickSet = (en) => (!en || en.cardio ? -1 : en.sets.findIndex((x) => !x.done));
function quickLabel(en) {
  const si = quickSet(en), x = en.sets[si], prev = en.sets[si - 1], sg = en.suggestion || {};
  const w = x.weight != null ? x.weight : prev && prev.weight != null ? prev.weight : sg.weight;
  const r = x.reps != null ? x.reps : sg.reps;
  const val = [w != null && w !== '' ? fmtNum(w) + ' kg' : '', r != null ? r + ' Wdh' : ''].filter(Boolean).join(' × ');
  return `<span class="qd-check">✓</span><span><strong>Satz ${si + 1} fertig</strong>${val ? `<small>${val}</small>` : ''}</span>`;
}

function resetTop() {
  if (!(DB.get().active && location.hash.startsWith('#/workout'))) keepAwake(false);
  const top = $('.topbar');
  top.classList.remove('workout-top');
  const m = $('#w-menu'); if (m) m.remove();
}

function currentHtml(en, ei, a) {
  const ex = DB.exercise(en.exerciseId);
  const kind = equipKind(ex, en);
  const { title, sub } = splitName(en.name, kind);
  const t = en.target || {};
  const chips = `<div class="chip-bar"><div class="chips">
      <button class="chip" data-act="exnote" aria-label="Notiz zur Übung">✎</button>
      <button class="chip" data-act="info" aria-label="Info">i</button>
      <button class="chip" data-act="swap">⇄ Tauschen</button>
      <button class="chip" data-act="history">📈 Historie</button>
      ${en.cardio ? '' : '<button class="chip" data-act="equip">⚖︎ Gewichte</button>'}
    </div><button class="chip chip-more" data-act="menu" aria-label="Mehr">•••</button></div>`;
  const head = `<div class="ex-head"><div class="ex-title">${esc(title)}</div><div class="ex-sub">${esc(sub)}</div>
    <div class="muted small">${a.entries.length > 1 ? `Übung ${ei + 1} von ${a.entries.length} · ` : ''}Plan ${esc(t.sets ? t.sets + ' × ' + t.reps : '')}${t.note ? ' · ' + esc(t.note) : ''}</div>
    ${en.ss ? `<div class="ss-hint">⛓ Supersatz mit ${ssMembers(a, en).filter((i) => i !== ei).map((i) => esc(a.entries[i].name)).join(', ')}</div>` : ''}
    ${ex && ex.note ? `<div class="ex-note">📌 ${esc(ex.note)}</div>` : ''}
    ${typeof goalLineHtml === 'function' ? goalLineHtml(en.exerciseId) : ''}</div>`;

  if (en.cardio) {
    const c = en.cardio;
    return `${head}${chips}<div class="card set-card">
      <div class="row">
        <div><label>Gerät</label><input data-e="${ei}" data-c="device" value="${esc(c.device)}" placeholder="Laufband/Rad"></div>
        <div><label>Dauer (min)</label><input data-e="${ei}" data-c="minutes" inputmode="decimal" value="${fmtNum(c.minutes)}" placeholder="${esc(t.reps || '')}"></div>
        <div><label>Ø Puls</label><input data-e="${ei}" data-c="hr" inputmode="numeric" value="${fmtNum(c.hr)}"></div>
      </div>
      <button class="btn-block ${c.done ? 'btn-good' : 'btn-primary'}" data-act="cardio-done">${c.done ? '✓ Erledigt' : 'Als erledigt markieren'}</button></div>`;
  }
  const sg = en.suggestion;
  const last = lastText(en.exerciseId);
  const stg = typeof stagnation === 'function' ? stagnation(en.exerciseId) : null;
  return `${head}${chips}
    ${stg && !en.deload ? stagnationHtml(stg, true) : ''}
    ${en.deload ? '<div class="stag-box small">Deload aktiv: Gewicht −10 % für heute.</div>' : ''}
    ${last || sg ? `<div class="hint-box">${last ? `<div>${esc(last)}</div>` : ''}${sg ? `<div class="suggestion">Vorschlag: ${fmtNum(sg.weight)} kg × ${sg.reps}${sg.reason ? ' · ' + esc(sg.reason) : ''}</div>` : ''}</div>` : ''}
    <div class="card set-card">
      <div class="set-grid set-head"><span>#</span><span>Wdh.</span><span>KG${kind === 'dumbbell' ? '<small>pro Seite</small>' : ''}</span><span>RIR</span><span></span></div>
      ${en.sets.map((x, si) => `<div class="set-grid ${x.done ? 'set-done' : ''} ${window._popSet === `${ei}-${si}` ? 'pop' : ''}">
        <button class="set-no ${x.drop ? 'drop' : ''}" data-act="drop" data-s="${si}" aria-label="Dropsatz umschalten">${x.drop ? 'D' : si + 1}</button>
        <input data-e="${ei}" data-s="${si}" data-f="reps" inputmode="numeric" value="${fmtNum(x.reps)}" placeholder="${sg ? sg.reps : ''}">
        <input data-e="${ei}" data-s="${si}" data-f="weight" inputmode="decimal" value="${fmtNum(x.weight)}" placeholder="${fmtNum(sg ? sg.weight : '')}">
        <button class="rir ${x.rir != null ? 'set' : ''}" data-act="rir" data-s="${si}" aria-label="RIR">${x.rir != null ? x.rir : '–'}</button>
        <button class="check" data-act="done" data-s="${si}" aria-label="Satz erledigt">✓</button>
      </div>`).join('')}
      <div class="row set-btns">
        <button data-act="del-set" ${en.sets.length ? '' : 'disabled'}>−</button>
        <button data-act="add-set">+</button>
      </div>
      <div class="muted small" style="margin-top:8px;text-align:center">Satznummer antippen = Dropsatz (D)</div>
    </div>`;
}
function beep() { Sound.gong(); }

// ---------- Ansicht: Training ----------
// Nächster Trainingstag. Hat der Plan feste Wochentage (day.weekdays, 0 = So … 6 = Sa),
// zählt der Kalender; sonst der Tag nach dem zuletzt trainierten, ein Plantag pro Kalendertag.
// Wurde heute schon trainiert, beginnt die Suche morgen.
const localDay = (d) => new Date(d).toLocaleDateString('sv-SE');
function plusDays(n) { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return d; }
function nextDay() {
  const s = DB.get();
  const last = [...s.workouts].reverse().find((w) => w.planId && DB.plan(w.planId));
  const plan = last ? DB.plan(last.planId) : s.plans[0];
  if (!plan || !plan.days.length) return null;
  const doneToday = s.workouts.some((w) => w.startedAt && localDay(w.startedAt) === localDay(Date.now()));
  const start = doneToday ? 1 : 0;
  if (plan.days.some((d) => d.weekdays && d.weekdays.length)) {
    const hits = [];
    for (let n = start; n < start + 14 && hits.length < 2; n++) {
      const date = plusDays(n);
      const day = plan.days.find((d) => (d.weekdays || []).includes(date.getDay()));
      if (day) hits.push({ day, date, n });
    }
    if (!hits.length) return null;
    const [h, h2] = hits;
    return { plan, doneToday, day: h.day, date: h.date, isToday: h.n === 0, isTomorrow: h.n === 1,
      after: h2 ? h2.day : null, afterDate: h2 ? h2.date : null };
  }
  let i = last ? plan.days.findIndex((d) => d.id === last.dayId) + 1 : 0;
  if (i < 0 || i >= plan.days.length) i = 0;
  return { plan, doneToday, day: plan.days[i], date: plusDays(start), isToday: !doneToday, isTomorrow: doneToday,
    after: plan.days.length > 1 ? plan.days[(i + 1) % plan.days.length] : null, afterDate: plusDays(start + 1) };
}

// Körperdaten (Gewicht, WHOOP) je Tag
function logBody(vals, date = new Date().toISOString().slice(0, 10)) {
  const s = DB.get();
  s.body = s.body || [];
  let e = s.body.find((x) => x.date === date);
  if (!e) { e = { date }; s.body.push(e); s.body.sort((a, b) => a.date.localeCompare(b.date)); }
  for (const [k, v] of Object.entries(vals)) if (v != null) e[k] = v;
  DB.save();
}

const ssMembers = (a, en) => (en.ss ? a.entries.map((x, i) => (x.ss === en.ss ? i : -1)).filter((i) => i >= 0) : []);

function viewWorkout() {
  const s = DB.get();
  if (s.active) return viewActive();
  setHeader('Training starten');
  if (!s.plans.length) {
    view.innerHTML = `<div class="empty"><p>Lege zuerst einen Trainingsplan an.</p><a class="btn btn-primary" href="#/plans">Zu den Plänen</a></div>`;
    return;
  }
  const lastByDay = {};
  for (const w of s.workouts) lastByDay[w.dayId] = w.startedAt;
  const fmtDate = (iso) => new Date(iso).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
  const nd = nextDay();
  const dShort = (d) => d.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
  const ndTitle = nd ? (nd.isToday ? 'Heute dran' : (nd.doneToday ? 'Heute erledigt ✓ · als Nächstes' : 'Als Nächstes'))
    + ' · ' + dShort(nd.date) + (nd.isTomorrow ? ' (morgen)' : '') : '';
  view.innerHTML = (nd ? `<div class="section-title">${ndTitle}</div>
    <button class="list-item start-day ${nd.isToday ? 'today' : 'upcoming'}" data-plan="${nd.plan.id}" data-day="${nd.day.id}" style="width:100%;text-align:left">
      <div class="grow"><strong>${esc(nd.day.name)}</strong>
      <div class="muted small">${esc(nd.plan.name)} · ${nd.day.items.length} Übungen${nd.after ? ' · danach ' + esc(nd.after.name) + ' (' + dShort(nd.afterDate) + ')' : ''}</div></div>
      <span class="go">Start ▶</span></button>` : '') + s.plans.map((p) => `
    <div class="section-title">${esc(p.name)}</div>
    ${p.days.map((d) => `<button class="list-item start-day" data-plan="${p.id}" data-day="${d.id}" style="width:100%;text-align:left">
      <div class="grow"><strong>${esc(d.name)}</strong>
      <div class="muted small">${d.items.length} Übung${d.items.length === 1 ? '' : 'en'}${lastByDay[d.id] ? ' · zuletzt ' + fmtDate(lastByDay[d.id]) : ''}</div></div>
      <span class="chev">▶</span></button>`).join('')}`).join('') +
    `<button class="btn-block" id="free">Freies Training ohne Plan</button>`;

  view.onclick = async (e) => {
    const b = e.target.closest('.start-day');
    if (!b) return;
    const r = await sheet(`
      <h2>Wie ist deine WHOOP-Recovery?</h2>
      <div class="recovery-pick">
        ${Object.entries(RECOVERY).map(([k, v]) => `<button class="rec-${k}" name="recovery" value="${k}"><strong>${v.label}</strong><span>${v.range}</span></button>`).join('')}
      </div>
      <label>Recovery in % (optional)</label><input name="pct" inputmode="numeric" placeholder="z. B. 72">
      <button class="btn-block" name="recovery" value="">Ohne Angabe starten</button>
      <button class="btn-block" value="cancel">Abbrechen</button>`);
    if (!r) return;
    let rec = r.recovery || null;
    const pct = parseNum(r.pct);
    if (!rec && pct != null) rec = pct >= 67 ? 'green' : pct >= 34 ? 'yellow' : 'red';
    startWorkout(b.dataset.plan, b.dataset.day, rec, pct);
  };
  $('#free').onclick = () => startWorkout(null, null, null, null);
}

function elapsed(iso) {
  const sec = Math.floor((Date.now() - new Date(iso)) / 1000);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0');
}

function lastText(exerciseId) {
  const l = lastEntry(exerciseId);
  if (!l) return '';
  const d = new Date(l.workout.startedAt).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
  const sets = l.entry.sets.filter((x) => x.done).map((x) => `${x.drop ? 'D ' : ''}${fmtNum(x.weight)}×${x.reps}${x.rir != null ? ' @' + x.rir : ''}`).join(', ');
  return `Letztes Mal (${d}): ${sets}`;
}

