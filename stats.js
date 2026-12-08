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
    view.innerHTML = `<div class="empty"><p>Noch keine Trainings gespeichert.</p></div>`;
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

    <div class="card highlight">
      ${a.prCount ? `<div>🏆 <strong>${a.prCount} Übung${a.prCount === 1 ? '' : 'en'} mit neuem Bestwert</strong></div>` : ''}
      <div>📈 ${a.improved} Übung${a.improved === 1 ? '' : 'en'} besser als beim letzten Mal</div>
    </div>

    ${w.entries.map((en) => {
      if (en.cardio) return `<div class="card"><h3>${esc(en.name)}</h3><div class="small">${esc(en.cardio.device || 'Cardio')} · ${fmtNum(en.cardio.minutes) || '–'} min · Ø Puls ${fmtNum(en.cardio.hr) || '–'}</div></div>`;
      const r = a.rows.find((x) => x.en === en);
      return `<div class="card"><div class="row"><h3 style="flex:1">${esc(en.name)}</h3>
          ${r && r.prs.length ? `<span class="badge pr" style="flex:0;white-space:nowrap">🏆 ${r.prs.join(', ')}</span>` : ''}</div>
        ${en.sets.map((x, i) => `<div class="small">Satz ${i + 1}: ${fmtNum(x.weight)} kg × ${x.reps ?? '–'}${x.rir != null ? ' · RIR ' + x.rir : ''}</div>`).join('')}
        ${r ? `<div class="muted small" style="margin-top:4px">e1RM ${fmtNum(Math.round(r.st.best * 10) / 10)} kg${r.prior && r.prior.last ? ' ' + deltaHtml(r.st.best, r.prior.last.st.best, ' kg') + ' zum letzten Mal' : ' · erstes Mal'}</div>` : ''}
        <a class="small" href="#/exercise/${en.exerciseId}">Verlauf ansehen ›</a>
      </div>`;
    }).join('')}
    <button class="btn-block" id="share-w">Als Text für Claude kopieren</button>
    <button class="btn-block btn-danger" id="del-w">Training löschen</button>`;
  $('#del-w').onclick = async () => {
    if (!(await confirmSheet('Dieses Training löschen?'))) return;
    s.workouts.splice(s.workouts.indexOf(w), 1); DB.save(); location.hash = '#/history';
  };
  $('#share-w').onclick = () => copyText(workoutMarkdown(w), $('#share-w'));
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
  const W = 320, H = 110, P = 8;
  const ys = points.map((p) => p.y);
  const lo = Math.min(...ys), hi = Math.max(...ys), span = hi - lo || 1;
  const xy = points.map((p, i) => [P + (i * (W - 2 * P)) / (points.length - 1), H - P - ((p.y - lo) * (H - 2 * P)) / span]);
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Verlauf e1RM">
    <polyline fill="none" stroke="var(--accent)" stroke-width="2.5" points="${xy.map((p) => p.join(',')).join(' ')}"/>
    ${xy.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3.5" fill="var(--accent)"/>`).join('')}
    <text x="${W - P}" y="14" text-anchor="end" fill="var(--muted)" font-size="11">${fmtNum(Math.round(hi))} kg</text>
    <text x="${W - P}" y="${H - 2}" text-anchor="end" fill="var(--muted)" font-size="11">${fmtNum(Math.round(lo))} kg</text></svg>`;
}

// ---------- Export für Claude ----------
function workoutMarkdown(w) {
  const st = workoutStats(w), a = analyzeWorkout(w);
  const lines = [];
  lines.push(`## ${fmtDay(w.startedAt, { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })} – ${w.dayName}`);
  const meta = [`Dauer ${st.min} min`, `${st.sets} Sätze`, `Volumen ${fmtKg(st.volume)} kg`];
  if (w.recovery) meta.push(`WHOOP ${RECOVERY[w.recovery].label}${w.recoveryPct != null ? ' (' + w.recoveryPct + ' %)' : ''}`);
  lines.push(meta.join(' · '));
  if (w.notes) lines.push(`Notiz: ${w.notes}`);
  lines.push('', '| Übung | Sätze (kg × Wdh @RIR) | Plan | Bestwert |', '|---|---|---|---|');
  for (const en of w.entries) {
    const plan = en.target && en.target.sets ? `${en.target.sets} × ${en.target.reps}` : '';
    if (en.cardio) {
      lines.push(`| ${en.name} | ${en.cardio.device || 'Cardio'}, ${fmtNum(en.cardio.minutes) || '–'} min, Ø Puls ${fmtNum(en.cardio.hr) || '–'} | ${plan} | |`);
      continue;
    }
    const r = a.rows.find((x) => x.en === en);
    const sets = en.sets.map((x) => `${fmtNum(x.weight)} × ${x.reps ?? '–'}${x.rir != null ? ' @' + x.rir : ''}`).join(', ');
    lines.push(`| ${en.name} | ${sets} | ${plan} | ${r && r.prs.length ? r.prs.join(', ') : ''} |`);
  }
  return lines.join('\n');
}

function exportMarkdown(workouts) {
  const s = DB.get();
  const out = [`# Trainingslog`, `Exportiert am ${new Date().toLocaleString('de-DE')} aus der Trainings-App.`,
    'Format: Gewicht in kg × Wiederholungen @RIR (Wiederholungen im Tank). e1RM nach Epley. Bestwert = neuer Höchstwert für Gewicht, e1RM oder Volumen dieser Übung.', ''];
  for (const p of s.plans) {
    out.push(`# Plan: ${p.name}`);
    if (p.notes) out.push(p.notes);
    for (const d of p.days) {
      out.push(`- **${d.name}:** ` + d.items.map((i) => { const ex = DB.exercise(i.exerciseId); return `${ex ? ex.name : '?'} ${i.sets}×${i.reps}${i.weight !== '' ? ' @' + fmtNum(i.weight) + ' kg' : ''}`; }).join('; '));
    }
    out.push('');
  }
  out.push('# Trainings', '');
  for (const w of workouts) out.push(workoutMarkdown(w), '');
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
