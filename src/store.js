// Persistence: IndexedDB for big things (browser-run generations, human replays), localStorage for the human log.
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open('bot-rumble', 1);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('gens', { keyPath: 'n' }); d.createObjectStore('humanReplays', { keyPath: 'id' }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbp;
}
function tx(store, mode, fn) {
  return db().then(d => new Promise((res, rej) => {
    const t = d.transaction(store, mode); const s = t.objectStore(store); const out = fn(s);
    t.oncomplete = () => res(out && out.result !== undefined ? out.result : out); t.onerror = () => rej(t.error);
  }));
}
export const idb = {
  put: (store, v) => tx(store, 'readwrite', s => s.put(v)),
  get: (store, k) => tx(store, 'readonly', s => s.get(k)),
  all: (store) => tx(store, 'readonly', s => s.getAll()),
  del: (store, k) => tx(store, 'readwrite', s => s.delete(k)),
  clear: (store) => tx(store, 'readwrite', s => s.clear()),
};
const HKEY = 'botRumble.humanLog.v1';
export const humanLog = {
  all() { try { return JSON.parse(localStorage.getItem(HKEY) || '[]'); } catch (e) { return []; } },
  save(list) { localStorage.setItem(HKEY, JSON.stringify(list)); },
  add(rec) { const l = humanLog.all(); l.push(rec); humanLog.save(l); },
};
