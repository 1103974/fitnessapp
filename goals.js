// Kraftziele je Übung und Muskelkarte (eigene Grafik, vorne/hinten).

// ---------- Kraftziele ----------
// goal = { id, exerciseId, kg, reps, deadline (YYYY-MM-DD|''), createdAt, start, achievedAt }
const estMax = (w, r) => (!w || !r ? 0 : r <= 1 ? w : w * (1 + r / 30));

// Beste Schätzung je Einheit (ohne Dropsätze)
function exerciseSessions(exerciseId) {
  const out = [];
  for (const w of DB.get().workouts) {
    for (const en of w.entries) {
      if (en.exerciseId !== exerciseId || en.cardio) continue;
      const sets = en.sets.filter((x) => !x.drop && x.weight && x.reps);
      if (!sets.length) continue;
      out.push({ at: w.startedAt, best: Math.max(...sets.map((x) => estMax(x.weight, x.reps))), sets });
    }
  }
  return out;
}

function goalStatus(g) {
  const sess = exerciseSessions(g.exerciseId);
  const target = estMax(g.kg, g.reps);
  const current = sess.length ? Math.max(...sess.map((x) => x.best)) : 0;
  const hit = sess.find((x) => x.sets.some((y) => y.weight >= g.kg && y.reps >= g.reps));
  const start = Math.min(g.start ?? current, current || Infinity) || 0;
  const pct = hit ? 100 : target > start ? Math.max(0, Math.min(99, Math.round((100 * (current - start)) / (target - start)))) : 0;
  // Trend der letzten 8 Wochen (lineare Regression über die Einheiten)
  const since = Date.now() - 56 * 86400000;
  const pts = sess.filter((x) => new Date(x.at).getTime() >= since).map((x) => [new Date(x.at).getTime() / 86400000, x.best]);
  let eta = null, perWeek = null;
  const span = pts.length ? pts[pts.length - 1][0] - pts[0][0] : 0;
  if (pts.length >= 3 && span >= 7) {
    const n = pts.length, mx = pts.reduce((a, p) => a + p[0], 0) / n, my = pts.reduce((a, p) => a + p[1], 0) / n;
    const sxx = pts.reduce((a, p) => a + (p[0] - mx) ** 2, 0);
    const slope = sxx ? pts.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0) / sxx : 0;
    perWeek = slope * 7;
    if (slope > 0 && !hit) eta = new Date(Date.now() + ((target - current) / slope) * 86400000);
  }
  let verdict = '';
  if (hit) verdict = `Erreicht am ${new Date(hit.at).toLocaleDateString('de-DE')} 🎉`;
  else if (pts.length < 3 || span < 7) verdict = 'Prognose ab 3 Einheiten über mindestens eine Woche';
  else if (!eta) verdict = 'Zurzeit kein Aufwärtstrend';
  else if (g.deadline && eta > new Date(g.deadline + 'T23:59')) verdict = `Zu langsam: voraussichtlich ${eta.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })}`;
  else verdict = `Im Plan: voraussichtlich ${eta.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })}`;
  return { target, current, pct, hit, eta, perWeek, verdict };
}

const goalLabel = (g) => `${fmtNum(g.kg)} kg × ${g.reps}${g.deadline ? ' bis ' + new Date(g.deadline).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : ''}`;

function goalsCardHtml() {
  const goals = DB.get().goals || [];
  return `<div class="section-title">Kraftziele</div>
    ${goals.map((g) => {
      const ex = DB.exercise(g.exerciseId), st = goalStatus(g);
      const late = /Zu langsam|kein Aufwärtstrend/.test(st.verdict);
      return `<button class="card goal-card" data-goal="${g.id}">
        <div class="row"><strong style="flex:1;text-align:left">🎯 ${esc(ex ? ex.name : 'Übung')}</strong><span class="goal-pct">${st.pct} %</span></div>
        <div class="muted small" style="text-align:left">${esc(goalLabel(g))} · aktuell ~${fmtNum(Math.round(st.current * 10) / 10)} kg${g.reps > 1 ? '' : ' (1RM geschätzt)'}${st.perWeek != null ? ` · ${st.perWeek >= 0 ? '+' : ''}${fmtNum(Math.round(st.perWeek * 10) / 10)} kg/Woche` : ''}</div>
        <div class="goal-bar"><div style="width:${st.pct}%" class="${st.hit ? 'hit' : late ? 'late' : ''}"></div></div>
        <div class="small ${st.hit ? 'goal-hit' : late ? 'stag-txt' : 'muted'}" style="text-align:left">${esc(st.verdict)}</div>
      </button>`;
    }).join('')}
    <button class="btn-block btn-small" id="goal-add">+ Kraftziel</button>`;
}

