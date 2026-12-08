// Schritt 3: Auswertung nach dem Training, Wochenanalyse, Übungsverlauf und Export für Claude.

const e1rm = (kg, reps) => (kg && reps ? kg * (1 + reps / 30) : 0); // Epley-Formel
const fmtKg = (n) => Math.round(n).toLocaleString('de-DE');
const fmtDay = (iso, opts = { weekday: 'short', day: '2-digit', month: '2-digit' }) => new Date(iso).toLocaleDateString('de-DE', opts);

function entryStats(en) {
  let volume = 0, maxW = 0, best = 0, bestSet = null, reps = 0;
  for (const s of en.sets) {
    const w = s.weight || 0, r = s.reps || 0;
    volume += w * r; reps += r;
    if (w > maxW) maxW = w;
    const e = e1rm(w, r);
    if (e > best) { best = e; bestSet = s; }
  }
  return { volume, maxW, best, bestSet, reps };
}

function workoutStats(w) {
  let volume = 0, sets = 0, reps = 0;
  for (const en of w.entries) { const st = entryStats(en); volume += st.volume; sets += en.sets.length; reps += st.reps; }
  const min = Math.max(0, Math.round((new Date(w.finishedAt) - new Date(w.startedAt)) / 60000));
  return { volume, sets, reps, min };
}

// Bisherige Bestwerte einer Übung vor einem Zeitpunkt
function priorBests(exerciseId, beforeIso) {
  let maxW = 0, best = 0, volume = 0, seen = false, last = null;
  for (const w of DB.get().workouts) {
    if (w.startedAt >= beforeIso) continue;
    for (const en of w.entries) {
      if (en.exerciseId !== exerciseId || !en.sets.length) continue;
      const st = entryStats(en);
      seen = true;
      maxW = Math.max(maxW, st.maxW); best = Math.max(best, st.best); volume = Math.max(volume, st.volume);
      if (!last || w.startedAt > last.at) last = { at: w.startedAt, st };
    }
  }
  return seen ? { maxW, best, volume, last } : null;
}

// Auswertung eines Trainings: Bestwerte und Vergleich zum letzten Mal je Übung
function analyzeWorkout(w) {
  const rows = [];
  let prCount = 0, improved = 0;
  for (const en of w.entries) {
    if (en.cardio || !en.sets.length) continue;
    const st = entryStats(en);
    const prior = priorBests(en.exerciseId, w.startedAt);
    const prs = [];
    if (prior) {
      if (st.maxW > prior.maxW) prs.push('Gewicht');
      if (st.best >= prior.best + 0.5) prs.push('e1RM');
      if (st.volume > prior.volume) prs.push('Volumen');
    }
    let delta = null;
    if (prior && prior.last) {
      delta = st.best - prior.last.st.best;
      if (delta >= 0.5) improved++;
    }
    if (prs.length) prCount++;
    rows.push({ en, st, prior, prs, delta });
  }
  // Vergleich mit dem letzten Training desselben Tages
  const prev = [...DB.get().workouts].reverse().find((x) => x.id !== w.id && x.dayId && x.dayId === w.dayId && x.startedAt < w.startedAt);
  return { rows, prCount, improved, prev: prev ? { w: prev, st: workoutStats(prev) } : null };
}

function deltaHtml(cur, prev, unit = '') {
  if (prev == null) return '';
  const d = cur - prev;
  if (Math.abs(d) < 0.5) return '<span class="delta">±0</span>';
  return `<span class="delta ${d > 0 ? 'up' : 'down'}">${d > 0 ? '▲' : '▼'} ${fmtKg(Math.abs(d))}${unit}</span>`;
}

// ---------- Verlauf ----------
function weekStart(d) {
  const x = new Date(d); x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}

