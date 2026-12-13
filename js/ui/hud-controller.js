import { SYSTEM_CONFIGS, STEP_LABELS, PEELING_LEVELS } from '../config.js';

/**
 * Controller dell'interfaccia DOM principale:
 * - Schede separate "Apparati" (6) e "Sistemi" (7)
 * - Slider Profondità Strati (Peeling) + 3 sottostrati Sistema Muscolare
 * - Ricerca Organi con autocompletamento + Modalità Isola Organo ("Mostra tutto" / "Ghost 5%")
 * - Scheda destra con Wiki Interna (organ-wiki.json) prioritaria e fallback Wikipedia IT + TTS
 */
export class HUDController {
  constructor({
    glbLoader,
    organIndex,
    wikiService,
    eventBus,
    ttsService,
    onResetTransforms,
    onIsolateOrgan,
    onExitIsolation
  }) {
    this.glbLoader = glbLoader;
    this.organIndex = organIndex;
    this.wikiService = wikiService;
    this.eventBus = eventBus;
    this.ttsService = ttsService;
    this.onResetTransforms = onResetTransforms;
    this.onIsolateOrgan = onIsolateOrgan;
    this.onExitIsolation = onExitIsolation;

    this.currentData = null;
    this.currentTTS = '';
    this.activeCategory = 'apparato';

    this.layersPanel = document.getElementById('layers-panel');
    this.medicalPanel = document.getElementById('medical-panel');
    this.btnMobileLayers = document.getElementById('btn-mobile-layers');
    this.btnMobileMedical = document.getElementById('btn-mobile-medical');

    this.initCategoryTabs();
    this.initPeelingControl();
    this.initSearchControl();
    this.initIsolationControls();
    this.initLayersPanel();
    this.initMobilePanels();
    this.initTTS();
    this.subscribeEvents();
  }

  subscribeEvents() {
    if (!this.eventBus) return;
    this.eventBus.on('systems:stateChanged', () => this.updateUIFromState());
    this.eventBus.on('organ:selected', ({ data, mesh }) => this.handlePartSelected(data, mesh));
    this.eventBus.on('scene:transformsReset', () => this.showResetFeedback());
    this.eventBus.on('scene:peelingChanged', (depthVal) => this.syncPeelingSlider(depthVal));
    this.eventBus.on('scene:isolationChanged', (isoState) => this.syncIsolationUI(isoState));
  }

  initCategoryTabs() {
    const tabBtns = document.querySelectorAll('.category-tab[data-category]');
    tabBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        this.activeCategory = btn.getAttribute('data-category') || 'apparato';
        tabBtns.forEach(b => b.classList.toggle('active', b === btn));
        this.applyCategoryFilter();
      });
    });
  }

  applyCategoryFilter() {
    const items = document.querySelectorAll('#layers-list .layer-item[data-category]');
    items.forEach(el => {
      const cat = el.getAttribute('data-category');
      el.classList.toggle('hidden', cat !== this.activeCategory);
    });
  }

