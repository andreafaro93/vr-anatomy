import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { VRButton } from 'three/addons/webxr/VRButton.js';

import { RENDERER_CONFIG, CAMERA_CONFIG } from './config.js';
import { EventBus } from './core/event-bus.js';
import { UpdateManager } from './core/update-manager.js';
import { AnimationManager } from './animation/animation-manager.js';
import { LabScene } from './lab-scene.js';
import { GLBModelLoader } from './glb-loader.js';
import { VRLayersPanel, VRMedicalPanel } from './vr-ui-panel.js';
import { InteractionManager } from './interaction-manager.js';
import { WikiService } from './services/wiki-service.js';
import { TTSService } from './services/tts-service.js';
import { OrganIndex } from './data/organ-index.js';
import { normalizeOrganKey } from './data/anatomy-metadata.js';
import { HUDController } from './ui/hud-controller.js';
import { TouchUIController } from './ui/touch-ui-controller.js';
import { TutorialController } from './ui/tutorial-controller.js';

/**
 * Composition Root dell'Applicazione Anatomica Z-Anatomy 3D & WebXR.
 */
class AnatomyVRApp {
  constructor() {
    this.container = document.getElementById('canvas-container');
    this.eventBus = new EventBus();
    this.updateManager = new UpdateManager();
    this.clock = new THREE.Clock();
    this.shadowUpdateReasons = new Set();

    this.initThree();
    this.initModules();
    this.initControllers();
    this.initGlobalShortcuts();
    this.initShadowManagement();
    this.initIsolationEvents();

    // Carica subito la wiki interna in background
    this.wikiService.loadLocalWiki();

    this.startInitialLoad();
    this.renderer.setAnimationLoop((time, frame) => this.renderLoop(time, frame));
  }

  initThree() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(RENDERER_CONFIG.clearColor);
    this.scene.fog = new THREE.FogExp2(RENDERER_CONFIG.fogColor, RENDERER_CONFIG.fogDensity);