function weekSummary(offset = 0) {
  const start = weekStart(new Date()); start.setDate(start.getDate() - 7 * offset);
  const end = new Date(start); end.setDate(end.getDate() + 7);
  const ws = DB.get().workouts.filter((w) => new Date(w.startedAt) >= start && new Date(w.startedAt) < end);
  let volume = 0, sets = 0, min = 0, prs = 0, cardioMin = 0;
  for (const w of ws) {
    const st = workoutStats(w); volume += st.volume; sets += st.sets; min += st.min;
    prs += analyzeWorkout(w).prCount;
    for (const en of w.entries) if (en.cardio) cardioMin += en.cardio.minutes || 0;
  }
  return { start, end, count: ws.length, volume, sets, min, prs, cardioMin };
}

function viewHistory(id) {
  if (id) return viewWorkoutSummary(id);
  const s = DB.get();
  setHeader('Verlauf', { action: s.workouts.length ? '<button class="btn-small btn-primary" id="export-claude">Für Claude</button>' : '' });
  if (!s.workouts.length) {
    view.innerHTML = `<div class="empty"><p>Noch keine Trainings gespeichert.</p></div>${bodyCardHtml()}`;
    bindBodyCard();
    return;
  }
  const tw = weekSummary(0), lw = weekSummary(1);
  const exIds = [...new Set(s.workouts.flatMap((w) => w.entries.filter((e) => !e.cardio && e.sets.length).map((e) => e.exerciseId)))];
  view.innerHTML = `
    <div class="section-title">Diese Woche (ab ${fmtDay(tw.start, { day: '2-digit', month: '2-digit' })})</div>
    <div class="card"><div class="stats">
      <div><strong>${tw.count}</strong><span>Trainings</span></div>
      <div><strong>${tw.sets}</strong><span>Sätze</span></div>
      <div><strong>${fmtKg(tw.volume)}</strong><span>kg bewegt</span></div>
      <div><strong>${tw.prs}</strong><span>Bestwerte</span></div>
    </div>
    <div class="muted small" style="margin-top:8px">Trainingszeit ${tw.min} min${tw.cardioMin ? ` · davon Cardio ${fmtNum(tw.cardioMin)} min` : ''}</div>
    <div class="muted small">Vorwoche: ${lw.count} Trainings · ${lw.sets} Sätze · ${fmtKg(lw.volume)} kg ${deltaHtml(tw.volume, lw.count ? lw.volume : null, ' kg')}</div></div>

    ${bodyCardHtml()}

    <div class="section-title">Trainings</div>
    ${[...s.workouts].reverse().map((w) => {
      const st = workoutStats(w), a = analyzeWorkout(w);
      return `<a class="list-item" href="#/history/${w.id}"><div class="grow"><strong>${esc(w.dayName)}</strong>
        ${a.prCount ? `<span class="badge pr">🏆 ${a.prCount}</span>` : ''}
        <div class="muted small">${fmtDay(w.startedAt, { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })} · ${st.min} min · ${st.sets} Sätze · ${fmtKg(st.volume)} kg</div></div>
        <span class="chev">›</span></a>`;
    }).join('')}

    <div class="section-title">Fortschritt je Übung</div>
    ${exIds.map((eid) => { const ex = DB.exercise(eid); return `<a class="list-item" href="#/exercise/${eid}"><div class="grow">${esc(ex ? ex.name : 'Übung')}</div><span class="chev">›</span></a>`; }).join('')}`;
  $('#export-claude').onclick = exportForClaude;
  bindBodyCard();
}