async function goalSheet(g) {
  const isNew = !g;
  let exerciseId = g ? g.exerciseId : await pickExercise();
  if (!exerciseId) return;
  const ex = DB.exercise(exerciseId);
  const cur = exerciseSessions(exerciseId);
  const best = cur.length ? Math.max(...cur.map((x) => x.best)) : 0;
  const r = await sheet(`<h2>${isNew ? 'Neues Kraftziel' : 'Kraftziel'}: ${esc(ex ? ex.name : '')}</h2>
    ${best ? `<p class="muted small">Aktuell bestes geschätztes 1RM: ${fmtNum(Math.round(best * 10) / 10)} kg</p>` : ''}
    <div class="row">
      <div><label>Zielgewicht (kg)</label><input name="kg" inputmode="decimal" value="${g ? fmtNum(g.kg) : ''}" required placeholder="z. B. 40"></div>
      <div><label>Wiederholungen</label><input name="reps" inputmode="numeric" value="${g ? g.reps : 1}"></div>
    </div>
    <label>Bis (optional)</label><input name="deadline" type="date" value="${g ? g.deadline || '' : ''}">
    <p class="muted small">Erreicht ist das Ziel, sobald du einen Satz mit mindestens diesem Gewicht und diesen Wiederholungen schaffst. Den Fortschritt misst die App über das geschätzte Maximum (Epley).</p>
    <button class="btn-block btn-primary" name="a" value="save">Speichern</button>
    ${isNew ? '' : '<button class="btn-block btn-danger" name="a" value="del" formnovalidate>Ziel löschen</button>'}
    <button class="btn-block" value="cancel" formnovalidate>Abbrechen</button>`);
  if (!r) return;
  const s = DB.get();
  s.goals = s.goals || [];
  if (r.a === 'del') { s.goals = s.goals.filter((x) => x.id !== g.id); DB.save(); return route(); }
  const kg = parseNum(r.kg), reps = Math.max(1, parseInt(r.reps, 10) || 1);
  if (!kg) return;
  if (isNew) s.goals.push({ id: DB.uid(), exerciseId, kg, reps, deadline: r.deadline || '', createdAt: new Date().toISOString(), start: best });
  else Object.assign(g, { kg, reps, deadline: r.deadline || '' });
  DB.save();
  route();
}

function bindGoalsCard() {
  const add = $('#goal-add');
  if (add) add.onclick = () => goalSheet(null);
  view.querySelectorAll('[data-goal]').forEach((b) => (b.onclick = () => goalSheet((DB.get().goals || []).find((x) => x.id === b.dataset.goal))));
}

// Ziel-Zeile im Training
function goalLineHtml(exerciseId) {
  const g = (DB.get().goals || []).find((x) => x.exerciseId === exerciseId);
  if (!g) return '';
  const st = goalStatus(g);
  return `<div class="goal-line">🎯 Ziel ${esc(goalLabel(g))} · ${st.pct} %${st.hit ? ' · erreicht 🎉' : ''}</div>`;
}

// In diesem Training erreichte Ziele
function goalsHitIn(w) {
  return (DB.get().goals || []).filter((g) => {
    const en = w.entries.find((x) => x.exerciseId === g.exerciseId);
    if (!en || !en.sets.some((y) => !y.drop && y.weight >= g.kg && y.reps >= g.reps)) return false;
    const first = exerciseSessions(g.exerciseId).find((x) => x.sets.some((y) => y.weight >= g.kg && y.reps >= g.reps));
    return first && first.at === w.startedAt;
  });
}

