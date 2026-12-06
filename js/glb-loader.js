import * as THREE from 'three';
import {
  SYSTEM_CONFIGS,
  OPACITY_STEPS,
  ASSET_PATHS,
  INTERACTION_CONFIG
} from './config.js';
import { AssetManager } from './core/asset-manager.js';
import { getAnatomyMetadataForMesh } from './data/anatomy-metadata.js';

export { SYSTEM_CONFIGS, OPACITY_STEPS };

/**
 * Converti opacità floating-point nello step discreto più vicino
 */
function opacityToStep(opacity) {
  let best = 0;
  let bestDist = Infinity;
  OPACITY_STEPS.forEach((s, i) => {
    const d = Math.abs(s - opacity);
    if (d < bestDist) { bestDist = d; best = i; }
  });
  return best;
}

export class GLBModelLoader {
  constructor(scene, basePosition = new THREE.Vector3(0, 0, 0), eventBus = null) {
    this.scene = scene;
    this.basePosition = basePosition;
    this.eventBus = eventBus;
    this.assetManager = new AssetManager();

    this.rootGroup = new THREE.Group();
    this.rootGroup.position.copy(this.basePosition);
    this.scene.add(this.rootGroup);

    this.materialPool = new Map();
    this.cachedIntersectables = [];
    this._intersectablesDirty = true;

    this.systems = {};
    for (const conf of SYSTEM_CONFIGS) {
      // Step iniziale: visibili all'avvio → 4 (o 1 per pelle); non visibili → 0
      const initStep = conf.defaultVisible
        ? (conf.id === 'pelle_corpo_esterno' ? 1 : 4)
        : 0;

      this.systems[conf.id] = {
        config: conf,
        loaded: false,
        loading: false,
        visible: conf.defaultVisible,
        opacity: conf.defaultOpacity,
        step: initStep,
        group: null,
        meshParts: [],
        pooledMaterials: new Set()
      };
    }

    this.selectedMesh = null;
    this.onStateChangeCallback = null;
  }

  invalidateIntersectablesCache() {
    this._intersectablesDirty = true;
  }

  setStateChangeCallback(cb) {
    this.onStateChangeCallback = cb;
  }

  notifyStateChange() {
    const state = this.getSystemsState();
    if (this.eventBus) {
      this.eventBus.emit('systems:stateChanged', state);
    }
    if (typeof this.onStateChangeCallback === 'function') {
      this.onStateChangeCallback(state);
    }
  }

  getSystemsState() {
    const state = {};
    for (const [id, s] of Object.entries(this.systems)) {
      state[id] = {
        id,
        name: s.config.name,
        fileName: s.config.fileName,
        loaded: s.loaded,
        loading: s.loading,
        visible: s.visible,
        opacity: s.opacity,
        step: s.step,
        pbrColor: s.config.pbrColor,
        credit: s.config.credit,
        skeletonOnly: s.config.skeletonOnly || false
      };
    }
    return state;
  }

  /**
   * Carica i modelli configurati per l'avvio:
   * con preloadAllSystems: false carica solo i 3 apparati principali (scheletrico, muscolare, visceri)
   * e lascia gli altri 6 in caricamento on-demand.
   */
  async initInitialLayers(onProgressAll, onCompleteAll) {
    const initialConfigs = ASSET_PATHS.preloadAllSystems
      ? SYSTEM_CONFIGS
      : SYSTEM_CONFIGS.filter(c => c.initialLoad);
    const total = initialConfigs.length;

    for (let i = 0; i < total; i++) {
      const conf = initialConfigs[i];
      await new Promise((resolve) => {
        this.loadSystem(
          conf.id,
          (percent) => {
            if (onProgressAll) onProgressAll(conf.id, percent, i + 1, total, conf.name);
          },
          () => {
            if (onProgressAll) onProgressAll(conf.id, 100, i + 1, total, conf.name);
            resolve();
          },
          (err) => {
            console.error(`Errore nel caricamento di ${conf.fileName}:`, err);
            resolve();
          }
        );
      });
    }

    if (onCompleteAll) onCompleteAll();
  }