function viewWorkoutSummary(id) {
  const s = DB.get();
  const w = s.workouts.find((x) => x.id === id);
  if (!w) return (location.hash = '#/history');
  const st = workoutStats(w), a = analyzeWorkout(w);
  const prevSt = a.prev ? a.prev.st : null;
  setHeader(w.dayName, { back: '#/history' });
  view.innerHTML = `
    <div class="card"><div class="stats">
      <div><strong>${st.min}</strong><span>Minuten</span></div>
      <div><strong>${st.sets}</strong><span>Sätze</span></div>
      <div><strong>${fmtKg(st.volume)}</strong><span>kg bewegt</span></div>
    </div>
    ${prevSt ? `<div class="muted small" style="margin-top:8px">Letztes ${esc(w.dayName)} (${fmtDay(a.prev.w.startedAt)}): ${prevSt.min} min · ${prevSt.sets} Sätze · ${fmtKg(prevSt.volume)} kg ${deltaHtml(st.volume, prevSt.volume, ' kg')}</div>` : ''}
    <div class="muted small" style="margin-top:6px">${new Date(w.startedAt).toLocaleString('de-DE', { dateStyle: 'full', timeStyle: 'short' })}${w.recovery ? ' · WHOOP ' + RECOVERY[w.recovery].label + (w.recoveryPct != null ? ' ' + w.recoveryPct + ' %' : '') : ''}</div>
    ${w.notes ? `<p class="small">${esc(w.notes)}</p>` : ''}</div>

    ${daysSinceBackup() >= 7 ? `<div class="card backup-card"><div>💾 <strong>Backup fällig</strong></div>
      <div class="small">${daysSinceBackup() === Infinity ? 'Du hast noch nie ein Backup gespeichert.' : `Letztes Backup vor ${Math.floor(daysSinceBackup())} Tagen.`} Deine Daten liegen nur auf diesem iPhone.</div>
      <button class="btn-block btn-primary" id="backup-now">Backup jetzt in Dateien sichern</button></div>` : ''}

    <div class="card highlight">
      ${a.prCount ? `<div>🏆 <strong>${a.prCount} Übung${a.prCount === 1 ? '' : 'en'} mit neuem Bestwert</strong></div>` : ''}
      <div>📈 ${a.improved} Übung${a.improved === 1 ? '' : 'en'} besser als beim letzten Mal</div>
    </div>

    ${w.entries.map((en) => {
      if (en.cardio) return `<div class="card"><h3>${esc(en.name)}</h3><div class="small">${esc(en.cardio.device || 'Cardio')} · ${fmtNum(en.cardio.minutes) || '–'} min · Ø Puls ${fmtNum(en.cardio.hr) || '–'}</div></div>`;
      const r = a.rows.find((x) => x.en === en);
      return `<div class="card"><div class="row"><h3 style="flex:1">${esc(en.name)}</h3>
          ${r && r.prs.length ? `<span class="badge pr" style="flex:0;white-space:nowrap">🏆 ${r.prs.join(', ')}</span>` : ''}</div>
        ${en.sets.map((x, i) => `<div class="small">${x.drop ? 'Dropsatz' : 'Satz ' + (i + 1)}: ${fmtNum(x.weight)} kg × ${x.reps ?? '–'}${x.rir != null ? ' · RIR ' + x.rir : ''}</div>`).join('')}
        ${r ? `<div class="muted small" style="margin-top:4px">e1RM ${fmtNum(Math.round(r.st.best * 10) / 10)} kg${r.prior && r.prior.last ? ' ' + deltaHtml(r.st.best, r.prior.last.st.best, ' kg') + ' zum letzten Mal' : ' · erstes Mal'}</div>` : ''}
        <a class="small" href="#/exercise/${en.exerciseId}">Verlauf ansehen ›</a>
      </div>`;
    }).join('')}
    <button class="btn-block" id="edit-w">Training bearbeiten</button>
    <button class="btn-block" id="share-w">Als Text für Claude kopieren</button>
    <button class="btn-block btn-danger" id="del-w">Training löschen</button>`;
  $('#del-w').onclick = async () => {
    if (!(await confirmSheet('Dieses Training löschen?'))) return;
    s.workouts.splice(s.workouts.indexOf(w), 1); DB.save(); location.hash = '#/history';
  };
  $('#share-w').onclick = () => copyText(workoutMarkdown(w), $('#share-w'));
  $('#edit-w').onclick = () => viewEditWorkout(w.id);
  const bn = $('#backup-now');
  if (bn) bn.onclick = async () => { if (await doBackup()) viewWorkoutSummary(id); };
}

