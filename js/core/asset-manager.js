import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const TEXTURE_KEYS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'alphaMap',
  'bumpMap',
  'displacementMap',
  'lightMap',
  'envMap'
];

/**
 * Gestore centralizzato degli asset 3D:
 * - Deduplicazione delle richieste in corso (inFlightLoads)
 * - Caching opzionale dei GLTF caricati
 * - Routine completa di dispose() per geometrie, materiali e texture
 */
export class AssetManager {
  constructor() {
    this.loader = new GLTFLoader();
    this.inFlightLoads = new Map();
    this.loadedUrls = new Set();
  }

  /**
   * Carica un file GLB con fallback e deduplicazione di richieste concorrenti.
   */
  loadGLB(primaryPath, fallbackPath = null, onProgress = null) {
    if (this.inFlightLoads.has(primaryPath)) {
      return this.inFlightLoads.get(primaryPath);
    }

    const promise = new Promise((resolve, reject) => {
      const progressHandler = (xhr) => {
        if (onProgress && xhr.total > 0) {
          onProgress((xhr.loaded / xhr.total) * 100);
        }
      };

      this.loader.load(
        primaryPath,
        (gltf) => {
          this.loadedUrls.add(primaryPath);
          resolve(gltf);
        },
        progressHandler,
        () => {
          if (!fallbackPath) {
            reject(new Error(`Impossibile caricare ${primaryPath}`));
            return;
          }
          this.loader.load(
            fallbackPath,
            (gltf) => {
              this.loadedUrls.add(fallbackPath);
              resolve(gltf);
            },
            progressHandler,
            (err) => reject(err)
          );
        }
      );
    }).finally(() => {
      this.inFlightLoads.delete(primaryPath);
    });

    this.inFlightLoads.set(primaryPath, promise);
    return promise;
  }

  /**
   * Libera la memoria GPU/CPU di un materiale e delle relative texture.
   */
  static disposeMaterial(mat, disposedTextures = new Set()) {
    if (!mat) return;
    for (const key of TEXTURE_KEYS) {
      const tex = mat[key];
      if (tex && typeof tex.dispose === 'function' && !disposedTextures.has(tex)) {
        disposedTextures.add(tex);
        tex.dispose();
      }
    }
    if (typeof mat.dispose === 'function') {
      mat.dispose();
    }
  }

  /**
   * Attraversa un Object3D e libera tutte le geometrie, materiali e texture,
   * rimuovendolo dal parent nella scena.
   */
  static disposeObject3D(root, { disposeMaterials = true } = {}) {
    if (!root) return;
    const disposedGeos = new Set();
    const disposedMats = new Set();
    const disposedTextures = new Set();

    root.traverse((child) => {
      if (child.geometry && typeof child.geometry.dispose === 'function' && !disposedGeos.has(child.geometry)) {
        disposedGeos.add(child.geometry);
        child.geometry.dispose();
      }
      if (disposeMaterials && child.material) {
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const mat of mats) {
          if (mat && !disposedMats.has(mat)) {
            disposedMats.add(mat);
            AssetManager.disposeMaterial(mat, disposedTextures);
          }
        }
      }
    });

    if (root.parent) {
      root.parent.remove(root);
    }
  }
}
