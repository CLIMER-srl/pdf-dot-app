// The passphrase and key never go into the session database. Profiles and
// reusable signatures share one authenticated, versioned local record.
const storageName = 'reader-private-v1';
const legacyName = 'pdfjs.signature';
const encode = bytes => {
  let binary = '';
  for (let i=0; i<bytes.length; i+=8192) binary += String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(binary);
};
const decode = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
const encoder = new TextEncoder();
const random = length => crypto.getRandomValues(new Uint8Array(length));
let state = null;
let timer;
export const changed = new EventTarget();
export const isLocked = () => !state;
export const exists = () => !!localStorage.getItem(storageName);
export const profile = name => state?.data.profiles[name] || {};
export function lock() {
  state = null;
  clearTimeout(timer);
  changed.dispatchEvent(new Event('lock'));
}
export function keepUnlocked() {
  if (!state) return;
  clearTimeout(timer);
  timer = setTimeout(lock, 10 * 60 * 1000);
}
window.addEventListener('storage', event => {
  if (state && (event.key === storageName || event.key === null)) lock();
});
window.addEventListener('pagehide', lock);

async function write(session, data) {
  const iv = random(12);
  const encrypted = await crypto.subtle.encrypt({name:'AES-GCM',iv}, session.key, encoder.encode(JSON.stringify(data)));
  const raw = JSON.stringify({salt:session.salt, iv:encode(iv), encrypted:encode(new Uint8Array(encrypted))});
  if (session !== state || localStorage.getItem(storageName) !== session.raw) throw Error('Session changed');
  localStorage.setItem(storageName,raw);
  session.raw = raw;
  session.data = data;
  keepUnlocked();
}
export async function unlock(passphrase) {
  const raw = localStorage.getItem(storageName);
  const record = raw ? JSON.parse(raw) : {salt:encode(random(16))};
  const material = await crypto.subtle.importKey('raw',encoder.encode(passphrase),'PBKDF2',false,['deriveKey']);
  const key = await crypto.subtle.deriveKey({
    name:'PBKDF2',hash:'SHA-256',salt:decode(record.salt),iterations:600000
  },material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  const data = raw ? JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt(
    {name:'AES-GCM',iv:decode(record.iv)}, key, decode(record.encrypted)
  ))) : {profiles:{},signatures:{}};
  const legacy = localStorage.getItem(legacyName);
  if (legacy) Object.assign(data.signatures, JSON.parse(legacy));
  state = {key,raw,salt:record.salt,data};
  try {
    if (!raw || legacy) {
      await write(state,data);
      if (legacy) localStorage.removeItem(legacyName);
    }
    keepUnlocked();
    changed.dispatchEvent(new Event('unlock'));
  } catch (error) { lock(); throw error; }
}
let pending = Promise.resolve();
function update(edit) {
  const session = state;
  const run = async () => {
    if (!session || session !== state) throw Error('Locked');
    const data = structuredClone(session.data);
    const result = edit(data);
    await write(session,data);
    return result;
  };
  pending = pending.catch(() => {}).then(() => navigator.locks ? navigator.locks.request(storageName, run) : run());
  return pending;
}
export const saveProfile = (name, values) => update(data => {data.profiles[name] = values;});

export function signatureStorage(bus, signal, report) {
  const refresh = () => bus.dispatch('storedsignatureschanged', {source:bus});
  for (const type of ['lock','unlock']) changed.addEventListener(type,refresh,{signal});
  changed.addEventListener('signatures', event => {
    if (event.detail !== bus) refresh();
  }, {signal});
  const size = () => Object.keys(state?.data.signatures || {}).length;
  async function modify(edit) {
    try {
      const id = await update(data => edit(data.signatures));
      changed.dispatchEvent(new CustomEvent('signatures',{detail:bus}));
      return id;
    } catch { report(); return null; }
  }
  return {
    get locked() { return isLocked(); },
    getAll: async () => new Map(Object.entries(state?.data.signatures || {})),
    isFull: async () => size() >= 5,
    size: async () => size(),
    create: value => modify(signatures => {
      if (Object.keys(signatures).length >= 5) throw Error('Full');
      const id = crypto.randomUUID();
      signatures[id] = value;
      return id;
    }),
    delete: id => modify(signatures => delete signatures[id])
  };
}
