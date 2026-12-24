// Start the hash before PDF.js transfers the buffer to its worker. Hash the
// original, including when a recovered annotation draft is displayed instead.
export async function documentDigest(source) {
  const bytes = source instanceof Blob ? await source.arrayBuffer() : source;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, byte => byte.toString(16).padStart(2,'0')).join('');
}

export function readingPosition(fingerprint, view, digest, transferred) {
  let state = {};
  const ready = digest.then(id => {
    const key = 'pdf-reader-view-' + (id || fingerprint);
    try {
      const saved = view.localStorage.getItem(key);
      const old = saved ? JSON.parse(saved) : JSON.parse(view.localStorage.getItem('pdfjs.history'))?.files?.find(file => file?.fingerprint === fingerprint);
      if (old && typeof old === 'object' && !Array.isArray(old)) state = old;
    } catch {}
    if (transferred) Object.assign(state, transferred);
    return key;
  });

  return {
    async getMultiple(defaults) {
      await ready;
      const values = {...defaults};
      for (const name of Object.keys(defaults)) values[name] = state[name] ?? defaults[name];
      return values;
    },
    async setMultiple(changes) {
      if (!view.frameElement || view.frameElement.hidden) return;
      const key = await ready;
      Object.assign(state, changes);
      try { view.localStorage.setItem(key, JSON.stringify(state)); } catch {}
    }
  };
}