initPeelingControl() {
    const toggle = document.getElementById('toggle-peeling');
    const minusBtn = document.getElementById('peeling-minus');
    const plusBtn = document.getElementById('peeling-plus');
    if (!minusBtn || !plusBtn) return;

    this.peelingEnabled = toggle ? toggle.checked : true;
    this.currentPeelingDepth = 5.0;

    const getSortedLevels = () => {
      if (Array.isArray(PEELING_LEVELS) && PEELING_LEVELS.length > 0) {
        return [...PEELING_LEVELS].sort((a, b) => a.value - b.value);
      }
      return [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5].map(v => ({ value: v, label: `Liv. ${v}` }));
    };

    const stepPeeling = (delta) => {
      if (!this.peelingEnabled) return;
      const levels = getSortedLevels();
      let idx = levels.findIndex(l => Math.abs(l.value - this.currentPeelingDepth) < 0.05);
      if (idx === -1) idx = levels.length - 1;
      const nextIdx = Math.max(0, Math.min(levels.length - 1, idx + delta));
      const nextVal = levels[nextIdx].value;

      this.syncPeelingSlider(nextVal);
      this.glbLoader.setPeelingDepth(nextVal);
    };

    if (toggle) {
      toggle.addEventListener('change', (e) => {
        this.peelingEnabled = e.target.checked;
        if (this.peelingEnabled) {
          this.syncPeelingSlider(this.currentPeelingDepth);
          this.glbLoader.setPeelingDepth(this.currentPeelingDepth);
        } else {
          this.updatePeelingDisabledUI();
        }
      });
    }

    minusBtn.addEventListener('click', () => stepPeeling(-1));
    plusBtn.addEventListener('click', () => stepPeeling(1));

    this.syncPeelingSlider(this.currentPeelingDepth);
  }

  updatePeelingDisabledUI() {
    const label = document.getElementById('peeling-label');
    const statusEl = document.getElementById('peeling-status');
    const minusBtn = document.getElementById('peeling-minus');
    const plusBtn = document.getElementById('peeling-plus');
    const stepWrap = document.getElementById('peeling-step-control');

    if (label) label.textContent = 'Disattivato (Controllo manuale)';
    if (statusEl) {
      statusEl.textContent = 'Off';
      statusEl.className = 'layer-status status-ready';
    }
    if (minusBtn) minusBtn.disabled = true;
    if (plusBtn) plusBtn.disabled = true;
    if (stepWrap) stepWrap.style.opacity = '0.55';
  }

  syncPeelingSlider(depthVal) {
    this.currentPeelingDepth = depthVal;
    const toggle = document.getElementById('toggle-peeling');
    const label = document.getElementById('peeling-label');
    const statusEl = document.getElementById('peeling-status');
    const minusBtn = document.getElementById('peeling-minus');
    const plusBtn = document.getElementById('peeling-plus');
    const stepWrap = document.getElementById('peeling-step-control');

    this.peelingEnabled = true;
    if (toggle) toggle.checked = true;
    if (stepWrap) stepWrap.style.opacity = '1';
    if (statusEl) {
      statusEl.textContent = 'Attivo';
      statusEl.className = 'layer-status status-loaded';
    }

    if (label) {
      const found = PEELING_LEVELS.find(l => Math.abs(l.value - depthVal) < 0.05);
      label.textContent = found ? found.label : `Liv. ${depthVal}`;
    }

    if (Array.isArray(PEELING_LEVELS) && PEELING_LEVELS.length > 0) {
      const values = PEELING_LEVELS.map(l => l.value);
      const minVal = Math.min(...values);
      const maxVal = Math.max(...values);
      if (minusBtn) minusBtn.disabled = depthVal <= minVal + 0.01;
      if (plusBtn) plusBtn.disabled = depthVal >= maxVal - 0.01;
    }
  }
  initSearchControl() {
    const input = document.getElementById('organ-search-input');
    const clearBtn = document.getElementById('btn-clear-search');
    const resultsBox = document.getElementById('organ-search-results');
    const searchWrapper = document.getElementById('organ-search-box');

    if (!input || !resultsBox) return;

    const renderResults = (query) => {
      if (!this.organIndex) return;
      const matches = this.organIndex.search(query, { limit: 25 });
      resultsBox.innerHTML = '';

      if (matches.length === 0) {
        resultsBox.innerHTML = '<div class="search-result-item"><span class="search-result-sub">Nessun organo trovato</span></div>';
        resultsBox.classList.remove('hidden');
        return;
      }

      matches.forEach(entry => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'search-result-item';
        const statusBadge = entry.loaded
          ? '<span class="loaded-badge">Pronto</span>'
          : '<span class="on-demand-badge">On-demand</span>';

        btn.innerHTML = `
          <div class="search-result-main">
            <span class="search-result-title">${entry.title}</span>
            <span class="search-result-sub">${entry.systemName}</span>
          </div>
          ${statusBadge}
        `;

        btn.addEventListener('click', () => {
          resultsBox.classList.add('hidden');
          input.value = entry.title;
          if (clearBtn) clearBtn.classList.remove('hidden');
          if (typeof this.onIsolateOrgan === 'function') {
            this.onIsolateOrgan(entry.id);
          }
        });

        resultsBox.appendChild(btn);
      });

      resultsBox.classList.remove('hidden');
    };

    input.addEventListener('input', () => {
      const q = input.value;
      if (clearBtn) clearBtn.classList.toggle('hidden', q.trim().length === 0);
      renderResults(q);
    });

    input.addEventListener('focus', () => {
      renderResults(input.value);
    });

    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        input.value = '';
        clearBtn.classList.add('hidden');
        resultsBox.classList.add('hidden');
      });
    }

    document.addEventListener('click', (e) => {
      if (searchWrapper && !searchWrapper.contains(e.target)) {
        resultsBox.classList.add('hidden');
      }
    });
  }

  initIsolationControls() {
    const btnIsolateSelected = document.getElementById('btn-isolate-selected');
    const btnExitPanel = document.getElementById('btn-exit-isolation');
    const btnBannerExit = document.getElementById('btn-banner-exit-isolation');
    const toggleGhost = document.getElementById('toggle-banner-ghost');

    if (btnIsolateSelected) {
      btnIsolateSelected.addEventListener('click', () => {
        if (this.currentData && this.currentData.mesh && typeof this.onIsolateOrgan === 'function') {
          this.onIsolateOrgan(this.currentData.mesh, { organKey: this.currentData.organKey });
        }
      });
    }

    const exitFn = () => {
      if (typeof this.onExitIsolation === 'function') {
        this.onExitIsolation();
      }
    };

    if (btnExitPanel) btnExitPanel.addEventListener('click', exitFn);
    if (btnBannerExit) btnBannerExit.addEventListener('click', exitFn);

    if (toggleGhost) {
      toggleGhost.addEventListener('change', (e) => {
        this.glbLoader.setIsolationGhostMode(e.target.checked);
      });
    }
  }

  syncIsolationUI(isoState) {
    const banner = document.getElementById('isolation-banner');
    const nameEl = document.getElementById('isolation-organ-name');
    const btnExitPanel = document.getElementById('btn-exit-isolation');
    const toggleGhost = document.getElementById('toggle-banner-ghost');

    if (!isoState) return;

    if (isoState.active) {
      if (banner) banner.classList.remove('hidden');
      if (nameEl) nameEl.textContent = isoState.organTitle || 'Organo';
      if (btnExitPanel) btnExitPanel.classList.remove('hidden');
      if (toggleGhost) toggleGhost.checked = Boolean(isoState.ghostMode);
      if (window.innerWidth <= 950) {
        this.setMobilePanelState('layers', false);
      }
    } else {
      if (banner) banner.classList.add('hidden');
      if (btnExitPanel) btnExitPanel.classList.add('hidden');
    }
  }

  initLayersPanel() {
    const listContainer = document.getElementById('layers-list');
    if (!listContainer) return;
    listContainer.innerHTML = '';

    SYSTEM_CONFIGS.forEach((conf) => {
      const item = document.createElement('div');
      item.className = 'layer-item';
      item.id = `layer-item-${conf.id}`;
      item.setAttribute('data-category', conf.category);

      const hexColor = `#${conf.pbrColor ? conf.pbrColor.toString(16).padStart(6, '0') : '00e5ff'}`;
      const initStep = conf.defaultVisible
        ? (conf.id === 'apparato_tegumentario' ? 1 : 4)
        : 0;
      const initLabel = STEP_LABELS[initStep];

      const stepControlHTML = conf.skeletonOnly ? '' : `
        <div class="step-control">
          <button class="step-btn step-minus" data-system="${conf.id}" title="Riduci opacità">−</button>
          <span class="step-label" id="step-label-${conf.id}">${initLabel}</span>
          <button class="step-btn step-plus" data-system="${conf.id}" title="Aumenta opacità">+</button>
        </div>`;

      const muscleSubHTML = conf.hasMuscleSubLayers ? `
        <div class="muscle-sublayers" id="muscle-sublayers">
          <button class="sublayer-btn" data-muscle-layer="1" title="Muscoli Superficiali (Strato 1)">Superficiali</button>
          <button class="sublayer-btn" data-muscle-layer="2" title="Muscoli Intermedi (Strato 2)">Intermedi</button>
          <button class="sublayer-btn" data-muscle-layer="3" title="Muscoli Profondi (Strato 3)">Profondi</button>
        </div>` : '';

      item.innerHTML = `
        <div class="layer-item-top">
          <label class="layer-label" for="toggle-${conf.id}">
            <span class="color-dot" style="background-color: ${hexColor}; color: ${hexColor};"></span>
            <span>${conf.name}</span>
          </label>
          <div style="display: flex; align-items: center; gap: 8px;">
            <span class="layer-status ${conf.defaultVisible ? 'status-loaded' : 'status-ready'}" id="status-${conf.id}">
              ${conf.defaultVisible ? 'Attivo' : 'Pronto'}
            </span>
            <label class="switch">
              <input type="checkbox" id="toggle-${conf.id}" ${conf.defaultVisible ? 'checked' : ''} data-system="${conf.id}">
              <span class="slider-switch"></span>
            </label>
          </div>
        </div>
        ${stepControlHTML}
        ${muscleSubHTML}
      `;

      listContainer.appendChild(item);

      const toggleInput = item.querySelector(`#toggle-${conf.id}`);
      toggleInput.addEventListener('change', (e) => {
        const isChecked = e.target.checked;
        if (conf.skeletonOnly) {
          this.glbLoader.setSystemVisibility(conf.id, isChecked);
        } else {
          const onStep = conf.id === 'apparato_tegumentario' ? 1 : 4;
          this.glbLoader.setSystemStep(conf.id, isChecked ? onStep : 0);
        }
      });

      if (!conf.skeletonOnly) {
        const minusBtn = item.querySelector(`.step-minus[data-system="${conf.id}"]`);
        const plusBtn = item.querySelector(`.step-plus[data-system="${conf.id}"]`);

        minusBtn.addEventListener('click', () => {
          const sys = this.glbLoader.systems[conf.id];
          if (sys) this.glbLoader.setSystemStep(conf.id, (sys.step || 0) - 1);
        });

        plusBtn.addEventListener('click', () => {
          const sys = this.glbLoader.systems[conf.id];
          if (sys) this.glbLoader.setSystemStep(conf.id, (sys.step || 0) + 1);
        });
      }

      if (conf.hasMuscleSubLayers) {
        const subBtns = item.querySelectorAll('.sublayer-btn[data-muscle-layer]');
        subBtns.forEach(btn => {
          btn.addEventListener('click', () => {
            const layerNum = parseInt(btn.getAttribute('data-muscle-layer'), 10);
            const musc = this.glbLoader.systems.muscolare;
            if (musc && musc.subLayers && musc.subLayers[layerNum]) {
              const cur = musc.subLayers[layerNum].visible;
              this.glbLoader.setMuscleSubLayer(layerNum, !cur);
            }
          });
        });
      }
    });

    this.applyCategoryFilter();

    const resetPosBtn = document.getElementById('btn-quick-reset-pos');
    if (resetPosBtn) {
      resetPosBtn.addEventListener('click', () => {
        if (typeof this.onResetTransforms === 'function') this.onResetTransforms();
      });
    }

    const quickAllBtn = document.getElementById('btn-quick-all');
    if (quickAllBtn) {
      quickAllBtn.addEventListener('click', () => {
        SYSTEM_CONFIGS.forEach(c => {
          if (c.skeletonOnly) {
            this.glbLoader.setSystemVisibility(c.id, true, { userTriggered: false });
          } else {
            this.glbLoader.setSystemStep(c.id, c.id === 'apparato_tegumentario' ? 1 : 4, { userTriggered: false });
          }
        });
      });
    }

    const quickResetBtn = document.getElementById('btn-quick-reset');
    if (quickResetBtn) {
      quickResetBtn.addEventListener('click', () => {
        if (this.glbLoader.isolationState.active) {
          if (typeof this.onExitIsolation === 'function') this.onExitIsolation();
        }
        SYSTEM_CONFIGS.forEach(c => {
          if (c.skeletonOnly) {
            this.glbLoader.setSystemVisibility(c.id, c.defaultVisible, { userTriggered: false });
          } else {
            const initStep = c.defaultVisible ? (c.id === 'apparato_tegumentario' ? 1 : 4) : 0;
            this.glbLoader.setSystemStep(c.id, initStep, { userTriggered: false });
          }
        });
        this.syncPeelingSlider(5.0);
      });
    }
  }

  initMobilePanels() {
    const btnCloseLayers = document.getElementById('btn-close-layers');
    const btnCloseMedical = document.getElementById('btn-close-medical');

    if (this.btnMobileLayers && this.layersPanel) {
      this.btnMobileLayers.addEventListener('click', () => {
        this.setMobilePanelState('layers', !this.layersPanel.classList.contains('mobile-open'));
      });
    }
    if (this.btnMobileMedical && this.medicalPanel) {
      this.btnMobileMedical.addEventListener('click', () => {
        this.setMobilePanelState('medical', !this.medicalPanel.classList.contains('mobile-open'));
      });
    }
    if (btnCloseLayers) {
      btnCloseLayers.addEventListener('click', () => this.setMobilePanelState('layers', false));
    }
    if (btnCloseMedical) {
      btnCloseMedical.addEventListener('click', () => this.setMobilePanelState('medical', false));
    }
  }

  setMobilePanelState(panelName, open) {
    if (!this.layersPanel || !this.medicalPanel) return;
    if (panelName === 'layers') {
      this.layersPanel.classList.toggle('mobile-open', open);
      if (open) this.medicalPanel.classList.remove('mobile-open');
    } else if (panelName === 'medical') {
      this.medicalPanel.classList.toggle('mobile-open', open);
      if (open) this.layersPanel.classList.remove('mobile-open');
    }
    if (this.btnMobileLayers) {
      this.btnMobileLayers.classList.toggle('active', this.layersPanel.classList.contains('mobile-open'));
    }
    if (this.btnMobileMedical) {
      this.btnMobileMedical.classList.toggle('active', this.medicalPanel.classList.contains('mobile-open'));
    }
  }

  closeMobilePanelsIfDesktop() {
    if (window.innerWidth > 950) {
      this.setMobilePanelState('layers', false);
      this.setMobilePanelState('medical', false);
    }
  }

  initTTS() {
    if (!this.ttsService) return;
    this.ttsService.setTextProvider(() => {
      if (this.currentTTS) return this.currentTTS;
      if (!this.currentData) return '';
      const title = document.getElementById('panel-name')?.textContent || '';
      const desc = document.getElementById('panel-description')?.textContent || '';
      return `${title}. ${desc}`;
    });
  }

  updateUIFromState() {
    const states = this.glbLoader.getSystemsState();
    let appActive = 0, appTotal = 0;
    let sysActive = 0, sysTotal = 0;

    for (const [id, s] of Object.entries(states)) {
      if (s.category === 'apparato') {
        appTotal++;
        if (s.visible) appActive++;
      } else {
        sysTotal++;
        if (s.visible) sysActive++;
      }

      const toggle = document.getElementById(`toggle-${id}`);
      const statusElem = document.getElementById(`status-${id}`);
      const stepLabel = document.getElementById(`step-label-${id}`);
      const itemRow = document.getElementById(`layer-item-${id}`);

      if (toggle) toggle.checked = s.visible;
      if (itemRow) itemRow.classList.toggle('active', s.visible);

      if (statusElem) {
        if (s.loading) {
          statusElem.textContent = 'Caricamento...';
          statusElem.className = 'layer-status status-loading';
        } else if (s.loaded) {
          if (s.visible) {
            statusElem.textContent = 'Attivo';
            statusElem.className = 'layer-status status-loaded';
          } else {
            statusElem.textContent = 'Pronto';
            statusElem.className = 'layer-status status-ready';
          }
        } else {
          statusElem.textContent = 'Pronto';
          statusElem.className = 'layer-status status-ready';
        }
      }

      if (stepLabel && s.step !== undefined) {
        stepLabel.textContent = s.customOpacityLabel || STEP_LABELS[Math.max(0, Math.min(4, s.step))];
      }

      if (s.hasMuscleSubLayers && s.subLayers) {
        for (const [k, sl] of Object.entries(s.subLayers)) {
          const btn = document.querySelector(`.sublayer-btn[data-muscle-layer="${k}"]`);
          if (btn) {
            btn.classList.toggle('active', s.visible && sl.visible);
          }
        }
      }
    }

    const appCountEl = document.getElementById('count-apparato');
    const sysCountEl = document.getElementById('count-sistema');
    if (appCountEl) appCountEl.textContent = appActive > 0 ? `${appActive}/${appTotal}` : `${appTotal}`;
    if (sysCountEl) sysCountEl.textContent = sysActive > 0 ? `${sysActive}/${sysTotal}` : `${sysTotal}`;
  }

  showResetFeedback() {
    const btn = document.getElementById('btn-quick-reset-pos');
    if (btn) {
      const origText = btn.textContent;
      btn.textContent = '✓ Ripristinato!';
      setTimeout(() => { btn.textContent = origText; }, 1600);
    }
  }

  async handlePartSelected(data, mesh = null) {
    if (!data) return;
    this.currentData = data;
    this.currentTTS = '';

    if (window.innerWidth <= 950) {
      this.setMobilePanelState('medical', true);
    }

    const btnIsolate = document.getElementById('btn-isolate-selected');
    if (btnIsolate) btnIsolate.classList.toggle('hidden', !mesh);

    document.getElementById('panel-system').textContent = (data.system || 'Z-ANATOMY').toUpperCase();
    document.getElementById('panel-name').textContent = data.name || 'Componente';
    document.getElementById('panel-wiki-desc').textContent = 'Consultazione scheda anatomica...';
    document.getElementById('panel-description').textContent = 'Caricamento in corso...';

    const anatBlock = document.getElementById('panel-anatomy-block');
    const physBlock = document.getElementById('panel-physiology-block');
    if (anatBlock) anatBlock.classList.add('hidden');
    if (physBlock) physBlock.classList.add('hidden');

    const wikiBtn = document.getElementById('btn-open-wikipedia');
    if (wikiBtn) wikiBtn.style.display = 'none';

    if (this.glbLoader) {
      this.glbLoader.highlightPart(mesh || data.id, true);
    }

    const info = await this.wikiService.getOrganInfo({
      rawName: data.rawName || data.name,
      systemId: data.systemId,
      systemName: data.system,
      organKey: data.organKey
    });

    if (info && this.currentData === data) {
      this.currentData.description = info.extract;
      this.currentData.wikiUrl = info.wikiUrl;
      this.currentTTS = info.ttsText;

      document.getElementById('panel-system').textContent = (info.category || data.system || 'Z-ANATOMY').toUpperCase();
      document.getElementById('panel-name').textContent = info.title;
      document.getElementById('panel-wiki-desc').textContent = info.subtitleEN || '';

      const badge = document.getElementById('panel-wiki-badge');
      if (badge) {
        badge.textContent = info.source === 'local-wiki'
          ? 'WIKI INTERNA (LOCALE)'
          : 'DESCRIZIONE ANATOMICA (WIKIPEDIA)';
      }

      document.getElementById('panel-description').textContent = info.summary || info.extract;

      if (anatBlock && info.anatomy) {
        document.getElementById('panel-anatomy-text').textContent = info.anatomy;
        anatBlock.classList.remove('hidden');
      }
      if (physBlock && info.physiology) {
        document.getElementById('panel-physiology-text').textContent = info.physiology;
        physBlock.classList.remove('hidden');
      }

      if (wikiBtn) {
        if (info.wikiUrl) {
          wikiBtn.style.display = 'flex';
          wikiBtn.onclick = () => window.open(info.wikiUrl, '_blank');
        } else {
          wikiBtn.style.display = 'none';
        }
      }

      if (this.eventBus) {
        this.eventBus.emit('organ:wikiLoaded', {
          name: info.title,
          titleEN: info.subtitleEN || null,
          system: info.category || data.system,
          extract: info.extract,
          wikiUrl: info.wikiUrl,
          language: info.language
        });
      }
    }
  }
}
