// Einfache Single-Page-App ohne Framework, Routing über den URL-Hash.
const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const view = $('#view');

// ---------- UI-Helfer ----------
function setHeader(title, { back = null, action = '' } = {}) {
  $('#title').textContent = title;
  const b = $('#back');
  b.hidden = !back;
  b.onclick = back ? () => (location.hash = back) : null;
  $('#top-action').innerHTML = action;
}

// Öffnet ein Bottom-Sheet. Gibt ein Promise mit den Formularwerten zurück (oder null bei Abbruch).
const WD_NAMES = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const WD_ORDER = [1, 2, 3, 4, 5, 6, 0];

// Einmalig: feste Wochentage für Markus' Mesozyklus-Plan (Mo Upper … So Cardio)
(function migrateWeekdays() {
  const s = DB.get();
  s.settings = s.settings || {};
  if (s.settings.weekdaysMigrated) return;
  const map = { upper: [1], lower: [2], cardio: [3, 0], push: [4], pull: [5], legs: [6], leg: [6] };
  for (const p of s.plans) {
    if (p.days.some((d) => d.weekdays && d.weekdays.length)) continue;
    const names = p.days.map((d) => d.name.toLowerCase());
    if (!['upper', 'lower', 'push', 'pull'].every((k) => names.some((n) => n.includes(k)))) continue;
    for (const d of p.days) {
      const n = d.name.toLowerCase();
      const k = Object.keys(map).find((key) => n.includes(key));
      if (k) d.weekdays = map[k];
    }
  }
  s.settings.weekdaysMigrated = true;
  DB.save();
})();

function sheet(html, { onOpen } = {}) {
  const dlg = $('#sheet');
  const form = $('#sheet-form');
  form.innerHTML = html;
  return new Promise((resolve) => {
    // Ergebnis direkt auflösen, statt auf das "close"-Event zu warten
    // (das feuert nicht in allen Browsern zuverlässig).
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      dlg.onclose = dlg.oncancel = dlg.onclick = form.onsubmit = null;
      if (dlg.open) dlg.close();
      resolve(value);
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      const btn = e.submitter;
      if (btn && btn.value === 'cancel') return finish(null);
      const result = Object.fromEntries(new FormData(form));
      if (btn && btn.name) result[btn.name] = btn.value;
      finish(result);
    };
    dlg.oncancel = () => finish(null);
    // Ein verspätetes close-Event des vorherigen Sheets darf das neue nicht schließen.
    dlg.onclose = () => { if (!dlg.open) finish(null); };
    dlg.onclick = (e) => { if (e.target === dlg) finish(null); };
    dlg.showModal();
    if (onOpen) onOpen(form, finish);
  });
}

function confirmSheet(text, okLabel = 'Löschen') {
  return sheet(`
    <h2>${esc(text)}</h2>
    <button class="btn-block btn-danger" value="ok" name="ok">${esc(okLabel)}</button>
    <button class="btn-block" value="cancel">Abbrechen</button>`).then((r) => !!(r && r.ok));
}

function fmtRest(sec) {
  sec = Number(sec) || 0;
  if (!sec) return '';
  const m = Math.floor(sec / 60), s = sec % 60;
  return m ? `${m}:${String(s).padStart(2, '0')} min` : `${s} s`;
}

function itemSummary(it) {
  const parts = [`${it.sets} × ${it.reps}`];
  if (it.weight) parts.push(`${it.weight} kg`);
  if (it.rest) parts.push(`Pause ${fmtRest(it.rest)}`);
  return parts.join(' · ');
}