function goalsMarkdown() {
  const goals = DB.get().goals || [];
  if (!goals.length) return '';
  return ['## Kraftziele', ...goals.map((g) => {
    const ex = DB.exercise(g.exerciseId), st = goalStatus(g);
    return `- ${ex ? ex.name : '?'}: ${goalLabel(g)} · aktuell ~${fmtNum(Math.round(st.current * 10) / 10)} kg (e1RM) · ${st.pct} % · ${st.verdict}`;
  }), ''].join('\n');
}

// ---------- Muskelkarte ----------
const MUSCLES = {
  chest: 'Brust', frontDelt: 'Vordere Schulter', sideDelt: 'Seitliche Schulter', rearDelt: 'Hintere Schulter',
  biceps: 'Bizeps', triceps: 'Trizeps', forearm: 'Unterarme', abs: 'Bauch', obliques: 'Seitlicher Bauch',
  traps: 'Nacken/Trapez', upperBack: 'Oberer Rücken', lats: 'Latissimus', lowerBack: 'Unterer Rücken',
  glutes: 'Gesäß', quads: 'Oberschenkel vorne', hamstrings: 'Oberschenkel hinten', adductors: 'Adduktoren', calves: 'Waden',
};

// Welche Muskeln eine Übung trifft: [Muskel, Anteil] (1 = Hauptmuskel, 0,5 = Hilfsmuskel)
function exerciseMuscles(ex) {
  const n = (ex ? ex.name : '').toLowerCase();
  const R = [
    [/reverse fly|reverse butterfly|face pull/, [['rearDelt', 1], ['traps', 0.5], ['upperBack', 0.5]]],
    [/seitheben/, [['sideDelt', 1]]],
    [/schulterdrücken|military|overhead/, [['frontDelt', 1], ['sideDelt', 0.5], ['triceps', 0.5]]],
    [/bankdrücken|brustpresse|butterfly|dips|liegestütz|chest/, [['chest', 1], ['frontDelt', 0.5], ['triceps', 0.5]]],
    [/latzug|latziehen|klimmzug|pullover|pulldown/, [['lats', 1], ['biceps', 0.5], ['upperBack', 0.5]]],
    [/rudern|row/, [['upperBack', 1], ['lats', 0.5], ['rearDelt', 0.5], ['biceps', 0.5]]],
    [/rumänisch|rdl/, [['hamstrings', 1], ['glutes', 1], ['lowerBack', 0.5]]],
    [/kreuzheben/, [['lowerBack', 1], ['glutes', 1], ['hamstrings', 0.5], ['traps', 0.5]]],
    [/hyperextension/, [['lowerBack', 1], ['glutes', 0.5], ['hamstrings', 0.5]]],
    [/beinstrecker/, [['quads', 1]]],
    [/beinbeuger/, [['hamstrings', 1]]],
    [/wade/, [['calves', 1]]],
    [/adduktor/, [['adductors', 1]]],
    [/beinpresse|kniebeuge|squat|ausfallschritt|split/, [['quads', 1], ['glutes', 1], ['adductors', 0.5]]],
    [/hammer/, [['biceps', 1], ['forearm', 1]]],
    [/curl/, [['biceps', 1], ['forearm', 0.5]]],
    [/trizeps|french press|skull/, [['triceps', 1]]],
    [/russian twist|seitlich/, [['obliques', 1], ['abs', 0.5]]],
    [/crunch|plank|beinheben|bauch/, [['abs', 1], ['obliques', 0.5]]],
  ];
  for (const [re, m] of R) if (re.test(n)) return m;
  const G = { Brust: [['chest', 1]], Rücken: [['lats', 1], ['upperBack', 1]], Beine: [['quads', 1], ['hamstrings', 0.5]], Schultern: [['sideDelt', 1], ['frontDelt', 0.5]], Arme: [['biceps', 1], ['triceps', 1]], Rumpf: [['abs', 1]] };
  return G[ex && ex.group] || [];
}

function muscleLoad(offset = 0) {
  const ws = weekSummary(offset);
  const load = {};
  for (const w of DB.get().workouts) {
    const d = new Date(w.startedAt);
    if (d < ws.start || d >= ws.end) continue;
    for (const en of w.entries) {
      if (en.cardio) continue;
      const n = en.sets.filter((x) => !x.drop).length;
      for (const [m, f] of exerciseMuscles(DB.exercise(en.exerciseId))) load[m] = (load[m] || 0) + n * f;
    }
  }
  return load;
}