    this.camera = new THREE.PerspectiveCamera(
      CAMERA_CONFIG.fov,
      window.innerWidth / window.innerHeight,
      CAMERA_CONFIG.near,
      CAMERA_CONFIG.far
    );
    this.camera.position.set(...CAMERA_CONFIG.initialPosition);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance'
    });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, RENDERER_CONFIG.maxPixelRatio));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = RENDERER_CONFIG.toneMappingExposure;
    this.renderer.xr.enabled = true;
    this.container.appendChild(this.renderer.domElement);

    const vrBtn = VRButton.createButton(this.renderer);
    document.body.appendChild(vrBtn);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = CAMERA_CONFIG.dampingFactor;
    this.controls.target.set(...CAMERA_CONFIG.orbitTarget);
    this.controls.minDistance = CAMERA_CONFIG.minDistance;
    this.controls.maxDistance = CAMERA_CONFIG.maxDistance;
    this.controls.maxPolarAngle = CAMERA_CONFIG.maxPolarAngle;
    this.controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN
    };
    this.controls.update();

    this.renderer.xr.addEventListener('sessionstart', () => {
      this.controls.enabled = false;
      document.body.classList.add('in-vr');
      if (typeof this.renderer.xr.setFramebufferScaleFactor === 'function') {
        this.renderer.xr.setFramebufferScaleFactor(1.0);
      }
      if (this.vrLayersPanel) this.vrLayersPanel.group.visible = true;
      if (this.vrMedicalPanel) this.vrMedicalPanel.group.visible = true;
      this.updateShadowMapPolicy();
      this.requestShadowUpdate();
    });

    this.renderer.xr.addEventListener('sessionend', () => {
      this.controls.enabled = true;
      document.body.classList.remove('in-vr');
      if (this.vrLayersPanel) this.vrLayersPanel.group.visible = false;
      if (this.vrMedicalPanel) this.vrMedicalPanel.group.visible = false;
      this.updateShadowMapPolicy();
      this.requestShadowUpdate();
    });

    window.addEventListener('resize', () => this.onWindowResize());
  }

  initModules() {
    this.lab = new LabScene(this.scene);
    const originPos = this.lab.getPedestalTopPosition();

    this.glbLoader = new GLBModelLoader(this.scene, originPos, this.eventBus);
    this.wikiService = new WikiService(this.eventBus);
    this.organIndex = new OrganIndex({
      glbLoader: this.glbLoader,
      wikiService: this.wikiService,
      eventBus: this.eventBus
    });

    this.vrLayersPanel = new VRLayersPanel(this.scene, this.glbLoader, this.eventBus, this.organIndex);
    this.vrMedicalPanel = new VRMedicalPanel(this.scene, this.eventBus);
    this.vrLayersPanel.medicalPanel = this.vrMedicalPanel;

    this.vrLayersPanel.group.visible = false;
    this.vrMedicalPanel.group.visible = false;

    this.interaction = new InteractionManager(
      this.renderer,
      this.scene,
      this.camera,
      this.controls,
      null,
      () => this.resetTransforms(),
      null,
      this.eventBus
    );

    this.interaction.addIntersectableProvider(this.glbLoader);
    this.interaction.addUIInteractable(this.vrLayersPanel.panelMesh);
    this.interaction.addUIInteractable(this.vrMedicalPanel.panelMesh);

    this.animationManager = new AnimationManager(this.eventBus);

    this.updateManager.register('interaction', (_delta, elapsedTime) => {
      this.interaction.update(elapsedTime);
    }, { priority: 10 });

    this.updateManager.register('animations', (delta, elapsedTime) => {
      this.animationManager.update(delta, elapsedTime);
    }, { priority: 20 });

    this.updateManager.register('lab-environment', (delta, elapsedTime) => {
      this.lab.update(delta, elapsedTime);
    }, { priority: 30 });
  }

  initControllers() {
    this.ttsService = new TTSService(document.getElementById('btn-tts'));

    this.hudController = new HUDController({
      glbLoader: this.glbLoader,
      organIndex: this.organIndex,
      wikiService: this.wikiService,
      eventBus: this.eventBus,
      ttsService: this.ttsService,
      onResetTransforms: () => this.resetTransforms(),
      onIsolateOrgan: (target, opts) => this.isolateOrgan(target, opts),
      onExitIsolation: () => this.exitIsolation()
    });

    this.touchUIController = new TouchUIController({
      interaction: this.interaction,
      eventBus: this.eventBus,
      onResetTransforms: () => this.resetTransforms()
    });

    this.tutorialController = new TutorialController({
      renderer: this.renderer,
      interaction: this.interaction
    });
  }

  initIsolationEvents() {
    this.eventBus.on('organ:isolateRequested', ({ target, organKey, ghostMode }) => {
      this.isolateOrgan(target, { organKey, ghostMode });
    });
    this.eventBus.on('organ:exitIsolationRequested', () => {
      this.exitIsolation();
    });
  }

  /**
   * Ricerca / Isolamento Organo con caricamento automatico On-Demand se necessario
   * e inquadratura camera + baricentro su Box3.
   */
  async isolateOrgan(organIdOrMesh, { organKey = null, ghostMode = null } = {}) {
    if (!organIdOrMesh) return null;

    let targetMeshes = [];
    let resolvedKey = organKey;
    let resolvedTitle = '';

    if (typeof organIdOrMesh === 'string') {
      const entry = this.organIndex.getEntry(organIdOrMesh);
      if (!entry) return null;

      resolvedKey = entry.id;
      resolvedTitle = entry.title;

      // Se l'organo appartiene a un apparato On-Demand non ancora caricato, scaricalo prima
      if (!entry.loaded || entry.meshes.length === 0) {
        await this.glbLoader.loadSystem(entry.systemId);
        this.organIndex.rebuild();
        const refreshed = this.organIndex.getEntry(entry.id);
        targetMeshes = refreshed ? refreshed.meshes : [];
      } else {
        targetMeshes = entry.meshes;
      }
    } else if (organIdOrMesh.isMesh) {
      targetMeshes = [organIdOrMesh];
      resolvedKey = organKey || normalizeOrganKey(organIdOrMesh.name);
      resolvedTitle = organIdOrMesh.name;
    }

    if (!targetMeshes || targetMeshes.length === 0) return null;

    const box3 = this.glbLoader.isolateOrgan(targetMeshes, {
      organKey: resolvedKey,
      organTitle: resolvedTitle,
      ghostMode
    });

    this.interaction.selectObject(targetMeshes[0], resolvedKey);
    if (box3) {
      this.interaction.focusCameraOnBox(box3);
    }
    this.requestShadowUpdate();
    return box3;
  }

  exitIsolation() {
    this.glbLoader.exitIsolation();
    this.interaction.restoreCameraFocus();
    this.requestShadowUpdate();
  }

  initShadowManagement() {
    this.eventBus.on('systems:stateChanged', () => this.requestShadowUpdate());
    this.eventBus.on('scene:meshTransformed', () => this.requestShadowUpdate());
    this.eventBus.on('scene:transformsReset', () => this.requestShadowUpdate());
    this.eventBus.on('scene:isolationChanged', () => this.requestShadowUpdate());
    this.eventBus.on('shadow:continuous', ({ reason, active }) => {
      this.setContinuousShadowUpdates(reason, active);
    });
  }

  setContinuousShadowUpdates(reason, active) {
    if (!reason) return;
    if (active) this.shadowUpdateReasons.add(reason);
    else this.shadowUpdateReasons.delete(reason);
    this.updateShadowMapPolicy();
  }

  updateShadowMapPolicy() {
    if (!this.renderer || !this.renderer.shadowMap) return;
    const isVR = Boolean(this.renderer.xr.isPresenting);
    this.renderer.shadowMap.autoUpdate = !isVR || this.shadowUpdateReasons.size > 0;
  }

  requestShadowUpdate() {
    if (this.renderer && this.renderer.shadowMap) {
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  initGlobalShortcuts() {
    window.addEventListener('keydown', (e) => {
      if ((e.key === 'r' || e.key === 'R') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')) {
          return;
        }
        this.resetTransforms();
      }
    });
  }

  startInitialLoad() {
    const loaderElem = document.getElementById('initial-loader');
    const subtitleElem = document.getElementById('loader-subtitle');
    const progressBar = document.getElementById('loader-progress-bar');

    this.glbLoader.initInitialLayers(
      (systemId, percent, currentIdx, totalCount, systemName) => {
        if (subtitleElem) {
          subtitleElem.textContent = `Caricamento ${systemName || systemId} (${currentIdx}/${totalCount}): ${Math.round(percent)}%...`;
        }
        if (progressBar) {
          const overallProgress = ((currentIdx - 1) / totalCount) * 100 + (percent / totalCount);
          progressBar.style.width = `${Math.min(100, Math.round(overallProgress))}%`;
        }
      },
      () => {
        if (subtitleElem) subtitleElem.textContent = 'Ottimizzazione texture e compilazione shader 3D...';
        if (progressBar) progressBar.style.width = '100%';

        if (this.renderer && this.scene && this.camera) {
          try {
            this.renderer.compile(this.scene, this.camera);
          } catch (e) {
            console.warn('Compilazione GPU:', e);
          }
        }

        this.organIndex.rebuild();

        setTimeout(() => {
          if (loaderElem) loaderElem.classList.add('hidden');
          this.hudController.updateUIFromState();
        }, 350);
      }
    );
  }

  resetTransforms() {
    this.glbLoader.resetAllTransforms();
    this.eventBus.emit('scene:transformsReset');
  }

  onWindowResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);

    if (this.touchUIController) {
      this.touchUIController.syncTouchModeClass(
        this.interaction ? this.interaction.lastInputType : 'mouse'
      );
    }
    if (this.hudController) {
      this.hudController.closeMobilePanelsIfDesktop();
    }
  }

  renderLoop(time, frame) {
    const delta = this.clock.getDelta();
    const elapsedTime = this.clock.elapsedTime;

    this.updateManager.update(delta, elapsedTime, frame);

    if (!this.renderer.xr.isPresenting) {
      if (this.controls.enabled) this.controls.update();
    }

    this.renderer.render(this.scene, this.camera);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new AnatomyVRApp();
});