  /**
   * Carica un modello .glb on-demand (o all'avvio)
   */
  loadSystem(systemId, onProgress, onSuccess, onError) {
    const sys = this.systems[systemId];
    if (!sys) return;

    if (sys.loaded) {
      sys.visible = true;
      if (sys.group) sys.group.visible = true;
      this.applySystemOpacity(sys);
      this.invalidateIntersectablesCache();
      this.notifyStateChange();
      if (onSuccess) onSuccess(sys.group);
      return;
    }

    if (sys.loading) return;

    sys.loading = true;
    this.notifyStateChange();

    const fileName = sys.config.fileName;
    const primaryPath = `${ASSET_PATHS.primaryBasePath}${fileName}`;
    const fallbackPath = `${ASSET_PATHS.legacyAliasPath}${fileName}`;

    this.assetManager.loadGLB(primaryPath, fallbackPath, onProgress)
      .then((gltf) => {
        const model = gltf.scene;
        model.position.set(0, 0, 0);
        model.rotation.set(0, 0, 0);
        model.scale.set(1, 1, 1);

        sys.meshParts = [];
        sys.pooledMaterials.clear();
        this.processModelMeshes(model, sys);
        this.applySystemOpacity(sys);

        this.rootGroup.add(model);
        model.visible = sys.visible;

        sys.group = model;
        sys.loaded = true;
        sys.loading = false;

        this.invalidateIntersectablesCache();
        if (this.eventBus && gltf.animations && gltf.animations.length > 0) {
          this.eventBus.emit('systems:gltfLoaded', {
            systemId,
            model,
            animations: gltf.animations
          });
        }
        this.notifyStateChange();
        if (onSuccess) onSuccess(model);
      })
      .catch((err) => {
        console.error(`Impossibile caricare ${fileName}:`, err);
        sys.loading = false;
        sys.visible = false;
        this.invalidateIntersectablesCache();
        this.notifyStateChange();
        if (onError) onError(err);
      });
  }

