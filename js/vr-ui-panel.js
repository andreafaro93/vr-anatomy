import * as THREE from 'three';
import { SYSTEM_CONFIGS, STEP_LABELS, VR_PANEL_CONFIG } from './config.js';
import { AssetManager } from './core/asset-manager.js';

/**
 * Pannelli 3D immersivi per WebXR:
 * 1. VRLayersPanel (a sinistra):
 *    - Schede separate [ APPARATI ] | [ SISTEMI ] | [ 🔍 ORGANI ]
 *    - Barra Profondità Strati (Peeling 1.0 → 5.0)
 *    - Sotto-controlli 3 strati Sistema Muscolare [Sup][Int][Prof]
 *    - Selettore rapido filtrabile organi + Isola / Mostra tutto / Ghost 5%
 * 2. VRMedicalPanel (a destra): Scheda anatomica (Wiki Interna / Wikipedia IT)
 */
export class VRLayersPanel {
  constructor(scene, glbLoader, eventBus = null, organIndex = null) {
    this.scene = scene;
    this.glbLoader = glbLoader;
    this.eventBus = eventBus;
    this.organIndex = organIndex;

    this.activeTab = 'apparato'; // 'apparato' | 'sistema' | 'organi'
    this.organBucket = 'macro';  // 'macro' | 'A-C' | 'D-L' | 'M-R' | 'S-Z'

    const cfg = VR_PANEL_CONFIG.layersPanel;
    this.canvasWidth = cfg.canvasSize;
    this.canvasHeight = cfg.canvasSize;
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvasWidth;
    this.canvas.height = this.canvasHeight;
    this.ctx = this.canvas.getContext('2d');

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;

    this.group = new THREE.Group();
    this.group.position.set(...cfg.position);
    this.group.rotation.set(...cfg.rotation);

    this.buttonHitRegions = [];

    this.initMesh(cfg);
    this.render();
    this.scene.add(this.group);

    if (this.eventBus) {
      this.eventBus.on('systems:stateChanged', () => this.render());
      this.eventBus.on('scene:peelingChanged', () => this.render());
      this.eventBus.on('scene:isolationChanged', () => this.render());
      this.eventBus.on('wiki:loaded', () => {
        if (this.activeTab === 'organi') this.render();
      });
    } else if (this.glbLoader) {
      this.glbLoader.setStateChangeCallback(() => this.render());
    }
  }