// ---------- Übungsverlauf mit kleinem Diagramm ----------
function viewExercise(id) {
  const ex = DB.exercise(id);
  setHeader(ex ? ex.name : 'Übung', { back: '#/history' });
  const pts = [];
  for (const w of DB.get().workouts) for (const en of w.entries) {
    if (en.exerciseId !== id || !en.sets.length) continue;
    const st = entryStats(en);
    pts.push({ at: w.startedAt, w, en, st });
  }
  if (!pts.length) { view.innerHTML = '<div class="empty">Noch keine Daten.</div>'; return; }
  const best = Math.max(...pts.map((p) => p.st.best));
  const maxW = Math.max(...pts.map((p) => p.st.maxW));
  view.innerHTML = `
    <div class="card"><div class="stats">
      <div><strong>${fmtNum(maxW)}</strong><span>max. kg</span></div>
      <div><strong>${fmtNum(Math.round(best * 10) / 10)}</strong><span>bestes e1RM</span></div>
      <div><strong>${pts.length}</strong><span>Einheiten</span></div>
    </div>${chartSvg(pts.map((p) => ({ x: p.at, y: p.st.best })))}
    <div class="muted small">Geschätztes 1-Wiederholungs-Maximum (e1RM) je Einheit</div></div>
    ${[...pts].reverse().map((p) => `<div class="card"><div class="muted small">${fmtDay(p.at, { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })} · ${esc(p.w.dayName)}</div>
      <div class="small">${p.en.sets.map((x) => `${fmtNum(x.weight)}×${x.reps}${x.rir != null ? ' @' + x.rir : ''}`).join(' · ')}</div></div>`).join('')}`;
}

