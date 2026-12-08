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
  const done = last ? last.entry.sets.filter((s) => s.done && s.reps != null) : [];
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
      target: { sets: item.sets, reps: item.reps, weight: item.weight, rest: item.rest, note: item.note },
      suggestion: cardio ? null : sg,
      cardio: cardio ? { device: '', minutes: null, hr: null, done: false } : null,
      sets: cardio ? [] : Array.from({ length: sg.sets }, () => ({ weight: null, reps: null, rir: null, done: false })),
    };
  });
  s.active = {
    id: DB.uid(), startedAt: new Date().toISOString(),
    planId, planName: plan ? plan.name : '', dayId, dayName: day ? day.name : 'Freies Training',
    recovery: recovery || null, recoveryPct: recoveryPct ?? null, notes: '', entries,
  };
  DB.save();
  location.hash = '#/workout';
  route();
}

// ---------- Pausentimer ----------
const Rest = {
  end: 0, total: 0, tick: null,
  start(sec) {
    if (!sec) return;
    this.total = sec;
    this.end = Date.now() + sec * 1000;
    this.render();
    clearInterval(this.tick);
    this.tick = setInterval(() => this.render(), 250);
  },
  add(sec) { if (this.end) { this.end += sec * 1000; this.total += sec; this.render(); } },
  stop() { clearInterval(this.tick); this.end = 0; const el = $('#rest-bar'); if (el) el.remove(); },
  render() {
    let el = $('#rest-bar');
    if (!el) {
      el = document.createElement('div');
      el.id = 'rest-bar';
      el.innerHTML = `<div class="rest-fill"></div><span class="rest-time"></span>
        <button type="button" data-r="-15">−15</button><button type="button" data-r="15">+15</button><button type="button" data-r="skip">Fertig</button>`;
      el.onclick = (e) => {
        const r = e.target.dataset.r;
        if (r === 'skip') this.stop(); else if (r) this.add(Number(r));
      };
      document.body.appendChild(el);
    }
    const left = Math.max(0, Math.ceil((this.end - Date.now()) / 1000));
    $('.rest-time', el).textContent = `Pause ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    $('.rest-fill', el).style.width = `${this.total ? (100 * left) / this.total : 0}%`;
    if (left <= 0) { beep(); this.stop(); }
  },
};

function beep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.25, 0.5].forEach((t) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.25, ctx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.2);
      o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.2);
    });
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
  } catch {}
}

// ---------- Ansicht: Training ----------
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
  view.innerHTML = s.plans.map((p) => `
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
  const sets = l.entry.sets.filter((x) => x.done).map((x) => `${fmtNum(x.weight)}×${x.reps}${x.rir != null ? ' @' + x.rir : ''}`).join(', ');
  return `Letztes Mal (${d}): ${sets}`;
}

function viewActive() {
  const s = DB.get();
  const a = s.active;
  setHeader(a.dayName, { action: `<span class="badge" id="clock">${elapsed(a.startedAt)}</span>` });
  clearInterval(window._clock);
  window._clock = setInterval(() => { const c = $('#clock'); if (c) c.textContent = elapsed(a.startedAt); else clearInterval(window._clock); }, 1000);

  const rec = a.recovery ? RECOVERY[a.recovery] : null;
  view.innerHTML = `
    ${rec ? `<div class="card rec-card rec-${a.recovery}"><strong>WHOOP ${rec.label}${a.recoveryPct != null ? ' · ' + a.recoveryPct + ' %' : ''}</strong><div class="small">${rec.hint}</div></div>` : ''}
    ${a.entries.map((en, ei) => entryHtml(en, ei)).join('')}
    <button class="btn-block" id="add-ex">+ Übung hinzufügen</button>
    <label>Notiz zum Training</label>
    <textarea id="w-notes" rows="2" placeholder="z. B. Schulter etwas gezwickt">${esc(a.notes)}</textarea>
    <button class="btn-block btn-primary" id="finish">Training beenden</button>
    <button class="btn-block btn-danger" id="discard">Training verwerfen</button>`;

  // Eingaben direkt speichern
  view.oninput = (e) => {
    const t = e.target;
    if (t.id === 'w-notes') { a.notes = t.value; return DB.save(); }
    const en = a.entries[t.dataset.e];
    if (!en) return;
    if (t.dataset.c) { en.cardio[t.dataset.c] = t.dataset.c === 'device' ? t.value : parseNum(t.value); }
    else { en.sets[t.dataset.s][t.dataset.f] = parseNum(t.value); }
    DB.save();
  };

  view.onclick = async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const ei = Number(b.dataset.e);
    const en = a.entries[ei];
    const act = b.dataset.act;
    if (act === 'done') {
      const si = Number(b.dataset.s);
      const set = en.sets[si];
      if (!set.done) {
        // leere Felder mit dem Vorschlag füllen
        const prev = en.sets[si - 1];
        if (set.weight == null) set.weight = prev && prev.weight != null ? prev.weight : en.suggestion?.weight ?? null;
        if (set.reps == null) set.reps = en.suggestion?.reps ?? null;
        set.done = true;
        Rest.start(en.target.rest || 90);
      } else set.done = false;
    } else if (act === 'add-set') {
      const last = en.sets[en.sets.length - 1];
      en.sets.push({ weight: last ? last.weight : null, reps: null, rir: null, done: false });
    } else if (act === 'del-set') {
      en.sets.pop();
    } else if (act === 'cardio-done') {
      en.cardio.done = !en.cardio.done;
    } else if (act === 'menu') {
      const r = await sheet(`<h2>${esc(en.name)}</h2>
        ${ei > 0 ? '<button class="btn-block" name="action" value="up">Nach oben</button>' : ''}
        <button class="btn-block" name="action" value="equip">Verfügbare Gewichte</button>
        <button class="btn-block" name="action" value="swap">Übung tauschen</button>
        <button class="btn-block btn-danger" name="action" value="remove">Aus diesem Training entfernen</button>
        <button class="btn-block" value="cancel">Abbrechen</button>`);
      if (!r) return;
      if (r.action === 'up') [a.entries[ei - 1], a.entries[ei]] = [a.entries[ei], a.entries[ei - 1]];
      if (r.action === 'remove') a.entries.splice(ei, 1);
      if (r.action === 'equip') {
        const ex = DB.exercise(en.exerciseId);
        if (!ex || !(await equipSheet(ex))) return;
        if (en.suggestion) en.suggestion = suggest({ ...en.target, exerciseId: en.exerciseId }, ex, a.recovery);
      }
      if (r.action === 'swap') {
        const id = await pickExercise();
        if (!id) return;
        en.exerciseId = id; en.name = DB.exercise(id).name;
        en.suggestion = suggest({ ...en.target, exerciseId: id }, DB.exercise(id), a.recovery);
      }
    } else return;
    DB.save();
    viewActive();
  };

  $('#add-ex').onclick = async () => {
    const id = await pickExercise();
    if (!id) return;
    const ex = DB.exercise(id);
    const item = { exerciseId: id, sets: 3, reps: '8-12', weight: '', rest: 90 };
    const cardio = isCardio(ex, item);
    const sg = suggest(item, ex, a.recovery);
    a.entries.push({
      id: DB.uid(), exerciseId: id, name: ex.name, target: { ...item, note: '' },
      suggestion: cardio ? null : sg,
      cardio: cardio ? { device: '', minutes: null, hr: null, done: false } : null,
      sets: cardio ? [] : Array.from({ length: 3 }, () => ({ weight: null, reps: null, rir: null, done: false })),
    });
    DB.save();
    viewActive();
  };

  $('#discard').onclick = async () => {
    if (!(await confirmSheet('Training verwerfen? Alle Eingaben gehen verloren.', 'Verwerfen'))) return;
    Rest.stop();
    delete s.active; DB.save(); route();
  };

  $('#finish').onclick = async () => {
    const open = a.entries.reduce((n, en) => n + en.sets.filter((x) => !x.done).length, 0);
    if (open && !(await confirmSheet(`${open} Satz/Sätze nicht abgehakt. Trotzdem beenden? Nicht abgehakte Sätze werden nicht gespeichert.`, 'Beenden'))) return;
    Rest.stop();
    const w = structuredClone(a);
    w.finishedAt = new Date().toISOString();
    w.entries = w.entries
      .map((en) => ({ ...en, sets: en.sets.filter((x) => x.done) }))
      .filter((en) => en.sets.length || (en.cardio && (en.cardio.done || en.cardio.minutes)));
    s.workouts.push(w);
    delete s.active;
    DB.save();
    location.hash = `#/history/${w.id}`;
  };
}

