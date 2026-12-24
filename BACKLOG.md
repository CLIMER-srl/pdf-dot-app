# PDF. — Master Backlog

## Viewer e navigazione
- [x] [P0] Apertura immediata (Windows e web, prima pagina visualizzabile durante il salvataggio della sessione)
- [x] [P0] Schede multiple (Windows e web, navigazione da tastiera e passaggio alla scheda vicina alla chiusura)
- [x] [P0] Ripristino sessione con caricamento differito (bozza attiva, schede su richiesta e riapertura verificate in Windows x64, Edge, Chrome, Firefox e WebKit. Il blocco intermittente riguarda la chiusura del processo di rete WebKit)
- [x] [P0] Memoria di pagina, zoom e posizione per PDF (Windows e web, anche dopo la riapertura di un file rinominato)
- [x] [P0] Zoom centrato sul cursore (Windows e web, anche in vista doppia)
- [x] [P0] Scorrimento nativo e pinch-to-zoom (Windows e web, zoom ancorato al punto fra le dita)
- [x] [P0] Adatta alla pagina, adatta alla larghezza e dimensioni reali (Windows e web, anche in finestra stretta e con pagine affiancate di formati diversi)
- [x] [P0] Vista singola, continua e doppia pagina (Windows e web)
- [x] [P0] Miniature e indice (Windows e web offline, capitoli annidati navigabili da tastiera e posizione indipendente per scheda)
- [x] [P1] Segnalibri personali (locali per PDF, rinominabili e disponibili offline al riavvio. Compito 16 di Opus, riverificato su WebKit)
- [x] [P0] Cronologia navigazione avanti/indietro per scheda (Windows e web)
- [x] [P0] Dark mode anche sulle pagine (Windows e web)
- [x] [P0] Schermo intero senza toolbar (Windows e web)
- [x] [P1] Ritaglio automatico dei margini bianchi (Strumenti del visualizzatore → Ritaglia margini bianchi. Solo lettura, per scheda, anche offline. Verificato su Windows x64, Edge, Chrome, Firefox e WebKit)
- [x] [P1] Text reflow per smartphone (Strumenti → Lettura testo → Testo fluido. Colonna singola, dimensione del carattere memorizzata e ritorno alle righe originali. Richiede testo estraibile. Verificato offline su Windows x64 e con touch simulato su Edge, Chrome, Firefox e WebKit)
- [x] [P1] Split view orizzontale e verticale (Strumenti → Vista divisa. Due schede, altro file o copia indipendente. Separatore regolabile con mouse, tocco e tastiera. Windows x64, Edge, Chrome, Firefox e WebKit)
- [x] [P1] Schede trascinabili tra finestre (Strumenti → Nuova finestra oppure Sposta scheda in nuova finestra. Trasferimento offline nello stesso profilo con bozza, pagina e zoom. Windows x64, Edge, Chrome, Firefox e WebKit. Rilascio tra finestre simulato nei test)
- [ ] [P1] Ricaricamento automatico file modificato esternamente

## Ricerca e selezione
- [x] [P0] Ricerca incrementale (risultati aggiornati durante la digitazione su Windows e web offline)
- [x] [P0] Conteggio risultati e anteprime selezionabili nel documento attivo (Windows e web)
- [x] [P0] Evidenziazione di tutte le corrispondenze (attiva all’apertura della ricerca e disattivabile per scheda, Windows e web offline)
- [x] [P1] Indicatori sulla scrollbar (risultati raggruppati e selezionabili dalla traccia di ricerca. Compito 17 verificato su Windows x64, Edge, Chrome, Firefox e WebKit)
- [ ] [P1] Ricerca in tutti i PDF aperti
- [ ] [P1] Ricerca in una cartella
- [ ] [P1] Parole intere, maiuscole e regex
- [x] [P0] Copia testo e immagini (compito 12, verificato da Opus in cinque ambienti dopo aver isolato gli appunti nei test)
- [x] [P0] Screenshot di un'area ad alta risoluzione (PNG, Windows e web)
- [ ] [P2] Copia delle tabelle
- [ ] [P2] Anteprima dei riferimenti interni