  initMesh(cfg = VR_PANEL_CONFIG.layersPanel) {
    const panelGeo = new THREE.PlaneGeometry(...cfg.planeSize);
    const panelMat = new THREE.MeshBasicMaterial({
      map: this.texture,
      transparent: true,
      opacity: 0.96,
      side: THREE.DoubleSide
    });
    this.panelMesh = new THREE.Mesh(panelGeo, panelMat);
    this.panelMesh.name = 'VRLayersPanelMesh';
    this.panelMesh.userData.isVRInteractiveUI = true;
    this.panelMesh.userData.panelInstance = this;
    this.group.add(this.panelMesh);

    const frameGeo = new THREE.PlaneGeometry(...cfg.frameSize);
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x070e1b, metalness: 0.7, roughness: 0.3 });
    const frameMesh = new THREE.Mesh(frameGeo, frameMat);
    frameMesh.position.z = -0.005;
    this.group.add(frameMesh);
  }

  render() {
    const ctx = this.ctx;
    const w = this.canvasWidth;
    const h = this.canvasHeight;

    ctx.clearRect(0, 0, w, h);
    this.buttonHitRegions = [];

    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#091322');
    grad.addColorStop(1, '#020617');
    ctx.fillStyle = grad;
    ctx.roundRect(10, 10, w - 20, h - 20, 24);
    ctx.fill();

    ctx.strokeStyle = '#00e5ff';
    ctx.lineWidth = 4;
    ctx.roundRect(10, 10, w - 20, h - 20, 24);
    ctx.stroke();

    // Intestazione + GUIDA VR
    ctx.fillStyle = '#00e5ff';
    ctx.font = 'bold 26px system-ui, sans-serif';
    ctx.fillText('🫀 APPARATI, SISTEMI & RICERCA', 32, 50);

    const tutX = 776, tutY = 22, tutW = 212, tutH = 42;
    ctx.fillStyle = '#0f172a';
    ctx.roundRect(tutX, tutY, tutW, tutH, 10);
    ctx.fill();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 18px system-ui, sans-serif';
    ctx.fillText('📘 GUIDA VR', tutX + 42, tutY + 27);
    this.buttonHitRegions.push({ type: 'tutorial', x: tutX, y: tutY, w: tutW, h: tutH });

    // Schede Tab: [ APPARATI (6) ] | [ SISTEMI (7) ] | [ 🔍 ORGANI ]
    const tabs = [
      { id: 'apparato', label: '🫀 APPARATI (6)' },
      { id: 'sistema', label: '🦴 SISTEMI (7)' },
      { id: 'organi', label: '🔍 ORGANI / ISOLA' }
    ];
    const tabY = 74, tabH = 42, tabGap = 12, tabW = (w - 64 - tabGap * 2) / 3;
    tabs.forEach((t, idx) => {
      const tx = 32 + idx * (tabW + tabGap);
      const isAct = this.activeTab === t.id;
      ctx.fillStyle = isAct ? 'rgba(0, 229, 255, 0.22)' : '#0f172a';
      ctx.roundRect(tx, tabY, tabW, tabH, 10);
      ctx.fill();
      ctx.strokeStyle = isAct ? '#00e5ff' : '#334155';
      ctx.lineWidth = isAct ? 2.5 : 1.5;
      ctx.stroke();

      ctx.fillStyle = isAct ? '#ffffff' : '#94a3b8';
      ctx.font = 'bold 18px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(t.label, tx + tabW / 2, tabY + 27);
      ctx.textAlign = 'left';

      this.buttonHitRegions.push({ type: 'tab', tabId: t.id, x: tx, y: tabY, w: tabW, h: tabH });
    });

    // Barra Profondità Strati (Peeling 1.0 - 5.0)
    const peelY = 126, peelH = 44;
    ctx.fillStyle = '#0f172a';
    ctx.roundRect(32, peelY, w - 64, peelH, 10);
    ctx.fill();
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const curDepth = this.glbLoader ? this.glbLoader.currentPeelingDepth : 5.0;
    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 18px system-ui, sans-serif';
    ctx.fillText(`🧬 PROFONDITÀ STRATI (PEELING): Liv. ${curDepth.toFixed(1)} / 5.0`, 48, peelY + 28);

    const pMinusX = 770, pPlusX = 930, pBtnSize = 36;
    ctx.fillStyle = '#1e293b';
    ctx.roundRect(pMinusX, peelY + 4, pBtnSize, pBtnSize, 18);
    ctx.fill();
    ctx.strokeStyle = '#00e5ff';
    ctx.stroke();
    ctx.fillStyle = '#00e5ff';
    ctx.font = 'bold 22px system-ui, sans-serif';
    ctx.fillText('−', pMinusX + 10, peelY + 30);
    this.buttonHitRegions.push({ type: 'peel_minus', x: pMinusX, y: peelY + 4, w: pBtnSize, h: pBtnSize });

    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 18px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${curDepth.toFixed(1)}`, (pMinusX + pBtnSize + pPlusX) / 2, peelY + 28);
    ctx.textAlign = 'left';

    ctx.fillStyle = '#1e293b';
    ctx.roundRect(pPlusX, peelY + 4, pBtnSize, pBtnSize, 18);
    ctx.fill();
    ctx.strokeStyle = '#00e5ff';
    ctx.stroke();
    ctx.fillStyle = '#00e5ff';
    ctx.font = 'bold 22px system-ui, sans-serif';
    ctx.fillText('+', pPlusX + 10, peelY + 30);
    this.buttonHitRegions.push({ type: 'peel_plus', x: pPlusX, y: peelY + 4, w: pBtnSize, h: pBtnSize });

    // Contenuto Scheda Attiva
    if (this.activeTab === 'organi') {
      this.renderOrganFilterView(ctx, w, 184);
    } else {
      this.renderSystemsCategoryView(ctx, w, 184, this.activeTab);
    }

    // Credits in basso
    const credY = 918;
    ctx.fillStyle = '#0f172a';
    ctx.roundRect(30, credY, w - 60, h - credY - 22, 12);
    ctx.fill();
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 16px system-ui, sans-serif';
    ctx.fillText('Z-Anatomy (CC BY 4.0) — Modelli anatomici open-source • z-anatomy.net', 48, credY + 30);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '15px system-ui, sans-serif';
    ctx.fillText('Trigger/Grip: afferra e ruota • Thumbstick Y: distanza • B/Y: ripristina posizioni', 48, credY + 58);

    this.texture.needsUpdate = true;
  }

  renderSystemsCategoryView(ctx, w, startY, category) {
    const states = this.glbLoader ? this.glbLoader.getSystemsState() : {};
    const filtered = SYSTEM_CONFIGS.filter(c => c.category === category);
    const rowH = 92;

    filtered.forEach((conf, idx) => {
      const state = states[conf.id] || {
        visible: conf.defaultVisible,
        opacity: conf.defaultOpacity,
        step: conf.defaultVisible ? 4 : 0,
        loaded: conf.initialLoad,
        loading: false,
        skeletonOnly: conf.skeletonOnly || false
      };

      const y = startY + idx * rowH;

      ctx.fillStyle = state.visible ? 'rgba(0, 229, 255, 0.08)' : 'rgba(255, 255, 255, 0.025)';
      ctx.roundRect(30, y, w - 60, rowH - 8, 10);
      ctx.fill();

      ctx.fillStyle = `#${conf.pbrColor ? conf.pbrColor.toString(16).padStart(6, '0') : '00e5ff'}`;
      ctx.beginPath();
      ctx.arc(54, y + 26, 9, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = state.visible ? '#ffffff' : '#cbd5e1';
      ctx.font = 'bold 21px system-ui, sans-serif';
      ctx.fillText(conf.name, 74, y + 32);

      // Pulsante stato/toggle
      const tX = 530, tY = y + 8, tW = 134, tH = 38;
      if (state.loading) {
        ctx.fillStyle = '#f59e0b';
        ctx.roundRect(tX, tY, tW, tH, 7);
        ctx.fill();
        ctx.fillStyle = '#000000';
        ctx.font = 'bold 14px system-ui, sans-serif';
        ctx.fillText('CARICAMENTO...', tX + 8, tY + 25);
      } else if (state.loaded && state.visible) {
        ctx.fillStyle = '#10b981';
        ctx.roundRect(tX, tY, tW, tH, 7);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 16px system-ui, sans-serif';
        ctx.fillText('✓ ATTIVO', tX + 26, tY + 25);
      } else {
        ctx.fillStyle = state.loaded ? '#334155' : '#1e293b';
        ctx.roundRect(tX, tY, tW, tH, 7);
        ctx.fill();
        ctx.fillStyle = '#cbd5e1';
        ctx.font = 'bold 15px system-ui, sans-serif';
        ctx.fillText(state.loaded ? 'NASCOSTO' : 'ON-DEMAND', tX + 18, tY + 25);
      }
      this.buttonHitRegions.push({ type: 'toggle', systemId: conf.id, x: tX, y: tY, w: tW, h: tH });

      // Step − / +
      if (!conf.skeletonOnly) {
        const stepY = y + 8;
        const minusX = 685, plusX = 885, btnSz = 38;

        ctx.fillStyle = '#1e293b';
        ctx.roundRect(minusX, stepY, btnSz, btnSz, 19);
        ctx.fill();
        ctx.strokeStyle = '#00e5ff';
        ctx.stroke();
        ctx.fillStyle = '#00e5ff';
        ctx.font = 'bold 22px system-ui, sans-serif';
        ctx.fillText('−', minusX + 11, stepY + 27);
        this.buttonHitRegions.push({ type: 'step_minus', systemId: conf.id, x: minusX, y: stepY, w: btnSz, h: btnSz });

        const curStep = Math.max(0, Math.min(4, state.step !== undefined ? state.step : 4));
        const labelText = state.customOpacityLabel || STEP_LABELS[curStep];
        ctx.fillStyle = '#38bdf8';
        ctx.font = 'bold 18px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(labelText, (minusX + btnSz + plusX) / 2, stepY + 25);
        ctx.textAlign = 'left';

        ctx.fillStyle = '#1e293b';
        ctx.roundRect(plusX, stepY, btnSz, btnSz, 19);
        ctx.fill();
        ctx.strokeStyle = '#00e5ff';
        ctx.stroke();
        ctx.fillStyle = '#00e5ff';
        ctx.font = 'bold 22px system-ui, sans-serif';
        ctx.fillText('+', plusX + 10, stepY + 27);
        this.buttonHitRegions.push({ type: 'step_plus', systemId: conf.id, x: plusX, y: stepY, w: btnSz, h: btnSz });
      }

      // 3 Sotto-interruttori reali per Sistema Muscolare
      if (conf.hasMuscleSubLayers && state.subLayers) {
        const subY = y + 50;
        const subs = [
          { num: 1, label: '1: Superficiali' },
          { num: 2, label: '2: Intermedi' },
          { num: 3, label: '3: Profondi' }
        ];
        subs.forEach((sb, sIdx) => {
          const sx = 74 + sIdx * 185;
          const sw = 172, sh = 28;
          const isSubOn = state.visible && state.subLayers[sb.num]?.visible;
          ctx.fillStyle = isSubOn ? 'rgba(0, 229, 255, 0.22)' : '#1e293b';
          ctx.roundRect(sx, subY, sw, sh, 6);
          ctx.fill();
          ctx.strokeStyle = isSubOn ? '#00e5ff' : '#334155';
          ctx.lineWidth = 1.5;
          ctx.stroke();

          ctx.fillStyle = isSubOn ? '#ffffff' : '#94a3b8';
          ctx.font = 'bold 14px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(sb.label, sx + sw / 2, subY + 19);
          ctx.textAlign = 'left';

          this.buttonHitRegions.push({ type: 'muscle_sub', layerNum: sb.num, x: sx, y: subY, w: sw, h: sh });
        });
      }
    });
  }

  renderOrganFilterView(ctx, w, startY) {
    // Pulsanti filtro rapido per lettera/macro
    const buckets = [
      { id: 'macro', label: '★ Principali' },
      { id: 'A-C', label: 'A–C' },
      { id: 'D-L', label: 'D–L' },
      { id: 'M-R', label: 'M–R' },
      { id: 'S-Z', label: 'S–Z' }
    ];
    const bGap = 10;
    const bW = (w - 64 - bGap * (buckets.length - 1)) / buckets.length;
    buckets.forEach((b, i) => {
      const bx = 32 + i * (bW + bGap);
      const isAct = this.organBucket === b.id;
      ctx.fillStyle = isAct ? '#0284c7' : '#1e293b';
      ctx.roundRect(bx, startY, bW, 40, 8);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 16px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(b.label, bx + bW / 2, startY + 26);
      ctx.textAlign = 'left';
      this.buttonHitRegions.push({ type: 'organ_bucket', bucket: b.id, x: bx, y: startY, w: bW, h: 40 });
    });

    // Elenco organi filtrati (fino a 7)
    const entries = this.organIndex ? this.organIndex.getVRBucketEntries(this.organBucket, 7) : [];
    const listY = startY + 54;
    const rowH = 78;

    entries.forEach((entry, idx) => {
      const y = listY + idx * rowH;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
      ctx.roundRect(32, y, w - 64, rowH - 8, 10);
      ctx.fill();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 21px system-ui, sans-serif';
      ctx.fillText(entry.title, 52, y + 29);

      ctx.fillStyle = '#94a3b8';
      ctx.font = '15px system-ui, sans-serif';
      ctx.fillText(`${entry.systemName}${entry.loaded ? '' : ' • On-demand'}`, 52, y + 54);

      const isoX = 760, isoY = y + 14, isoW = 200, isoH = 42;
      ctx.fillStyle = '#0f172a';
      ctx.roundRect(isoX, isoY, isoW, isoH, 8);
      ctx.fill();
      ctx.strokeStyle = '#10b981';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#34d399';
      ctx.font = 'bold 17px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('🎯 ISOLA ORGANO', isoX + isoW / 2, isoY + 27);
      ctx.textAlign = 'left';

      this.buttonHitRegions.push({ type: 'isolate_organ', organId: entry.id, x: isoX, y: isoY, w: isoW, h: isoH });
    });

    // Barra inferiore controlli Isolamento: Mostra tutto + Ghost 5%
    const barY = 842;
    const isIso = Boolean(this.glbLoader && this.glbLoader.isolationState.active);
    const isGhost = Boolean(this.glbLoader && this.glbLoader.isolationState.ghostMode);

    ctx.fillStyle = isIso ? '#00e5ff' : '#1e293b';
    ctx.roundRect(32, barY, 460, 52, 10);
    ctx.fill();
    ctx.fillStyle = isIso ? '#020617' : '#64748b';
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('👁️ MOSTRA TUTTO (ESCI DA ISOLAMENTO)', 32 + 230, barY + 33);
    this.buttonHitRegions.push({ type: 'exit_isolation', x: 32, y: barY, w: 460, h: 52 });

    ctx.fillStyle = isGhost ? 'rgba(0, 229, 255, 0.22)' : '#1e293b';
    ctx.roundRect(512, barY, 480, 52, 10);
    ctx.fill();
    ctx.strokeStyle = isGhost ? '#00e5ff' : '#334155';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = isGhost ? '#ffffff' : '#cbd5e1';
    ctx.fillText(`👻 CONTESTO GHOST 5%: ${isGhost ? 'ON' : 'OFF'}`, 512 + 240, barY + 33);
    ctx.textAlign = 'left';
    this.buttonHitRegions.push({ type: 'toggle_iso_ghost', x: 512, y: barY, w: 480, h: 52 });
  }

  handleLaserClick(uv) {
    if (!uv) return false;
    const px = uv.x * this.canvasWidth;
    const py = (1 - uv.y) * this.canvasHeight;

    for (const btn of this.buttonHitRegions) {
      if (px >= btn.x && px <= btn.x + btn.w && py >= btn.y && py <= btn.y + btn.h) {
        if (btn.type === 'tutorial') {
          if (this.medicalPanel && typeof this.medicalPanel.showVRTutorial === 'function') {
            this.medicalPanel.showVRTutorial();
          }
          return true;
        } else if (btn.type === 'tab') {
          this.activeTab = btn.tabId;
        } else if (btn.type === 'peel_minus') {
          const cur = this.glbLoader.currentPeelingDepth || 5.0;
          this.glbLoader.setPeelingDepth(Math.max(1.0, cur - 0.5));
          return true;
        } else if (btn.type === 'peel_plus') {
          const cur = this.glbLoader.currentPeelingDepth || 5.0;
          this.glbLoader.setPeelingDepth(Math.min(5.0, cur + 0.5));
          return true;
        } else if (btn.type === 'toggle') {
          const sys = this.glbLoader.systems[btn.systemId];
          if (sys) {
            if (sys.config.skeletonOnly) {
              this.glbLoader.setSystemVisibility(btn.systemId, !sys.visible);
            } else {
              const onStep = btn.systemId === 'apparato_tegumentario' ? 1 : 4;
              this.glbLoader.setSystemStep(btn.systemId, sys.visible ? 0 : onStep);
            }
          }
        } else if (btn.type === 'step_minus') {
          const sys = this.glbLoader.systems[btn.systemId];
          if (sys) this.glbLoader.setSystemStep(btn.systemId, (sys.step || 0) - 1);
        } else if (btn.type === 'step_plus') {
          const sys = this.glbLoader.systems[btn.systemId];
          if (sys) this.glbLoader.setSystemStep(btn.systemId, (sys.step || 0) + 1);
        } else if (btn.type === 'muscle_sub') {
          const musc = this.glbLoader.systems.muscolare;
          if (musc && musc.subLayers && musc.subLayers[btn.layerNum]) {
            this.glbLoader.setMuscleSubLayer(btn.layerNum, !musc.subLayers[btn.layerNum].visible);
          }
        } else if (btn.type === 'organ_bucket') {
          this.organBucket = btn.bucket;
        } else if (btn.type === 'isolate_organ') {
          if (this.eventBus) {
            this.eventBus.emit('organ:isolateRequested', { target: btn.organId });
          }
        } else if (btn.type === 'exit_isolation') {
          if (this.eventBus) {
            this.eventBus.emit('organ:exitIsolationRequested');
          }
        } else if (btn.type === 'toggle_iso_ghost') {
          if (this.glbLoader) {
            this.glbLoader.setIsolationGhostMode(!this.glbLoader.isolationState.ghostMode);
          }
        }

        this.render();
        return true;
      }
    }
    return false;
  }

  dispose() {
    if (this.texture) this.texture.dispose();
    if (this.group) AssetManager.disposeObject3D(this.group);
  }
}