function entryHtml(en, ei) {
  const t = en.target || {};
  const head = `<div class="row"><div style="flex:1"><h3>${esc(en.name)}</h3>
      <div class="muted small">Plan: ${esc(t.sets ? t.sets + ' × ' + t.reps : '')}${t.note ? ' · ' + esc(t.note) : ''}</div>
      ${equipText(DB.exercise(en.exerciseId)) ? `<div class="muted small">${esc(equipText(DB.exercise(en.exerciseId)))}</div>` : ''}</div>
      <button class="btn-small" style="flex:0" data-act="menu" data-e="${ei}">•••</button></div>`;
  if (en.cardio) {
    const c = en.cardio;
    return `<div class="card ${c.done ? 'entry-done' : ''}">${head}
      <div class="row" style="margin-top:8px">
        <div><label>Gerät</label><input data-e="${ei}" data-c="device" value="${esc(c.device)}" placeholder="Laufband/Rad"></div>
        <div><label>Dauer (min)</label><input data-e="${ei}" data-c="minutes" inputmode="decimal" value="${fmtNum(c.minutes)}" placeholder="${esc(t.reps || '')}"></div>
        <div><label>Ø Puls</label><input data-e="${ei}" data-c="hr" inputmode="numeric" value="${fmtNum(c.hr)}"></div>
      </div>
      <button class="btn-block btn-small ${c.done ? 'btn-good' : ''}" data-act="cardio-done" data-e="${ei}">${c.done ? '✓ Erledigt' : 'Als erledigt markieren'}</button></div>`;
  }
  const sg = en.suggestion;
  const last = lastText(en.exerciseId);
  return `<div class="card">${head}
    ${last ? `<div class="small last-time">${esc(last)}</div>` : ''}
    ${sg ? `<div class="small suggestion">Vorschlag: ${fmtNum(sg.weight)} kg × ${sg.reps}${sg.reason ? ' · ' + esc(sg.reason) : ''}</div>` : ''}
    <div class="set-grid set-head"><span>Satz</span><span>kg</span><span>Wdh</span><span>RIR</span><span></span></div>
    ${en.sets.map((x, si) => `<div class="set-grid ${x.done ? 'set-done' : ''}">
      <span class="set-no">${si + 1}</span>
      <input data-e="${ei}" data-s="${si}" data-f="weight" inputmode="decimal" value="${fmtNum(x.weight)}" placeholder="${fmtNum(sg ? sg.weight : '')}">
      <input data-e="${ei}" data-s="${si}" data-f="reps" inputmode="numeric" value="${fmtNum(x.reps)}" placeholder="${sg ? sg.reps : ''}">
      <input data-e="${ei}" data-s="${si}" data-f="rir" inputmode="numeric" value="${fmtNum(x.rir)}" placeholder="–">
      <button class="check" data-act="done" data-e="${ei}" data-s="${si}" aria-label="Satz erledigt">✓</button>
    </div>`).join('')}
    <div class="row" style="margin-top:8px">
      <button class="btn-small" data-act="add-set" data-e="${ei}">+ Satz</button>
      ${en.sets.length ? `<button class="btn-small" data-act="del-set" data-e="${ei}">− Satz</button>` : ''}
    </div></div>`;
}
