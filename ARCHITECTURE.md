# Architettura Tecnica — `vr-anatomy`

Applicazione 3D & WebXR modulare basata su **Three.js `0.160.0`** (via CDN `importmap`) senza dipendenze Node.js.

---

## Struttura dei Moduli (`vr-anatomy/js/`)

| Modulo | Responsabilità |
|---|---|
| `config.js` | Configurazione centralizzata: renderer, camera, `OrbitControls`, scena laboratorio, costanti di interazione, pannelli VR, `ASSET_PATHS` (`preloadAllSystems`), `PEELING_LEVELS`, `SYSTEM_CONFIGS` (6 Apparati + 7 Sistemi). |
| `app.js` | *Composition Root*: inizializza Three.js/WebXR, `EventBus`, `UpdateManager`, `AnimationManager`, `WikiService`, `OrganIndex`, scena, loader, controller UI e isolamento organi. |
| `core/event-bus.js` | Pub/Sub leggero (`on`, `once`, `off`, `emit`) per disaccoppiare input, scena 3D, HUD DOM e pannelli 3D VR. |
| `core/update-manager.js` | Registro centrale `Tick / Delta` eseguito dal `renderLoop` con `delta` clampato (`maxDelta = 0.1s`) e priorità ordinata. |
| `core/asset-manager.js` | Caricamento GLB con deduplicazione delle richieste concorrenti (`inFlightLoads`) e cleanup memoria (`disposeMaterial`, `disposeObject3D`). |
| `animation/animation-manager.js` | Gestore unificato per animazioni procedurali/tween e clip native GLTF (`THREE.AnimationMixer`), con API uniforme (`play`, `pause`, `setSpeed`, `seek`, `reset`). |
| `glb-loader.js` | Carica i `.glb` Z-Anatomy, partiziona `visceri.glb` nei 5 gruppi reali, espone cavità/valvole cardiache in `apparato_cardiovascolare`, gestisce i 3 strati del *Sistema Muscolare* (`Superficiali`, `Intermedi`, `Profondi`), il *Peeling* di profondità (`1.0–5.0`), il *Ghost 20%* esterno e l'isolamento (`isolateOrgan` / `exitIsolation` con Ghost 5%). |
| `interaction-manager.js` | Gestione input Desktop (Mouse), Touch (Multi-touch, Tap/Drag, Modi Touch) e WebXR (laser/grip/thumbstick) a **zero allocazioni per frame**, inclusi `focusCameraOnBox` e `restoreCameraFocus`. |
| `lab-scene.js` | Ambiente laboratorio 3D: luci cliniche, pedana, griglia e campo particellare. |
| `vr-ui-panel.js` | Pannelli 3D interattivi in WebXR (`VRLayersPanel` con tab *Apparati*, *Sistemi*, *Organi / Isola* e controllo *Peeling*; `VRMedicalPanel`). |
| `data/anatomy-metadata.js` | Metadati estensibili: `category: 'apparato' \| 'sistema'`, regole `classifyVisceralMesh()`, classificatore 3 strati muscolari `classifyMuscleLayer()`, macro-voci e `animations: []`. |
| `data/organ-index.js` | Indice piatto di ricerca (`OrganIndex`) su mesh caricate + catalogo `organ-wiki.json` con sinonimi italiani/EN/latini e supporto on-demand. |
| `data/organ-wiki.json` | Wiki interna modificabile a mano con chiavi per tutti gli organi mappati dai `.glb`. |
| `services/wiki-service.js` | Risolve `organ-wiki.json` con priorità per pannello informativo e TTS, ricadendo su Wikipedia IT (`wikipedia-service.js`) se i campi locali sono vuoti (`""`). |
| `services/tts-service.js` | Sintesi vocale Web Speech API. |
| `ui/hud-controller.js` | UI DOM principale (ricerca con autocompletamento, slider Peeling, tab Apparati/Sistemi, sottostrati muscolari, scheda Wikipedia/Wiki interna, drawer/bottom-sheet mobile). |
| `ui/touch-ui-controller.js` | Barra flottante comandi touch (`#touch-controls-bar`). |
| `ui/tutorial-controller.js` | Modal tutorial con rilevamento automatico dispositivo (`mouse`, `touch`, `vr`). |

