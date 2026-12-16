// Datensicherung
// 1) Wiederherstellungspunkte auf dem Gerät (IndexedDB, getrennt vom localStorage):
//    automatisch nach jedem Training, vor Import/Plan-Update und einmal am Tag beim Start.
// 2) Automatische Sicherung in ein privates GitHub-Repo (Datei backup.json, jede Sicherung = ein Commit,
//    dadurch bleiben alle älteren Stände abrufbar). Zugang liegt in einem eigenen localStorage-Schlüssel
//    und landet nie in Backup-Dateien.
const Backup = (() => {
  const CFG_KEY = 'fitnessapp.cloud';
  const FILE = 'backup.json';
  const KEEP = 15;

  const cfg = () => { try { return JSON.parse(localStorage.getItem(CFG_KEY)) || null; } catch { return null; } };
  const setCfg = (c) => (c ? localStorage.setItem(CFG_KEY, JSON.stringify(c)) : localStorage.removeItem(CFG_KEY));
  const patchCfg = (p) => { const c = cfg(); if (c) setCfg({ ...c, ...p }); };

  // Fingerabdruck der Daten ohne den Backup-Zeitstempel (sonst wäre jede Sicherung eine Änderung)
  function hash() {
    const s = DB.get();
    const str = JSON.stringify({ ...s, settings: { ...s.settings, lastBackup: null } });
    let h = 0;
    for (let i = 0; i < str.length; i++) h = (Math.imul(31, h) + str.charCodeAt(i)) | 0;
    return `${str.length}:${h}`;
  }
  const count = () => DB.get().workouts.length;

  // ---------- Wiederherstellungspunkte ----------
  let dbp = null;
  function idb() {
    if (!('indexedDB' in window)) return Promise.reject(new Error('IndexedDB fehlt'));
    return (dbp ||= new Promise((res, rej) => {
      const r = indexedDB.open('fitnessapp-backup', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('snaps', { keyPath: 'at' });
      r.onsuccess = () => res(r.result);
      r.onerror = () => { dbp = null; rej(r.error); };
    }));
  }
  const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  async function store(mode) { return (await idb()).transaction('snaps', mode).objectStore('snaps'); }

  async function list() {
    try {
      const all = await req((await store('readonly')).getAll());
      return all.sort((a, b) => (a.at < b.at ? 1 : -1)).map(({ at, reason, workouts }) => ({ at, reason, workouts }));
    } catch { return []; }
  }

  async function snapshot(reason) {
    try {
      const h = hash();
      const st = await store('readonly');
      const keys = await req(st.getAllKeys());
      keys.sort();
      if (keys.length) {
        const last = await req((await store('readonly')).get(keys[keys.length - 1]));
        if (last && last.hash === h) return false; // nichts geändert
      }
      const w = await store('readwrite');
      w.put({ at: new Date().toISOString(), reason, workouts: count(), hash: h, json: DB.exportJSON() });
      for (const k of keys.slice(0, Math.max(0, keys.length + 1 - KEEP))) w.delete(k);
      return true;
    } catch { return false; }
  }

  async function restoreSnapshot(at) {
    const snap = await req((await store('readonly')).get(at));
    if (!snap) throw new Error('Wiederherstellungspunkt nicht gefunden.');
    await snapshot('Vor Wiederherstellung');
    DB.importJSON(snap.json);
  }

  // Einmal am Tag beim Start einen Punkt setzen
  async function daily() {
    const l = await list();
    if (!l.length || Date.now() - new Date(l[0].at) > 20 * 3600 * 1000) snapshot('Täglich');
  }

  // ---------- GitHub ----------
  const api = (c, path, opts = {}) => fetch(`https://api.github.com/repos/${c.repo}${path}`, {
    ...opts,
    cache: 'no-store',
    headers: { Authorization: `Bearer ${c.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(opts.headers || {}) },
  });

  function errText(res) {
    if (res.status === 401) return 'Zugang abgelaufen oder ungültig. Bitte neuen Token eintragen.';
    if (res.status === 403) return 'Keine Schreibrechte. Token braucht „Contents: Read and write“ für das Repo.';
    if (res.status === 404) return 'Repo nicht gefunden oder Token hat keinen Zugriff darauf.';
    return `GitHub-Fehler ${res.status}`;
  }

  function b64(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  async function remoteSha(c) {
    const res = await api(c, `/contents/${FILE}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(errText(res));
    return (await res.json()).sha;
  }

  // Liest das Backup aus GitHub (Text) oder null, wenn es noch keins gibt
  async function download(c = cfg()) {
    const res = await api(c, `/contents/${FILE}`, { headers: { Accept: 'application/vnd.github.raw+json' } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(errText(res));
    return res.text();
  }

  let busy = null;
  // Lädt die aktuellen Daten hoch. force = auch ohne Änderung.
  function upload(force = false) {
    return (busy ||= (async () => {
      const c = cfg();
      if (!c) return 'off';
      const h = hash();
      if (!force && h === c.lastHash) return 'unchanged';
      // Schutz: ein leeres Gerät überschreibt nie ein volles Backup automatisch
      if (!force && !count() && c.lastCount > 0) return 'empty';
      if (!navigator.onLine) return 'offline';
      try {
        const sha = await remoteSha(c);
        const stamp = new Date().toISOString();
        const res = await api(c, `/contents/${FILE}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: `Backup ${stamp.slice(0, 16).replace('T', ' ')} · ${count()} Trainings`, content: b64(DB.exportJSON()), ...(sha ? { sha } : {}) }),
        });
        if (!res.ok) throw new Error(errText(res));
        patchCfg({ lastSync: stamp, lastHash: h, lastCount: count(), lastError: null });
        DB.get().settings.lastBackup = stamp;
        DB.save();
        return 'ok';
      } catch (e) {
        patchCfg({ lastError: e.message === 'Failed to fetch' || e.name === 'TypeError' ? 'Keine Verbindung zu GitHub.' : e.message });
        return 'error';
      }
    })().finally(() => { busy = null; }));
  }

  // Prüft Repo und Token. Gibt { remote: Text|null } zurück oder wirft mit verständlicher Meldung.
  async function connect(repo, token) {
    repo = repo.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$|\/$/g, '');
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Repo bitte als „besitzer/name“ angeben.');
    const c = { repo, token: token.trim() };
    let res;
    try { res = await api(c, ''); } catch { throw new Error('Keine Verbindung zu GitHub.'); }
    if (!res.ok) throw new Error(errText(res));
    const info = await res.json();
    if (!info.private) throw new Error('Das Repo ist öffentlich. Für deine Trainingsdaten bitte ein privates Repo verwenden.');
    const remote = await download(c);
    setCfg({ ...c, lastSync: null, lastHash: null, lastCount: 0, lastError: null });
    return { remote };
  }

  async function restoreCloud(text) {
    text = text ?? (await download());
    if (!text) throw new Error('Auf GitHub liegt noch kein Backup.');
    await snapshot('Vor Wiederherstellung');
    DB.importJSON(text);
    patchCfg({ lastHash: hash(), lastCount: count(), lastSync: new Date().toISOString(), lastError: null });
  }

  // Nach einem Training: Punkt auf dem Gerät + Upload
  async function afterWorkout() {
    await snapshot('Nach Training');
    return upload();
  }

  // Beim Start und wenn das Netz zurückkommt, offene Änderungen nachholen
  setTimeout(() => { daily(); upload(); }, 3000);
  window.addEventListener('online', () => upload());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') upload(); });

  return {
    cfg, disconnect: () => setCfg(null), connect, upload, download, restoreCloud,
    snapshot, list, restoreSnapshot, afterWorkout,
    error: () => (cfg() || {}).lastError || null,
  };
})();
