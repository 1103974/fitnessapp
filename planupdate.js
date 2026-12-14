// „Plan aktualisieren“: neue Vorgaben (Sätze, Wdh., Gewichte) als Text einfügen.
// Übungen werden per Tag + Name im bestehenden Plan gefunden; nur die Zahlen ändern sich,
// der Trainingsverlauf (hängt an der Übung) bleibt unberührt.
//
// Format:
//   PLAN-UPDATE
//   ## Upper
//   Schrägbankdrücken KH | 4 | 6-10 | 36 | Ziel 9 Wdh
//   (Übung | Sätze | Wdh. | kg | Notiz optional)

const PlanUpdate = (() => {
  const norm = (s) => String(s || '').toLowerCase().normalize('NFC')
    .replace(/ß/g, 'ss').replace(/[^a-z0-9äöü]+/g, ' ').trim();

  const fmtKg = (w) => (w === '' || w == null ? '–' : String(w).replace('.', ','));

  function parseWeight(v) {
    v = String(v || '').trim().replace(/\s*kg$/i, '').replace(',', '.');
    if (!v || v === '-' || v === '–' || /^(kg|kgw|körpergewicht|bw)$/i.test(v)) return '';
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  // Text → { days: [{ name, rows: [{ line, name, sets, reps, weight, note? , error? }] }], errors: [] }
  function parse(text) {
    const days = [];
    const errors = [];
    let cur = null;
    for (const raw of String(text).split(/\r?\n/)) {
      const line = raw.replace(/^\s*[-*•]\s+/, '').trim();
      if (!line || /^```/.test(line) || /^plan-?update/i.test(line)) continue;
      const h = line.match(/^#{1,3}\s*(.+)$/);
      if (h) { cur = { name: h[1].replace(/[*_]/g, '').trim(), rows: [] }; days.push(cur); continue; }
      if (!line.includes('|')) continue; // Fließtext ignorieren
      const cols = line.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      if (/^übung$/i.test(cols[0]) || /^:?-+:?$/.test(cols[0])) continue; // Tabellenkopf
      if (!cur) { errors.push(`„${line}“ steht vor dem ersten Tag (## Tagname).`); continue; }
      const row = { line, name: cols[0].replace(/[*_]/g, '') };
      const sets = parseInt(cols[1], 10);
      const weight = parseWeight(cols[3]);
      if (!row.name || !(sets > 0) || !cols[2]) row.error = 'Format: Übung | Sätze | Wdh. | kg | Notiz';
      else if (weight === null) row.error = `Gewicht „${cols[3]}“ nicht lesbar`;
      row.sets = sets; row.reps = (cols[2] || '').replace(/\s*wdh\.?$/i, '').trim(); row.weight = weight;
      if (cols.length > 4 && cols.slice(4).join(' | ').trim()) row.note = cols.slice(4).join(' | ').trim();
      cur.rows.push(row);
    }
    return { days, errors };
  }

  // Gleicht die geparsten Zeilen mit einem Plan ab und liefert die Änderungen.
  function match(plan, parsed) {
    const exName = (it) => (DB.exercise(it.exerciseId) || {}).name || '';
    const result = { changes: [], same: 0, problems: [...parsed.errors] };
    for (const pd of parsed.days) {
      const day = plan.days.find((d) => norm(d.name) === norm(pd.name));
      if (!day) { result.problems.push(`Tag „${pd.name}“ gibt es im Plan nicht.`); continue; }
      const used = new Set();
      for (const row of pd.rows) {
        if (row.error) { result.problems.push(`${pd.name}: ${row.line} (${row.error})`); continue; }
        const item = day.items.find((it) => !used.has(it) && norm(exName(it)) === norm(row.name));
        if (!item) { result.problems.push(`${pd.name}: „${row.name}“ ist an diesem Tag nicht im Plan.`); continue; }
        used.add(item);
        const diff = [];
        if (item.sets !== row.sets) diff.push(['Sätze', item.sets, row.sets]);
        if (String(item.reps) !== row.reps) diff.push(['Wdh.', item.reps, row.reps]);
        if (String(item.weight ?? '') !== String(row.weight)) diff.push(['kg', fmtKg(item.weight), fmtKg(row.weight)]);
        if ('note' in row && (item.note || '') !== row.note) diff.push(['Notiz', item.note || '–', row.note]);
        if (diff.length) result.changes.push({ day, item, row, diff, name: exName(item) });
        else result.same++;
      }
    }
    return result;
  }

  // Bester Plan = der mit den meisten gefundenen Übungen
  function bestPlan(parsed) {
    let best = null;
    for (const p of DB.get().plans) {
      const m = match(p, parsed);
      const score = m.changes.length + m.same;
      if (!best || score > best.score) best = { plan: p, m, score };
    }
    return best;
  }

  function apply(plan, changes) {
    const s = DB.get();
    s.settings.planUndo = { planId: plan.id, at: new Date().toISOString(), days: JSON.parse(JSON.stringify(plan.days)) };
    for (const c of changes) {
      c.item.sets = c.row.sets;
      c.item.reps = c.row.reps;
      c.item.weight = c.row.weight;
      if ('note' in c.row) c.item.note = c.row.note;
    }
    s.settings.lastPlanUpdate = new Date().toISOString();
    DB.save();
  }

  function undo() {
    const s = DB.get();
    const u = s.settings.planUndo;
    const plan = u && DB.plan(u.planId);
    if (!plan) return false;
    plan.days = u.days;
    delete s.settings.planUndo;
    DB.save();
    return true;
  }

  // Aktuellen Plan im selben Format ausgeben (für das Projekt „Trainingsplan“)
  function toText(plan) {
    const out = ['PLAN-UPDATE'];
    for (const d of plan.days) {
      out.push(`## ${d.name}`);
      for (const it of d.items) {
        const ex = DB.exercise(it.exerciseId);
        const cols = [ex ? ex.name : '?', it.sets, it.reps, fmtKg(it.weight).replace('–', '-')];
        if (it.note) cols.push(it.note);
        out.push(cols.join(' | '));
      }
    }
    return out.join('\n');
  }

  return { parse, match, bestPlan, apply, undo, toText };
})();

async function viewPlanUpdate() {
  const plans = DB.get().plans;
  if (!plans.length) {
    await sheet('<h2>Noch kein Plan vorhanden</h2><p class="muted">Lege zuerst einen Plan an oder importiere ein Backup.</p><button class="btn-block" value="cancel">OK</button>');
    return;
  }
  const r = await sheet(`
    <h2>Plan aktualisieren</h2>
    <p class="muted small">Füge den PLAN-UPDATE-Block aus deinem Projekt „Trainingsplan“ ein. Geändert werden nur Sätze, Wdh., kg und Notizen; dein Verlauf bleibt erhalten.</p>
    <button type="button" class="btn-block" id="pu-paste">Aus Zwischenablage einfügen</button>
    <textarea name="text" id="pu-text" rows="10" placeholder="PLAN-UPDATE&#10;## Upper&#10;Schrägbankdrücken KH | 4 | 6-10 | 36"></textarea>
    <button class="btn-block btn-primary" value="ok" name="ok">Vorschau</button>
    <button class="btn-block" value="cancel">Abbrechen</button>`, {
    onOpen: (form) => {
      form.querySelector('#pu-paste').onclick = async () => {
        try { form.querySelector('#pu-text').value = await navigator.clipboard.readText(); }
        catch { form.querySelector('#pu-text').focus(); }
      };
    },
  });
  if (!r || !r.text || !r.text.trim()) return;

  const parsed = PlanUpdate.parse(r.text);
  const best = PlanUpdate.bestPlan(parsed);
  if (!best || !best.score) {
    await sheet(`<h2>Nichts gefunden</h2><p class="muted">Keine Übung aus dem Text passt zu einem deiner Pläne. Prüfe Tagesnamen (## Upper) und Übungsnamen.</p>
      ${best && best.m.problems.length ? `<ul class="small">${best.m.problems.slice(0, 8).map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
      <button class="btn-block" value="cancel">OK</button>`);
    return;
  }
  const { plan, m } = best;
  const byDay = new Map();
  for (const c of m.changes) { if (!byDay.has(c.day)) byDay.set(c.day, []); byDay.get(c.day).push(c); }
  const ok = await sheet(`
    <h2>Vorschau: ${esc(plan.name)}</h2>
    <p class="small">${m.changes.length} Übung${m.changes.length === 1 ? '' : 'en'} geändert · ${m.same} unverändert</p>
    ${[...byDay].map(([day, cs]) => `<div class="section-title">${esc(day.name)}</div>
      ${cs.map((c) => `<div class="ex-row"><div class="grow"><strong>${esc(c.name)}</strong>
        ${c.diff.map(([k, a, b]) => `<div class="small">${k}: <span class="muted">${esc(a)}</span> → <strong>${esc(b)}</strong></div>`).join('')}</div></div>`).join('')}`).join('')}
    ${m.problems.length ? `<div class="section-title">Nicht übernommen (${m.problems.length})</div>
      <ul class="small muted">${m.problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
    ${m.changes.length ? `<button class="btn-block btn-primary" value="ok" name="ok">Übernehmen</button>` : '<p class="muted small">Keine Änderungen gegenüber dem aktuellen Plan.</p>'}
    <button class="btn-block" value="cancel">Abbrechen</button>`);
  if (!ok || !ok.ok) return;
  PlanUpdate.apply(plan, m.changes);
  await sheet(`<h2>✓ Plan aktualisiert</h2><p class="muted">${m.changes.length} Übung${m.changes.length === 1 ? '' : 'en'} angepasst. Unter Mehr kannst du das rückgängig machen.</p><button class="btn-block" value="cancel">OK</button>`);
}