  /**
   * Filtro di pertinenza anatomica:
   * I file Z-Anatomy contengono mesh cumulative di altri apparati.
   * Questo metodo esclude i duplicati alieni, mantenendo solo le strutture proprie di ciascun apparato.
   */
  isMeshPertinentToSystem(child, config) {
    const matName = (Array.isArray(child.material)
      ? child.material[0]?.name
      : child.material?.name) || '';
    const meshName = child.name || '';
    const mLow = matName.toLowerCase();
    const nLow = meshName.toLowerCase();

    switch (config.id) {
      case 'scheletrico':
        return true;

      case 'giunture':
        if (mLow.includes('bone') || mLow.includes('suture') || mLow.includes('teeth') || mLow.includes('dentine')) {
          return false;
        }
        return mLow.includes('cartilage') || mLow.includes('ligament') ||
               mLow.includes('articular capsule') || mLow.includes('fat') ||
               nLow.includes('ligament') || nLow.includes('cartilage') || nLow.includes('capsule');

      case 'inserzioni_muscolari':
        if (mLow.includes('bone') || mLow.includes('suture') || mLow.includes('teeth') ||
            mLow.includes('dentine') || mLow.includes('cartilage') || mLow.includes('ligament')) {
          return false;
        }
        return mLow.includes('origin') || mLow.includes('end-') ||
               mLow.includes('muscular') || mLow.includes('mastication') ||
               nLow.includes('origin') || nLow.includes('insertion');

      case 'muscolare':
        if (mLow.includes('bone') || mLow.includes('teeth')) return false;
        return true;

      case 'visceri':
        if (mLow.includes('bone') || mLow.includes('teeth')) return false;
        return true;

      case 'sistema_circolatorio':
        if (mLow.includes('bone') || mLow.includes('suture') || mLow.includes('teeth') ||
            mLow.includes('origin') || mLow.includes('end-') || mLow.includes('ligament') ||
            mLow.includes('cartilage') || mLow.includes('trapezius') || mLow.includes('fat')) {
          return false;
        }
        return mLow.includes('artery') || mLow.includes('vein') || mLow.includes('pulmonary') ||
               nLow.includes('artery') || nLow.includes('vein') || nLow.includes('aorta') ||
               nLow.includes('atrium') || nLow.includes('ventricle') || nLow.includes('valv') ||
               nLow.includes('septum') || nLow.includes('heart') || nLow.includes('papillary');

      case 'sistema_linfatico':
        if (mLow.includes('artery') || mLow.includes('vein') || mLow.includes('pulmonary') ||
            mLow.includes('bone') || mLow.includes('suture') || mLow.includes('teeth') ||
            mLow.includes('origin') || mLow.includes('end-') || mLow.includes('ligament') ||
            mLow.includes('cartilage') || mLow.includes('trapezius')) {
          return false;
        }
        return mLow.includes('lymph') || mLow.includes('gland') ||
               nLow.includes('lymph') || nLow.includes('node') || nLow.includes('duct') ||
               nLow.includes('spleen') || nLow.includes('thymus') || nLow.includes('cisterna');

      case 'sistema_nervoso':
        if (mLow.includes('artery') || mLow.includes('vein') || mLow.includes('pulmonary') ||
            mLow.includes('lymph') || mLow.includes('bone') || mLow.includes('suture') ||
            mLow.includes('teeth') || mLow.includes('origin') || mLow.includes('end-') ||
            mLow.includes('ligament') || mLow.includes('cartilage') || mLow.includes('trapezius')) {
          return false;
        }
        return mLow.includes('nerve') || mLow.includes('brain') || mLow.includes('cerebell') ||
               mLow.includes('white matter') || mLow.includes('frontal') || mLow.includes('insula') ||
               mLow.includes('limbic') || mLow.includes('occipital') || mLow.includes('parietal') ||
               mLow.includes('temporal') || mLow.includes('nucleus') || mLow.includes('lcr') ||
               mLow.includes('eye') || mLow.includes('iris') || mLow.includes('cornea') ||
               nLow.includes('nerve') || nLow.includes('brain') || nLow.includes('cerebell') ||
               nLow.includes('cord') || nLow.includes('cortex') || nLow.includes('ganglion') ||
               nLow.includes('plexus') || nLow.includes('optic') || nLow.includes('thalamus') ||
               nLow.includes('tract') || nLow.includes('gyrus') || nLow.includes('sulcus') ||
               nLow.includes('lobe');

      case 'pelle_corpo_esterno':
        if (mLow.includes('bronchi') || mLow.includes('lung') || mLow.includes('intestine') ||
            mLow.includes('peritoneum') || mLow.includes('gallbladder') || mLow.includes('organ') ||
            mLow.includes('mucosa') || mLow.includes('ductus') || mLow.includes('nucleus') ||
            mLow.includes('ligament') || mLow.includes('cartilage') || mLow.includes('fascia')) {
          return false;
        }
        return mLow.includes('skin') || mLow.includes('black') || mLow.includes('nail') ||
               nLow.includes('hair') || nLow.includes('eyelash') || nLow.includes('eyebrow') ||
               nLow.includes('nail') || nLow.includes('head') || nLow.includes('region') ||
               nLow.includes('umbilicus');

      default:
        return true;
    }
  }

