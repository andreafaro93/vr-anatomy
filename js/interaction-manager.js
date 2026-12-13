import * as THREE from 'three';
import { XRControllerModelFactory } from 'three/addons/webxr/XRControllerModelFactory.js';
import { cleanAnatomyName } from './wikipedia-service.js';
import { INTERACTION_CONFIG } from './config.js';

/**
 * Gestore avanzato delle interazioni:
 * - Desktop (Mouse): Clicca per selezionare; trascina tasto sinistro per ruotare sul baricentro (Box3);
 *   trascina tasto destro per spostare; rotellina per avvicinare/allontanare; OrbitControls disabilitato durante il drag.
 * - Touch (Smartphone & Tablet): Tap su un pezzo per selezionarlo; 1 dito sullo sfondo per orbitare;
 *   2 dita (pinch/drag) per zoom e pan; trascina sul pezzo selezionato per ruotarlo sul baricentro
 *   o usa i modi Touch (Auto / Camera / Ruota / Sposta / Distanza).
 * - WebXR VR: Punta con il laser e tieni premuto Trigger o Grip per afferrare e spostare; ruota il polso per ruotare sul baricentro;
 *   muovi l'asse Y del thumbstick per allontanare/avvicinare lungo il raggio laser; tasto B/Y per ripristinare le posizioni.
 */
export class InteractionManager {
  constructor(renderer, scene, camera, controls, onSelectCallback, onResetTransformsCallback, onInputTypeChangeCallback = null, eventBus = null) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.controls = controls;
    this.onSelect = onSelectCallback;
    this.onResetTransforms = onResetTransformsCallback;
    this.onInputTypeChange = onInputTypeChangeCallback;
    this.eventBus = eventBus;

    this.raycaster = new THREE.Raycaster();
    this.mouse = new THREE.Vector2(-999, -999);
    this.prevMousePos = new THREE.Vector2();
    this.intersectableProviders = [];
    this.uiInteractables = [];

    this.hoveredObject = null;
    this.selectedMesh = null;

    // Stati di manipolazione Desktop & Touch
    this.isDraggingMesh = false;
    this.dragMode = null; // 'rotate' o 'translate'
    this.dragPointerId = null;
    this.dragBaricenter = new THREE.Vector3();
    this.startMeshPos = new THREE.Vector3();
    this.startMeshQuat = new THREE.Quaternion();
    this.dragPlane = new THREE.Plane();
    this.startPlaneIntersection = new THREE.Vector3();

    // Gestione Multi-Touch e Modalità Touch
    this.activePointers = new Map();
    this.pendingTouchTap = null;
    this.lastInputType = 'mouse';
    this.touchMode = 'auto'; // 'auto' | 'camera' | 'rotate' | 'translate'

    // Pre-allocazioni per Zero-Allocation nel Render Loop (72-90 FPS WebXR)
    this._hoverDirty = false;
    this._targetsDirty = true;
    this._cachedTargets = [];
    this._rayResults = [];
    this._tempMat4 = new THREE.Matrix4();
    this._ctrlWorldPos = new THREE.Vector3();
    this._ctrlWorldQuat = new THREE.Quaternion();
    this._forward = new THREE.Vector3();
    this._targetBaricenter = new THREE.Vector3();
    this._invStartCtrlQuat = new THREE.Quaternion();
    this._deltaQuat = new THREE.Quaternion();
    this._origOffset = new THREE.Vector3();
    this._camDir = new THREE.Vector3();
    this._camUp = new THREE.Vector3();
    this._camRight = new THREE.Vector3();
    this._qYaw = new THREE.Quaternion();
    this._qPitch = new THREE.Quaternion();
    this._planeHit = new THREE.Vector3();
    this._deltaMove = new THREE.Vector3();
    this._box3 = new THREE.Box3();
    this._boxCenter = new THREE.Vector3();
    this._boxSize = new THREE.Vector3();
    this._dollyDir = new THREE.Vector3();
    this._preFocusCamera = null;

    if (this.eventBus) {
      this.eventBus.on('systems:stateChanged', () => {
        this._targetsDirty = true;
      });
    }
    if (this.controls) {
      this.controls.addEventListener('change', () => {
        this._hoverDirty = true;
      });
    }

