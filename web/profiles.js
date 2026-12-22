import { changed, exists, isLocked, keepUnlocked, lock, profile, saveProfile, unlock } from './private-data.js';
import { t } from './language.js';

const fields = [
  ['firstName','Nome','First name',['givenname','name','firstname']],
  ['lastName','Cognome','Last name',['surname','familyname','lastname']],
  ['company','Ragione sociale','Company',['azienda','denominazione','companyname','businessname','organization']],
  ['taxId','Codice fiscale','Tax ID',['cf','codfisc','taxcode']],
  ['vat','Partita IVA','VAT number',['piva','vat']],
  ['email','Email','Email',['mail','emailaddress','indirizzoemail']],
  ['phone','Telefono','Phone',['tel','cellulare','phonenumber','mobile']],
  ['address','Indirizzo','Address',['via','street','streetaddress']],
  ['zip','CAP','Postal code',['zip','zipcode','postcode']],
  ['city','Città','City',['comune','localita','town']],
  ['province','Provincia','State',['prov','region']],
  ['country','Paese','Country',['nazione','stato']]
];
const normalize = text => text.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g,'');
const aliases = new Map();
for (const [id,it,en,other] of fields) {
  for (const name of [id,it,en,...other]) aliases.set(normalize(name),id);
}
async function proposals(pdf, values) {
  const names = await pdf.getFieldObjects();
  const matches = [];
  for (const [name,widgets] of names || []) {
    const key = normalize(name.split('.').pop());
    const value = ['fullname','nomecognome','nomeecognome'].includes(key)
      ? [values.firstName,values.lastName].filter(Boolean).join(' ') : values[aliases.get(key)];
    if (!value) continue;
    const targets = widgets.filter(field => field.type === 'text' && field.editable && !field.hidden && !field.password);
    if (!targets.length || targets.some(field => field.charLimit && value.length > field.charLimit ||
      pdf.annotationStorage.getValue(field.id,{value:field.value}).value)) continue;
    matches.push({name,targets,value});
  }
  return matches;
}