## Gestione e modifica pagine
- [x] [P0] Rotazione temporanea (orientamento di lettura ricordato per PDF, Windows e web, verificato da Opus)
- [x] [P0] Rotazione permanente e salvataggio (anche per singola pagina, Windows e web, verificato da Opus)
- [x] [P0] Riordino drag & drop (Windows e web, pulsanti alternativi per touch e tastiera)
- [x] [P0] Eliminazione e duplicazione (annotazioni indipendenti nelle copie, Windows e web offline)
- [x] [P0] Estrazione pagine (miniature selezionabili, ordine e rotazione mantenuti, Windows e web offline)
- [x] [P0] Merge e split (Windows e web, PDF unico o ZIP di PDF divisi per numero di pagine)
- [ ] [P1] Inserimento di pagine o immagini
- [ ] [P1] Crop e ridimensionamento
- [ ] [P1] Compressione con anteprima della qualità
- [ ] [P1] Creazione PDF da immagini
- [ ] [P1] Modifica dei segnalibri PDF
- [ ] [P2] Modifica testo esistente

## Annotazioni
- [x] [P0] Evidenziatore multicolore (Windows e web, verificato da Opus)
- [x] [P0] Sottolineatura e testo barrato (Windows e web, verificato da Opus)
- [x] [P0] Evidenziatore rettangolare libero (Windows e web, verificato da Opus)
- [x] [P0] Note e commenti (sul testo o in un punto della pagina, modifica e riapertura su Windows e web)
- [x] [P0] Testo libero con ridimensionamento automatico (Windows e web, verificato da Opus)
- [x] [P0] Penna e disegno libero (Windows e web, anche dopo il recupero della bozza)
- [ ] [P1] Gomma per singolo tratto
- [x] [P0] Frecce, cerchi, rettangoli, poligoni (Windows e web, verificato da Opus)
- [ ] [P1] Timbri standard e personalizzati
- [x] [P0] Memorizzazione stile e colore (penna, evidenziatore e testo libero su Windows e web)
- [ ] [P1] Pannello e ricerca delle annotazioni
- [x] [P0] Undo e redo delle annotazioni (Windows e web, verificato da Opus)
- [ ] [P1] Supporto penna, pressione e palm rejection
- [ ] [P1] Esportazione riepilogo annotazioni

## Compilazione, firma e OCR
- [x] [P0] Moduli AcroForm (compilazione, salvataggio e rilettura su Windows e web)
- [x] [P0] Checkbox, radio button e dropdown (anche nel PDF salvato)
- [x] [P0] Profili personali e aziendali (archivio locale protetto da password)
- [x] [P0] Compilazione intelligente locale (riconoscimento dal nome del campo, conferma manuale e rispetto dei campi già compilati)
- [ ] [P1] Indicatore dei campi obbligatori mancanti
- [x] [P0] Firma grafica salvabile (riuso in un secondo documento)
- [x] [P0] Firma disegnata su touchscreen (tocco simulato in Edge e Windows x64, da provare anche su dispositivo fisico)
- [x] [P0] Inserimento firma da immagine (verificato con PNG e riapertura del PDF)
- [x] [P0] Flatten moduli e annotazioni (copia rasterizzata con campi e annotazioni stampabili, testo non selezionabile)
- [ ] [P1] OCR multilingua offline
- [ ] [P1] Creazione PDF ricercabile
- [ ] [P1] Rilevamento campi non compilabili
- [ ] [P2] Scansione con fotocamera e correzione prospettiva
- [ ] [P1] Firma digitale PAdES
- [ ] [P1] Certificati P12/PFX
- [ ] [P1] Verifica firme digitali
- [ ] [P2] Smart card e token PKCS#11
- [ ] [P2] Marche temporali
- [ ] [P2] Compatibilità XFA

## Engineering e PDF 3D
- [ ] [P1] Visualizzazione PRC
- [ ] [P1] Visualizzazione U3D
- [ ] [P1] Rotazione, zoom e pan 3D
- [ ] [P1] Albero degli assiemi
- [ ] [P1] Isolamento e trasparenza componenti
- [ ] [P1] Viste standard e ortografiche
- [ ] [P2] Piani di sezione
- [ ] [P2] Misurazioni 3D
- [ ] [P2] Esportazione STL, OBJ e glTF
- [ ] [P1] Misurazioni 2D di distanze, angoli e aree
- [ ] [P1] Calibrazione scala per pagina
- [ ] [P2] Snap a geometrie vettoriali
- [ ] [P1] Confronto testuale revisioni
- [ ] [P1] Confronto visivo e overlay
- [ ] [P1] Gestione layer PDF (OCG)

