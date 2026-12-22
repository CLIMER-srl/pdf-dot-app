const opened = new Promise((resolve, reject) => {
  const request = indexedDB.open('pdf-reader-session', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('documents', { keyPath: 'id' });
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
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
    const tx = db.transaction('documents', 'readwrite');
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
