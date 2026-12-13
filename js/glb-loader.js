import * as THREE from 'three';
import {
  SYSTEM_CONFIGS,
  OPACITY_STEPS,
  ASSET_PATHS,
  INTERACTION_CONFIG
} from './config.js';
import { AssetManager } from './core/asset-manager.js';
import {
  classifyVisceralMesh,
  classifyMuscleLayer,
  getAnatomyMetadataForMesh
} from './data/anatomy-metadata.js';

export { SYSTEM_CONFIGS, OPACITY_STEPS };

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
    this._visceriLoadPromise = null;

    // Stato modalità Peeling & Isolamento Organo
    this.currentPeelingDepth = 5.0;
    this.isolationState = {
      active: false,
      ghostMode: false,
      organKey: null,
      organTitle: '',
      isolatedSet: new Set(),
      snapshot: null
    };

    this._isolationGhostMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.75,
      metalness: 0.0,
      transparent: true,
      opacity: INTERACTION_CONFIG.ghostOpacityIsolation,
      depthWrite: false
    });

    this.systems = {};
    for (const conf of SYSTEM_CONFIGS) {
      const initStep = conf.defaultVisible
        ? (conf.id === 'apparato_tegumentario' ? 1 : 4)
        : 0;

      const sysObj = {
        config: conf,
        loaded: false,
        loading: false,
        visible: conf.defaultVisible,
        opacity: conf.defaultOpacity,
        step: initStep,
        customOpacityLabel: null,
        group: null,
        meshParts: [],
        pooledMaterials: new Set(),
        subLayers: null
      };

      if (conf.hasMuscleSubLayers) {
        sysObj.subLayers = {
          1: { id: 1, name: 'Superficiali', visible: conf.defaultVisible, opacity: 1.0, meshes: [], pooledMaterials: new Set() },
          2: { id: 2, name: 'Intermedi', visible: conf.defaultVisible, opacity: 1.0, meshes: [], pooledMaterials: new Set() },
          3: { id: 3, name: 'Profondi', visible: conf.defaultVisible, opacity: 1.0, meshes: [], pooledMaterials: new Set() }
        };
      }

      this.systems[conf.id] = sysObj;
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
      let subLayersState = null;
      if (s.subLayers) {
        subLayersState = {};
        for (const [k, sl] of Object.entries(s.subLayers)) {
          subLayersState[k] = {
            id: sl.id,
            name: sl.name,
            visible: sl.visible,
            opacity: sl.opacity,
            count: sl.meshes.length
          };
        }
      }

      state[id] = {
        id,
        name: s.config.name,
        category: s.config.category,
        fileName: s.config.fileName,
        loaded: s.loaded,
        loading: s.loading,
        visible: s.visible,
        opacity: s.opacity,
        step: s.step,
        customOpacityLabel: s.customOpacityLabel,
        pbrColor: s.config.pbrColor,
        credit: s.config.credit,
        skeletonOnly: s.config.skeletonOnly || false,
        hasMuscleSubLayers: Boolean(s.config.hasMuscleSubLayers),
        subLayers: subLayersState
      };
    }
    return state;
  }

  /**
   * Carica i file GLB iniziali (evitando di scaricare visceri.glb 5 volte).
   */
  async initInitialLayers(onProgressAll, onCompleteAll) {
    const initialConfigs = ASSET_PATHS.preloadAllSystems
      ? SYSTEM_CONFIGS
      : SYSTEM_CONFIGS.filter(c => c.initialLoad);

    // Deduplica per fileName così visceri.glb viene contato una sola volta nel loader iniziale
    const uniqueFileReps = [];
    const seenFiles = new Set();
    for (const conf of initialConfigs) {
      if (!seenFiles.has(conf.fileName)) {
        seenFiles.add(conf.fileName);
        uniqueFileReps.push(conf);
      }
    }

    const total = uniqueFileReps.length;
    for (let i = 0; i < total; i++) {
      const conf = uniqueFileReps[i];
      await this.loadSystem(
        conf.id,
        (percent) => {
          if (onProgressAll) onProgressAll(conf.id, percent, i + 1, total, conf.name);
        },
        () => {
          if (onProgressAll) onProgressAll(conf.id, 100, i + 1, total, conf.name);
        },
        (err) => {
          console.error(`Errore nel caricamento di ${conf.fileName}:`, err);
        }
      );
    }

    if (onCompleteAll) onCompleteAll();
  }

  /**
   * Carica un sistema o apparato (supporta caricamento condiviso di visceri.glb nei 5 gruppi reali).
   */
  loadSystem(systemId, onProgress, onSuccess, onError) {
    const sys = this.systems[systemId];
    if (!sys) return Promise.resolve(null);

    if (sys.config.fileName === 'visceri.glb') {
      return this.loadSharedVisceriGLB(systemId, onProgress, onSuccess, onError);
    }

    if (sys.loaded) {
      if (sys.group) sys.group.visible = sys.visible;
      this.applySystemOpacity(sys);
      this.invalidateIntersectablesCache();
      this.notifyStateChange();
      if (onSuccess) onSuccess(sys.group);
      return Promise.resolve(sys.group);
    }

    if (sys.loading && sys._loadPromise) {
      return sys._loadPromise;
    }

    sys.loading = true;
    this.notifyStateChange();

    const fileName = sys.config.fileName;
    const primaryPath = `${ASSET_PATHS.primaryBasePath}${fileName}`;
    const fallbackPath = `${ASSET_PATHS.legacyAliasPath}${fileName}`;

    sys._loadPromise = this.assetManager.loadGLB(primaryPath, fallbackPath, onProgress)
      .then((gltf) => {
        const model = gltf.scene;
        model.position.set(0, 0, 0);
        model.rotation.set(0, 0, 0);
        model.scale.set(1, 1, 1);

        sys.meshParts = [];
        sys.pooledMaterials.clear();
        if (sys.subLayers) {
          for (const sl of Object.values(sys.subLayers)) {
            sl.meshes = [];
            sl.pooledMaterials.clear();
          }
        }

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
        return model;
      })
      .catch((err) => {
        console.error(`Impossibile caricare ${fileName}:`, err);
        sys.loading = false;
        sys.visible = false;
        this.invalidateIntersectablesCache();
        this.notifyStateChange();
        if (onError) onError(err);
        return null;
      });

    return sys._loadPromise;
  }

  /**
   * Scarica e processa visceri.glb UNA sola volta ripartendo le 117 mesh nei 5 gruppi virtuali reali.
   */
  loadSharedVisceriGLB(requestedSystemId, onProgress, onSuccess, onError) {
    const visceralIds = SYSTEM_CONFIGS
      .filter(c => c.fileName === 'visceri.glb')
      .map(c => c.id);

    const reqSys = this.systems[requestedSystemId];
    if (reqSys && reqSys.loaded) {
      if (reqSys.group) reqSys.group.visible = reqSys.visible;
      this.applySystemOpacity(reqSys);
      this.invalidateIntersectablesCache();
      this.notifyStateChange();
      if (onSuccess) onSuccess(reqSys.group);
      return Promise.resolve(reqSys.group);
    }

    if (this._visceriLoadPromise) {
      return this._visceriLoadPromise.then(() => {
        const s = this.systems[requestedSystemId];
        if (s && s.group) s.group.visible = s.visible;
        if (onSuccess) onSuccess(s?.group || null);
        return s?.group || null;
      });
    }

    for (const id of visceralIds) {
      this.systems[id].loading = true;
    }
    this.notifyStateChange();

    const primaryPath = `${ASSET_PATHS.primaryBasePath}visceri.glb`;
    const fallbackPath = `${ASSET_PATHS.legacyAliasPath}visceri.glb`;

    this._visceriLoadPromise = this.assetManager.loadGLB(primaryPath, fallbackPath, onProgress)
      .then((gltf) => {
        const model = gltf.scene;
        model.position.set(0, 0, 0);
        model.rotation.set(0, 0, 0);
        model.scale.set(1, 1, 1);
        model.updateMatrixWorld(true);

        // Crea i 5 sottogruppi virtuali
        for (const id of visceralIds) {
          const s = this.systems[id];
          s.group = new THREE.Group();
          s.group.name = s.config.name;
          s.meshParts = [];
          s.pooledMaterials.clear();
        }

        const collectedMeshes = [];
        const rejectedMeshes = [];
        let partIdx = 1;

        model.traverse((child) => {
          if (!child.isMesh) return;
          if (!child.name || child.name.trim() === '') {
            child.name = `Visceri ${partIdx++}`;
          }
          const mLow = (Array.isArray(child.material) ? child.material[0]?.name : child.material?.name || '').toLowerCase();
          if (mLow.includes('bone') || mLow.includes('teeth')) {
            rejectedMeshes.push(child);
            return;
          }
          collectedMeshes.push(child);
        });

        for (const child of collectedMeshes) {
          const targetSysId = classifyVisceralMesh(child.name);
          const targetSys = this.systems[targetSysId] || this.systems.apparato_digerente;
          const config = targetSys.config;

          // Preserva l'esatta trasformazione mondiale locale quando sposta nel gruppo virtuale
          targetSys.group.attach(child);

          const allowShadow = Boolean(config.castShadow);
          child.castShadow = allowShadow;
          child.receiveShadow = allowShadow;

          if (child.material) {
            if (Array.isArray(child.material)) {
              child.material = child.material.map(m => this.getPooledMaterial(m, config, child, targetSys));
            } else {
              child.material = this.getPooledMaterial(child.material, config, child, targetSys);
            }
            child.userData.originalMaterial = child.material;
          }

          child.userData.systemId = config.id;
          child.userData.systemName = config.name;
          child.userData.anatomyMeta = getAnatomyMetadataForMesh(child.name, config.id);
          child.userData.excludeFromRaycast = false;
          child.userData.initialTransform = {
            position: child.position.clone(),
            rotation: child.rotation.clone(),
            quaternion: child.quaternion.clone(),
            scale: child.scale.clone()
          };

          targetSys.meshParts.push(child);
        }

        // Rimuovi e libera eventuali mesh scartate
        for (const rejected of rejectedMeshes) {
          if (rejected.geometry && typeof rejected.geometry.dispose === 'function') {
            rejected.geometry.dispose();
          }
          if (rejected.parent) rejected.parent.remove(rejected);
        }

        for (const id of visceralIds) {
          const s = this.systems[id];
          this.applySystemOpacity(s);
          this.rootGroup.add(s.group);
          s.group.visible = s.visible;
          s.loaded = true;
          s.loading = false;
        }

        this.invalidateIntersectablesCache();
        if (this.eventBus && gltf.animations && gltf.animations.length > 0) {
          this.eventBus.emit('systems:gltfLoaded', {
            systemId: 'visceri',
            model: this.rootGroup,
            animations: gltf.animations
          });
        }
        this.notifyStateChange();
        const targetResult = this.systems[requestedSystemId]?.group || null;
        if (onSuccess) onSuccess(targetResult);
        return targetResult;
      })
      .catch((err) => {
        console.error('Impossibile caricare visceri.glb:', err);
        for (const id of visceralIds) {
          this.systems[id].loading = false;
          this.systems[id].visible = false;
        }
        this._visceriLoadPromise = null;
        this.invalidateIntersectablesCache();
        this.notifyStateChange();
        if (onError) onError(err);
        return null;
      });

    return this._visceriLoadPromise;
  }

  /**
   * Filtro di pertinenza anatomica Z-Anatomy.
   * Include esplicitamente camere, muscoli papillari e lembi valvolari del Cuore in apparato_cardiovascolare.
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

      case 'sistema_articolare':
        if (mLow.includes('bone') || mLow.includes('suture') || mLow.includes('teeth') || mLow.includes('dentine')) {
          return false;
        }
        return mLow.includes('cartilage') || mLow.includes('ligament') ||
               mLow.includes('articular capsule') || mLow.includes('fat') ||
               nLow.includes('ligament') || nLow.includes('cartilage') || nLow.includes('capsule');

      case 'inserzioni_muscolari':
        if (mLow.includes('bone') || mLow.includes('suture') || mLow.includes('teeth') ||
            mLow.includes('dentine')) {
          return false;
        }
        // Controlla origin/end prima del filtro negativo su cartilage/ligament (es. Origin-Ligament)
        if (mLow.includes('origin') || mLow.includes('end-') ||
            mLow.includes('muscular') || mLow.includes('mastication') ||
            nLow.includes('origin') || nLow.includes('insertion')) {
          return true;
        }
        if (mLow.includes('cartilage') || mLow.includes('ligament')) {
          return false;
        }
        return false;

      case 'muscolare':
        return !(mLow.includes('bone') || mLow.includes('teeth'));

      case 'apparato_cardiovascolare': {
        // Whitelist esplicita per cavità, papillari e lembi valvolari cardiaci (che in Z-Anatomy usano Trapezius/Cartilage/Ligament)
        const isCardiac = nLow.includes('atrium') || nLow.includes('ventricle') ||
                          nLow.includes('papillary') || nLow.includes('leaflet') ||
                          nLow.includes('atrioventricular') || nLow.includes('pulmonary valve') ||
                          nLow.includes('coronary sinus');
        if (isCardiac) return true;

        if (mLow.includes('bone') || mLow.includes('suture') || mLow.includes('teeth') ||
            mLow.includes('origin') || mLow.includes('end-') || mLow.includes('ligament') ||
            mLow.includes('cartilage') || mLow.includes('trapezius') || mLow.includes('fat')) {
          return false;
        }
        return mLow.includes('artery') || mLow.includes('vein') || mLow.includes('pulmonary') ||
               nLow.includes('artery') || nLow.includes('vein') || nLow.includes('aorta') ||
               nLow.includes('valv') || nLow.includes('septum') || nLow.includes('heart');
      }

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

      case 'sistema_nervoso': {
        // Whitelist esplicita per strutture nervose, sensoriali, meningee e lacrimali esportate con materiali anomali in Z-Anatomy
        const isRecoveredCNSOrSensory =
          nLow.includes('hypoglossal') ||
          nLow.includes('cochlea') ||
          nLow.includes('vestibule') ||
          nLow.includes('tympanic membrane') ||
          nLow.includes('auditory tube') ||
          nLow.includes('falx cerebri') ||
          nLow.includes('tentorium cerebelli') ||
          nLow.includes('spinal dura') ||
          nLow.includes('choroid plexus') ||
          nLow.includes('grey matter') ||
          nLow.includes('lat_fis') ||
          nLow.includes('zonular fibres') ||
          nLow.includes('suspensory ligament of eyeball') ||
          nLow.includes('lacrimal gland') ||
          nLow.includes('lacrimal sac') ||
          nLow.includes('lacrimal canaliculus') ||
          nLow.includes('nasolacrimal duct');
        if (isRecoveredCNSOrSensory) return true;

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
      }

      case 'apparato_tegumentario':
        if (nLow.includes('perionyx')) return true;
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
    const mlKey = mesh?.userData?.muscleLayer ? `:ml${mesh.userData.muscleLayer}` : '';

    if (config.id === 'apparato_cardiovascolare') {
      const mLow = (sourceMat.name || '').toLowerCase();
      let cSem = 'heart';
      if (mLow.includes('cartilage') || mLow.includes('ligament')) cSem = 'valve';
      else if (mLow.includes('artery') || mLow.includes('pulmonary artery')) cSem = 'artery';
      else if (mLow.includes('vein') || mLow.includes('pulmonary vein')) cSem = 'vein';
      return `${config.id}:${cSem}${vcKey}${texKey}`;
    }

    if (config.preserveColors) {
      return `${config.id}:src:${sourceMat.uuid}${mlKey}${vcKey}`;
    }

    const matName = (sourceMat.name || '').toLowerCase();
    let semantic = 'default';

    if (config.id === 'apparato_tegumentario') {
      if (matName.includes('black') || matName.includes('hair')) semantic = 'hair';
      else if (matName.includes('nail')) semantic = 'nail';
      else semantic = 'skin';
    } else if (config.id === 'sistema_nervoso') {
      const nLow = (mesh?.name || '').toLowerCase();
      if (nLow.includes('hypoglossal') || matName.includes('nerve')) semantic = 'nerve';
      else if (nLow.includes('falx cerebri') || nLow.includes('tentorium cerebelli') || nLow.includes('spinal dura')) semantic = 'meninges';
      else if (nLow.includes('cochlea') || nLow.includes('vestibule') || nLow.includes('tympanic membrane') || nLow.includes('auditory tube')) semantic = 'ear';
      else if (nLow.includes('choroid plexus')) semantic = 'choroid';
      else if (nLow.includes('lacrimal') || nLow.includes('nasolacrimal')) semantic = 'lacrimal';
      else if (matName.includes('brain') || matName.includes('frontal') || matName.includes('cerebell') || matName.includes('lobe') || nLow.includes('grey matter') || nLow.includes('lat_fis')) semantic = 'brain';
      else if (matName.includes('white matter')) semantic = 'white_matter';
      else if (matName.includes('eye') || matName.includes('iris') || nLow.includes('zonular') || nLow.includes('suspensory ligament of eyeball')) semantic = 'eye';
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

    return `${config.id}:${semantic}${mlKey}${vcKey}${texKey}`;
  }

  getPooledMaterial(sourceMat, config, mesh, sys, targetPoolSet = null) {
    const key = this.getMaterialPoolKey(sourceMat, config, mesh);
    let pooled = this.materialPool.get(key);
    if (!pooled) {
      pooled = sourceMat.clone();
      this.applyPBRCorrectionToMaterial(pooled, config, mesh);
      pooled.needsUpdate = true;
      this.materialPool.set(key, pooled);
    }
    sys.pooledMaterials.add(pooled);
    if (targetPoolSet) targetPoolSet.add(pooled);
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

      const isPertinent = this.isMeshPertinentToSystem(child, config);
      if (!isPertinent) {
        child.visible = false;
        child.userData.excludeFromRaycast = true;
        rejectedMeshes.push(child);
        return;
      }

      // Classifica in 3 strati reali se è Sistema Muscolare
      let targetPoolSet = null;
      if (sys.subLayers) {
        const layerNum = classifyMuscleLayer(child);
        child.userData.muscleLayer = layerNum;
        const sl = sys.subLayers[layerNum];
        sl.meshes.push(child);
        targetPoolSet = sl.pooledMaterials;
      }

      if (child.material) {
        if (Array.isArray(child.material)) {
          child.material = child.material.map(m => this.getPooledMaterial(m, config, child, sys, targetPoolSet));
        } else {
          child.material = this.getPooledMaterial(child.material, config, child, sys, targetPoolSet);
        }
        child.userData.originalMaterial = child.material;
      }

      child.userData.systemId = config.id;
      child.userData.systemName = config.name;
      child.userData.anatomyMeta = getAnatomyMetadataForMesh(child.name, config.id);
      child.userData.excludeFromRaycast = false;
      child.userData.initialTransform = {
        position: child.position.clone(),
        rotation: child.rotation.clone(),
        quaternion: child.quaternion.clone(),
        scale: child.scale.clone()
      };

      sys.meshParts.push(child);
    });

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

    if (mat.emissive) {
      mat.emissive.setHex(0x000000);
      mat.emissiveIntensity = 0.0;
    }

    const hasVertexColor = !!(mesh && mesh.geometry && mesh.geometry.attributes && mesh.geometry.attributes.color);
    const isPureWhite = !mat.map && mat.color &&
      mat.color.r >= 0.90 && mat.color.g >= 0.90 && mat.color.b >= 0.90;
    const matName = (mat.name || '').toLowerCase();

    if (hasVertexColor) {
      mat.vertexColors = true;
      mat.color.setHex(0xffffff);
      mat.roughness = config.roughness || 0.50;
      mat.metalness = 0.0;
    } else if (config.id === 'apparato_tegumentario') {
      if (matName.includes('black') || matName.includes('hair')) {
        mat.color.setHex(0x221814);
      } else if (matName.includes('nail')) {
        mat.color.setHex(0xe5b8a8);
      } else {
        mat.color.setHex(config.pbrColor);
      }
      mat.roughness = config.roughness;
      mat.metalness = 0.0;
    } else if (config.id === 'apparato_cardiovascolare') {
      if (matName.includes('cartilage') || matName.includes('ligament')) {
        mat.color.setHex(0xede6da); // Lembi valvolari cardiaci
        mat.roughness = 0.42;
      } else if (matName.includes('artery') || matName.includes('pulmonary artery')) {
        mat.color.setHex(0xe11d48);
        mat.roughness = config.roughness || 0.35;
      } else if (matName.includes('vein') || matName.includes('pulmonary vein')) {
        mat.color.setHex(0x2563eb);
        mat.roughness = config.roughness || 0.35;
      } else {
        mat.color.setHex(0xb91c1c); // Camere cardiache e muscoli papillari
        mat.roughness = 0.38;
      }
      mat.metalness = 0.0;
    } else if (config.id === 'sistema_linfatico') {
      mat.color.setHex(config.pbrColor);
      mat.roughness = config.roughness || 0.40;
      mat.metalness = 0.0;
    } else if (config.id === 'sistema_nervoso') {
      const nLow = (mesh?.name || '').toLowerCase();
      if (nLow.includes('hypoglossal') || matName.includes('nerve')) mat.color.setHex(config.pbrColor);
      else if (nLow.includes('falx cerebri') || nLow.includes('tentorium cerebelli') || nLow.includes('spinal dura')) mat.color.setHex(0xd8dee9);
      else if (nLow.includes('cochlea') || nLow.includes('vestibule') || nLow.includes('tympanic membrane') || nLow.includes('auditory tube')) mat.color.setHex(0xd9c2b0);
      else if (nLow.includes('choroid plexus')) mat.color.setHex(0xc96a5b);
      else if (nLow.includes('lacrimal') || nLow.includes('nasolacrimal')) mat.color.setHex(0x7dd3fc);
      else if (matName.includes('brain') || matName.includes('frontal') || matName.includes('cerebell') || matName.includes('lobe') || nLow.includes('grey matter') || nLow.includes('lat_fis')) mat.color.setHex(0xdfba9e);
      else if (matName.includes('white matter')) mat.color.setHex(0xf3ede2);
      else if (matName.includes('eye') || matName.includes('iris') || nLow.includes('zonular') || nLow.includes('suspensory ligament of eyeball')) mat.color.setHex(0x38bdf8);
      else mat.color.setHex(config.pbrColor);
      mat.roughness = config.roughness || 0.40;
      mat.metalness = 0.0;
    } else if (config.id === 'inserzioni_muscolari') {
      if (matName.includes('origin')) mat.color.setHex(0xd93838);
      else if (matName.includes('end')) mat.color.setHex(0x2563eb);
      else mat.color.setHex(config.pbrColor);
      mat.roughness = config.roughness;
      mat.metalness = 0.0;
    } else if (config.preserveColors) {
      mat.metalness = 0.0;
      mat.roughness = Math.max(mat.roughness || 0, 0.45);
      if (isPureWhite && config.pbrColor) {
        mat.color.setHex(config.pbrColor);
      }
    } else {
      if (isPureWhite || mat.color.getHex() === 0xffffff || config.id === 'scheletrico' || config.id === 'sistema_articolare') {
        if (matName.includes('cartilage')) mat.color.setHex(0xb5c9d6);
        else if (matName.includes('teeth')) mat.color.setHex(0xf0ede6);
        else mat.color.setHex(config.pbrColor);
        mat.roughness = config.roughness;
        mat.metalness = config.metalness || 0.0;
      } else {
        mat.metalness = 0.0;
        mat.roughness = Math.max(mat.roughness || 0, 0.40);
      }
    }

    if (config.id === 'apparato_tegumentario') {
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
   * Quando viene attivato un apparato interno, imposta gli strati esterni (Pelle e Muscolare)
   * automaticamente in modalità ghost al 20% se risultano visibili con opacità superiore.
   */
  applyGhostToOuterLayers() {
    const ghostOp = INTERACTION_CONFIG.ghostOpacityExternal;

    const skinSys = this.systems.apparato_tegumentario;
    if (skinSys && skinSys.visible && skinSys.opacity > ghostOp) {
      skinSys.opacity = ghostOp;
      skinSys.step = 1;
      skinSys.customOpacityLabel = '20%';
      this.applySystemOpacity(skinSys);
    }

    const muscSys = this.systems.muscolare;
    if (muscSys && muscSys.visible) {
      let modified = false;
      if (muscSys.subLayers) {
        for (const sl of Object.values(muscSys.subLayers)) {
          if (sl.visible && sl.opacity > ghostOp) {
            sl.opacity = ghostOp;
            modified = true;
          }
        }
      }
      if (muscSys.opacity > ghostOp || modified) {
        muscSys.opacity = ghostOp;
        muscSys.step = 1;
        muscSys.customOpacityLabel = '20%';
        this.applySystemOpacity(muscSys);
      }
    }
  }

  setSystemStep(systemId, step, { userTriggered = true } = {}) {
    const sys = this.systems[systemId];
    if (!sys || sys.config.skeletonOnly) return;

    const clampedStep = Math.max(0, Math.min(4, step));
    sys.step = clampedStep;
    const opacity = OPACITY_STEPS[clampedStep];
    sys.visible = (clampedStep > 0);
    sys.opacity = opacity;
    sys.customOpacityLabel = null;

    if (sys.subLayers) {
      for (const sl of Object.values(sys.subLayers)) {
        sl.visible = sys.visible;
        sl.opacity = opacity > 0 ? opacity : 1.0;
      }
    }

    if (userTriggered && sys.visible && sys.config.isInternal) {
      this.applyGhostToOuterLayers();
    }

    if (sys.visible && !sys.loaded && !sys.loading) {
      this.loadSystem(systemId);
      return;
    }

    if (sys.group) sys.group.visible = sys.visible;
    this.applySystemOpacity(sys);
    this.invalidateIntersectablesCache();
    this.notifyStateChange();
  }

  setSystemVisibility(systemId, visible, { userTriggered = true } = {}) {
    const sys = this.systems[systemId];
    if (!sys) return;

    sys.visible = visible;
    sys.customOpacityLabel = null;

    if (sys.subLayers) {
      for (const sl of Object.values(sys.subLayers)) {
        sl.visible = visible;
      }
    }

    if (userTriggered && visible && sys.config.isInternal) {
      this.applyGhostToOuterLayers();
    }

    if (visible && !sys.loaded) {
      this.loadSystem(systemId);
    } else if (sys.group) {
      sys.group.visible = visible;
      this.applySystemOpacity(sys);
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
    const clamped = THREE.MathUtils.clamp(opacity, 0.0, 1.0);
    sys.opacity = clamped;
    sys.step = opacityToStep(clamped);
    sys.customOpacityLabel = (Math.abs(clamped - 0.20) < 0.01) ? '20%' : null;

    if (sys.subLayers) {
      for (const sl of Object.values(sys.subLayers)) {
        if (sl.visible) sl.opacity = clamped;
      }
    }

    this.applySystemOpacity(sys);
    this.invalidateIntersectablesCache();
    this.notifyStateChange();
  }

  /**
   * Controllo granulare di uno dei 3 strati del Sistema Muscolare (1=Superficiali, 2=Intermedi, 3=Profondi).
   */
  setMuscleSubLayer(layerNum, visible, opacity = null) {
    const sys = this.systems.muscolare;
    if (!sys || !sys.subLayers || !sys.subLayers[layerNum]) return;

    const sl = sys.subLayers[layerNum];
    sl.visible = Boolean(visible);
    if (opacity !== null) {
      sl.opacity = THREE.MathUtils.clamp(opacity, 0.0, 1.0);
    } else if (sl.visible && sl.opacity <= 0.01) {
      sl.opacity = 1.0;
    }

    // Stato padre visibile se almeno un sub-layer è visibile
    const anySubVisible = Object.values(sys.subLayers).some(sub => sub.visible);
    sys.visible = anySubVisible;
    sys.customOpacityLabel = null;
    if (!anySubVisible) {
      sys.step = 0;
      sys.opacity = 0;
    } else if (sys.step === 0) {
      sys.step = opacityToStep(sl.opacity);
      sys.opacity = sl.opacity;
    }

    if (sys.visible && !sys.loaded && !sys.loading) {
      this.loadSystem('muscolare');
      return;
    }

    if (sys.group) sys.group.visible = sys.visible;
    this.applySystemOpacity(sys);
    this.invalidateIntersectablesCache();
    this.notifyStateChange();
  }

  /**
   * Slider Peeling Anatomico (profondità da 1.0 a 5.0, passo 0.5):
   * Pelle (1-1.5) -> Muscoli Superficiali (2-2.5) -> Muscoli Intermedi (3-3.5)
   * -> Muscoli Profondi (4-4.5) -> Scheletro/Vasi/Visceri (5.0).
   */
  async setPeelingDepth(depthValue) {
    const d = THREE.MathUtils.clamp(Number(depthValue) || 5.0, 1.0, 5.0);
    this.currentPeelingDepth = d;

    // 1. Pelle (Depth 1.0 = 100%, 1.5 = 25% ghost, >= 2.0 = Off)
    const skinSys = this.systems.apparato_tegumentario;
    if (d <= 1.5 && skinSys && !skinSys.loaded && !skinSys.loading) {
      await this.loadSystem('apparato_tegumentario');
    }
    if (skinSys) {
      if (d <= 1.0) {
        skinSys.visible = true; skinSys.opacity = 1.0; skinSys.step = 4; skinSys.customOpacityLabel = null;
      } else if (d < 2.0) {
        skinSys.visible = true; skinSys.opacity = INTERACTION_CONFIG.ghostOpacityPeel; skinSys.step = 1; skinSys.customOpacityLabel = null;
      } else {
        skinSys.visible = false; skinSys.opacity = 0; skinSys.step = 0; skinSys.customOpacityLabel = null;
      }
      if (skinSys.group) skinSys.group.visible = skinSys.visible;
      this.applySystemOpacity(skinSys);
    }

    // 2. Sistema Muscolare a 3 strati (L1: depth 2, L2: depth 3, L3: depth 4)
    const muscSys = this.systems.muscolare;
    if (d <= 4.5 && muscSys && !muscSys.loaded && !muscSys.loading) {
      await this.loadSystem('muscolare');
    }
    if (muscSys && muscSys.subLayers) {
      const layerThresholds = { 1: 2.0, 2: 3.0, 3: 4.0 };
      let anyMuscVisible = false;
      for (const [k, sl] of Object.entries(muscSys.subLayers)) {
        const thresh = layerThresholds[k];
        if (d <= thresh) {
          sl.visible = true;
          sl.opacity = 1.0;
          anyMuscVisible = true;
        } else if (d < thresh + 1.0) {
          sl.visible = true;
          sl.opacity = INTERACTION_CONFIG.ghostOpacityPeel;
          anyMuscVisible = true;
        } else {
          sl.visible = false;
          sl.opacity = 0;
        }
      }
      muscSys.visible = anyMuscVisible;
      muscSys.opacity = anyMuscVisible ? (d % 1 === 0.5 && d >= 2.5 ? 0.25 : 1.0) : 0;
      muscSys.step = opacityToStep(muscSys.opacity);
      muscSys.customOpacityLabel = null;
      if (muscSys.group) muscSys.group.visible = muscSys.visible;
      this.applySystemOpacity(muscSys);
    }

    // 3. Strato Profondo 5 (Scheletro + Apparati interni precaricati escluso Riproduttore)
    const deepCoreIds = ['scheletrico', 'apparato_digerente', 'apparato_respiratorio', 'apparato_urinario', 'sistema_endocrino'];
    for (const id of deepCoreIds) {
      const deepSys = this.systems[id];
      if (!deepSys) continue;
      if (deepSys.loaded) {
        deepSys.visible = true;
        deepSys.opacity = 1.0;
        deepSys.step = 4;
        deepSys.customOpacityLabel = null;
        if (deepSys.group) deepSys.group.visible = true;
        this.applySystemOpacity(deepSys);
      }
    }

    this.invalidateIntersectablesCache();
    this.notifyStateChange();
    if (this.eventBus) {
      this.eventBus.emit('scene:peelingChanged', d);
    }
  }

  applySystemOpacity(sys) {
    if (!sys) return;

    const updateMat = (mat, op) => {
      if (!mat) return;
      const isFullOpaque = (op >= 0.999);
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

    if (sys.subLayers) {
      for (const sl of Object.values(sys.subLayers)) {
        const subOp = sl.visible ? sl.opacity : 0;
        const showSub = sys.visible && sl.visible && subOp > 0.01;
        for (let i = 0; i < sl.meshes.length; i++) {
          const m = sl.meshes[i];
          if (!this.isolationState.active) {
            m.visible = showSub;
            m.userData.excludeFromRaycast = !showSub;
          }
        }
        sl.pooledMaterials.forEach(mat => updateMat(mat, showSub ? subOp : 1.0));
      }
    } else {
      sys.pooledMaterials.forEach(mat => updateMat(mat, sys.opacity));
    }

    if (this.selectedMesh && this.selectedMesh.userData.systemId === sys.config.id && this.selectedMesh.userData._highlightMat) {
      const hm = this.selectedMesh.userData._highlightMat;
      const targetOp = sys.subLayers && this.selectedMesh.userData.muscleLayer
        ? sys.subLayers[this.selectedMesh.userData.muscleLayer].opacity
        : sys.opacity;
      if (Array.isArray(hm)) hm.forEach(m => updateMat(m, targetOp));
      else updateMat(hm, targetOp);
    }
  }

  /**
   * Modalità "Isola Organo": nasconde tutte le altre mesh (o le rende ghost 5%),
   * esclude dal raycasting le mesh non isolate e restituisce il Box3 combinato dell'organo.
   */
  isolateOrgan(targetMeshes, { organKey = null, organTitle = '', ghostMode = null } = {}) {
    const validTargets = (Array.isArray(targetMeshes) ? targetMeshes : [targetMeshes])
      .filter(m => m && m.isMesh);
    if (validTargets.length === 0) return null;

    // Salva snapshot stato pre-isolamento una sola volta all'ingresso
    if (!this.isolationState.active) {
      const snapshot = {};
      for (const [id, s] of Object.entries(this.systems)) {
        snapshot[id] = {
          visible: s.visible,
          opacity: s.opacity,
          step: s.step,
          customOpacityLabel: s.customOpacityLabel,
          subLayers: s.subLayers
            ? Object.fromEntries(
                Object.entries(s.subLayers).map(([k, sl]) => [k, { visible: sl.visible, opacity: sl.opacity }])
              )
            : null
        };
      }
      this.isolationState.snapshot = snapshot;
    }

    const useGhost = ghostMode !== null ? Boolean(ghostMode) : this.isolationState.ghostMode;
    const isolatedSet = new Set(validTargets);

    this.isolationState.active = true;
    this.isolationState.ghostMode = useGhost;
    this.isolationState.organKey = organKey;
    this.isolationState.organTitle = organTitle || validTargets[0].name;
    this.isolationState.isolatedSet = isolatedSet;

    const combinedBox = new THREE.Box3();

    for (const sys of Object.values(this.systems)) {
      if (!sys.loaded || !sys.group) continue;

      let sysHasTarget = false;
      for (let i = 0; i < sys.meshParts.length; i++) {
        const mesh = sys.meshParts[i];
        const isTarget = isolatedSet.has(mesh);

        if (isTarget) {
          sysHasTarget = true;
          mesh.visible = true;
          mesh.userData.excludeFromRaycast = false;
          mesh.userData._isolatedGhost = false;
          if (mesh.userData.originalMaterial) {
            mesh.material = mesh.userData.originalMaterial;
          }
          combinedBox.expandByObject(mesh);
        } else if (useGhost && sys.visible) {
          mesh.visible = true;
          mesh.userData.excludeFromRaycast = true;
          mesh.userData._isolatedGhost = true;
          mesh.material = this._isolationGhostMat;
        } else {
          mesh.visible = false;
          mesh.userData.excludeFromRaycast = true;
          mesh.userData._isolatedGhost = false;
        }
      }

      if (sysHasTarget) {
        sys.group.visible = true;
        sys.visible = true;
        sys.opacity = 1.0;
        sys.step = 4;
        sys.customOpacityLabel = null;
        this.applySystemOpacity(sys);
      } else {
        sys.group.visible = useGhost && sys.visible;
      }
    }

    this.invalidateIntersectablesCache();
    this.notifyStateChange();

    if (this.eventBus) {
      this.eventBus.emit('scene:isolationChanged', {
        active: true,
        ghostMode: useGhost,
        organKey: this.isolationState.organKey,
        organTitle: this.isolationState.organTitle,
        box3: combinedBox
      });
    }

    return combinedBox;
  }

  setIsolationGhostMode(ghostMode) {
    if (!this.isolationState.active) {
      this.isolationState.ghostMode = Boolean(ghostMode);
      return;
    }
    const targets = Array.from(this.isolationState.isolatedSet);
    this.isolateOrgan(targets, {
      organKey: this.isolationState.organKey,
      organTitle: this.isolationState.organTitle,
      ghostMode: Boolean(ghostMode)
    });
  }

  exitIsolation() {
    if (!this.isolationState.active) return;

    const snap = this.isolationState.snapshot;
    this.isolationState.active = false;
    this.isolationState.isolatedSet.clear();
    this.isolationState.organKey = null;
    this.isolationState.organTitle = '';
    this.isolationState.snapshot = null;

    for (const [id, sys] of Object.entries(this.systems)) {
      if (!sys.loaded) continue;

      if (snap && snap[id]) {
        const saved = snap[id];
        sys.visible = saved.visible;
        sys.opacity = saved.opacity;
        sys.step = saved.step;
        sys.customOpacityLabel = saved.customOpacityLabel;
        if (sys.subLayers && saved.subLayers) {
          for (const [k, slSaved] of Object.entries(saved.subLayers)) {
            if (sys.subLayers[k]) {
              sys.subLayers[k].visible = slSaved.visible;
              sys.subLayers[k].opacity = slSaved.opacity;
            }
          }
        }
      }

      for (let i = 0; i < sys.meshParts.length; i++) {
        const mesh = sys.meshParts[i];
        mesh.visible = true;
        mesh.userData.excludeFromRaycast = false;
        mesh.userData._isolatedGhost = false;
        if (mesh.userData.originalMaterial) {
          mesh.material = mesh.userData.originalMaterial;
        }
      }

      if (sys.group) sys.group.visible = sys.visible;
      this.applySystemOpacity(sys);
    }

    this.invalidateIntersectablesCache();
    this.notifyStateChange();

    if (this.eventBus) {
      this.eventBus.emit('scene:isolationChanged', { active: false, ghostMode: this.isolationState.ghostMode });
    }
  }

  getIntersectableObjects() {
    if (!this._intersectablesDirty) {
      return this.cachedIntersectables;
    }

    const list = [];
    for (const sys of Object.values(this.systems)) {
      if (sys.loaded && sys.visible && sys.group && (sys.opacity > 0.05 || this.isolationState.active)) {
        for (let i = 0; i < sys.meshParts.length; i++) {
          const m = sys.meshParts[i];
          if (m.visible && !m.userData.excludeFromRaycast) {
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
    if (this.selectedMesh && this.selectedMesh.userData.originalMaterial && !this.selectedMesh.userData._isolatedGhost) {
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
    if (sys.subLayers) {
      for (const sl of Object.values(sys.subLayers)) {
        sl.meshes = [];
        sl.pooledMaterials.clear();
      }
    }
    sys.group = null;
    sys.loaded = false;
    sys.visible = false;
    sys.step = 0;

    this.invalidateIntersectablesCache();
    this.notifyStateChange();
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

  dispose() {
    if (this._isolationGhostMat) {
      this._isolationGhostMat.dispose();
    }
    for (const id of Object.keys(this.systems)) {
      this.unloadSystem(id);
    }
    if (this.rootGroup.parent) {
      this.rootGroup.parent.remove(this.rootGroup);
    }
  }
}
