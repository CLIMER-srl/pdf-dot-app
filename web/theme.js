const root = document.documentElement;
const system = matchMedia('(prefers-color-scheme: dark)');
let preference;
try { preference = localStorage.getItem('pdf-reader-theme'); } catch {}
const toggle = document.createElement('button');
toggle.type = 'button';
toggle.textContent = 'Tema scuro';
document.querySelector('header nav').prepend(toggle);

function applyToDocument(doc) {
  if (!doc?.documentElement) return;
  doc.documentElement.dataset.theme = root.dataset.theme;
  doc.documentElement.style.colorScheme = root.dataset.theme;
}

function update() {
  const dark = preference ? preference === 'dark' : system.matches;
  root.dataset.theme = dark ? 'dark' : 'light';
  toggle.setAttribute('aria-pressed', String(dark));
  root.style.colorScheme = root.dataset.theme;
  for (const frame of document.querySelectorAll('#frames iframe')) applyToDocument(frame.contentDocument);
}
toggle.onclick = () => {
  preference = root.dataset.theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('pdf-reader-theme', preference); } catch {}
  update();
};
system.addEventListener('change', update);
update();

document.addEventListener('webviewerloaded', event => {
  const doc = event.detail.source.document;
  applyToDocument(doc);
  const sheet = doc.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = new URL('./theme-page.css', import.meta.url).href;
  doc.head.append(sheet);
});
