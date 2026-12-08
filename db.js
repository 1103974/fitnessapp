// Lokaler Speicher: alle Daten bleiben auf dem Gerät (localStorage).
// Schema bewusst einfach gehalten, damit Export/Import für Claude leicht lesbar ist.
const DB = (() => {
  const KEY = 'fitnessapp.v1';
  const SCHEMA = 1;

  const DEFAULT_EXERCISES = [
    ['Brust', ['Bankdrücken (Langhantel)', 'Schrägbankdrücken (Kurzhantel)', 'Butterfly (Maschine)', 'Dips', 'Liegestütze']],
    ['Rücken', ['Kreuzheben', 'Klimmzüge', 'Latziehen', 'Rudern (Langhantel)', 'Rudern am Kabel', 'Hyperextensions']],
    ['Beine', ['Kniebeuge (Langhantel)', 'Beinpresse', 'Rumänisches Kreuzheben', 'Ausfallschritte', 'Beinstrecker', 'Beinbeuger', 'Wadenheben']],
    ['Schultern', ['Schulterdrücken (Langhantel)', 'Schulterdrücken (Kurzhantel)', 'Seitheben', 'Face Pulls', 'Reverse Butterfly']],
    ['Arme', ['Bizepscurls (Kurzhantel)', 'Hammercurls', 'SZ-Curls', 'Trizepsdrücken am Kabel', 'French Press']],
    ['Rumpf', ['Plank', 'Crunches', 'Beinheben hängend', 'Russian Twist']],
  ];

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  function seed() {
    const exercises = [];
    for (const [group, names] of DEFAULT_EXERCISES) {
      for (const name of names) exercises.push({ id: uid(), name, group, custom: false });
    }
    return { schema: SCHEMA, exercises, plans: [], workouts: [], settings: {} };
  }

  let state;
  try {
    state = JSON.parse(localStorage.getItem(KEY)) || seed();
  } catch {
    state = seed();
  }

  function save() {
    localStorage.setItem(KEY, JSON.stringify(state));
  }
  save();

  // iOS darf Daten von Webseiten löschen; als Homescreen-App und mit persist() ist das Risiko minimal.
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  return {
    uid,
    get: () => state,
    save,
    exercise: (id) => state.exercises.find((e) => e.id === id),
    plan: (id) => state.plans.find((p) => p.id === id),
    exportJSON: () => JSON.stringify({ ...state, exportedAt: new Date().toISOString() }, null, 2),
    importJSON(text) {
      const data = JSON.parse(text);
      if (!data || !Array.isArray(data.exercises) || !Array.isArray(data.plans)) {
        throw new Error('Datei sieht nicht nach einem Backup dieser App aus.');
      }
      state = { schema: SCHEMA, workouts: [], settings: {}, ...data };
      delete state.exportedAt;
      save();
    },
  };
})();