// ---------- Übungsauswahl ----------
function pickExercise() {
  const { exercises } = DB.get();
  const render = (filter) => {
    const f = filter.trim().toLowerCase();
    const groups = {};
    for (const ex of exercises) {
      if (f && !ex.name.toLowerCase().includes(f)) continue;
      (groups[ex.group] ||= []).push(ex);
    }
    let html = '';
    for (const [g, list] of Object.entries(groups)) {
      html += `<div class="picker-group">${esc(g)}</div>`;
      html += list.sort((a, b) => a.name.localeCompare(b.name, 'de'))
        .map((ex) => `<button type="button" data-id="${ex.id}">${esc(ex.name)}</button>`).join('');
    }
    if (f && !exercises.some((e) => e.name.toLowerCase() === f)) {
      html += `<button type="button" class="btn-primary" data-new="1">+ „${esc(filter.trim())}“ als neue Übung</button>`;
    }
    return html || '<p class="muted">Keine Übung gefunden.</p>';
  };
  return sheet(`
    <h2>Übung wählen</h2>
    <input id="ex-search" placeholder="Suchen oder neue Übung eingeben" autocomplete="off">
    <div class="picker-list" id="ex-list">${render('')}</div>
    <button class="btn-block" value="cancel">Abbrechen</button>`, {
    onOpen(form, done) {
      const input = $('#ex-search', form), list = $('#ex-list', form);
      input.oninput = () => (list.innerHTML = render(input.value));
      list.onclick = (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.new) {
          const ex = { id: DB.uid(), name: input.value.trim(), group: 'Eigene', custom: true };
          DB.get().exercises.push(ex);
          DB.save();
          done({ id: ex.id });
        } else done({ id: b.dataset.id });
      };
    },
  }).then((r) => r && r.id);
}

function editItemSheet(it, isNew = false) {
  const ex = DB.exercise(it.exerciseId);
  return sheet(`
    <h2>${esc(ex ? ex.name : 'Übung')}</h2>
    <div class="row">
      <div><label>Sätze</label><input name="sets" type="number" inputmode="numeric" min="1" value="${esc(it.sets)}" required></div>
      <div><label>Wiederholungen</label><input name="reps" inputmode="numeric" value="${esc(it.reps)}" placeholder="z. B. 8-12" required></div>
    </div>
    <div class="row">
      <div><label>Startgewicht (kg)</label><input name="weight" type="number" inputmode="decimal" step="0.5" min="0" value="${esc(it.weight)}"></div>
      <div><label>Pause (Sek.)</label><input name="rest" type="number" inputmode="numeric" step="15" min="0" value="${esc(it.rest)}"></div>
    </div>
    <label>Notiz im Plan</label><input name="note" value="${esc(it.note)}" placeholder="z. B. Ziel 9 Wdh">
    <label>Feste Notiz zur Übung (gilt in allen Plänen)</label><input name="exNote" value="${esc(ex && ex.note)}" placeholder="z. B. Sitzhöhe 4">
    <label class="check-row"><input type="checkbox" name="superset" value="1" ${it.superset ? 'checked' : ''}> Supersatz mit der nächsten Übung</label>
    ${equipFieldsHtml(ex)}
    <button class="btn-block btn-primary" value="save" name="action">Speichern</button>
    ${isNew ? '' : '<button class="btn-block btn-danger" value="delete" name="action" formnovalidate>Aus dem Tag entfernen</button>'}
    <button class="btn-block" value="cancel" formnovalidate>Abbrechen</button>`);
}