  getMaterialPoolKey(sourceMat, config, mesh) {
    const hasVertexColor = !!(mesh && mesh.geometry && mesh.geometry.attributes && mesh.geometry.attributes.color);
    const texKey = sourceMat.map ? `:tex:${sourceMat.map.uuid}` : '';
    const vcKey = hasVertexColor ? ':vc' : '';

    if (config.preserveColors) {
      return `${config.id}:src:${sourceMat.uuid}${vcKey}`;
    }

    const matName = (sourceMat.name || '').toLowerCase();
    let semantic = 'default';

    if (config.id === 'pelle_corpo_esterno') {
      if (matName.includes('black') || matName.includes('hair')) semantic = 'hair';
      else if (matName.includes('nail')) semantic = 'nail';
      else semantic = 'skin';
    } else if (config.id === 'sistema_circolatorio') {
      if (matName.includes('artery') || matName.includes('pulmonary artery')) semantic = 'artery';
      else if (matName.includes('vein') || matName.includes('pulmonary vein')) semantic = 'vein';
      else semantic = 'heart';
    } else if (config.id === 'sistema_nervoso') {
      if (matName.includes('nerve')) semantic = 'nerve';
      else if (matName.includes('brain') || matName.includes('frontal') || matName.includes('cerebell') || matName.includes('lobe')) semantic = 'brain';
      else if (matName.includes('white matter')) semantic = 'white_matter';
      else if (matName.includes('eye') || matName.includes('iris')) semantic = 'eye';
      else semantic = 'nerve_default';
    } else if (config.id === 'inserzioni_muscolari') {
      if (matName.includes('origin')) semantic = 'origin';
      else if (matName.includes('end')) semantic = 'end';
      else semantic = 'tendon';
    } else {
      if (matName.includes('cartilage')) semantic = 'cartilage';
      else if (matName.includes('teeth')) semantic = 'teeth';
      else semantic = 'bone';
    }

    return `${config.id}:${semantic}${vcKey}${texKey}`;
  }

  getPooledMaterial(sourceMat, config, mesh, sys) {
    const key = this.getMaterialPoolKey(sourceMat, config, mesh);
    let pooled = this.materialPool.get(key);
    if (!pooled) {
      pooled = sourceMat.clone();
      this.applyPBRCorrectionToMaterial(pooled, config, mesh);
      pooled.needsUpdate = true;
      this.materialPool.set(key, pooled);
    }
    sys.pooledMaterials.add(pooled);
    return pooled;
  }

  processModelMeshes(model, sys) {
    const config = sys.config;
    const rejectedMeshes = [];
    let partIdx = 1;

    model.traverse((child) => {
      if (!child.isMesh) return;

      const allowShadow = Boolean(config.castShadow);
      child.castShadow = allowShadow;
      child.receiveShadow = allowShadow;

      if (!child.name || child.name.trim() === '') {
        child.name = `${config.name} ${partIdx++}`;
      }

      // Filtra le mesh non pertinenti / duplicate
      const isPertinent = this.isMeshPertinentToSystem(child, config);
      if (!isPertinent) {
        child.visible = false;
        child.userData.excludeFromRaycast = true;
        rejectedMeshes.push(child);
        return;
      }

      // Assegna materiali condivisi dal pool semantico (riduce draw calls e allocazioni GPU)
      if (child.material) {
        if (Array.isArray(child.material)) {
          child.material = child.material.map(m => this.getPooledMaterial(m, config, child, sys));
        } else {
          child.material = this.getPooledMaterial(child.material, config, child, sys);
        }
        child.userData.originalMaterial = child.material;
      }

      child.userData.systemId = config.id;
      child.userData.systemName = config.name;
      child.userData.anatomyMeta = getAnatomyMetadataForMesh(child.name, config.id);
      child.userData.excludeFromRaycast = false;

      // Salva trasformazione iniziale per Reset (Tasto R)
      child.userData.initialTransform = {
        position: child.position.clone(),
        rotation: child.rotation.clone(),
        quaternion: child.quaternion.clone(),
        scale: child.scale.clone()
      };

      sys.meshParts.push(child);
    });

    // Libera immediatamente dalla memoria GPU le geometrie duplicate scartate
    for (const rejected of rejectedMeshes) {
      if (rejected.geometry && typeof rejected.geometry.dispose === 'function') {
        rejected.geometry.dispose();
      }
      if (rejected.parent) {
        rejected.parent.remove(rejected);
      }
    }
  }