// Linke Körperhälfte (vom Betrachter aus); die rechte wird gespiegelt.
const BODY_FRONT = {
  traps: 'M92,56 L76,66 L94,67 Z',
  frontDelt: 'M77,68 Q66,70 66,84 Q72,90 80,86 Q82,76 77,68 Z',
  sideDelt: 'M66,72 Q58,78 59,92 L66,90 Q64,80 66,72 Z',
  chest: 'M98,68 L80,70 Q74,84 79,98 Q90,105 98,101 Z',
  biceps: 'M60,95 Q53,110 56,128 L66,128 Q70,110 66,94 Z',
  forearm: 'M55,132 Q48,150 50,172 L57,172 Q64,152 65,132 Z',
  obliques: 'M80,104 Q75,130 80,160 L87,162 L87,106 Z',
  quads: 'M97,180 Q80,174 77,192 Q75,230 84,264 L95,264 Q98,226 96,184 Z',
  adductors: 'M99,182 Q95,206 97,236 L100,236 L100,182 Z',
  calves: 'M80,282 Q76,306 84,336 L91,336 Q96,306 92,282 Z',
};
const BODY_FRONT_CENTER = { abs: 'M88,104 L112,104 L111,164 Q100,170 89,164 Z' };
const BODY_BACK = {
  traps: 'M100,50 L78,66 L90,84 L100,98 Z',
  rearDelt: 'M77,68 Q66,70 66,84 Q72,90 80,86 Q82,76 77,68 Z',
  sideDelt: 'M66,72 Q58,78 59,92 L66,90 Q64,80 66,72 Z',
  upperBack: 'M98,96 L90,86 L82,100 L98,114 Z',
  lats: 'M81,102 Q72,116 79,142 L95,152 L97,118 Z',
  lowerBack: 'M86,148 L99,154 L99,174 L85,170 Z',
  triceps: 'M60,95 Q53,110 56,128 L66,128 Q70,110 66,94 Z',
  forearm: 'M55,132 Q48,150 50,172 L57,172 Q64,152 65,132 Z',
  glutes: 'M99,176 Q78,172 76,192 Q80,206 99,204 Z',
  hamstrings: 'M97,208 Q80,204 78,220 Q77,244 85,266 L95,266 Q99,236 97,208 Z',
  calves: 'M78,280 Q72,300 80,330 L92,330 Q98,300 92,280 Z',
};
const BODY_BASE = '<circle cx="100" cy="30" r="17"/><rect x="92" y="44" width="16" height="14" rx="4"/>' +
  '<path d="M74,62 Q64,110 80,172 L120,172 Q136,110 126,62 Z"/>' +
  '<path d="M64,70 Q52,100 48,174 L58,176 Q70,120 72,80 Z"/><path d="M136,70 Q148,100 152,174 L142,176 Q130,120 128,80 Z"/>' +
  '<path d="M78,170 Q72,240 80,340 L94,342 Q100,260 100,180 Z"/><path d="M122,170 Q128,240 120,340 L106,342 Q100,260 100,180 Z"/>';

function muscleColor(v) {
  if (!v) return '#2a2f3a';
  const t = Math.min(1, v / 12); // ab ~12 effektiven Sätzen volle Farbe
  return `rgba(79,140,255,${(0.25 + 0.75 * t).toFixed(2)})`;
}

function bodySvg(map, center, load, title) {
  const shape = (k, d) => `<path d="${d}" fill="${muscleColor(load[k])}" data-m="${k}"/>`;
  const left = Object.entries(map).map(([k, d]) => shape(k, d)).join('');
  return `<svg viewBox="40 6 120 344" class="body-svg" role="img" aria-label="${title}">
    <g fill="#1f232c">${BODY_BASE}</g>
    <g stroke="#0f1115" stroke-width="1.2">${left}<g transform="translate(200,0) scale(-1,1)">${left}</g>
    ${Object.entries(center).map(([k, d]) => shape(k, d)).join('')}</g>
    <text x="100" y="349" text-anchor="middle" fill="#9aa0ab" font-size="10">${title}</text></svg>`;
}

