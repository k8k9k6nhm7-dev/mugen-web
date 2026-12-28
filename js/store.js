// "Remember my files": what you load, kept in this browser's own database (IndexedDB) so it is there next visit.
// Nothing is sent anywhere. One record per item: { key, kind, name, added, files: [[path, Blob]] }.
const DB = 'mugenweb-files', STORE = 'items';
const done = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
let dbp = null;
function db() {
  if (!dbp) { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'key' }); dbp = done(r); dbp.catch(() => { dbp = null; }); }
  return dbp;
}
const tx = async mode => (await db()).transaction(STORE, mode);
const finished = t => new Promise((ok, no) => { t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error || new Error('Saving was stopped')); });
// writes happen one after another, so switching the option off can't be overtaken by a save still on its way
let queue = Promise.resolve();
const inTurn = f => { const p = queue.then(f); queue = p.catch(() => {}); return p; };

export const save = (kind, name, files) => inTurn(async () => {
  const list = [];
  for (const [path, get] of files) list.push([path, new Blob([await get()])]);
  const key = kind + ':' + name, old = await done((await tx('readonly')).objectStore(STORE).get(key));
  const t = await tx('readwrite'), end = finished(t);
  t.objectStore(STORE).put({ key, kind, name, added: old ? old.added : Date.now() + Math.random(), used: Date.now(), files: list });
  await end;
});
export const clear = () => inTurn(async () => { const t = await tx('readwrite'), end = finished(t); t.objectStore(STORE).clear(); await end; });
export async function all() {
  await queue;
  const rows = await done((await tx('readonly')).objectStore(STORE).getAll());
  return rows.sort((a, b) => a.added - b.added).map(r => ({ ...r, files: Object.assign(new Map(r.files.map(([p, b]) => [p, async () => new Uint8Array(await b.arrayBuffer())])), { stored: true }) }));
}