  applyPBRCorrectionToMaterial(mat, config, mesh = null) {
    if (!mat) return;

    // Disattiva l'emissive bianco di default di Blender (1, 1, 1) per mostrare subito il colore reale PBR
    if (mat.emissive) {
      mat.emissive.setHex(0x000000);
      mat.emissiveIntensity = 0.0;
    }

    const hasVertexColor = !!(mesh && mesh.geometry && mesh.geometry.attributes && mesh.geometry.attributes.color);
    const isPureWhite = !mat.map && mat.color &&
      mat.color.r >= 0.90 && mat.color.g >= 0.90 && mat.color.b >= 0.90;

    const matName = (mat.name || '').toLowerCase();

    // 1. Supporto Vertex Colors (es. Pelle Z-Anatomy con dettagli anatomici sfumati)
    if (hasVertexColor) {
      mat.vertexColors = true;
      mat.color.setHex(0xffffff); // Il bianco neutro preserva i colori del vertice senza scurirli
      mat.roughness = config.roughness || 0.50;
      mat.metalness = 0.0;
    } else if (config.id === 'pelle_corpo_esterno') {
      if (matName.includes('black') || matName.includes('hair')) {
        mat.color.setHex(0x221814); // Capelli, ciglia e sopracciglia scure
      } else if (matName.includes('nail')) {
        mat.color.setHex(0xe5b8a8); // Unghie
      } else {
        mat.color.setHex(config.pbrColor); // Incarnato realistico
      }
      mat.roughness = config.roughness;
      mat.metalness = 0.0;
    } else if (config.id === 'sistema_circolatorio') {
      if (matName.includes('artery') || matName.includes('pulmonary artery')) {
        mat.color.setHex(0xe11d48); // Rosso vivo arterioso
      } else if (matName.includes('vein') || matName.includes('pulmonary vein')) {
        mat.color.setHex(0x2563eb); // Blu vivo venoso
      } else {
        mat.color.setHex(0xb91c1c); // Cavità o tessuto cardiaco
      }
      mat.roughness = config.roughness || 0.35;
      mat.metalness = 0.0;
    } else if (config.id === 'sistema_linfatico') {
      mat.color.setHex(config.pbrColor); // Verde brillante linfatico
      mat.roughness = config.roughness || 0.40;
      mat.metalness = 0.0;
    } else if (config.id === 'sistema_nervoso') {
      if (matName.includes('nerve')) {
        mat.color.setHex(config.pbrColor); // Giallo anatomico per i nervi
      } else if (matName.includes('brain') || matName.includes('frontal') || matName.includes('cerebell') || matName.includes('lobe')) {
        mat.color.setHex(0xdfba9e); // Tessuto cerebrale e corteccia
      } else if (matName.includes('white matter')) {
        mat.color.setHex(0xf3ede2); // Sostanza bianca
      } else if (matName.includes('eye') || matName.includes('iris')) {
        mat.color.setHex(0x38bdf8); // Occhi
      } else {
        mat.color.setHex(config.pbrColor);
      }
      mat.roughness = config.roughness || 0.40;
      mat.metalness = 0.0;
    } else if (config.id === 'inserzioni_muscolari') {
      if (matName.includes('origin')) {
        mat.color.setHex(0xd93838); // Origini muscolari rosse
      } else if (matName.includes('end')) {
        mat.color.setHex(0x2563eb); // Inserzioni terminali blu
      } else {
        mat.color.setHex(config.pbrColor);
      }
      mat.roughness = config.roughness;
      mat.metalness = 0.0;
    } else if (config.preserveColors) {
      // Sistema muscolare e organi: preserva colori e texture originali Z-Anatomy
      mat.metalness = 0.0;
      mat.roughness = Math.max(mat.roughness || 0, 0.45);
      if (isPureWhite && config.pbrColor) {
        mat.color.setHex(config.pbrColor);
      }
    } else {
      // Scheletrico e giunture
      if (isPureWhite || mat.color.getHex() === 0xffffff || config.id === 'scheletrico' || config.id === 'giunture') {
        if (matName.includes('cartilage')) {
          mat.color.setHex(0xb5c9d6); // Azzurro cartilagine
        } else if (matName.includes('teeth')) {
          mat.color.setHex(0xf0ede6); // Denti
        } else {
          mat.color.setHex(config.pbrColor); // Avorio caldo per le ossa
        }
        mat.roughness = config.roughness;
        mat.metalness = config.metalness || 0.0;
      } else {
        mat.metalness = 0.0;
        mat.roughness = Math.max(mat.roughness || 0, 0.40);
      }
    }

    // Configurazione trasparenza e buffer di profondità
    if (config.id === 'pelle_corpo_esterno') {
      mat.transparent = true;
      mat.opacity = config.defaultOpacity;
      mat.depthWrite = false;
    } else {
      mat.transparent = false;
      mat.opacity = 1.0;
      mat.depthWrite = true;
    }

    if (mat.map) mat.map.needsUpdate = true;
    mat.needsUpdate = true;
  }