// ---------- Ansichten ----------
function viewPlans() {
  setHeader('Trainingspläne', { action: '<button class="btn-small btn-primary" id="new-plan">+ Neu</button>' });
  const { plans } = DB.get();
  view.innerHTML = plans.length
    ? plans.map((p) => {
        const exCount = p.days.reduce((n, d) => n + d.items.length, 0);
        return `<a class="list-item" href="#/plan/${p.id}">
          <div class="grow"><strong>${esc(p.name)}</strong>
          <div class="muted">${p.days.length} Trainingstag${p.days.length === 1 ? '' : 'e'} · ${exCount} Übungen</div></div>
          <span class="chev">›</span></a>`;
      }).join('')
    : `<div class="empty"><p>Noch keine Trainingspläne.</p><p>Lege deinen ersten Plan an, z. B. „Push/Pull/Beine“ oder „Ganzkörper 3×“.</p></div>`;
  $('#new-plan').onclick = async () => {
    const r = await sheet(`
      <h2>Neuer Plan</h2>
      <label>Name</label><input name="name" required placeholder="z. B. Oberkörper/Unterkörper">
      <label>Trainingstage (einer pro Zeile)</label>
      <textarea name="days" rows="3" placeholder="Tag A&#10;Tag B"></textarea>
      <button class="btn-block btn-primary" value="ok">Anlegen</button>
      <button class="btn-block" value="cancel" formnovalidate>Abbrechen</button>`);
    if (!r || !r.name.trim()) return;
    const dayNames = r.days.split('\n').map((s) => s.trim()).filter(Boolean);
    const plan = {
      id: DB.uid(), name: r.name.trim(), createdAt: new Date().toISOString(),
      days: (dayNames.length ? dayNames : ['Tag A']).map((name) => ({ id: DB.uid(), name, items: [] })),
    };
    DB.get().plans.push(plan);
    DB.save();
    location.hash = `#/plan/${plan.id}`;
  };
}