function chartSvg(points) {
  if (points.length < 2) return '';
  const W = 320, H = 120, P = 14;
  const ys = points.map((p) => p.y);
  const lo = Math.min(...ys), hi = Math.max(...ys), span = hi - lo || 1;
  const xy = points.map((p, i) => [P + (i * (W - 2 * P)) / (points.length - 1), H - P - ((p.y - lo) * (H - 2 * P)) / span]);
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Verlauf e1RM">
    <polyline fill="none" stroke="var(--accent)" stroke-width="2.5" points="${xy.map((p) => p.join(',')).join(' ')}"/>
    ${xy.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3.5" fill="var(--accent)"/>`).join('')}
    <text x="${P}" y="12" text-anchor="start" fill="var(--muted)" font-size="11">${fmtNum(Math.round(hi))} kg</text>
    <text x="${P}" y="${H - 1}" text-anchor="start" fill="var(--muted)" font-size="11">${fmtNum(Math.round(lo))} kg</text></svg>`;
}

// ---------- Export für Claude ----------
const fmtSet = (x) => `${x.drop ? 'D ' : ''}${fmtNum(x.weight)} × ${x.reps ?? '–'}${x.rir != null ? ' @' + x.rir : ''}`;

function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t - y) / 86400000 + 1) / 7);
}

// Ein Training im Stil des Trainingslogs
function workoutMarkdown(w) {
  const st = workoutStats(w), a = analyzeWorkout(w);
  const meta = [`${st.min} min`];
  if (w.recovery) meta.unshift(`WHOOP ${RECOVERY[w.recovery].label}${w.recoveryPct != null ? ' ' + w.recoveryPct + ' %' : ''}`);
  const lines = [`### ${fmtDay(w.startedAt, { weekday: 'short', day: '2-digit', month: '2-digit' })} – ${w.dayName} (${meta.join(', ')})`];
  let lastSs = null;
  for (const en of w.entries) {
    if (en.cardio) {
      lines.push(`- ${en.name}: ${en.cardio.device || 'Gerät –'}, ${fmtNum(en.cardio.minutes) || '–'} min, Ø Puls ${fmtNum(en.cardio.hr) || '–'}`);
      continue;
    }
    const r = a.rows.find((x) => x.en === en);
    const plan = en.target && en.target.sets ? ` [Plan ${en.target.sets} × ${en.target.reps}]` : '';
    const ss = en.ss ? (en.ss === lastSs ? ' (Supersatz ↑)' : ' (Supersatz ↓)') : '';
    lastSs = en.ss || null;
    lines.push(`- ${en.name}${ss}: ${en.sets.map(fmtSet).join(' | ')}${plan}${r && r.prs.length ? ' 🏆 ' + r.prs.join(', ') : ''}`);
  }
  if (w.notes) lines.push(`- Notiz: ${w.notes}`);
  return lines.join('\n');
}

function exportMarkdown(workouts) {
  const s = DB.get();
  const out = ['# Trainingslog', `Exportiert am ${new Date().toLocaleString('de-DE')} aus der Trainings-App.`,
    'Format je Satz: kg × Wdh @RIR · D = Dropsatz · Volumen = kg × Wdh · Bestwert (🏆) = neuer Höchstwert für Gewicht, e1RM (Epley) oder Volumen der Übung.', ''];
  for (const p of s.plans) {
    out.push(`## Plan: ${p.name}`);
    if (p.notes) out.push(p.notes);
    for (const d of p.days) {
      out.push(`- **${d.name}:** ` + d.items.map((i) => { const ex = DB.exercise(i.exerciseId); return `${ex ? ex.name : '?'} ${i.sets}×${i.reps}${i.weight !== '' && i.weight != null ? ' @' + fmtNum(i.weight) + ' kg' : ''}${i.superset ? ' (SS mit nächster)' : ''}`; }).join('; '));
    }
    out.push('');
  }
  // nach Kalenderwoche gruppieren
  const weeks = new Map();
  for (const w of workouts) {
    const ws = weekStart(new Date(w.startedAt)).toISOString();
    if (!weeks.has(ws)) weeks.set(ws, []);
    weeks.get(ws).push(w);
  }
  for (const [ws, list] of [...weeks.entries()].sort()) {
    const start = new Date(ws), end = new Date(start); end.setDate(end.getDate() + 6);
    let vol = 0, sets = 0, cardio = 0;
    for (const w of list) { const st = workoutStats(w); vol += st.volume; sets += st.sets; for (const en of w.entries) if (en.cardio) cardio += en.cardio.minutes || 0; }
    out.push(`## KW ${isoWeek(start)} · ${fmtDay(start, { day: '2-digit', month: '2-digit' })}–${fmtDay(end, { day: '2-digit', month: '2-digit', year: 'numeric' })}`);
    out.push(`${list.length} Trainings · ${sets} Sätze · Volumen ${fmtKg(vol)} kg${cardio ? ` · Cardio ${fmtNum(cardio)} min` : ''}`, '');
    for (const w of list) out.push(workoutMarkdown(w), '');
  }
  const body = (s.body || []).filter((b) => !workouts.length || b.date >= workouts[0].startedAt.slice(0, 10));
  if (body.length) {
    out.push('## Körpergewicht & WHOOP');
    for (const b of body) out.push(`- ${fmtDay(b.date, { weekday: 'short', day: '2-digit', month: '2-digit' })}: ${b.weight != null ? fmtNum(b.weight) + ' kg' : '–'}${b.whoop != null ? ' · WHOOP ' + b.whoop + ' %' : ''}`);
  }
  return out.join('\n');
}

async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
    if (btn) { const t = btn.textContent; btn.textContent = '✓ Kopiert'; setTimeout(() => (btn.textContent = t), 1500); }
  } catch {
    await sheet(`<h2>Text</h2><textarea rows="12" readonly>${esc(text)}</textarea><button class="btn-block" value="cancel">Schließen</button>`);
  }
}