---

## Compilazione e Validazione Manuale di `js/data/organ-wiki.json`

Il file [organ-wiki.json](file:///c:/Antigravity/tracciare%20spese%20mensili/vr-anatomy/js/data/organ-wiki.json) contiene tutte le chiavi normalizzate estratte dai 9 `.glb` (es. `"cuore"`, `"polmoni"`, `"stomach"`, `"femur"`). Finché i campi descrittivi restano `""`, l'app interroga automaticamente **Wikipedia IT** come fallback.

### Schema di ciascuna voce
```json
"stomach": {
  "title": "Stomaco",
  "category": "Apparato Digerente",
  "summary": "Breve descrizione introduttiva mostrata in cima al pannello.",
  "anatomy": "Rapporti anatomici, porzioni (fondo, corpo, piloro) e struttura.",
  "physiology": "Funzioni digestive, secrezione gastrica e motilità.",
  "ttsText": "Testo opzionale ottimizzato per la sintesi vocale (Pulsante Ascolta)."
}
```
- **Priorità visualizzazione (`WikiService`)**: se almeno uno tra `summary`, `anatomy` o `physiology` non è vuoto, la scheda locale sostituisce Wikipedia. Se `ttsText` è compilato viene usato direttamente dal pulsante **Ascolta Descrizione**; altrimenti vengono letti in sequenza `title`, `summary`, `anatomy` e `physiology`.
- **Chiavi**: mantenere i nomi delle chiavi in minuscolo `snake_case` senza suffissi laterali `.l`/`.r` (es. `"kidney"` copre sia *Kidney.l* sia *Kidney.r*).
- **Codifica**: salvare sempre in **UTF-8**.

### Comando di validazione rapida (PowerShell)
Dopo qualsiasi modifica manuale a `organ-wiki.json`, esegui nella cartella principale del progetto:
```powershell
$w = Get-Content 'vr-anatomy\js\data\organ-wiki.json' -Raw -Encoding UTF8 | ConvertFrom-Json
$keys = ($w | Get-Member -MemberType NoteProperty).Name
$bad = $keys | Where-Object { $e = $w.$_; $null -eq $e.title -or $null -eq $e.category -or $null -eq $e.summary -or $null -eq $e.anatomy -or $null -eq $e.physiology -or $null -eq $e.ttsText }
Write-Host "Voci totali: $($keys.Count) | Errori schema: $($bad.Count)"
```
Se `ConvertFrom-Json` non segnala errori di sintassi (virgole finali mancanti o virgolette non escapate `\"`) ed `Errori schema: 0`, il file è valido.

---

## Catalogo Eventi (`EventBus`)

- `systems:stateChanged`, `systems:gltfLoaded`, `wiki:loaded`
- `organ:selected`, `organ:wikiLoaded`, `organ:isolateRequested`, `organ:exitIsolationRequested`
- `scene:meshTransformed`, `scene:transformsReset`, `scene:peelingChanged`, `scene:isolationChanged`, `shadow:continuous`
- `input:typeChanged`
- `animation:play`, `animation:pause`, `animation:toggle`, `animation:speed`, `animation:seek`, `animation:reset`, `animation:stateChanged`

---

## Come Aggiungere una Nuova Animazione

1. Dichiara i metadati nella voce corrispondente di `js/data/anatomy-metadata.js` dentro `animations: []`.
2. Registra una traccia procedurale con `animationManager.registerProcedural(id, { targetResolver, onUpdate, onReset, duration, loop })` oppure esporta clip `.glb` che `GLBModelLoader` registra automaticamente tramite `systems:gltfLoaded`.
3. Aziona con `eventBus.emit('animation:play', id)` (le ombre in VR passano automaticamente ad aggiornamento continuo tramite `shadow:continuous` mentre l'animazione è in corso).
