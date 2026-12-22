import { t } from './language.js';

export function setupUpdates(desktop) {
  const button = document.getElementById('checkUpdates');
  button.hidden = !desktop;
  if (!desktop) return;
  button.setAttribute('aria-haspopup','dialog');
  button.onclick = async () => {
    const version = await desktop.version();
    const dialog = document.createElement('dialog');
    dialog.id = 'updateDialog';
    dialog.setAttribute('aria-labelledby','updateTitle');
    dialog.innerHTML = `
      <h2 id="updateTitle">${t('Aggiornamenti','Updates')}</h2>
      <p>PDF Reader · <strong></strong></p>
      <p>${t('Gli aggiornamenti sono manuali. Apri le versioni su GitHub e scarica il pacchetto e SHA256SUMS nella stessa cartella.', 'Updates are manual. Open releases on GitHub and download the package and SHA256SUMS into the same folder.')}</p>
      <p>${t('La verifica locale controlla versione, compatibilità e integrità del file. Non verifica la firma dell’autore. Installa solo pacchetti di cui conosci la provenienza.', 'The local check validates version, compatibility and file integrity. It does not authenticate the publisher. Only install packages from a trusted source.')}</p>
      <p role="status"></p>
      <footer>
        <button id="githubReleases">${t('Apri versioni','Open releases')}</button>
        <button id="verifyUpdate" class="primary">${t('Verifica pacchetto','Check package')}</button>
        <button id="closeUpdate">${t('Chiudi','Close')}</button>
      </footer>`;
    dialog.querySelector('strong').textContent = version;
    const status = dialog.querySelector('[role=status]');
    const check = dialog.querySelector('#verifyUpdate');
    dialog.querySelector('#githubReleases').onclick = () => desktop.updates();
    dialog.querySelector('#closeUpdate').onclick = () => dialog.close();
    check.onclick = async () => {
      check.disabled = true;
      status.textContent = t('Verifica in corso…','Checking…');
      try {
        const result = await desktop.verify();
        if (!result) { status.textContent = ''; return; }
        const messages = {
          verified:t('Versione più recente, file integro. Puoi procedere manualmente con ', 'Newer version, checksum matches. You can manually install ') + result.name,
          older:t('La versione scelta non è più recente.', 'The selected version is not newer.'),
          incompatible:t('Pacchetto incompatibile con questa piattaforma.', 'Incompatible package for this platform.'),
          missing:t('Manca SHA256SUMS o la voce per il file scelto.', 'Missing SHA256SUMS or matching entry.'),
          damaged:t('Verifica fallita. Non installare questo file.', 'Checksum failed. Do not install this file.'),
          invalid:t('Questo file non è un pacchetto PDF Reader.', 'This file is not a PDF Reader package.')
        };
        status.textContent = messages[result.state] || messages.invalid;
      } catch {
        status.textContent = t('Impossibile leggere il pacchetto.', 'Unable to read the package.');
      } finally { check.disabled = false; }
    };
    dialog.onclose = () => { dialog.remove(); document.getElementById('toolsButton').focus(); };
    document.body.append(dialog);
    dialog.showModal();
  };
}