function viewPlan(id) {
  const plan = DB.plan(id);
  if (!plan) return (location.hash = '#/plans');
  setHeader(plan.name, { back: '#/plans', action: '<button class="btn-small" id="plan-menu">•••</button>' });

  const notesHtml = plan.notes ? `<div class="card"><div class="muted small" style="white-space:pre-line">${esc(plan.notes)}</div></div>` : '';
  view.innerHTML = notesHtml + plan.days.map((d, di) => `
    <div class="card" data-day="${d.id}">
      <div class="row"><h3 style="flex:1">${esc(d.name)}${d.weekdays && d.weekdays.length ? ` <span class="muted small">${WD_ORDER.filter((w) => d.weekdays.includes(w)).map((w) => WD_NAMES[w]).join(', ')}</span>` : ''}</h3>
        <button class="btn-small" data-act="day-menu" style="flex:0">•••</button></div>
      ${d.items.length ? '' : '<p class="muted small">Noch keine Übungen.</p>'}
      ${d.items.map((it, ii) => {
        const ex = DB.exercise(it.exerciseId);
        return `<div class="ex-row" data-item="${it.id}">
          <div class="grow" data-act="edit"><strong>${esc(ex ? ex.name : '(gelöschte Übung)')}</strong>
            <div class="muted small">${esc(itemSummary(it))}${it.note ? ' · ' + esc(it.note) : ''}</div>
            ${equipText(ex) ? `<div class="muted small">${esc(equipText(ex))}</div>` : ''}
            ${ex && ex.note ? `<div class="muted small">📌 ${esc(ex.note)}</div>` : ''}
            ${it.superset && ii < d.items.length - 1 ? '<div class="ss-hint">⛓ Supersatz mit der nächsten Übung</div>' : ''}</div>
          <div class="tools">
            <button data-act="up" ${ii === 0 ? 'disabled' : ''} aria-label="Nach oben">↑</button>
            <button data-act="down" ${ii === d.items.length - 1 ? 'disabled' : ''} aria-label="Nach unten">↓</button>
          </div></div>`;
      }).join('')}
      <button class="btn-block btn-small" data-act="add">+ Übung hinzufügen</button>
    </div>`).join('') + `<button class="btn-block" id="add-day">+ Trainingstag hinzufügen</button>`;

  view.onclick = async (e) => {
    const actEl = e.target.closest('[data-act]');
    if (!actEl) return;
    const dayEl = actEl.closest('[data-day]');
    const day = plan.days.find((d) => d.id === dayEl.dataset.day);
    const itemEl = actEl.closest('[data-item]');
    const idx = itemEl ? day.items.findIndex((i) => i.id === itemEl.dataset.item) : -1;
    const act = actEl.dataset.act;

    if (act === 'add') {
      const exId = await pickExercise();
      if (!exId) return;
      const it = { id: DB.uid(), exerciseId: exId, sets: 3, reps: '8-12', weight: '', rest: defaultRest(DB.exercise(exId)), note: '' };
      const r = await editItemSheet(it, true);
      if (!r || r.action !== 'save') return;
      Object.assign(it, normalizeItem(r));
      await applyEquip(it, r);
      day.items.push(it);
    } else if (act === 'edit') {
      const it = day.items[idx];
      const r = await editItemSheet(it);
      if (!r) return;
      if (r.action === 'delete') day.items.splice(idx, 1);
      else { Object.assign(it, normalizeItem(r)); await applyEquip(it, r); }
    } else if (act === 'up' || act === 'down') {
      const j = act === 'up' ? idx - 1 : idx + 1;
      [day.items[idx], day.items[j]] = [day.items[j], day.items[idx]];
    } else if (act === 'day-menu') {
      const di = plan.days.indexOf(day);
      const r = await sheet(`
        <h2>${esc(day.name)}</h2>
        <label>Name</label><input name="name" value="${esc(day.name)}">
        <label>Feste Wochentage (optional)</label>
        <div class="wd-pick">${WD_ORDER.map((w) => `<label><input type="checkbox" name="wd${w}" ${(day.weekdays || []).includes(w) ? 'checked' : ''}><span>${WD_NAMES[w]}</span></label>`).join('')}</div>
        <button class="btn-block btn-primary" name="action" value="rename">Speichern</button>
        ${di > 0 ? '<button class="btn-block" name="action" value="up">Tag nach oben</button>' : ''}
        <button class="btn-block" name="action" value="copy">Tag duplizieren</button>
        <button class="btn-block btn-danger" name="action" value="delete">Tag löschen</button>
        <button class="btn-block" value="cancel">Abbrechen</button>`);
      if (!r) return;
      if (r.action === 'rename') {
        if (r.name.trim()) day.name = r.name.trim();
        day.weekdays = WD_ORDER.filter((w) => r['wd' + w]);
        // Ein Wochentag gehört nur zu einem Tag des Plans
        for (const o of plan.days) if (o !== day && o.weekdays) o.weekdays = o.weekdays.filter((w) => !day.weekdays.includes(w));
      }
      if (r.action === 'up') [plan.days[di - 1], plan.days[di]] = [plan.days[di], plan.days[di - 1]];
      if (r.action === 'copy') {
        plan.days.splice(di + 1, 0, { id: DB.uid(), name: day.name + ' (Kopie)', items: day.items.map((i) => ({ ...i, id: DB.uid() })) });
      }
      if (r.action === 'delete') {
        if (!(await confirmSheet(`„${day.name}“ löschen?`))) return;
        plan.days.splice(di, 1);
      }
    }
    DB.save();
    viewPlan(id);
  };

  $('#add-day').onclick = async () => {
    const r = await sheet(`
      <h2>Neuer Trainingstag</h2>
      <label>Name</label><input name="name" required placeholder="z. B. Tag C – Beine">
      <button class="btn-block btn-primary" value="ok">Hinzufügen</button>
      <button class="btn-block" value="cancel" formnovalidate>Abbrechen</button>`);
    if (!r || !r.name.trim()) return;
    plan.days.push({ id: DB.uid(), name: r.name.trim(), items: [] });
    DB.save();
    viewPlan(id);
  };

  $('#plan-menu').onclick = async () => {
    const r = await sheet(`
      <h2>Plan bearbeiten</h2>
      <label>Name</label><input name="name" value="${esc(plan.name)}">
      <label>Hinweise zum Plan</label><textarea name="notes" rows="4">${esc(plan.notes)}</textarea>
      <button class="btn-block btn-primary" name="action" value="rename">Speichern</button>
      <button class="btn-block" name="action" value="copy">Plan duplizieren</button>
      <button class="btn-block btn-danger" name="action" value="delete">Plan löschen</button>
      <button class="btn-block" value="cancel">Abbrechen</button>`);
    if (!r) return;
    const s = DB.get();
    if (r.action === 'rename') {
      if (r.name.trim()) plan.name = r.name.trim();
      plan.notes = String(r.notes || '').trim();
    }
    if (r.action === 'copy') {
      const copy = structuredClone(plan);
      copy.id = DB.uid(); copy.name += ' (Kopie)';
      copy.days.forEach((d) => { d.id = DB.uid(); d.items.forEach((i) => (i.id = DB.uid())); });
      s.plans.push(copy); DB.save();
      return (location.hash = `#/plan/${copy.id}`);
    }
    if (r.action === 'delete') {
      if (!(await confirmSheet(`Plan „${plan.name}“ löschen?`))) return;
      s.plans.splice(s.plans.indexOf(plan), 1); DB.save();
      return (location.hash = '#/plans');
    }
    DB.save();
    viewPlan(id);
  };
}