// ---------- Kraftzunahme je Muskel ----------
// Je Übung: bestes e1RM der ersten Einheit im Zeitraum vs. letzte Einheit.
// Je Muskel: gewichteter Mittelwert über alle Übungen, die ihn treffen (Hauptmuskel 1, Hilfsmuskel 0,5).
const GAIN_RANGES = [['14', '2 Wo'], ['28', '4 Wo'], ['84', '12 Wo'], ['0', 'Gesamt']];
let gainRange = '0';

function exerciseGains(days) {
  const from = days ? new Date(Date.now() - days * 86400000).toISOString() : '';
  const per = {};
  for (const w of [...DB.get().workouts].sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1))) {
    if (w.startedAt < from) continue;
    for (const en of w.entries) {
      if (en.cardio || !en.sets.length) continue;
      const best = entryStats(en).best;
      if (!best) continue;
      const p = per[en.exerciseId] || (per[en.exerciseId] = { first: null, last: null, n: 0 });
      if (p.last && p.last.at === w.startedAt) { p.last.best = Math.max(p.last.best, best); continue; }
      if (!p.first) p.first = { at: w.startedAt, best };
      p.last = { at: w.startedAt, best };
      p.n++;
    }
  }
  const out = {};
  for (const [id, p] of Object.entries(per)) {
    if (p.n < 2) continue;
    out[id] = { start: p.first.best, end: p.last.best, kg: p.last.best - p.first.best, pct: (p.last.best / p.first.best - 1) * 100, n: p.n };
  }
  return out;
}

function muscleGains(days) {
  const ex = exerciseGains(days);
  const acc = {};
  for (const [id, g] of Object.entries(ex)) {
    const e = DB.exercise(id);
    for (const [m, f] of exerciseMuscles(e)) {
      const a = acc[m] || (acc[m] = { w: 0, kg: 0, pct: 0, list: [] });
      a.w += f; a.kg += g.kg * f; a.pct += g.pct * f;
      a.list.push({ id, name: e ? e.name : 'Übung', f, ...g });
    }
  }
  const out = {};
  for (const [m, a] of Object.entries(acc)) {
    out[m] = { kg: a.kg / a.w, pct: a.pct / a.w, list: a.list.sort((x, y) => y.f - x.f || y.pct - x.pct) };
  }
  return out;
}

const fmtSigned = (n, unit) => `${n > 0.05 ? '+' : n < -0.05 ? '−' : '±'}${fmtNum(Math.abs(Math.round(n * 10) / 10))}${unit}`;
const gainCls = (n) => (n > 0.05 ? 'up' : n < -0.05 ? 'down' : '');

function gainTableHtml(gains) {
  const rows = Object.entries(gains).sort((a, b) => b[1].pct - a[1].pct);
  if (!rows.length) return '<div class="muted small">Noch zu wenig Daten: Jede Übung braucht mindestens 2 Einheiten im Zeitraum.</div>';
  const top = rows.slice(0, 3);
  const flop = rows.slice(Math.max(3, rows.length - 3)).reverse();
  const tr = ([m, g], i) => `<tr data-gm="${m}"><td>${i + 1}.</td><td>${esc(MUSCLES[m])}</td>
    <td class="num ${gainCls(g.pct)}">${fmtSigned(g.pct, ' %')}</td><td class="num ${gainCls(g.kg)}">${fmtSigned(g.kg, ' kg')}</td></tr>`;
  return `<table class="gain-table">
    <tr><th colspan="4">🏆 Top 3 · höchster Zuwachs</th></tr>${top.map(tr).join('')}
    ${flop.length ? `<tr><th colspan="4">🐢 Flop 3 · geringster Zuwachs</th></tr>${flop.map(tr).join('')}` : ''}
  </table>`;
}