## Stampa e integrazione OS
- [x] [P0] Stampa con anteprima (Windows e web, uscita verificata in PDF)
- [x] [P0] Dimensioni reali e adattamento pagina
- [x] [P0] Scelta stampa annotazioni
- [x] [P0] Pagine pari/dispari e intervalli
- [ ] [P1] Stampa poster e multipagina
- [ ] [P1] Anteprima PDF in Explorer e Outlook
- [ ] [P1] Miniature nel file manager
- [x] [P0] Integrazione con File su iOS (selezione multipla, esportazione di una pagina, annullamento e integrità degli originali verificati sui simulatori di iPhone e iPad. Pannelli UIKit reali, scelte simulate tramite il delegato. [Prove XCTest](https://github.com/CLIMER-srl/pdf-dot/actions/runs/51167866759/job/158029801460))
- [x] [P0] Apertura e condivisione da altre app (provate su Android 16 offline. Apertura Windows da riga di comando e copia selezionata in Esplora file. Sul web dipende dalle API di sistema. Verifica iOS separata)
- [ ] [P1] Scorciatoie da tastiera personalizzabili
- [ ] [P1] Command palette
- [x] [P0] Interfaccia multilingua (italiano e inglese offline, compreso il selettore immagini. La toolbar PDF.js cambia nei PDF aperti successivamente)
- [x] [P0] Accessibilità e screen reader (lettura e selezione da tastiera, albero di accessibilità e annunci tra due pagine verificati con Orca su Linux, uscita audio simulata)

## Sicurezza e distribuzione
- [x] [P0] Funzionamento offline (Windows x64 e quattro browser dopo la preparazione della cache)
- [x] [P0] Zero telemetria, pubblicità e account (verificata l'assenza di richieste esterne durante la lettura)
- [x] [P0] PDF protetti da password (apertura e riapertura di un PDF AES-256, password richiesta a ogni sessione)
- [x] [P0] Salvataggio atomico e sicuro (Salva una copia conserva l’originale se la sostituzione fallisce su Windows o la scrittura viene interrotta su Edge e Chrome. Firefox e WebKit scaricano una copia separata)
- [x] [P0] Salvataggio incrementale (moduli e annotazioni su Windows e web, verificata la conservazione dei byte originali)
- [x] [P0] Recupero modifiche dopo crash (ultima bozza salvata di moduli, evidenziazioni, commenti, penna, testo, firme e forme. Recupero di ordine, rotazioni e selezioni dalla finestra di organizzazione interrotta. I PDF da unire vanno riselezionati)
- [x] [P0] Profili e firme protetti (archivio locale cifrato, verifica di blocco e password errata. Le copie applicate ai PDF e le bozze restano fuori dall’archivio)
- [x] [P0] JavaScript PDF disabilitato di default (verificato anche il blocco della stampa automatica all’apertura)
- [ ] [P1] Redaction irreversibile
- [ ] [P1] Rimozione metadati
- [x] [P0] Installer e portable Windows (generati per x64, x86 e ARM64. Integrità degli installer verificata senza eseguire l’installazione. Avvio portable e apertura di un PDF verificati su x64 e x86)
- [x] [P0] Windows x64, x86 e ARM64 (installatori e ZIP generati. Apertura PDF nella versione portatile su Windows x64, x86 in WOW64 e ARM64 nativo. [Prove desktop](https://github.com/CLIMER-srl/pdf-dot/actions/runs/51167858561))
- [x] [P0] macOS Intel e Apple Silicon (DMG universale generato e apertura PDF verificata su [Apple Silicon](https://github.com/CLIMER-srl/pdf-dot/actions/runs/51167858561/job/158029810432) e [Intel](https://github.com/CLIMER-srl/pdf-dot/actions/runs/51167858561/job/158031987222))
- [x] [P0] Linux x64 e ARM64 (AppImage, DEB e RPM generati. Apertura PDF dalle AppImage estratte su Ubuntu x64 e ARM64 nativi. [Prove desktop](https://github.com/CLIMER-srl/pdf-dot/actions/runs/51167858561))
- [x] [P0] Android e iOS/iPadOS (apertura e condivisione offline su [emulatore Android 16](https://github.com/CLIMER-srl/pdf-dot/actions/runs/51169562688/job/158035593109). AAB non firmato validato in locale. [Dieci prove XCTest](https://github.com/CLIMER-srl/pdf-dot/actions/runs/51167866759/job/158029801460) superate su simulatori iPhone SE e iPad mini)
- [x] [P0] Aggiornamenti opzionali (manuali. Compatibilità e SHA-256 verificati localmente, prova di sostituzione di una versione simulata su Windows portable senza perdita della bozza)
- [x] [P0] GitHub Actions e release automatiche ([workflow desktop](https://github.com/CLIMER-srl/pdf-dot/actions/runs/51167858561) superato, inclusa la verifica dei 13 pacchetti reali e dei checksum. Pubblicazione automatica configurata solo su tag di versione, non eseguita nella prova)
- [ ] [P1] Interfaccia a riga di comando