async function shareFile(text, name, type) {
  const file = new File([text], name, { type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function exportForClaude() {
  const r = await sheet(`
    <h2>Für Claude exportieren</h2>
    <p class="muted small">Erstellt eine Markdown-Datei mit deinem Plan und deinen Trainings. Lade sie in deinem Claude-Projekt „Trainingsplan“ unter Projektwissen hoch oder füge den Text in einen Chat ein.</p>
    <label>Zeitraum</label>
    <select name="range">
      <option value="7">Letzte 7 Tage</option>
      <option value="28" selected>Letzte 4 Wochen</option>
      <option value="all">Alles</option>
    </select>
    <button class="btn-block btn-primary" name="action" value="file">Als Datei teilen/speichern</button>
    <button class="btn-block" name="action" value="copy">Text kopieren</button>
    <button class="btn-block" value="cancel">Abbrechen</button>`);
  if (!r) return;
  const since = r.range === 'all' ? 0 : Date.now() - Number(r.range) * 86400000;
  const ws = DB.get().workouts.filter((w) => new Date(w.startedAt).getTime() >= since);
  const md = exportMarkdown(ws);
  if (r.action === 'copy') return copyText(md);
  await shareFile(md, `trainingslog-${new Date().toISOString().slice(0, 10)}.md`, 'text/markdown');
}

// ---------- Körpergewicht & WHOOP-Recovery ----------
function bodyCardHtml() {
  const b = DB.get().body || [];
  const w = b.filter((x) => x.weight != null), r = b.filter((x) => x.whoop != null);
  const lastW = w[w.length - 1], firstW = w.find((x) => x.date >= new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10));
  return `<div class="section-title">Körpergewicht & WHOOP</div>
    <div class="card">
      <div class="stats">
        <div><strong>${lastW ? fmtNum(lastW.weight) : '–'}</strong><span>kg aktuell</span></div>
        <div><strong>${lastW && firstW && firstW !== lastW ? (lastW.weight - firstW.weight > 0 ? '+' : '') + fmtNum(Math.round((lastW.weight - firstW.weight) * 10) / 10) : '–'}</strong><span>kg / 30 Tage</span></div>
        <div><strong>${r.length ? r[r.length - 1].whoop + ' %' : '–'}</strong><span>letzte Recovery</span></div>
      </div>
      ${w.length > 1 ? chartSvg(w.slice(-30).map((x) => ({ x: x.date, y: x.weight }))) + '<div class="muted small">Körpergewicht (letzte 30 Einträge)</div>' : ''}
      ${r.length > 1 ? recoveryBars(r.slice(-21)) : ''}
      <div class="row" style="margin-top:10px"><button id="body-add" class="btn-primary">+ Eintrag</button><button id="body-list">Alle Einträge</button></div>
    </div>`;
}

function recoveryBars(list) {
  const W = 320, H = 70, n = list.length, bw = W / n;
  const col = (v) => (v >= 67 ? '#3ccf7a' : v >= 34 ? '#f2cf4a' : '#ff5c5c');
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="WHOOP-Recovery">
    ${list.map((x, i) => `<rect x="${i * bw + 2}" y="${H - (x.whoop / 100) * (H - 4)}" width="${Math.max(2, bw - 4)}" height="${(x.whoop / 100) * (H - 4)}" rx="2" fill="${col(x.whoop)}"/>`).join('')}
  </svg><div class="muted small">WHOOP-Recovery (letzte ${list.length} Tage mit Eintrag)</div>`;
}

function bindBodyCard() {
  const add = $('#body-add'), list = $('#body-list');
  if (add) add.onclick = async () => {
    const today = new Date().toISOString().slice(0, 10);
    const cur = (DB.get().body || []).find((x) => x.date === today) || {};
    const r = await sheet(`<h2>Körperdaten</h2>
      <label>Datum</label><input name="date" type="date" value="${today}">
      <div class="row">
        <div><label>Körpergewicht (kg)</label><input name="weight" inputmode="decimal" value="${fmtNum(cur.weight)}" placeholder="z. B. 84,5"></div>
        <div><label>WHOOP-Recovery (%)</label><input name="whoop" inputmode="numeric" value="${cur.whoop ?? ''}" placeholder="z. B. 72"></div>
      </div>
      <button class="btn-block btn-primary" value="ok">Speichern</button><button class="btn-block" value="cancel">Abbrechen</button>`);
    if (!r) return;
    const wv = parseNum(r.weight), rv = parseNum(r.whoop);
    if (wv == null && rv == null) return;
    logBody({ weight: wv, whoop: rv == null ? null : Math.max(0, Math.min(100, Math.round(rv))) }, r.date || today);
    route();
  };
  if (list) list.onclick = async () => {
    const b = [...(DB.get().body || [])].reverse();
    const r = await sheet(`<h2>Alle Einträge</h2>
      ${b.length ? b.map((x) => `<div class="ex-row"><div class="grow">${fmtDay(x.date, { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })}
        <div class="muted small">${x.weight != null ? fmtNum(x.weight) + ' kg' : '–'}${x.whoop != null ? ' · WHOOP ' + x.whoop + ' %' : ''}</div></div>
        <div class="tools"><button name="del" value="${x.date}">Löschen</button></div></div>`).join('') : '<p class="muted">Noch keine Einträge.</p>'}
      <button class="btn-block" value="cancel">Schließen</button>`);
    if (r && r.del) {
      const s = DB.get();
      s.body = s.body.filter((x) => x.date !== r.del);
      DB.save(); route();
    }
  };
}

// ---------- Training nachträglich bearbeiten ----------
function viewEditWorkout(id) {
  const s = DB.get();
  const orig = s.workouts.find((x) => x.id === id);
  if (!orig) return (location.hash = '#/history');
  const w = structuredClone(orig);
  const toLocal = (iso) => { const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  const render = () => {
    setHeader('Bearbeiten', { action: '<button class="btn-small btn-primary" id="edit-save">Sichern</button>' });
    const min = Math.round((new Date(w.finishedAt) - new Date(w.startedAt)) / 60000);
    view.innerHTML = `
      <div class="card">
        <label>Beginn</label><input type="datetime-local" data-w="start" value="${toLocal(w.startedAt)}">
        <div class="row">
          <div><label>Dauer (min)</label><input data-w="min" inputmode="numeric" value="${min}"></div>
          <div><label>WHOOP (%)</label><input data-w="pct" inputmode="numeric" value="${w.recoveryPct ?? ''}"></div>
        </div>
        <label>Notiz</label><textarea data-w="notes" rows="2">${esc(w.notes || '')}</textarea>
      </div>
      ${w.entries.map((en, ei) => `<div class="card"><div class="row"><h3 style="flex:1">${esc(en.name)}</h3>
        <button class="btn-small btn-danger" style="flex:0" data-act="del-ex" data-e="${ei}">Entfernen</button></div>
        ${en.cardio ? `<div class="row">
            <div><label>Gerät</label><input data-e="${ei}" data-c="device" value="${esc(en.cardio.device || '')}"></div>
            <div><label>Dauer</label><input data-e="${ei}" data-c="minutes" inputmode="decimal" value="${fmtNum(en.cardio.minutes)}"></div>
            <div><label>Ø Puls</label><input data-e="${ei}" data-c="hr" inputmode="numeric" value="${fmtNum(en.cardio.hr)}"></div></div>`
          : `<div class="set-grid set-head edit-grid"><span>#</span><span>kg</span><span>Wdh</span><span>RIR</span><span></span></div>
          ${en.sets.map((x, si) => `<div class="set-grid edit-grid">
            <button class="set-no ${x.drop ? 'drop' : ''}" data-act="drop" data-e="${ei}" data-s="${si}">${x.drop ? 'D' : si + 1}</button>
            <input data-e="${ei}" data-s="${si}" data-f="weight" inputmode="decimal" value="${fmtNum(x.weight)}">
            <input data-e="${ei}" data-s="${si}" data-f="reps" inputmode="numeric" value="${fmtNum(x.reps)}">
            <input data-e="${ei}" data-s="${si}" data-f="rir" inputmode="numeric" value="${fmtNum(x.rir)}">
            <button class="check" data-act="del-set" data-e="${ei}" data-s="${si}" aria-label="Satz löschen">×</button></div>`).join('')}
          <button class="btn-block btn-small" data-act="add-set" data-e="${ei}">+ Satz</button>`}
      </div>`).join('')}
      <button class="btn-block" data-act="add-ex">+ Übung hinzufügen</button>
      <button class="btn-block btn-primary" id="edit-save2">Änderungen sichern</button>
      <button class="btn-block" data-act="cancel">Verwerfen</button>`;
    $('#edit-save').onclick = $('#edit-save2').onclick = save;
  };
  const save = () => {
    w.entries = w.entries.filter((en) => en.cardio || en.sets.length);
    for (const en of w.entries) en.sets = en.sets.filter((x) => x.weight != null || x.reps != null).map((x) => ({ ...x, done: true }));
    w.entries = w.entries.filter((en) => en.cardio || en.sets.length);
    if (w.recoveryPct != null) w.recovery = w.recoveryPct >= 67 ? 'green' : w.recoveryPct >= 34 ? 'yellow' : 'red';
    s.workouts[s.workouts.indexOf(orig)] = w;
    s.workouts.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    DB.save();
    location.hash = `#/history/${w.id}`;
    route();
  };
  view.oninput = (e) => {
    const t = e.target;
    if (t.dataset.w === 'start' && t.value) {
      const dur = new Date(w.finishedAt) - new Date(w.startedAt);
      w.startedAt = new Date(t.value).toISOString();
      w.finishedAt = new Date(new Date(w.startedAt).getTime() + dur).toISOString();
    } else if (t.dataset.w === 'min') {
      const m = parseNum(t.value);
      if (m != null) w.finishedAt = new Date(new Date(w.startedAt).getTime() + m * 60000).toISOString();
    } else if (t.dataset.w === 'pct') {
      const v = parseNum(t.value); w.recoveryPct = v; if (v == null) w.recovery = null;
    } else if (t.dataset.w === 'notes') w.notes = t.value;
    else if (t.dataset.c) w.entries[t.dataset.e].cardio[t.dataset.c] = t.dataset.c === 'device' ? t.value : parseNum(t.value);
    else if (t.dataset.f) w.entries[t.dataset.e].sets[t.dataset.s][t.dataset.f] = parseNum(t.value);
  };
  view.onclick = async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const en = w.entries[b.dataset.e];
    const act = b.dataset.act;
    if (act === 'cancel') { location.hash = `#/history/${id}`; return route(); }
    if (act === 'del-ex') w.entries.splice(Number(b.dataset.e), 1);
    if (act === 'del-set') en.sets.splice(Number(b.dataset.s), 1);
    if (act === 'drop') en.sets[b.dataset.s].drop = !en.sets[b.dataset.s].drop;
    if (act === 'add-set') { const l = en.sets[en.sets.length - 1]; en.sets.push({ weight: l ? l.weight : null, reps: null, rir: null, done: true }); }
    if (act === 'add-ex') {
      const xid = await pickExercise();
      if (!xid) return;
      const ex = DB.exercise(xid);
      const cardio = isCardio(ex, {});
      w.entries.push({ id: DB.uid(), exerciseId: xid, name: ex.name, target: {}, suggestion: null,
        cardio: cardio ? { device: '', minutes: null, hr: null, done: true } : null,
        sets: cardio ? [] : [{ weight: null, reps: null, rir: null, done: true }] });
    }
    render();
  };
  render();
}