async function applyEquip(it, r) {
  const ex = DB.exercise(it.exerciseId);
  if (ex && 'exNote' in r) ex.note = String(r.exNote || '').trim();
  const err = saveEquip(DB.exercise(it.exerciseId), r);
  if (err) await sheet(`<h2>Gewichte nicht gespeichert</h2><p>${esc(err)}</p><button class="btn-block" value="cancel">OK</button>`);
}

function normalizeItem(r) {
  return {
    sets: Math.max(1, parseInt(r.sets, 10) || 1),
    reps: String(r.reps || '').trim() || '10',
    weight: r.weight === '' ? '' : Number(String(r.weight).replace(',', '.')),
    rest: parseInt(r.rest, 10) || 0,
    note: String(r.note || '').trim(),
    superset: r.superset === '1',
  };
}

// Backup als JSON-Datei über das Teilen-Menü (iOS: „In Dateien sichern“)
async function doBackup() {
  const s = DB.get();
  const name = `training-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([DB.exportJSON()], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); }
    catch (e) { return false; }
  } else {
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  s.settings.lastBackup = new Date().toISOString();
  DB.save();
  return true;
}

// Tage seit dem letzten Backup (Infinity = noch nie)
function daysSinceBackup() {
  const lb = DB.get().settings.lastBackup;
  return lb ? (Date.now() - new Date(lb)) / 86400000 : Infinity;
}

const fmtStamp = (iso) => new Date(iso).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });

// ---------- Automatische Sicherung (GitHub) ----------
function cloudCardHtml() {
  const c = Backup.cfg();
  if (!c) return `<div class="card cloud-card">
      <p class="small"><strong>Optional: automatisch über GitHub</strong></p>
      <p class="muted small">Sichert nach jedem Training ohne Tippen in ein privates GitHub-Repo. Braucht ein Repo und einen Token.</p>
      <button class="btn-block" id="cloud-setup">Einrichten</button>
    </div>`;
  return `<div class="card cloud-card">
      <p class="small"><strong>Automatisch über GitHub</strong> · ${esc(c.repo)}</p>
      ${c.lastError ? `<p class="small cloud-err">⚠︎ ${esc(c.lastError)}</p>` : ''}
      <p class="small">Zuletzt gesichert: <strong>${c.lastSync ? fmtStamp(c.lastSync) : 'noch nie'}</strong></p>
      <div class="row"><button id="cloud-now">Jetzt sichern</button><button id="cloud-restore">Wiederherstellen</button></div>
      <button class="btn-block" id="cloud-setup">Zugang ändern</button>
      <button class="btn-block btn-danger" id="cloud-off">Ausschalten</button>
    </div>`;
}

async function cloudSetupSheet() {
  const c = Backup.cfg() || {};
  const r = await sheet(`<h2>Automatische Sicherung</h2>
    <ol class="small setup-steps">
      <li>Auf GitHub ein <strong>privates</strong> Repo anlegen, z. B. „fitnessapp-backup“: <a href="https://github.com/new" target="_blank" rel="noopener">github.com/new</a></li>
      <li>Einen Token erstellen: <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">Fine-grained token</a> · Repository access: <em>Only select repositories</em> → das Backup-Repo · Permissions → Contents: <em>Read and write</em> · Ablauf z. B. 1 Jahr.</li>
      <li>Beides hier eintragen.</li>
    </ol>
    <label>Repo</label><input name="repo" value="${esc(c.repo || '')}" placeholder="besitzer/fitnessapp-backup" autocapitalize="off" autocorrect="off" spellcheck="false" required>
    <label>Token</label><input name="token" type="password" placeholder="github_pat_…" autocomplete="off" required>
    <p class="muted small">Der Token bleibt nur auf diesem iPhone und steht nie in Backup-Dateien.</p>
    <button class="btn-block btn-primary" value="ok">Verbinden</button>
    <button class="btn-block" value="cancel">Abbrechen</button>`);
  if (!r) return;
  const wait = sheet('<h2>Verbinde mit GitHub …</h2>');
  try {
    const { remote } = await Backup.connect(r.repo, r.token);
    $('#sheet').close();
    await wait;
    let info = null;
    if (remote) { try { const d = JSON.parse(remote); info = { workouts: (d.workouts || []).length, at: d.exportedAt }; } catch { info = { workouts: '?', at: null }; } }
    if (info) {
      const pick = await sheet(`<h2>Auf GitHub liegt schon ein Backup</h2>
        <p class="small">Stand ${info.at ? fmtStamp(info.at) : 'unbekannt'} · ${info.workouts} Trainings.<br>Auf diesem iPhone: ${DB.get().workouts.length} Trainings.</p>
        <button class="btn-block btn-primary" name="a" value="restore">Backup auf dieses iPhone holen</button>
        <button class="btn-block" name="a" value="upload">Mit den Daten dieses iPhones überschreiben</button>
        <button class="btn-block" value="cancel">Später entscheiden</button>`);
      if (pick && pick.a === 'restore') await Backup.restoreCloud(remote);
      else if (pick && pick.a === 'upload') await Backup.upload(true);
    } else await Backup.upload(true);
  } catch (e) {
    $('#sheet').close();
    await wait;
    await sheet(`<h2>Verbindung fehlgeschlagen</h2><p>${esc(e.message)}</p><button class="btn-block" value="cancel">OK</button>`);
  }
  viewSettings();
}

function bindBackupSettings() {
  const on = (id, fn) => { const b = $('#' + id); if (b) b.onclick = fn; };
  on('cloud-setup', cloudSetupSheet);
  on('cloud-now', async () => {
    const b = $('#cloud-now'); b.disabled = true; b.textContent = 'Sichere …';
    await Backup.upload(true);
    viewSettings();
  });
  on('cloud-restore', async () => {
    if (!(await confirmSheet('Backup von GitHub holen? Die Daten auf diesem iPhone werden ersetzt (vorher wird ein Wiederherstellungspunkt gesetzt).', 'Wiederherstellen'))) return;
    try { await Backup.restoreCloud(); }
    catch (e) { await sheet(`<h2>Wiederherstellen fehlgeschlagen</h2><p>${esc(e.message)}</p><button class="btn-block" value="cancel">OK</button>`); }
    viewSettings();
  });
  on('cloud-off', async () => {
    if (!(await confirmSheet('Automatische Sicherung ausschalten? Das Backup auf GitHub bleibt erhalten.', 'Ausschalten'))) return;
    Backup.disconnect();
    viewSettings();
  });
  Backup.list().then((snaps) => {
    const el = $('#snap-list');
    if (!el) return;
    el.classList.remove('muted');
    el.innerHTML = snaps.length
      ? snaps.map((x) => `<button class="snap-row" data-at="${esc(x.at)}"><span>${fmtStamp(x.at)}</span><small class="muted">${esc(x.reason)} · ${x.workouts} Trainings</small></button>`).join('')
      : '<span class="muted">Noch keiner. Der erste entsteht nach dem nächsten Training.</span>';
    el.onclick = async (e) => {
      const b = e.target.closest('[data-at]');
      if (!b) return;
      if (!(await confirmSheet(`Auf den Stand vom ${fmtStamp(b.dataset.at)} zurücksetzen? Der aktuelle Stand wird vorher als Punkt gesichert.`, 'Zurücksetzen'))) return;
      try { await Backup.restoreSnapshot(b.dataset.at); }
      catch (err) { await sheet(`<h2>Fehlgeschlagen</h2><p>${esc(err.message)}</p><button class="btn-block" value="cancel">OK</button>`); }
      viewSettings();
    };
  });
}

function viewSettings() {
  setHeader('Mehr');
  const s = DB.get();
  const custom = s.exercises.filter((e) => e.custom);
  view.innerHTML = `
    <div class="section-title">Datensicherung</div>
    <div class="card">
      <p class="small"><strong>☁︎ iCloud-Backup</strong></p>
      <p class="muted small">Ein Tipp, dann im Teilen-Menü „In Dateien sichern“ → iCloud Drive wählen. Nach jedem Training bietet die App das direkt an.</p>
      <p class="small">Letztes Backup: <strong>${s.settings.lastBackup ? fmtStamp(s.settings.lastBackup) : 'noch nie'}</strong></p>
      <button class="btn-block btn-primary" id="export">☁︎ In iCloud sichern</button>
      <button class="btn-block" id="import">Backup aus Dateien laden</button>
      <input type="file" id="import-file" accept="application/json,.json" hidden>
    </div>
    <div class="card">
      <p class="small"><strong>Wiederherstellungspunkte auf diesem iPhone</strong></p>
      <p class="muted small">Automatisch nach jedem Training, vor Import und Plan-Update und einmal am Tag. Die letzten 15 bleiben.</p>
      <div id="snap-list" class="small muted">…</div>
    </div>
    ${cloudCardHtml()}
    <div class="section-title">Trainingsplan</div>
    <div class="card">
      <p class="muted small">Neue Sätze, Wdh. und Gewichte aus dem Projekt „Trainingsplan“ übernehmen. Der Verlauf bleibt erhalten.</p>
      ${s.settings.lastPlanUpdate ? `<p class="small">Zuletzt aktualisiert: <strong>${new Date(s.settings.lastPlanUpdate).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })}</strong></p>` : ''}
      <button class="btn-block btn-primary" id="plan-update">Plan aktualisieren</button>
      <button class="btn-block" id="plan-copy">Aktuellen Plan als Text kopieren</button>
      ${s.settings.planUndo && DB.plan(s.settings.planUndo.planId) ? '<button class="btn-block btn-danger" id="plan-undo">Letzte Aktualisierung rückgängig</button>' : ''}
    </div>
    <div class="section-title">Training</div>
    <div class="card">
      <label class="check-row"><input type="checkbox" id="sound" ${s.settings.sound !== false ? 'checked' : ''}> Ton am Pausenende (mit 3-2-1-Countdown)</label>
      <p class="muted small">Hinweis: Ist das iPhone stumm geschaltet oder die App im Hintergrund, bleibt es still.</p>
      <button class="btn-block" id="sound-test">Ton testen</button>
    </div>
    <div class="section-title">Eigene Übungen (${custom.length})</div>
    <div class="card">
      ${custom.length ? custom.map((e) => `<div class="ex-row"><div class="grow">${esc(e.name)}</div>
        <div class="tools"><button data-del="${e.id}">Löschen</button></div></div>`).join('') : '<p class="muted small">Neue Übungen legst du direkt bei der Übungsauswahl an.</p>'}
    </div>
    <p class="muted small" style="text-align:center">${s.exercises.length} Übungen · ${s.plans.length} Pläne · ${s.workouts.length} Trainings</p>`;

  $('#sound').onchange = (e) => { s.settings.sound = e.target.checked; DB.save(); };
  $('#sound-test').onclick = () => { Sound.unlock(); const was = s.settings.sound; s.settings.sound = true; Sound.gong(); s.settings.sound = was; };
  $('#plan-update').onclick = async () => { await viewPlanUpdate(); viewSettings(); };
  $('#plan-copy').onclick = async () => {
    let plan = s.plans[0];
    if (s.plans.length > 1) {
      const r = await sheet(`<h2>Welcher Plan?</h2>${s.plans.map((p) => `<button class="btn-block" name="pid" value="${p.id}">${esc(p.name)}</button>`).join('')}<button class="btn-block" value="cancel">Abbrechen</button>`);
      plan = r && DB.plan(r.pid);
    }
    if (plan) copyText(PlanUpdate.toText(plan), $('#plan-copy'));
  };
  if ($('#plan-undo')) $('#plan-undo').onclick = async () => {
    if (!(await confirmSheet('Letzte Plan-Aktualisierung rückgängig machen?', 'Rückgängig'))) return;
    PlanUpdate.undo();
    viewSettings();
  };
  $('#export').onclick = async () => { if (await doBackup()) viewSettings(); };
  bindBackupSettings();
  $('#import').onclick = () => $('#import-file').click();
  $('#import-file').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (!(await confirmSheet('Backup importieren? Deine aktuellen Daten werden ersetzt.', 'Importieren'))) return;
    try { await Backup.snapshot('Vor Import'); DB.importJSON(await f.text()); viewSettings(); }
    catch (err) { await sheet(`<h2>Import fehlgeschlagen</h2><p>${esc(err.message)}</p><button class="btn-block" value="cancel">OK</button>`); }
  };
  view.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => {
    const ex = DB.exercise(b.dataset.del);
    const used = s.plans.some((p) => p.days.some((d) => d.items.some((i) => i.exerciseId === ex.id)));
    if (used) {
      await sheet(`<h2>„${esc(ex.name)}“ wird noch in einem Plan verwendet.</h2><p class="muted">Entferne sie zuerst aus dem Plan.</p><button class="btn-block" value="cancel">OK</button>`);
      return;
    }
    if (!(await confirmSheet(`„${ex.name}“ löschen?`))) return;
    s.exercises.splice(s.exercises.indexOf(ex), 1);
    DB.save();
    viewSettings();
  }));
}

// ---------- Router ----------
function route() {
  const [, page = 'plans', id] = location.hash.split('/');
  view.onclick = null;
  view.oninput = null;
  view.ontouchstart = view.ontouchend = null;
  resetTop();
  document.querySelectorAll('.tabbar a').forEach((a) =>
    a.classList.toggle('active', a.dataset.tab === ({ plan: 'plans', exercise: 'history', muscle: 'history' }[page] || page)));
  ({ plans: viewPlans, plan: () => viewPlan(id), workout: viewWorkout, history: () => viewHistory(id), exercise: () => viewExercise(id), muscle: () => viewMuscle(id), settings: viewSettings }[page] || viewPlans)();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
route();

// ---------- Offline ----------
if ('serviceWorker' in navigator) {
  // Update-Hinweis: Sobald eine neue Version übernommen wurde, Banner zum Neuladen zeigen
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) showUpdateBanner(); });
  navigator.serviceWorker.register('sw.js').then((reg) => {
    // beim Zurückkehren in die App nach Updates suchen
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch(() => {});
}

function showUpdateBanner() {
  if ($('#update-banner')) return;
  const b = document.createElement('button');
  b.id = 'update-banner';
  b.innerHTML = '✨ Neue Version verfügbar – <strong>tippen zum Aktualisieren</strong>';
  b.onclick = () => location.reload();
  document.body.appendChild(b);
}
