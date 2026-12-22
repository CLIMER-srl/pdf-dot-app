import { t } from './language.js';

// Only the packaged readers have a native document channel. Keep the web,
// desktop and PWA download paths untouched.
export function attachMobile(addFiles, tell) {
  const ios = location.protocol === 'pdfreader:' && location.host === 'local'
    && window.webkit?.messageHandlers?.reader;
  const android = location.origin === 'https://appassets.androidplatform.net';
  if (!ios && !android) return false;

  // WebKit can omit secure-context conveniences on a custom URL scheme.
  if (!crypto.randomUUID) {
    crypto.randomUUID = () => {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      bytes[6] = 0x40 | (bytes[6] & 15);
      bytes[8] = 0x80 | (bytes[8] & 63);
      return [...bytes].map((n, i) => ([4,6,8,10].includes(i) ? '-' : '') +
        n.toString(16).padStart(2, '0')).join('');
    };
  }

  let send, incoming, exporting = false;
  const receive = message => {
    switch (message.type) {
      case 'start':
        incoming = { name: message.name.replace(/[\\/\x00-\x1f]/g, '_') || 'document.pdf', parts: [] };
        break;
      case 'chunk':
        incoming.parts.push(Uint8Array.from(atob(message.data), c => c.charCodeAt(0)));
        break;
      case 'end': {
        const { parts, name } = incoming;
        incoming = null;
        const head = new Uint8Array(1024);
        let count = 0;
        for (const part of parts) {
          const bytes = part.subarray(0, head.length - count);
          head.set(bytes, count);
          count += bytes.length;
          if (count === head.length) break;
        }
        if (!String.fromCharCode(...head).includes('%PDF-')) {
          receive({type:'error'});
          break;
        }
        addFiles([new File(parts, /\.pdf$/i.test(name) ? name : name + '.pdf', { type: 'application/pdf' })]);
        break;
      }
      case 'error':
        incoming = null;
        tell(t('Impossibile leggere il PDF. Verifica accesso, formato e dimensioni (massimo 128 MiB).',
               'Cannot read this PDF. Check access, format and size (128 MiB maximum).'));
        break;
      case 'saved':
        tell(t('Copia salvata.', 'Copy saved.'));
        break;
      case 'failed':
        tell(t('Salvataggio della copia non riuscito.', 'Could not save a copy.'));
        break;
      case 'shareFailed':
        tell(t('Condivisione non riuscita. Prova a salvare una copia.', 'Sharing failed. Try saving a copy.'));
        break;
      case 'cancelled':
        tell(t('Salvataggio annullato.', 'Save cancelled.'));
        break;
    }
  };
  if (ios) {
    window.readerReceive = receive;
    send = message => ios.postMessage(message);
    send({ type: 'ready' }).catch(() => tell(t('File non disponibile.', 'Files unavailable.')));
  } else {
    // The host transfers a private port only to this top-level origin.
    // Acknowledge each chunk before sending the next one.
    const connect = event => {
      if (event.source || event.data !== 'reader' || !event.ports[0]) return;
      window.removeEventListener('message', connect);
      const port = event.ports[0];
      let pending;
      port.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.type === 'reply') {
          if (message.ok) pending.resolve();
          else pending.reject(new Error('Export failed'));
          pending = null;
        } else {
          receive(message);
          if (message.type === 'chunk') port.postMessage('ack');
        }
      };
      send = message => new Promise((resolve, reject) => {
        pending = {resolve, reject};
        port.postMessage(JSON.stringify(message));
      });
      port.postMessage('ready');
    };
    window.addEventListener('message', connect);
  }

  if (ios) document.getElementById('files').addEventListener('click', event => {
    event.preventDefault();
    send({type: 'open'}).catch(() => tell(t('Impossibile aprire File.', 'Cannot open Files.')));
  });

  async function transfer(name, source, share = false) {
    if (exporting || !send) return tell(t('Attendi prima di salvare un’altra copia.', 'Wait before saving another copy.'));
    exporting = true;
    let started = false;
    try {
      const blob = await source();
      if (!blob.size) throw new Error('Empty file');
      await send({type:'start', name});
      started = true;
      const chunk = 48 * 1024;
      for (let i = 0; i < blob.size; i += chunk) {
        const bytes = new Uint8Array(await blob.slice(i, i + chunk).arrayBuffer());
        await send({type:'chunk', data:btoa(String.fromCharCode(...bytes))});
      }
      await send({type:share ? 'share' : 'end'});
    } catch {
      if (started) await send({type:'abort'}).catch(() => {});
      tell(t('Impossibile esportare la copia. Controlla lo spazio disponibile e riprova.',
             'Cannot export this copy. Check available space and retry.'));
    } finally { exporting = false; }
  }

  // PDF.js appends links in the frame. The organizer and screenshot tools
  // activate detached links, so a document click listener would miss them.
  function intercept(view) {
    const prototype = view.HTMLAnchorElement.prototype;
    const click = prototype.click;
    prototype.click = function() {
      if (this.download && this.protocol === 'blob:') void transfer(this.download, async () => {
        const response = await fetch(this.href);
        if (!response.ok) throw new Error('Blob unavailable');
        return response.blob();
      });
      else click.call(this);
    };
  }
  intercept(window);
  document.addEventListener('webviewerloaded', event => intercept(event.detail.source));
  return {
    share(name, bytes) {
      return transfer(name, () => new Blob([bytes], {type:'application/pdf'}), true);
    }
  };
}