  /**
   * Imposta lo step discreto di visibilità/opacità di un apparato (non scheletrico).
   * step: 0=Off, 1=25%, 2=50%, 3=75%, 4=100%
   */
  setSystemStep(systemId, step) {
    const sys = this.systems[systemId];
    if (!sys || sys.config.skeletonOnly) return;

    const clampedStep = Math.max(0, Math.min(4, step));
    sys.step = clampedStep;
    const opacity = OPACITY_STEPS[clampedStep];
    sys.visible = (clampedStep > 0);
    sys.opacity = opacity;

    if (sys.visible && !sys.loaded && !sys.loading) {
      this.loadSystem(systemId);
      return;
    }

    if (sys.group) sys.group.visible = sys.visible;
    this.applySystemOpacity(sys);
    this.invalidateIntersectablesCache();
    this.notifyStateChange();
  }

  setSystemVisibility(systemId, visible) {
    const sys = this.systems[systemId];
    if (!sys) return;

    sys.visible = visible;

    if (visible && !sys.loaded) {
      this.loadSystem(systemId);
    } else if (sys.group) {
      sys.group.visible = visible;
      this.invalidateIntersectablesCache();
      this.notifyStateChange();
    } else {
      this.invalidateIntersectablesCache();
      this.notifyStateChange();
    }
  }

  setSystemOpacity(systemId, opacity) {
    const sys = this.systems[systemId];
    if (!sys) return;
    sys.opacity = THREE.MathUtils.clamp(opacity, 0.0, 1.0);
    sys.step = opacityToStep(sys.opacity);
    this.applySystemOpacity(sys);
    this.invalidateIntersectablesCache();
    this.notifyStateChange();
  }

  applySystemOpacity(sys) {
    if (!sys) return;
    const op = sys.opacity;
    const isFullOpaque = (op >= 0.999);

    const updateMat = (mat) => {
      if (!mat) return;
      if (isFullOpaque) {
        mat.transparent = false;
        mat.opacity = 1.0;
        mat.depthWrite = true;
      } else {
        mat.transparent = true;
        mat.opacity = op;
        mat.depthWrite = false;
      }
      mat.needsUpdate = true;
    };

    sys.pooledMaterials.forEach(updateMat);

    // Sincronizza eventuale clone temporaneo della mesh evidenziata se appartiene a questo apparato
    if (this.selectedMesh && this.selectedMesh.userData.systemId === sys.config.id && this.selectedMesh.userData._highlightMat) {
      const hm = this.selectedMesh.userData._highlightMat;
      if (Array.isArray(hm)) hm.forEach(updateMat);
      else updateMat(hm);
    }
  }

  getIntersectableObjects() {
    if (!this._intersectablesDirty) {
      return this.cachedIntersectables;
    }

    const list = [];
    for (const sys of Object.values(this.systems)) {
      if (sys.loaded && sys.visible && sys.group && sys.opacity > 0.05) {
        for (let i = 0; i < sys.meshParts.length; i++) {
          const m = sys.meshParts[i];
          if (!m.userData.excludeFromRaycast) {
            list.push(m);
          }
        }
      }
    }
    this.cachedIntersectables = list;
    this._intersectablesDirty = false;
    return this.cachedIntersectables;
  }

