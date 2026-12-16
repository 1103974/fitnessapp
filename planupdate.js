// „Plan aktualisieren“: neue Vorgaben als Text einfügen.
// Übungen werden per Tag + Name im bestehenden Plan gefunden. Der Trainingsverlauf hängt an der
// Übung (exerciseId) und bleibt immer erhalten, auch wenn eine Übung entfernt oder ersetzt wird.
//
// Format:
//   PLAN-UPDATE
//   ## Upper
//   Schrägbankdrücken KH | 4 | 6-10 | 36 | Ziel 9 Wdh     ändern (Übung | Sätze | Wdh. | kg | Notiz optional)
//   + Dips | 3 | 8-12 | -                                hinzufügen (nach der Zeile darüber)
//   - Brustpresse                                        entfernen
//   Latzug eng, neutral -> Klimmzüge | 3 | 6-10 | -      ersetzen (Position bleibt)

const PlanUpdate = (() => {
  const norm = (s) => String(s || '').toLowerCase().normalize('NFC')
    .replace(/ß/g, 'ss').replace(/[^a-z0-9äöü]+/g, ' ').trim();

  const fmtKg = (w) => (w === '' || w == null ? '–' : String(w).replace('.', ','));
  const clean = (s) => String(s || '').replace(/[*_]/g, '').trim();

  function parseWeight(v) {
    v = String(v || '').trim().replace(/\s*kg$/i, '').replace(',', '.');
    if (!v || v === '-' || v === '–' || /^(kg|kgw|körpergewicht|bw)$/i.test(v)) return '';
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  // Muskelgruppe für eine neue Übung anhand des Namens raten
  const GROUP_RULES = [
    ['Cardio', /cardio|zone 2|laufband|crosstrainer|ergometer|stepper|rudergerät|fahrrad|spinning|\brad\b/],
    ['Rumpf', /crunch|plank|bauch|beinheben|russian twist|ab ?roller|pallof|woodchop/],
    ['Arme', /curl|bizeps|trizeps|french press|skull|kickback/],
    ['Schultern', /schulter|seitheben|frontheben|face ?pull|reverse (fly|butterfly)|military|overhead|arnold|aufrecht/],
    ['Beine', /bein|knie|squat|wade|ausfall|lunge|hip ?thrust|glute|gesäß|addukt|abdukt|rumänisch|step ?up|hackenschmidt/],
    ['Rücken', /rudern|row|lat|klimmz|pull ?(up|down|over)|kreuzheben|hyperext|shrug/],
    ['Brust', /brust|bank|butterfly|fly|dips|liegestütz|push ?up|cable ?cross|crossover|kabelzug über kreuz/],
  ];
  function guessGroup(name, reps) {
    if (/min/i.test(String(reps || ''))) return 'Cardio';
    const n = String(name).toLowerCase();
    const hit = GROUP_RULES.find(([, re]) => re.test(n));
    return hit ? hit[0] : 'Eigene';
  }

  // Spalten „Sätze | Wdh. | kg | Notiz“ lesen
  function readCols(row, cols, required) {
    if (!cols.length || cols.every((c) => !c)) {
      if (required) row.error = 'Format: Übung | Sätze | Wdh. | kg | Notiz';
      return;
    }
    const sets = parseInt(cols[0], 10);
    const weight = parseWeight(cols[2]);
    if (!(sets > 0) || !cols[1]) row.error = 'Format: Übung | Sätze | Wdh. | kg | Notiz';
    else if (weight === null) row.error = `Gewicht „${cols[2]}“ nicht lesbar`;
    row.sets = sets; row.reps = (cols[1] || '').replace(/\s*wdh\.?$/i, '').trim(); row.weight = weight;
    row.hasNums = true;
    if (cols.length > 3 && cols.slice(3).join(' | ').trim()) row.note = cols.slice(3).join(' | ').trim();
  }

  // Text → { days: [{ name, rows: [{ op: update|add|remove|replace, line, name, to?, sets, reps, weight, note?, error? }] }], errors: [] }
  function parse(text) {
    const days = [];
    const errors = [];
    let cur = null;
    for (const raw of String(text).split(/\r?\n/)) {
      let line = raw.trim().replace(/^[*•]\s+/, '');
      if (!line || /^```/.test(line) || /^plan-?update/i.test(line)) continue;
      const h = line.match(/^#{1,3}\s*(.+)$/);
      if (h) { cur = { name: clean(h[1]), rows: [] }; days.push(cur); continue; }

      let op = 'update';
      const sign = line.match(/^([+-])\s*(.*)$/);
      if (sign) {
        if (sign[1] === '+') { op = 'add'; line = sign[2]; }
        else {
          // „- Übung | 3 | 8-12 | 40“ ist ein Aufzählungspunkt (alte Schreibweise), „- Übung“ heißt entfernen
          const rest = sign[2].split('|').map((c) => c.trim());
          if (rest.length >= 3 && parseInt(rest[1], 10) > 0) line = sign[2];
          else { op = 'remove'; line = sign[2]; }
        }
      }
      if (op === 'update' && !line.includes('|') && !/\s(->|→|=>)\s/.test(line)) continue; // Fließtext ignorieren

      const cols = line.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      if (/^übung$/i.test(cols[0]) || /^:?-+:?$/.test(cols[0])) continue; // Tabellenkopf
      if (!cur) { errors.push(`„${raw.trim()}“ steht vor dem ersten Tag (## Tagname).`); continue; }

      const row = { op, line: raw.trim(), name: clean(cols[0]) };
      const arrow = row.name.split(/\s*(?:->|→|=>)\s*/);
      if (op === 'update' && arrow.length === 2) {
        row.op = 'replace'; row.name = clean(arrow[0]); row.to = clean(arrow[1]);
        if (!row.name || !row.to) row.error = 'Format: Alte Übung -> Neue Übung | Sätze | Wdh. | kg';
      }
      if (!row.name) row.error = row.error || 'Übungsname fehlt';
      if (row.op === 'update' || row.op === 'add') readCols(row, cols.slice(1), true);
      else if (row.op === 'replace') readCols(row, cols.slice(1), false);
      cur.rows.push(row);
    }
    return { days, errors };
  }

  const findExercise = (name) => DB.get().exercises.find((e) => norm(e.name) === norm(name));

  function numDiff(item, row) {
    const diff = [];
    if (item.sets !== row.sets) diff.push(['Sätze', item.sets, row.sets]);
    if (String(item.reps) !== row.reps) diff.push(['Wdh.', item.reps, row.reps]);
    if (String(item.weight ?? '') !== String(row.weight)) diff.push(['kg', fmtKg(item.weight), fmtKg(row.weight)]);
    if ('note' in row && (item.note || '') !== row.note) diff.push(['Notiz', item.note || '–', row.note]);
    return diff;
  }

  // Gleicht die geparsten Zeilen mit einem Plan ab und liefert die Änderungen.
  // change: { type, day, item?, row, diff, name, newName?, newExercise? }
  function match(plan, parsed) {
    const exName = (it) => (DB.exercise(it.exerciseId) || {}).name || '';
    const result = { changes: [], same: 0, problems: [...parsed.errors] };
    for (const pd of parsed.days) {
      const day = plan.days.find((d) => norm(d.name) === norm(pd.name));
      if (!day) { result.problems.push(`Tag „${pd.name}“ gibt es im Plan nicht.`); continue; }
      const used = new Set();
      const find = (name) => day.items.find((it) => !used.has(it) && norm(exName(it)) === norm(name));
      for (const row of pd.rows) {
        if (row.error) { result.problems.push(`${pd.name}: ${row.line} (${row.error})`); continue; }
        if (row.op === 'add') {
          const existing = find(row.name);
          if (existing) { // steht schon im Plan → wie eine normale Änderung behandeln
            used.add(existing);
            const diff = numDiff(existing, row);
            if (diff.length) result.changes.push({ type: 'update', day, item: existing, row, diff, name: exName(existing) });
            else result.same++;
            continue;
          }
          const ex = findExercise(row.name);
          result.changes.push({ type: 'add', day, row, diff: [], name: ex ? ex.name : row.name, newExercise: !ex });
          continue;
        }
        const item = find(row.name);
        if (!item) { result.problems.push(`${pd.name}: „${row.name}“ ist an diesem Tag nicht im Plan.`); continue; }
        used.add(item);
        if (row.op === 'remove') {
          result.changes.push({ type: 'remove', day, item, row, diff: [], name: exName(item) });
        } else if (row.op === 'replace') {
          const ex = findExercise(row.to);
          const diff = row.hasNums ? numDiff(item, row) : [];
          result.changes.push({ type: 'replace', day, item, row, diff, name: exName(item), newName: ex ? ex.name : row.to, newExercise: !ex });
        } else {
          const diff = numDiff(item, row);
          if (diff.length) result.changes.push({ type: 'update', day, item, row, diff, name: exName(item) });
          else result.same++;
        }
      }
    }
    return result;
  }

  // Bester Plan = der mit den meisten gefundenen Übungen (neue Übungen zählen nur halb)
  function bestPlan(parsed) {
    let best = null;
    for (const p of DB.get().plans) {
      const m = match(p, parsed);
      const score = m.changes.reduce((n, c) => n + (c.type === 'add' ? 0.5 : 1), 0) + m.same;
      if (!best || score > best.score) best = { plan: p, m, score };
    }
    return best;
  }

  function apply(plan, changes) {
    const s = DB.get();
    const created = [];
    const exerciseFor = (name, group) => {
      let ex = findExercise(name);
      if (!ex) {
        ex = { id: DB.uid(), name, group, custom: true };
        s.exercises.push(ex);
        created.push(ex.id);
      }
      return ex;
    };
    s.settings.planUndo = { planId: plan.id, at: new Date().toISOString(), days: JSON.parse(JSON.stringify(plan.days)) };

    // Tag für Tag in der Reihenfolge des Textes, damit neue Übungen an der richtigen Stelle landen
    const days = [...new Set(changes.map((c) => c.day))];
    for (const day of days) {
      const list = changes.filter((c) => c.day === day);
      let last = null; // zuletzt genannte Übung dieses Tages (Einfügepunkt)
      const pending = []; // neue Übungen vor der ersten bekannten Übung
      const place = (it) => {
        if (last && day.items.includes(last)) day.items.splice(day.items.indexOf(last) + 1, 0, it);
        else pending.push(it);
        last = it;
      };
      for (const c of list) {
        const r = c.row;
        if (c.type === 'update') {
          c.item.sets = r.sets; c.item.reps = r.reps; c.item.weight = r.weight;
          if ('note' in r) c.item.note = r.note;
          last = c.item;
        } else if (c.type === 'remove') {
          day.items.splice(day.items.indexOf(c.item), 1);
        } else if (c.type === 'replace') {
          const old = DB.exercise(c.item.exerciseId);
          const ex = exerciseFor(c.newName, old && old.group && old.group !== 'Eigene' ? old.group : guessGroup(c.newName, r.reps || c.item.reps));
          const it = {
            id: DB.uid(), exerciseId: ex.id,
            sets: r.hasNums ? r.sets : c.item.sets,
            reps: r.hasNums ? r.reps : c.item.reps,
            weight: r.hasNums ? r.weight : c.item.weight,
            rest: c.item.rest || defaultRest(ex),
            note: 'note' in r ? r.note : (r.hasNums ? '' : c.item.note || ''),
            ...(c.item.superset ? { superset: c.item.superset } : {}),
          };
          day.items.splice(day.items.indexOf(c.item), 1, it);
          last = it;
        } else if (c.type === 'add') {
          const ex = exerciseFor(c.name, guessGroup(c.name, r.reps));
          place({ id: DB.uid(), exerciseId: ex.id, sets: r.sets, reps: r.reps, weight: r.weight, rest: defaultRest(ex), note: r.note || '' });
        }
        // Erste bekannte Übung gefunden → wartende neue Übungen davor einsetzen
        if (pending.length && c.type !== 'add' && last && day.items.includes(last)) {
          day.items.splice(day.items.indexOf(last), 0, ...pending.splice(0));
        }
      }
      day.items.push(...pending); // keine bekannte Übung danach → ans Ende
    }
    s.settings.planUndo.createdExercises = created;
    s.settings.lastPlanUpdate = new Date().toISOString();
    DB.save();
  }

  function undo() {
    const s = DB.get();
    const u = s.settings.planUndo;
    const plan = u && DB.plan(u.planId);
    if (!plan) return false;
    plan.days = u.days;
    // Beim Update neu angelegte Übungen wieder entfernen, sofern sie nirgends benutzt werden
    for (const id of u.createdExercises || []) {
      const inPlans = s.plans.some((p) => p.days.some((d) => d.items.some((i) => i.exerciseId === id)));
      const inLog = s.workouts.some((w) => (w.entries || []).some((e) => e.exerciseId === id));
      if (!inPlans && !inLog) s.exercises = s.exercises.filter((e) => e.id !== id);
    }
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

const fmtKgUI = (w) => (w === '' || w == null ? 'ohne kg' : `${String(w).replace('.', ',')} kg`);

async function viewPlanUpdate() {
  const plans = DB.get().plans;
  if (!plans.length) {
    await sheet('<h2>Noch kein Plan vorhanden</h2><p class="muted">Lege zuerst einen Plan an oder importiere ein Backup.</p><button class="btn-block" value="cancel">OK</button>');
    return;
  }
  const r = await sheet(`
    <h2>Plan aktualisieren</h2>
    <p class="muted small">Füge den PLAN-UPDATE-Block aus deinem Projekt „Trainingsplan“ ein. Zeilen mit <strong>+</strong> fügen Übungen hinzu, <strong>-</strong> entfernt sie, <strong>Alt -&gt; Neu</strong> ersetzt sie. Dein Verlauf bleibt immer erhalten.</p>
    <button type="button" class="btn-block" id="pu-paste">Aus Zwischenablage einfügen</button>
    <textarea name="text" id="pu-text" rows="10" placeholder="PLAN-UPDATE&#10;## Upper&#10;Schrägbankdrücken KH | 4 | 6-10 | 36&#10;+ Dips | 3 | 8-12 | -&#10;- Brustpresse&#10;Latzug eng, neutral -> Klimmzüge | 3 | 6-10 | -"></textarea>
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
  const diffHtml = (c) => c.diff.map(([k, a, b]) => `<div class="small">${k}: <span class="muted">${esc(a)}</span> → <strong>${esc(b)}</strong></div>`).join('');
  const numsHtml = (r) => `<div class="small">${r.sets} × ${esc(r.reps)} · ${esc(fmtKgUI(r.weight))}${r.note ? ` · ${esc(r.note)}` : ''}</div>`;
  const newTag = (c) => (c.newExercise ? ' <span class="pu-tag">neue Übung</span>' : '');
  const changeHtml = (c) => {
    if (c.type === 'add') return `<div class="ex-row pu-add"><div class="grow"><strong>+ ${esc(c.name)}</strong>${newTag(c)}${numsHtml(c.row)}</div></div>`;
    if (c.type === 'remove') return `<div class="ex-row pu-remove"><div class="grow"><strong>− ${esc(c.name)}</strong><div class="small muted">wird entfernt · Verlauf bleibt erhalten</div></div></div>`;
    if (c.type === 'replace') return `<div class="ex-row pu-replace"><div class="grow"><span class="muted">${esc(c.name)}</span> → <strong>${esc(c.newName)}</strong>${newTag(c)}
      ${c.row.hasNums ? numsHtml(c.row) : '<div class="small muted">Sätze, Wdh. und kg bleiben</div>'}</div></div>`;
    return `<div class="ex-row"><div class="grow"><strong>${esc(c.name)}</strong>${diffHtml(c)}</div></div>`;
  };
  const count = (t) => m.changes.filter((c) => c.type === t).length;
  const summary = [
    [count('update'), 'geändert'], [count('add'), 'hinzugefügt'], [count('replace'), 'ersetzt'], [count('remove'), 'entfernt'],
  ].filter(([n]) => n).map(([n, w]) => `${n} ${w}`).concat(`${m.same} unverändert`).join(' · ');
  const ok = await sheet(`
    <h2>Vorschau: ${esc(plan.name)}</h2>
    <p class="small">${summary}</p>
    ${[...byDay].map(([day, cs]) => `<div class="section-title">${esc(day.name)}</div>${cs.map(changeHtml).join('')}`).join('')}
    ${m.problems.length ? `<div class="section-title">Nicht übernommen (${m.problems.length})</div>
      <ul class="small muted">${m.problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
    ${m.changes.length ? `<button class="btn-block btn-primary" value="ok" name="ok">Übernehmen</button>` : '<p class="muted small">Keine Änderungen gegenüber dem aktuellen Plan.</p>'}
    <button class="btn-block" value="cancel">Abbrechen</button>`);
  if (!ok || !ok.ok) return;
  if (typeof Backup !== 'undefined') await Backup.snapshot('Vor Plan-Update');
  PlanUpdate.apply(plan, m.changes);
  await sheet(`<h2>✓ Plan aktualisiert</h2><p class="muted">${m.changes.length} Änderung${m.changes.length === 1 ? '' : 'en'} übernommen. Unter Mehr kannst du das rückgängig machen.</p><button class="btn-block" value="cancel">OK</button>`);
}
