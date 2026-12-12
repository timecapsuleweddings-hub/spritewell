// Autosave. Each project is one IndexedDB record; pixel buffers are stored as-is.
// If IndexedDB is unavailable, the session falls back to memory so drawing still works.

import { cloneProject, normalizeProject } from "./project.js";

const DB_NAME = "spritewell";
const DB_VERSION = 1;
const STORE = "projects";

let db = null;
let memory = null;
let opening = null;

function openDb() {
  if (db) return Promise.resolve(db);
  if (memory) return Promise.resolve(null);
  if (opening) return opening;
  opening = new Promise((resolve) => {
    let request;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      memory = new Map();
      opening = null;
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE)) {
        database.createObjectStore(STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => {
      db = request.result;
      db.onversionchange = () => db.close();
      opening = null;
      resolve(db);
    };
    request.onerror = () => {
      memory = new Map();
      opening = null;
      resolve(null);
    };
  });
  return opening;
}

function snapshot(project) {
  const copy = cloneProject(project);
  copy.updatedAt = Date.now();
  project.updatedAt = copy.updatedAt;
  return copy;
}

function writeNow(copy) {
  if (!db) {
    memory.set(copy.id, copy);
    return Promise.resolve();
  }
  // Started synchronously so a pagehide can still commit.
  const tx = db.transaction(STORE, "readwrite");
  tx.objectStore(STORE).put(copy);
  return new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("save aborted"));
  });
}

export function saveProject(project) {
  const copy = snapshot(project);
  if (db || memory) return writeNow(copy);
  return openDb().then(() => writeNow(copy));
}

export async function listProjects() {
  await openDb();
  const rows = db ? await readAll() : [...memory.values()];
  return rows
    .map((raw) => {
      try {
        return normalizeProject(raw);
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

function readAll() {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const request = tx.objectStore(STORE).getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

export async function deleteProject(id) {
  await openDb();
  if (!db) {
    memory.delete(id);
    return;
  }
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(id);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}
