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

function bodyMapHtml(offset = 0) {
  const load = muscleLoad(offset);
  return `<div class="section-title">Muskelkarte</div>
    <div class="card">
      <div class="seg"><button data-bm="0" class="${offset === 0 ? 'on' : ''}">Diese Woche</button><button data-bm="1" class="${offset === 1 ? 'on' : ''}">Vorwoche</button></div>
      <div class="body-wrap" id="body-wrap">${bodySvg(BODY_FRONT, BODY_FRONT_CENTER, load, 'Vorne')}${bodySvg(BODY_BACK, {}, load, 'Hinten')}</div>
      <div class="body-legend"><span style="background:#2a2f3a"></span>0 <span style="background:rgba(79,140,255,.35)"></span>wenig <span style="background:rgba(79,140,255,.65)"></span>mittel <span style="background:rgba(79,140,255,1)"></span>12+ Sätze</div>
      <div class="muted small" id="bm-info">Tippe auf einen Muskel. Hilfsmuskeln zählen mit halbem Satz.</div>
    </div>`;
}

function bindBodyMap() {
  const wrap = $('#body-wrap');
  if (!wrap) return;
  const card = wrap.closest('.card');
  let offset = Number(card.querySelector('.seg .on').dataset.bm);
  card.querySelectorAll('[data-bm]').forEach((b) => (b.onclick = () => {
    const html = bodyMapHtml(Number(b.dataset.bm));
    const tmp = document.createElement('div'); tmp.innerHTML = html;
    card.replaceWith(tmp.querySelector('.card'));
    bindBodyMap();
  }));
  wrap.onclick = (e) => {
    const m = e.target.dataset && e.target.dataset.m;
    if (!m) return;
    const load = muscleLoad(offset);
    $('#bm-info').innerHTML = `<strong>${esc(MUSCLES[m])}</strong>: ${fmtNum(Math.round((load[m] || 0) * 10) / 10)} effektive Sätze`;
  };
}