  highlightPart(partIdOrMesh, isSelected = false) {
    this.clearHighlight();

    let targetMesh = null;
    if (typeof partIdOrMesh === 'string') {
      for (const sys of Object.values(this.systems)) {
        const found = sys.meshParts.find(m => m.name === partIdOrMesh);
        if (found) { targetMesh = found; break; }
      }
    } else if (partIdOrMesh && partIdOrMesh.isMesh) {
      targetMesh = partIdOrMesh;
    }

    if (targetMesh && targetMesh.userData.originalMaterial) {
      this.selectedMesh = targetMesh;

      if (!targetMesh.userData._highlightMat) {
        const orig = targetMesh.userData.originalMaterial;
        targetMesh.userData._highlightMat = Array.isArray(orig)
          ? orig.map(m => m.clone())
          : orig.clone();
      }

      const origMat = targetMesh.userData.originalMaterial;
      const hlMat = targetMesh.userData._highlightMat;
      const syncAndTint = (h, o) => {
        if (!h) return;
        if (o) {
          h.transparent = o.transparent;
          h.opacity = o.opacity;
          h.depthWrite = o.depthWrite;
        }
        if (h.emissive) {
          h.emissive.setHex(
            isSelected ? INTERACTION_CONFIG.highlightSelectedHex : INTERACTION_CONFIG.highlightHoverHex
          );
          h.emissiveIntensity = isSelected
            ? INTERACTION_CONFIG.highlightSelectedIntensity
            : INTERACTION_CONFIG.highlightHoverIntensity;
        }
        h.needsUpdate = true;
      };

      if (Array.isArray(hlMat)) {
        hlMat.forEach((h, idx) => syncAndTint(h, Array.isArray(origMat) ? origMat[idx] : origMat));
      } else {
        syncAndTint(hlMat, Array.isArray(origMat) ? origMat[0] : origMat);
      }

      targetMesh.material = hlMat;
    }
  }

  clearHighlight() {
    if (this.selectedMesh && this.selectedMesh.userData.originalMaterial) {
      this.selectedMesh.material = this.selectedMesh.userData.originalMaterial;
    }
    this.selectedMesh = null;
  }

  unloadSystem(systemId) {
    const sys = this.systems[systemId];
    if (!sys || !sys.loaded || !sys.group) return;

    if (this.selectedMesh && this.selectedMesh.userData.systemId === systemId) {
      this.clearHighlight();
    }

    for (const mesh of sys.meshParts) {
      if (mesh.userData._highlightMat) {
        const hm = mesh.userData._highlightMat;
        if (Array.isArray(hm)) hm.forEach(m => AssetManager.disposeMaterial(m));
        else AssetManager.disposeMaterial(hm);
        mesh.userData._highlightMat = null;
      }
    }

    AssetManager.disposeObject3D(sys.group, { disposeMaterials: false });
    sys.pooledMaterials.forEach(mat => AssetManager.disposeMaterial(mat));
    for (const [k, v] of this.materialPool.entries()) {
      if (sys.pooledMaterials.has(v)) {
        this.materialPool.delete(k);
      }
    }

    sys.pooledMaterials.clear();
    sys.meshParts = [];
    sys.group = null;
    sys.loaded = false;
    sys.visible = false;
    sys.step = 0;

    this.invalidateIntersectablesCache();
    this.notifyStateChange();
  }

  dispose() {
    for (const id of Object.keys(this.systems)) {
      this.unloadSystem(id);
    }
    if (this.rootGroup.parent) {
      this.rootGroup.parent.remove(this.rootGroup);
    }
  }

  resetAllTransforms() {
    let count = 0;
    for (const sys of Object.values(this.systems)) {
      if (sys.meshParts) {
        sys.meshParts.forEach(mesh => {
          if (mesh.userData.initialTransform) {
            mesh.position.copy(mesh.userData.initialTransform.position);
            mesh.rotation.copy(mesh.userData.initialTransform.rotation);
            mesh.quaternion.copy(mesh.userData.initialTransform.quaternion);
            mesh.scale.copy(mesh.userData.initialTransform.scale);
            count++;
          }
        });
      }
    }
    return count;
  }
}