function muscleInfoHtml(m, offset) {
  const load = muscleLoad(offset)[m] || 0;
  const g = muscleGains(Number(gainRange))[m];
  const range = GAIN_RANGES.find((r) => r[0] === gainRange)[1];
  let html = `<strong>${esc(MUSCLES[m])}</strong>: ${fmtNum(Math.round(load * 10) / 10)} effektive Sätze`;
  if (!g) return html + `<div class="small" style="margin-top:4px">Kraftzunahme (${range}): noch keine Übung mit 2 Einheiten.</div>`;
  html += `<div class="gain-big"><span class="${gainCls(g.pct)}">${fmtSigned(g.pct, ' %')}</span><span class="${gainCls(g.kg)}">${fmtSigned(g.kg, ' kg')}</span><small>Kraftzunahme (e1RM, ${range})</small></div>`;
  html += g.list.map((x) => `<div class="small gain-ex">${esc(x.name)}${x.f < 1 ? ' <span class="muted">(Hilfsmuskel)</span>' : ''}: ${fmtNum(Math.round(x.start))} → ${fmtNum(Math.round(x.end))} kg <span class="delta ${gainCls(x.pct)}">${fmtSigned(x.pct, ' %')}</span></div>`).join('');
  return html;
}

// Liste „Fortschritt je Muskelgruppe“ (Gesamtzeitraum), sortiert nach Zuwachs
function muscleListHtml() {
  const gains = muscleGains(0);
  const rows = Object.keys(MUSCLES).filter((m) => gains[m]).sort((a, b) => gains[b].pct - gains[a].pct);
  if (!rows.length) return '<div class="muted small" style="padding:4px 2px 10px">Noch zu wenig Daten: Jede Übung braucht mindestens 2 Einheiten.</div>';
  return rows.map((m) => { const g = gains[m]; return `<a class="list-item" href="#/muscle/${m}"><div class="grow">${esc(MUSCLES[m])}
    <div class="small muted">${g.list.length} ${g.list.length === 1 ? 'Übung' : 'Übungen'}</div></div>
    <span class="small num ${gainCls(g.pct)}" style="font-weight:600;margin-right:8px">${fmtSigned(g.pct, ' %')} · ${fmtSigned(g.kg, ' kg')}</span><span class="chev">›</span></a>`; }).join('');
}

// Detailseite eines Muskels: Kraftindex über die Zeit + beteiligte Übungen
function viewMuscle(m) {
  setHeader(MUSCLES[m] || 'Muskel', { back: '#/history' });
  const g = muscleGains(0)[m];
  if (!g) { view.innerHTML = '<div class="empty">Noch zu wenig Daten für diesen Muskel.</div>'; return; }
  // Kraftindex: gewichteter Ø der e1RM-Änderung ggü. der ersten Einheit je Übung, zum Zeitpunkt jedes Trainings
  const first = {}, last = {}, pts = [];
  for (const w of [...DB.get().workouts].sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1))) {
    let hit = false;
    for (const en of w.entries) {
      if (en.cardio || !en.sets.length) continue;
      const f = (exerciseMuscles(DB.exercise(en.exerciseId)).find((x) => x[0] === m) || [])[1];
      const best = entryStats(en).best;
      if (!f || !best) continue;
      if (!first[en.exerciseId]) first[en.exerciseId] = { best, f };
      last[en.exerciseId] = best; hit = true;
    }
    if (!hit) continue;
    let sw = 0, sp = 0;
    for (const [id, fi] of Object.entries(first)) { sw += fi.f; sp += fi.f * (last[id] / fi.best - 1) * 100; }
    pts.push({ x: w.startedAt, y: sp / sw });
  }
  view.innerHTML = `<div class="card"><div class="stats">
      <div><strong class="${gainCls(g.pct)}">${fmtSigned(g.pct, ' %')}</strong><span>Kraftzunahme</span></div>
      <div><strong class="${gainCls(g.kg)}">${fmtSigned(g.kg, ' kg')}</strong><span>Ø e1RM</span></div>
      <div><strong>${g.list.length}</strong><span>Übungen</span></div>
    </div>${chartSvg(pts, ' %')}
    <div class="muted small">Kraftindex: Ø e1RM-Änderung der Übungen seit ihrer ersten Einheit (Hilfsmuskel zählt halb)</div></div>
    <div class="section-title">Übungen</div>
    ${g.list.map((x) => `<a class="list-item" href="#/exercise/${x.id}"><div class="grow">${esc(x.name)}${x.f < 1 ? ' <span class="muted small">(Hilfsmuskel)</span>' : ''}
      <div class="small muted">${fmtNum(Math.round(x.start))} → ${fmtNum(Math.round(x.end))} kg e1RM · ${x.n} Einheiten</div></div>
      <span class="small ${gainCls(x.pct)}" style="font-weight:600;margin-right:8px">${fmtSigned(x.pct, ' %')}</span><span class="chev">›</span></a>`).join('')}`;
}