/**
 * VRMedicalPanel: Scheda clinica con Wiki Interna prioritaria e fallback Wikipedia IT
 */
export class VRMedicalPanel {
  constructor(scene, eventBus = null) {
    this.scene = scene;
    this.eventBus = eventBus;
    const cfg = VR_PANEL_CONFIG.medicalPanel;

    this.canvasWidth = cfg.canvasWidth;
    this.canvasHeight = cfg.canvasHeight;

    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvasWidth;
    this.canvas.height = this.canvasHeight;
    this.ctx = this.canvas.getContext('2d');

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;

    this.group = new THREE.Group();
    this.group.position.set(...cfg.position);
    this.group.rotation.set(...cfg.rotation);

    this.initMesh(cfg);
    this.renderDefaultMessage();
    this.scene.add(this.group);

    if (this.eventBus) {
      this.eventBus.on('organ:wikiLoaded', (wikiData) => this.updatePanel(wikiData));
    }
  }

  initMesh(cfg = VR_PANEL_CONFIG.medicalPanel) {
    const panelGeo = new THREE.PlaneGeometry(...cfg.planeSize);
    const panelMat = new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, opacity: 0.96, side: THREE.DoubleSide });
    this.panelMesh = new THREE.Mesh(panelGeo, panelMat);
    this.group.add(this.panelMesh);

    const frameGeo = new THREE.PlaneGeometry(...cfg.frameSize);
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x070e1b, metalness: 0.7, roughness: 0.3 });
    const frameMesh = new THREE.Mesh(frameGeo, frameMat);
    frameMesh.position.z = -0.005;
    this.group.add(frameMesh);
  }

  showVRTutorial() {
    this.renderDefaultMessage();
  }

  renderDefaultMessage() {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.canvasWidth, this.canvasHeight);

    const bg = ctx.createLinearGradient(0, 0, 0, this.canvasHeight);
    bg.addColorStop(0, '#091322');
    bg.addColorStop(1, '#020617');
    ctx.fillStyle = bg;
    ctx.roundRect(10, 10, this.canvasWidth - 20, this.canvasHeight - 20, 24);
    ctx.fill();

    ctx.strokeStyle = '#00e5ff';
    ctx.lineWidth = 4;
    ctx.roundRect(10, 10, this.canvasWidth - 20, this.canvasHeight - 20, 24);
    ctx.stroke();

    ctx.fillStyle = '#00e5ff';
    ctx.font = 'bold 28px system-ui, sans-serif';
    ctx.fillText('📘 GUIDA COMANDI REALTÀ VIRTUALE (WebXR)', 40, 65);

    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(40, 90);
    ctx.lineTo(this.canvasWidth - 40, 90);
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 36px system-ui, sans-serif';
    ctx.fillText('Come Muoversi e Interagire in VR', 40, 145);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '22px system-ui, sans-serif';
    ctx.fillText('Punta il controller VR per interagire con il corpo umano:', 40, 185);

    ctx.fillStyle = '#1e293b';
    ctx.roundRect(40, 215, this.canvasWidth - 80, 480, 14);
    ctx.fill();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const guideItems = [
      { key: '🔦 Puntatore Laser', desc: 'Punta qualsiasi organo, scheda o pulsante UI 3D' },
      { key: '✊ Trigger / Grip', desc: 'Tieni premuto per afferrare, staccare e muovere i pezzi' },
      { key: '💫 Rotazione Polso', desc: 'Ruota la mano mentre afferri una parte per orientarla' },
      { key: '🕹️ Thumbstick', desc: 'Spingi avanti/indietro per regolare la distanza sul laser' },
      { key: '🔴 Tasto B o Y', desc: 'Ripristina tutte le posizioni originali al volo' },
      { key: '🎯 Cerca & Isola', desc: 'Usa la scheda 🔍 ORGANI a sinistra per isolare un organo' }
    ];

    let startY = 245;
    guideItems.forEach(item => {
      ctx.fillStyle = '#38bdf8';
      ctx.font = 'bold 24px system-ui, sans-serif';
      ctx.fillText(item.key, 65, startY + 22);

      ctx.fillStyle = '#f1f5f9';
      ctx.font = '21px system-ui, sans-serif';
      ctx.fillText(item.desc, 65, startY + 50);

      startY += 72;
    });

    ctx.fillStyle = '#64748b';
    ctx.font = '18px system-ui, sans-serif';
    ctx.fillText('Modelli Z-Anatomy — CC BY 4.0 International', 40, 755);

    this.texture.needsUpdate = true;
  }

  updatePanel(data) {
    if (!data) return;

    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.canvasWidth, this.canvasHeight);

    const bg = ctx.createLinearGradient(0, 0, 0, this.canvasHeight);
    bg.addColorStop(0, '#091322');
    bg.addColorStop(1, '#020617');
    ctx.fillStyle = bg;
    ctx.roundRect(10, 10, this.canvasWidth - 20, this.canvasHeight - 20, 24);
    ctx.fill();

    ctx.strokeStyle = '#00e5ff';
    ctx.lineWidth = 5;
    ctx.roundRect(10, 10, this.canvasWidth - 20, this.canvasHeight - 20, 24);
    ctx.stroke();

    ctx.fillStyle = '#00e5ff';
    ctx.font = 'bold 22px system-ui, sans-serif';
    ctx.fillText(data.system ? data.system.toUpperCase() : 'Z-ANATOMY', 40, 60);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 40px system-ui, sans-serif';
    this.drawWrappedText(ctx, data.name || 'Componente', 40, 110, this.canvasWidth - 80, 46, 2);

    if (data.titleEN) {
      ctx.fillStyle = '#38bdf8';
      ctx.font = 'italic 21px system-ui, sans-serif';
      ctx.fillText(data.titleEN, 40, 165);
    }

    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(40, 185);
    ctx.lineTo(this.canvasWidth - 40, 185);
    ctx.stroke();

    ctx.fillStyle = '#0f172a';
    ctx.roundRect(40, 200, this.canvasWidth - 80, 490, 12);
    ctx.fill();
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const langBadge = data.language === 'it-local'
      ? 'WIKI INTERNA (LOCALE):'
      : (data.language === 'it' ? 'DESCRIZIONE ANATOMICA (WIKIPEDIA IT):' : 'DESCRIZIONE ANATOMICA (WIKIPEDIA EN):');
    ctx.fillStyle = '#00e5ff';
    ctx.font = 'bold 18px system-ui, sans-serif';
    ctx.fillText(langBadge, 58, 240);

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '22px system-ui, sans-serif';
    const summaryText = (data.extract || 'Caricamento in corso...').replace(/\n+/g, ' ');
    this.drawWrappedText(ctx, summaryText, 58, 278, this.canvasWidth - 116, 33, 11);

    ctx.fillStyle = '#64748b';
    ctx.font = '18px system-ui, sans-serif';
    ctx.fillText('B/Y per ripristinare le posizioni • Pannello sinistro per isolare organi', 40, 745);

    this.texture.needsUpdate = true;
  }

  drawWrappedText(ctx, text, x, y, maxWidth, lineHeight, maxLines = 8) {
    const words = text.split(' ');
    let line = '';
    let lineCount = 0;

    for (let n = 0; n < words.length; n++) {
      const testLine = line + words[n] + ' ';
      if (ctx.measureText(testLine).width > maxWidth && n > 0) {
        ctx.fillText(line, x, y);
        line = words[n] + ' ';
        y += lineHeight;
        lineCount++;
        if (lineCount >= maxLines - 1 && n < words.length - 1) {
          ctx.fillText(line + '...', x, y);
          return;
        }
      } else {
        line = testLine;
      }
    }
    if (line.trim()) {
      if (lineCount < maxLines) {
        ctx.fillText(line, x, y);
      }
    }
  }

  dispose() {
    if (this.texture) this.texture.dispose();
    if (this.group) AssetManager.disposeObject3D(this.group);
  }
}