export function attachProfiles(activeTab, tell) {
  const dialog = document.createElement('dialog');
  dialog.id = 'profileDialog';
  dialog.setAttribute('aria-labelledby','profileTitle');
  document.body.append(dialog);
  const byId = id => dialog.querySelector('#'+id);
  function close() { dialog.close(); dialog.replaceChildren(); }
  dialog.addEventListener('close', () => dialog.replaceChildren());
  dialog.addEventListener('input',keepUnlocked);
  changed.addEventListener('lock',close);
  function message(text) { const status = byId('profileStatus'); if (status) status.textContent = text; }
  function render() {
    const locked = isLocked();
    const create = locked && !exists();
    const prompt = create ? t('Crea password','Create password') : t('Password','Password');
    dialog.innerHTML = `
      <h2 id="profileTitle">${t('Profili e firme','Profiles and signatures')}</h2>
      <form autocomplete="off">
        ${locked ? `
          <p>${t('I dati restano cifrati su questo dispositivo. La password non è recuperabile.','Your data stays encrypted on this device. The password cannot be recovered.')}</p>
          <label>${prompt}<input id="privatePassword" type="password" required minlength="8" autocomplete="${create?'new':'current'}-password"></label>
          ${create ? `<label>${t('Ripeti password','Confirm password')}<input id="privateConfirm" type="password" required autocomplete="new-password"></label>` : ''}
        ` : `
          <label>${t('Profilo','Profile')}<select id="profileType"><option value="personal">${t('Personale','Personal')}</option><option value="business">${t('Aziendale','Business')}</option></select></label>
          <div class="profileFields">${fields.map(([id,it,en]) => `<label>${t(it,en)}<input name="${id}" maxlength="256"></label>`).join('')}</div>
          <p>${t('Blocco automatico dopo 10 minuti di inattività del profilo.', 'Automatically locks after 10 minutes of profile inactivity.')}</p>
          <div id="fillChoices"></div>
        `}
        <p id="profileStatus" role="status"></p>
        <footer>
          <button type="button" id="profileClose">${t('Chiudi','Close')}</button>
          ${locked ? '' : `<button type="button" id="lockProfiles">${t('Blocca','Lock')}</button>
            <button type="button" id="suggestFields">${t('Proponi compilazione','Suggest values')}</button>`}
          <button class="primary" type="submit">${locked ? (create ? t('Crea','Create') : t('Sblocca','Unlock')) : t('Salva profilo','Save profile')}</button>
        </footer>
      </form>`;
    const form = dialog.querySelector('form');
    byId('profileClose').onclick = close;
    if (!locked) {
      const type = byId('profileType');
      const choices = byId('fillChoices');
      const load = () => {
        const values = profile(type.value);
        for (const [id] of fields) form.elements.namedItem(id).value = values[id] || '';
        choices.replaceChildren();
        message('');
      };
      load();
      type.onchange = load;
      form.oninput = event => {
        if (!choices.contains(event.target)) { choices.replaceChildren(); message(''); }
      };
      byId('lockProfiles').onclick = lock;
      const suggest = byId('suggestFields');
      const tab = activeTab();
      suggest.disabled = !tab?.app?.pdfDocument;
      suggest.onclick = async () => {
        const pdf = tab.app.pdfDocument;
        choices.replaceChildren();
        const snapshot = new FormData(form);
        const items = await proposals(pdf,Object.fromEntries(snapshot)).catch(() => null);
        if (!dialog.open || !form.isConnected || isLocked()) return;
        if (!items) return message(t('Lettura dei campi non riuscita.', 'Unable to read fields.'));
        if (!items.length) return message(t('Nessun campo vuoto riconosciuto.', 'No matching empty fields.'));
        const checks = items.map(({name,value}) => {
          const label = document.createElement('label');
          const check = document.createElement('input');
          check.type = 'checkbox';
          check.checked = true;
          label.append(check, name + ' → ' + value);
          choices.append(label);
          return check;
        });
        const apply = document.createElement('button');
        apply.type = 'button';
        apply.textContent = t('Compila i campi selezionati','Fill selected fields');
        choices.append(apply);
        apply.onclick = () => {
          const view = tab.frame.contentWindow;
          let count = 0;
          items.forEach(({targets,value}, i) => {
            if (!checks[i].checked) return;
            for (const field of targets) {
              const selector = '[data-element-id="' + CSS.escape(field.id) + '"]';
              const input = view.document.querySelector(selector);
              if (input) {
                input.value = value;
                input.dispatchEvent(new view.Event('input',{bubbles:true}));
              } else pdf.annotationStorage.setValue(field.id,{value});
            }
            count++;
          });
          view.dispatchEvent(new view.Event('readeredit'));
          close();
          tell(t('Campi compilati · ','Fields filled · ') + count);
        };
        checks[0].focus();
      };
    }
    form.onsubmit = async event => {
      event.preventDefault();
      const submit = form.querySelector('button.primary');
      if (submit.disabled) return;
      submit.disabled = true;
      try {
        if (locked) {
          const password = byId('privatePassword').value;
          if (create && password !== byId('privateConfirm').value) return message(t('Le password non coincidono.', 'Passwords do not match.'));
          await unlock(password);
          if (!dialog.open) { lock(); return; }
          render();
          byId('profileType').focus();
        } else {
          await saveProfile(byId('profileType').value,Object.fromEntries(new FormData(form)));
          message(t('Profilo salvato e cifrato.', 'Encrypted profile saved.'));
        }
      } catch {
        message(t('Controlla la password e lo spazio disponibile.', 'Check the password and available storage.'));
      } finally { submit.disabled = false; }
    };
  }
  document.getElementById('profiles').onclick = () => {
    if (!crypto.subtle) return tell(t('La cifratura richiede una connessione sicura.', 'Encryption requires a secure context.'));
    keepUnlocked();
    render();
    dialog.showModal();
  };
}