// Ältestes Training → wie viele Wochen man zurückblättern kann
function oldestWeekOffset() {
  const ws = DB.get().workouts;
  if (!ws.length) return 1;
  const first = weekStart(new Date(Math.min(...ws.map((w) => new Date(w.startedAt)))));
  return Math.max(1, Math.round((weekStart(new Date()) - first) / (7 * 86400000)));
}

function weekNavHtml(offset) {
  const { start, end } = weekSummary(offset);
  const last = new Date(end); last.setDate(last.getDate() - 1);
  const d = (x) => fmtDay(x, { day: '2-digit', month: '2-digit' });
  const label = offset === 0 ? 'Diese Woche' : offset === 1 ? 'Vorwoche' : `KW ${isoWeek(start)}`;
  const max = oldestWeekOffset();
  return `<div class="week-nav" data-off="${offset}">
    <button data-bm="${offset + 1}" ${offset >= max ? 'disabled' : ''} aria-label="Woche zurück">‹</button>
    <div class="grow"><strong>${label}</strong><div class="muted small">${d(start)}–${d(last)}</div></div>
    <button data-bm="${offset - 1}" ${offset <= 0 ? 'disabled' : ''} aria-label="Woche vor">›</button>
  </div>`;
}

function bodyMapHtml(offset = 0) {
  const load = muscleLoad(offset);
  const gains = muscleGains(Number(gainRange));
  return `<div class="section-title">Muskelkarte</div>
    <div class="card">
      ${weekNavHtml(offset)}
      <div class="body-wrap" id="body-wrap">${bodySvg(BODY_FRONT, BODY_FRONT_CENTER, load, 'Vorne')}${bodySvg(BODY_BACK, {}, load, 'Hinten')}</div>
      <div class="body-legend"><span style="background:#2a2f3a"></span>0 <span style="background:rgba(79,140,255,.35)"></span>wenig <span style="background:rgba(79,140,255,.65)"></span>mittel <span style="background:rgba(79,140,255,1)"></span>12+ Sätze</div>
      <div class="muted small" id="bm-info">Tippe auf einen Muskel für Sätze und Kraftzunahme. Hilfsmuskeln zählen halb.</div>
      <div class="gain-head">Kraftzunahme je Muskel</div>
      <div class="seg seg-sm">${GAIN_RANGES.map(([v, l]) => `<button data-gr="${v}" class="${gainRange === v ? 'on' : ''}">${l}</button>`).join('')}</div>
      ${gainTableHtml(gains)}
      <div class="muted small" style="margin-top:6px">Vergleich: bestes e1RM der ersten mit der letzten Einheit je Übung im Zeitraum, gemittelt über die Übungen des Muskels.</div>
    </div>`;
}

function bindBodyMap(selected = null) {
  const wrap = $('#body-wrap');
  if (!wrap) return;
  const card = wrap.closest('.card');
  const offset = Number(card.querySelector('.week-nav').dataset.off);
  const rerender = (off) => {
    const tmp = document.createElement('div'); tmp.innerHTML = bodyMapHtml(off);
    card.replaceWith(tmp.querySelector('.card'));
    bindBodyMap(selected);
  };
  const show = (m) => {
    selected = m;
    $('#bm-info').innerHTML = muscleInfoHtml(m, offset);
    card.querySelectorAll('[data-m]').forEach((p) => p.classList.toggle('sel', p.dataset.m === m));
  };
  card.querySelectorAll('[data-bm]').forEach((b) => (b.onclick = () => rerender(Number(b.dataset.bm))));
  card.querySelectorAll('[data-gr]').forEach((b) => (b.onclick = () => { gainRange = b.dataset.gr; rerender(offset); }));
  card.querySelectorAll('[data-gm]').forEach((r) => (r.onclick = () => { show(r.dataset.gm); wrap.scrollIntoView({ behavior: 'smooth', block: 'center' }); }));
  wrap.onclick = (e) => {
    const m = e.target.dataset && e.target.dataset.m;
    if (m) show(m);
  };
  if (selected) show(selected);
}
