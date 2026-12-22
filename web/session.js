const opened = new Promise((resolve, reject) => {
  const request = indexedDB.open('pdf-reader-session', 2);
  request.onupgradeneeded = event => {
    const store = event.oldVersion === 0
      ? request.result.createObjectStore('documents', { keyPath: 'id' })
      : request.transaction.objectStore('documents');
    store.createIndex('name', 'name');
    store.createIndex('fileName', 'file.name');
  };
  request.onblocked = () => {
    const output = document.getElementById('message');
    if (output) output.textContent = document.documentElement.lang === 'en'
      ? 'To restore your session, close windows running an earlier version of the reader.'
      : 'Per ripristinare la sessione, chiudi le altre finestre del lettore aperte con la versione precedente.';
  };
  request.onsuccess = () => {
    const db = request.result;
    db.onversionchange = () => db.close();
    resolve(db);
  };
  request.onerror = () => reject(request.error);
});

// Key cursors return just the filename and document ID, including for old
// sessions that kept a File instead of a separate name and byte buffer.
export async function documentNames() {
  const db = await opened;
  return new Promise((resolve, reject) => {
    const tx = db.transaction('documents');
    const store = tx.objectStore('documents');
    const names = new Map();
    const ids = store.getAllKeys();
    for (const index of ['fileName','name']) {
      const request = store.index(index).openKeyCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        if (index === 'name' || !names.has(cursor.primaryKey)) names.set(cursor.primaryKey, cursor.key);
        cursor.continue();
      };
    }
    tx.oncomplete = () => resolve(new Map(ids.result.map(id => [id, names.get(id)])));
    tx.onabort = () => reject(tx.error);
  });
}
export async function documents(mode, operation) {
  const db = await opened;
  return new Promise((resolve, reject) => {
    const tx = db.transaction('documents', mode);
    const request = operation(tx.objectStore('documents'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
}

export async function writeDraft(id, revision, bytes) {
  const db = await opened;
  return new Promise((resolve, reject) => {
    const tx = db.transaction('documents', 'readwrite', {durability:'strict'});
    const request = tx.objectStore('documents').openCursor(id);
    let updated = false;
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor || (cursor.value.revision || 0) !== revision) return;
      cursor.update({ ...cursor.value, draft: bytes, revision: revision + 1 });
      updated = true;
    };
    tx.oncomplete = () => resolve(updated);
    tx.onabort = () => reject(tx.error);
  });
}