    // Supporto WebXR Controllers
    this.controllerFactory = new XRControllerModelFactory();
    this.controllers = [];
    this.controllerGrips = [];

    this.initDesktopEvents();
    this.initVREvents();
  }

  setTouchMode(mode) {
    const allowed = ['auto', 'camera', 'rotate', 'translate'];
    if (allowed.includes(mode)) {
      this.touchMode = mode;
    }
  }

  dollySelectedMesh(delta) {
    if (!this.selectedMesh) return false;
    this._box3.setFromObject(this.selectedMesh);
    this._box3.getCenter(this._boxCenter);

    this._dollyDir.subVectors(this._boxCenter, this.camera.position).normalize();
    const dist = this._boxCenter.distanceTo(this.camera.position);
    // Evita di far passare il pezzo dietro la telecamera
    if (delta < 0 && dist < INTERACTION_CONFIG.dollyMinDistance) return false;
    if (delta > 0 && dist > INTERACTION_CONFIG.dollyMaxDistance) return false;

    this.selectedMesh.position.addScaledVector(this._dollyDir, delta);
    if (this.eventBus) this.eventBus.emit('scene:meshTransformed', this.selectedMesh);
    return true;
  }

  notifyInputType(pointerType) {
    const normalized = pointerType === 'touch' ? 'touch' : 'mouse';
    if (this.lastInputType !== normalized) {
      this.lastInputType = normalized;
      if (this.eventBus) {
        this.eventBus.emit('input:typeChanged', normalized);
      }
      if (typeof this.onInputTypeChange === 'function') {
        this.onInputTypeChange(normalized);
      }
    }
  }

  updateMouseFromEvent(e) {
    const dom = this.renderer.domElement;
    const rect = dom.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return this.mouse;
    this.mouse.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    return this.mouse;
  }

  addIntersectableProvider(provider) {
    this.intersectableProviders.push(provider);
    this._targetsDirty = true;
  }

  addUIInteractable(mesh) {
    if (mesh) {
      this.uiInteractables.push(mesh);
      this._targetsDirty = true;
    }
  }

  getAllIntersectableObjects() {
    const isVR = Boolean(this.renderer.xr.isPresenting);
    if (!this._targetsDirty && this._lastTargetsVR === isVR) {
      return this._cachedTargets;
    }

    this._cachedTargets.length = 0;
    for (let i = 0; i < this.intersectableProviders.length; i++) {
      const p = this.intersectableProviders[i];
      if (typeof p.getIntersectableObjects === 'function') {
        const items = p.getIntersectableObjects();
        for (let j = 0; j < items.length; j++) {
          this._cachedTargets.push(items[j]);
        }
      }
    }
    if (isVR && this.uiInteractables.length > 0) {
      for (let i = 0; i < this.uiInteractables.length; i++) {
        this._cachedTargets.push(this.uiInteractables[i]);
      }
    }

    this._targetsDirty = false;
    this._lastTargetsVR = isVR;
    return this._cachedTargets;
  }

  initDesktopEvents() {
    const dom = this.renderer.domElement;
    dom.style.touchAction = 'none';

    const startMeshManipulation = (hitMesh, mode) => {
      this.isDraggingMesh = true;
      this.dragMode = mode;

      // Disabilita OrbitControls durante il drag per non muovere la camera
      if (this.controls) this.controls.enabled = false;

      // Calcola il baricentro geometrico tramite Box3
      const box = new THREE.Box3().setFromObject(hitMesh);
      box.getCenter(this.dragBaricenter);

      this.startMeshPos.copy(hitMesh.position);
      this.startMeshQuat.copy(hitMesh.quaternion);

      // Piano di traslazione ortogonale alla camera passante per il baricentro
      const camDir = new THREE.Vector3();
      this.camera.getWorldDirection(camDir);
      this.dragPlane.setFromNormalAndCoplanarPoint(camDir.negate(), this.dragBaricenter);

      this.raycaster.ray.intersectPlane(this.dragPlane, this.startPlaneIntersection);
    };

    const endDrag = () => {
      if (this.isDraggingMesh) {
        this.isDraggingMesh = false;
        this.dragMode = null;
        this.dragPointerId = null;
        if (this.controls) this.controls.enabled = true;
        if (this.eventBus) this.eventBus.emit('scene:meshTransformed', this.selectedMesh);
      }
    };

    dom.addEventListener('pointermove', (e) => {
      if (this.renderer.xr.isPresenting) return;
      this.notifyInputType(e.pointerType);

      const currentMouse = this.updateMouseFromEvent(e);

      if (e.pointerType === 'touch') {
        if (this.activePointers.has(e.pointerId)) {
          const ptr = this.activePointers.get(e.pointerId);
          ptr.x = e.clientX;
          ptr.y = e.clientY;
        }

        if (this.pendingTouchTap && this.pendingTouchTap.pointerId === e.pointerId) {
          const dist = Math.hypot(e.clientX - this.pendingTouchTap.startX, e.clientY - this.pendingTouchTap.startY);
          if (dist > INTERACTION_CONFIG.tapMaxMovePx) {
            this.pendingTouchTap.moved = true;
          }
        }

        // Con 2+ dita attive lascia sempre pieno controllo a OrbitControls (pinch/pan)
        if (this.activePointers.size >= 2) {
          endDrag();
          this.prevMousePos.set(e.clientX, e.clientY);
          return;
        }

        if (this.isDraggingMesh && this.dragPointerId === e.pointerId && this.selectedMesh) {
          this.handleDesktopDrag(e, currentMouse);
        }

        this.prevMousePos.set(e.clientX, e.clientY);
        return;
      }

      if (this.isDraggingMesh && this.selectedMesh) {
        this.handleDesktopDrag(e, currentMouse);
      } else {
        this._hoverDirty = true;
      }

      this.prevMousePos.set(e.clientX, e.clientY);
    });

    dom.addEventListener('pointerdown', (e) => {
      if (this.renderer.xr.isPresenting) return;
      this.notifyInputType(e.pointerType);

      this.activePointers.set(e.pointerId, {
        x: e.clientX,
        y: e.clientY,
        pointerType: e.pointerType
      });

      this.prevMousePos.set(e.clientX, e.clientY);
      this.updateMouseFromEvent(e);

      // Se arrivano 2+ dita su touch, interrompi eventuale drag singolo e attiva OrbitControls (pinch-to-zoom / 2-finger pan)
      if (e.pointerType === 'touch' && this.activePointers.size >= 2) {
        this.pendingTouchTap = null;
        endDrag();
        return;
      }

      const targets = this.getAllIntersectableObjects();
      if (targets.length === 0) return;

      this.raycaster.setFromCamera(this.mouse, this.camera);
      const intersects = this.raycaster.intersectObjects(targets, true);
      const hitMesh = intersects.length > 0 ? intersects[0].object : null;

      if (e.pointerType === 'touch') {
        let alreadySelectedOnDown = false;

        if (hitMesh) {
          if (this.touchMode === 'rotate' || this.touchMode === 'translate') {
            this.selectObject(hitMesh);
            alreadySelectedOnDown = true;
            this.dragPointerId = e.pointerId;
            startMeshManipulation(hitMesh, this.touchMode);
          } else if (this.touchMode === 'auto' && hitMesh === this.selectedMesh) {
            this.dragPointerId = e.pointerId;
            startMeshManipulation(hitMesh, 'rotate');
          }
        }

        this.pendingTouchTap = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          hitMesh,
          moved: false,
          alreadySelectedOnDown
        };
        return;
      }

      // Modalità Mouse Desktop (invariata)
      if (hitMesh) {
        this.selectObject(hitMesh);

        // Prepara manipolazione (Tasto sinistro = rotazione, Tasto destro = traslazione)
        if (e.button === 0 || e.button === 2) {
          this.dragPointerId = e.pointerId;
          startMeshManipulation(hitMesh, (e.button === 0) ? 'rotate' : 'translate');
        }
      }
    });

    const handlePointerFinish = (e) => {
      this.activePointers.delete(e.pointerId);

      if (e.pointerType === 'touch') {
        if (
          e.type === 'pointerup' &&
          this.pendingTouchTap &&
          this.pendingTouchTap.pointerId === e.pointerId &&
          !this.pendingTouchTap.moved &&
          !this.pendingTouchTap.alreadySelectedOnDown &&
          this.pendingTouchTap.hitMesh
        ) {
          this.selectObject(this.pendingTouchTap.hitMesh);
        }

        if (this.pendingTouchTap && this.pendingTouchTap.pointerId === e.pointerId) {
          this.pendingTouchTap = null;
        }

        if (this.dragPointerId === e.pointerId || this.activePointers.size === 0) {
          endDrag();
        }
        return;
      }

      endDrag();
    };

    dom.addEventListener('pointerup', handlePointerFinish);
    dom.addEventListener('pointercancel', handlePointerFinish);
    dom.addEventListener('pointerleave', (e) => {
      this.activePointers.delete(e.pointerId);
      if (e.pointerType !== 'touch') {
        endDrag();
        this.mouse.set(-999, -999);
        this.clearHover();
      }
    });

    // Disabilita menu contestuale per consentire il trascinamento col tasto destro
    dom.addEventListener('contextmenu', (e) => {
      if (this.selectedMesh) {
        e.preventDefault();
      }
    });

    // Rotellina del mouse: avvicina/allontana la mesh selezionata
    dom.addEventListener('wheel', (e) => {
      if (this.renderer.xr.isPresenting) return;
      if (this.selectedMesh) {
        // Se il cursore è sopra la mesh selezionata o la si sta trascinando
        this.raycaster.setFromCamera(this.mouse, this.camera);
        const intersects = this.raycaster.intersectObject(this.selectedMesh, true);
        if (intersects.length > 0 || this.isDraggingMesh) {
          e.preventDefault();
          const delta = -Math.sign(e.deltaY) * INTERACTION_CONFIG.wheelDollyStep;
          this.dollySelectedMesh(delta);
        }
      }
    }, { passive: false });
  }

  handleDesktopDrag(e, currentMouse) {
    if (!this.selectedMesh) return;

    const deltaPixelX = e.clientX - this.prevMousePos.x;
    const deltaPixelY = e.clientY - this.prevMousePos.y;

    if (this.dragMode === 'rotate') {
      const rotSpeed = INTERACTION_CONFIG.desktopRotSpeed;

      this._camUp.copy(this.camera.up).normalize();
      this.camera.getWorldDirection(this._camDir);
      this._camRight.crossVectors(this._camDir, this._camUp).normalize();

      this._qYaw.setFromAxisAngle(this._camUp, deltaPixelX * rotSpeed);
      this._qPitch.setFromAxisAngle(this._camRight, deltaPixelY * rotSpeed);
      this._deltaQuat.multiplyQuaternions(this._qYaw, this._qPitch);

      this._origOffset.subVectors(this.selectedMesh.position, this.dragBaricenter);
      this._origOffset.applyQuaternion(this._deltaQuat);
      this.selectedMesh.position.copy(this.dragBaricenter).add(this._origOffset);

      this.selectedMesh.quaternion.premultiply(this._deltaQuat);

    } else if (this.dragMode === 'translate') {
      this.raycaster.setFromCamera(currentMouse, this.camera);
      if (this.raycaster.ray.intersectPlane(this.dragPlane, this._planeHit)) {
        this._deltaMove.subVectors(this._planeHit, this.startPlaneIntersection);
        this.selectedMesh.position.copy(this.startMeshPos).add(this._deltaMove);
      }
    }
  }

  initVREvents() {
    for (let i = 0; i < 2; i++) {
      const controller = this.renderer.xr.getController(i);
      controller.userData.id = i;
      controller.userData.grabbedMesh = null;
      controller.userData.grabBaricenter = new THREE.Vector3();
      controller.userData.grabDistance = 1.0;
      controller.userData.startMeshPos = new THREE.Vector3();
      controller.userData.startMeshQuat = new THREE.Quaternion();
      controller.userData.startControllerPos = new THREE.Vector3();
      controller.userData.startControllerQuat = new THREE.Quaternion();
      controller.userData.lastBState = false;

      // Eventi presa VR: Trigger e Grip
      controller.addEventListener('selectstart', (e) => this.handleVRGrabStart(e.target));
      controller.addEventListener('selectend', (e) => this.handleVRGrabEnd(e.target));
      controller.addEventListener('squeezestart', (e) => this.handleVRGrabStart(e.target));
      controller.addEventListener('squeezeend', (e) => this.handleVRGrabEnd(e.target));

      this.scene.add(controller);

      // Raggio laser visivo
      const laser = this.createLaserPointer();
      controller.add(laser);
      controller.userData.laser = laser;

      // Reticolo d'impatto
      const reticle = this.createReticle();
      this.scene.add(reticle);
      controller.userData.reticle = reticle;

      this.controllers.push(controller);

      // Modello fisico 3D controller
      const grip = this.renderer.xr.getControllerGrip(i);
      grip.add(this.controllerFactory.createControllerModel(grip));
      this.scene.add(grip);
      this.controllerGrips.push(grip);
    }
  }

  createLaserPointer() {
    const length = 5;
    const geometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, -length)
    ]);
    const material = new THREE.LineBasicMaterial({
      color: 0x00e5ff,
      linewidth: 3,
      transparent: true,
      opacity: 0.8
    });
    const line = new THREE.Line(geometry, material);
    line.name = 'laserPointer';
    return line;
  }

  createReticle() {
    const ringGeo = new THREE.RingGeometry(0.012, 0.022, 32);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x00e5ff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85
    });
    const reticle = new THREE.Mesh(ringGeo, ringMat);
    reticle.visible = false;
    return reticle;
  }

  handleVRGrabStart(controller) {
    const targets = this.getAllIntersectableObjects();
    if (targets.length === 0) return;

    const tempMatrix = new THREE.Matrix4().identity().extractRotation(controller.matrixWorld);
    this.raycaster.ray.origin.setFromMatrixPosition(controller.matrixWorld);
    this.raycaster.ray.direction.set(0, 0, -1).applyMatrix4(tempMatrix);

    const intersects = this.raycaster.intersectObjects(targets, true);

    if (intersects.length > 0) {
      const hit = intersects[0];

      // Se ha colpito il pannello UI 3D dei 9 livelli
      if (hit.object.userData.isVRInteractiveUI) {
        const panel = hit.object.userData.panelInstance;
        if (panel && typeof panel.handleLaserClick === 'function') {
          panel.handleLaserClick(hit.uv);
          this.triggerHaptic(controller, 0.8, 60);
        }
        return;
      }

      // Altrimenti ha afferrato una parte anatomica
      const mesh = hit.object;
      this.selectObject(mesh);
      this.triggerHaptic(controller, 0.7, 70);

      controller.userData.grabbedMesh = mesh;

      // Baricentro calcolato tramite Box3
      const box = new THREE.Box3().setFromObject(mesh);
      box.getCenter(controller.userData.grabBaricenter);

      const ctrlWorldPos = new THREE.Vector3();
      controller.getWorldPosition(ctrlWorldPos);
      const ctrlWorldQuat = new THREE.Quaternion();
      controller.getWorldQuaternion(ctrlWorldQuat);

      controller.userData.startControllerPos.copy(ctrlWorldPos);
      controller.userData.startControllerQuat.copy(ctrlWorldQuat);
      controller.userData.startMeshPos.copy(mesh.position);
      controller.userData.startMeshQuat.copy(mesh.quaternion);

      // Distanza iniziale dal controller al baricentro della parte
      controller.userData.grabDistance = ctrlWorldPos.distanceTo(controller.userData.grabBaricenter);
    }
  }

  handleVRGrabEnd(controller) {
    if (controller.userData.grabbedMesh) {
      const released = controller.userData.grabbedMesh;
      controller.userData.grabbedMesh = null;
      this.triggerHaptic(controller, 0.4, 40);
      if (this.eventBus) this.eventBus.emit('scene:meshTransformed', released);
    }
  }

  triggerHaptic(controller, intensity = 0.6, durationMs = 60) {
    const session = this.renderer.xr.getSession();
    if (session && session.inputSources) {
      const inputSource = session.inputSources[controller.userData.id];
      if (inputSource && inputSource.gamepad && inputSource.gamepad.hapticActuators) {
        const actuator = inputSource.gamepad.hapticActuators[0];
        if (actuator && actuator.pulse) {
          actuator.pulse(intensity, durationMs);
        }
      }
    }
  }

  selectObject(mesh, organKey = null) {
    if (!mesh) return;

    this.selectedMesh = mesh;

    // Estrai e pulisci il nome anatomico
    const rawName = mesh.name || mesh.parent?.name || 'Struttura Anatomica';
    const cleanName = cleanAnatomyName(rawName);

    const data = {
      id: rawName,
      name: cleanName,
      rawName: rawName,
      organKey: organKey,
      systemId: mesh.userData.systemId || null,
      system: mesh.userData.systemName || 'Z-Anatomy',
      anatomyMeta: mesh.userData.anatomyMeta || null,
      mesh: mesh
    };

    if (this.eventBus) {
      this.eventBus.emit('organ:selected', { data, mesh });
    }
    if (typeof this.onSelect === 'function') {
      this.onSelect(data, mesh);
    }
  }

  /**
   * Centra camera e pivot di OrbitControls sul Box3 di un organo isolato.
   */
  focusCameraOnBox(box3) {
    if (!box3 || box3.isEmpty() || this.renderer.xr.isPresenting) return;

    if (!this._preFocusCamera && this.controls) {
      this._preFocusCamera = {
        position: this.camera.position.clone(),
        target: this.controls.target.clone()
      };
    }

    box3.getCenter(this._boxCenter);
    box3.getSize(this._boxSize);

    const radius = Math.max(this._boxSize.length() * 0.5, 0.08);
    const idealDist = THREE.MathUtils.clamp(radius * 2.8, 0.35, 3.6);

    if (this.controls) {
      this._dollyDir.subVectors(this.camera.position, this.controls.target).normalize();
      if (this._dollyDir.lengthSq() < 0.0001) {
        this._dollyDir.set(0, 0.15, 1).normalize();
      }
      this.controls.target.copy(this._boxCenter);
      this.camera.position.copy(this._boxCenter).addScaledVector(this._dollyDir, idealDist);
      this.controls.update();
    }
  }

  restoreCameraFocus() {
    if (!this._preFocusCamera || this.renderer.xr.isPresenting) return;
    if (this.controls) {
      this.camera.position.copy(this._preFocusCamera.position);
      this.controls.target.copy(this._preFocusCamera.target);
      this.controls.update();
    }
    this._preFocusCamera = null;
  }

  update(time) {
    const isPresenting = this.renderer.xr.isPresenting;

    if (!isPresenting) {
      if (this._hoverDirty && !this.isDraggingMesh && this.lastInputType !== 'touch') {
        this._hoverDirty = false;
        this.updateDesktopHover();
      }
    } else {
      this.updateVRControllers();
    }
  }

  updateDesktopHover() {
    if (this.mouse.x === -999) return;

    const targets = this.getAllIntersectableObjects();
    if (targets.length === 0) return;

    this.raycaster.setFromCamera(this.mouse, this.camera);
    this._rayResults.length = 0;
    this.raycaster.intersectObjects(targets, false, this._rayResults);

    if (this._rayResults.length > 0) {
      const hit = this._rayResults[0].object;
      if (this.hoveredObject !== hit) {
        this.clearHover();
        this.hoveredObject = hit;
        this.applyHoverEffect(hit, true);
        document.body.style.cursor = 'pointer';
      }
    } else {
      if (this.hoveredObject) {
        this.clearHover();
        document.body.style.cursor = 'default';
      }
    }
  }

  updateVRControllers() {
    const targets = this.getAllIntersectableObjects();
    const session = this.renderer.xr.getSession();

    for (let cIdx = 0; cIdx < this.controllers.length; cIdx++) {
      const controller = this.controllers[cIdx];
      const laser = controller.userData.laser;
      const reticle = controller.userData.reticle;

      controller.getWorldPosition(this._ctrlWorldPos);
      controller.getWorldQuaternion(this._ctrlWorldQuat);

      // 1. Controllo pulsante B/Y per "Ripristina Posizioni" dal controller VR
      if (session && session.inputSources) {
        const inputSource = session.inputSources[controller.userData.id];
        const gp = inputSource?.gamepad;

        if (gp) {
          const isBPressed = (gp.buttons[4]?.pressed || gp.buttons[5]?.pressed || false);
          if (isBPressed && !controller.userData.lastBState) {
            if (typeof this.onResetTransforms === 'function') {
              this.onResetTransforms();
              this.triggerHaptic(controller, 0.9, 100);
            }
          }
          controller.userData.lastBState = isBPressed;

          // Asse Y del Thumbstick per avvicinare/allontanare il pezzo afferrato
          if (controller.userData.grabbedMesh) {
            const stickY = (gp.axes.length >= 4) ? gp.axes[3] : (gp.axes[1] || 0);
            if (Math.abs(stickY) > INTERACTION_CONFIG.vrThumbstickDeadzone) {
              controller.userData.grabDistance += -stickY * INTERACTION_CONFIG.vrThumbstickSpeed;
              controller.userData.grabDistance = THREE.MathUtils.clamp(
                controller.userData.grabDistance,
                INTERACTION_CONFIG.vrGrabMinDist,
                INTERACTION_CONFIG.vrGrabMaxDist
              );
            }
          }
        }
      }

      // 2. Manipolazione della mesh afferrata (zero-allocation)
      if (controller.userData.grabbedMesh) {
        const mesh = controller.userData.grabbedMesh;

        this._forward.set(0, 0, -1).applyQuaternion(this._ctrlWorldQuat);
        this._targetBaricenter.copy(this._ctrlWorldPos).addScaledVector(this._forward, controller.userData.grabDistance);

        this._invStartCtrlQuat.copy(controller.userData.startControllerQuat).invert();
        this._deltaQuat.copy(this._ctrlWorldQuat).multiply(this._invStartCtrlQuat);

        mesh.quaternion.copy(this._deltaQuat).multiply(controller.userData.startMeshQuat);

        this._origOffset.subVectors(controller.userData.startMeshPos, controller.userData.grabBaricenter);
        this._origOffset.applyQuaternion(this._deltaQuat);
        mesh.position.copy(this._targetBaricenter).add(this._origOffset);

        laser.scale.z = controller.userData.grabDistance / 5;
        reticle.visible = true;
        reticle.position.copy(this._targetBaricenter);
        reticle.quaternion.copy(this.camera.quaternion);

        continue;
      }

      // 3. Puntamento laser standard se non sta afferrando nulla
      this._tempMat4.identity().extractRotation(controller.matrixWorld);
      this.raycaster.ray.origin.copy(this._ctrlWorldPos);
      this.raycaster.ray.direction.set(0, 0, -1).applyMatrix4(this._tempMat4);

      this._rayResults.length = 0;
      this.raycaster.intersectObjects(targets, false, this._rayResults);

      if (this._rayResults.length > 0) {
        const hit = this._rayResults[0];
        laser.scale.z = hit.distance / 5;
        reticle.visible = true;
        reticle.position.copy(hit.point);
        reticle.quaternion.copy(this.camera.quaternion);

        this.applyHoverEffect(hit.object, true);
      } else {
        laser.scale.z = 1;
        reticle.visible = false;
        this.clearHover();
      }
    }
  }

  applyHoverEffect(object, isHovered) {
    if (!object || !object.material || object.userData.isVRInteractiveUI) return;

    for (const p of this.intersectableProviders) {
      if (typeof p.highlightPart === 'function') {
        p.highlightPart(object, object === this.selectedMesh);
        return;
      }
    }

    if (isHovered && object.material.emissive) {
      const isSelected = object === this.selectedMesh;
      object.material.emissive.setHex(
        isSelected ? INTERACTION_CONFIG.highlightSelectedHex : INTERACTION_CONFIG.highlightHoverHex
      );
      object.material.emissiveIntensity = isSelected
        ? INTERACTION_CONFIG.highlightSelectedIntensity
        : INTERACTION_CONFIG.highlightHoverIntensity;
      object.material.needsUpdate = true;
    }
  }

  clearHover() {
    if (this.hoveredObject) {
      if (this.hoveredObject.material && this.hoveredObject !== this.selectedMesh) {
        const mats = Array.isArray(this.hoveredObject.material)
          ? this.hoveredObject.material
          : [this.hoveredObject.material];
        mats.forEach(mat => {
          if (mat && mat.emissive) {
            mat.emissive.setHex(0x000000);
            mat.emissiveIntensity = 0.0;
            mat.needsUpdate = true;
          }
        });
      }
      this.hoveredObject = null;
    }

    for (const p of this.intersectableProviders) {
      if (typeof p.clearHighlight === 'function') {
        p.clearHighlight();
        if (this.selectedMesh && typeof p.highlightPart === 'function') {
          p.highlightPart(this.selectedMesh, true);
        }
      }
    }
  }
}
