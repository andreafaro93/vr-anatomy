# Architettura Tecnica — `vr-anatomy`

Applicazione 3D & WebXR modulare basata su **Three.js `0.160.0`** (via CDN `importmap`) senza dipendenze Node.js.

---

## Struttura dei Moduli (`vr-anatomy/js/`)

| Modulo | Responsabilità |
|---|---|
| `config.js` | Configurazione centralizzata: renderer, camera, `OrbitControls`, scena laboratorio, costanti di interazione, pannelli VR, `ASSET_PATHS` (`preloadAllSystems`), `SYSTEM_CONFIGS`. |
| `app.js` | *Composition Root*: inizializza Three.js/WebXR, `EventBus`, `UpdateManager`, `AnimationManager`, scena, loader, controller UI e gestione ombre on-demand. |
| `core/event-bus.js` | Pub/Sub leggero (`on`, `once`, `off`, `emit`) per disaccoppiare input, scena 3D, HUD DOM e pannelli 3D VR. |
| `core/update-manager.js` | Registro centrale `Tick / Delta` eseguito dal `renderLoop` con `delta` clampato (`maxDelta = 0.1s`) e priorità ordinata. |
| `core/asset-manager.js` | Caricamento GLB con deduplicazione delle richieste concorrenti (`inFlightLoads`) e cleanup memoria (`disposeMaterial`, `disposeObject3D`). |
| `animation/animation-manager.js` | Gestore unificato per animazioni procedurali/tween e clip native GLTF (`THREE.AnimationMixer`), con API uniforme (`play`, `pause`, `setSpeed`, `seek`, `reset`). |
| `glb-loader.js` | Gestisce i 9 apparati Z-Anatomy, filtro di pertinenza con `dispose` immediato dei duplicati, *material pooling* semantico, cache raycast e highlight tramite swap temporaneo. |
| `interaction-manager.js` | Gestione input Desktop (Mouse), Touch (Multi-touch, Tap/Drag, Modi Touch) e WebXR (controller laser/grip/thumbstick) a **zero allocazioni per frame**. |
| `lab-scene.js` | Ambiente laboratorio 3D: luci cliniche, pedana, griglia e campo particellare. |
| `vr-ui-panel.js` | Pannelli 3D interattivi in WebXR (`VRLayersPanel`, `VRMedicalPanel`) basati su `CanvasTexture`. |
| `data/anatomy-metadata.js` | Registro *metadata-driven* per associare pattern anatomici e future `animations: []` agli apparati/organi. |
| `ui/hud-controller.js` | UI DOM principale (pannello 9 apparati, scheda Wikipedia IT, drawer/bottom-sheet mobile). |
| `ui/touch-ui-controller.js` | Barra flottante comandi touch (`#touch-controls-bar`). |
| `ui/tutorial-controller.js` | Modal tutorial con rilevamento automatico dispositivo (`mouse`, `touch`, `vr`). |
| `services/tts-service.js` | Sintesi vocale Web Speech API. |
| `wikipedia-service.js` | Client REST Wikipedia EN→IT con cache locale. |

---

## Catalogo Eventi (`EventBus`)

- `systems:stateChanged` — Emesso da `GLBModelLoader` al caricamento o cambio visibilità/opacità di un apparato.
- `systems:gltfLoaded` — Emesso quando un `.glb` contiene clip `gltf.animations` native (`AnimationManager` le registra in automatico).
- `organ:selected` — Emesso da `InteractionManager` alla selezione di una mesh (`{ data, mesh }`).
- `organ:wikiLoaded` — Emesso da `HUDController` quando i dati Wikipedia IT sono pronti per il `VRMedicalPanel`.
- `input:typeChanged` — Emesso al cambio dinamico tra `'mouse'` e `'touch'`.
- `scene:meshTransformed` / `scene:transformsReset` — Emessi al termine di manipolazioni 3D o reset posizioni (usati anche per aggiornare la shadow map in VR).
- `shadow:continuous` — `{ reason, active }`: riattiva `renderer.shadowMap.autoUpdate` in WebXR mentre è in corso un'animazione.
- `animation:play`, `animation:pause`, `animation:toggle`, `animation:speed`, `animation:seek`, `animation:reset`, `animation:stateChanged`.

---

## Come Aggiungere una Nuova Animazione

### Opzione A: Animazione Procedurale (es. Battito Cardiaco, Respirazione, Vista Esplosa)

1. **Dichiara i metadati** in `js/data/anatomy-metadata.js` nell'array `animations`:
   ```js
   cuore: {
     id: 'cuore',
     match: /heart|ventricle|atrium/i,
     systemId: 'sistema_circolatorio',
     animations: [
       { id: 'heartbeat', label: 'Battito Cardiaco', type: 'procedural', defaultSpeed: 1.0 }
     ]
   }
   ```
2. **Registra la traccia** in `AnimationManager` (dopo il caricamento del sistema o all'avvio):
   ```js
   animationManager.registerProcedural('heartbeat', {
     label: 'Battito Cardiaco',
     systemId: 'sistema_circolatorio',
     duration: 0.85, // ~70 bpm
     loop: true,
     targetResolver: () => {
       const sys = glbLoader.systems.sistema_circolatorio;
       return sys ? sys.meshParts.filter(m => /heart|ventricle|atrium/i.test(m.name)) : [];
     },
     onUpdate: (_delta, elapsed, _progress, targets) => {
       const pulse = 1 + Math.sin(elapsed * Math.PI * 2 / 0.85) * 0.03;
       for (let i = 0; i < targets.length; i++) {
         targets[i].scale.setScalar(pulse);
       }
     },
     onReset: (targets) => {
       if (!targets) return;
       for (let i = 0; i < targets.length; i++) {
         if (targets[i].userData.initialTransform) {
           targets[i].scale.copy(targets[i].userData.initialTransform.scale);
         }
       }
     }
   });
   ```
3. **Controlla l'animazione** da qualsiasi bottone UI o evento tramite `EventBus` o API diretta:
   ```js
   eventBus.emit('animation:play', 'heartbeat');
   eventBus.emit('animation:speed', { id: 'heartbeat', factor: 1.5 });
   eventBus.emit('animation:pause', 'heartbeat');
   eventBus.emit('animation:reset', 'heartbeat');
   ```
   > `AnimationManager` emette automaticamente `shadow:continuous` per mantenere aggiornate le ombre in VR solo mentre la traccia è attiva.

### Opzione B: Animazione Nativa da File `.glb` (Blender / Rig)

Esportando un `.glb` con clip di animazione incluse, `GLBModelLoader` emette automaticamente `systems:gltfLoaded` e `AnimationManager` registra ogni clip come `${systemId}:${clip.name}`. Puoi avviarla subito con `animationManager.play('visceri:BreathingClip')`.

---

## Linee Guida Performance WebXR

- **Zero allocazioni in `UpdateManager`**: all'interno di callback `onUpdate` / `update`, evitare `new THREE.Vector3()`, `.clone()` o `.filter()` ad ogni frame; usare oggetti pre-allocati.
- **Materiali**: usare sempre i materiali condivisi di `GLBModelLoader`; non clonare materiali per singole mesh se non per l'highlight temporaneo.
- **Cleanup**: usare `AssetManager.disposeObject3D()` quando si scarica un gruppo o un pannello 3D.
