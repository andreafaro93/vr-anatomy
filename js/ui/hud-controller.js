import { SYSTEM_CONFIGS, STEP_LABELS } from '../config.js';
import { cleanAnatomyName, fetchWikipediaIT } from '../wikipedia-service.js';

/**
 * Controller dell'interfaccia DOM principale:
 * - Pannello sinistro dei 9 apparati con step opacità e toggle ON/OFF
 * - Pannello destro della scheda anatomica Wikipedia + TTS
 * - Gestione drawer/bottom-sheet su schermi mobile/tablet
 */
export class HUDController {
  constructor({ glbLoader, eventBus, ttsService, onResetTransforms }) {
    this.glbLoader = glbLoader;
    this.eventBus = eventBus;
    this.ttsService = ttsService;
    this.onResetTransforms = onResetTransforms;
    this.currentData = null;

    this.layersPanel = document.getElementById('layers-panel');
    this.medicalPanel = document.getElementById('medical-panel');
    this.btnMobileLayers = document.getElementById('btn-mobile-layers');
    this.btnMobileMedical = document.getElementById('btn-mobile-medical');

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
  }

  initLayersPanel() {
    const listContainer = document.getElementById('layers-list');
    if (!listContainer) return;
    listContainer.innerHTML = '';

    SYSTEM_CONFIGS.forEach((conf) => {
      const item = document.createElement('div');
      item.className = 'layer-item';
      item.id = `layer-item-${conf.id}`;

      const hexColor = `#${conf.pbrColor ? conf.pbrColor.toString(16).padStart(6, '0') : '00e5ff'}`;
      const initStep = conf.defaultVisible
        ? (conf.id === 'pelle_corpo_esterno' ? 1 : 4)
        : 0;
      const initLabel = STEP_LABELS[initStep];

      const stepControlHTML = conf.id === 'scheletrico' ? '' : `
        <div class="step-control">
          <button class="step-btn step-minus" data-system="${conf.id}" title="Riduci opacità">−</button>
          <span class="step-label" id="step-label-${conf.id}">${initLabel}</span>
          <button class="step-btn step-plus" data-system="${conf.id}" title="Aumenta opacità">+</button>
        </div>`;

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
      `;

      listContainer.appendChild(item);

      const toggleInput = item.querySelector(`#toggle-${conf.id}`);
      toggleInput.addEventListener('change', (e) => {
        const isChecked = e.target.checked;
        if (conf.id === 'scheletrico') {
          this.glbLoader.setSystemVisibility(conf.id, isChecked);
        } else {
          const onStep = conf.id === 'pelle_corpo_esterno' ? 1 : 4;
          this.glbLoader.setSystemStep(conf.id, isChecked ? onStep : 0);
        }
      });

      if (conf.id !== 'scheletrico') {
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
    });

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
          if (c.id === 'scheletrico') {
            this.glbLoader.setSystemVisibility(c.id, true);
          } else {
            this.glbLoader.setSystemStep(c.id, 4);
          }
        });
      });
    }

    const quickResetBtn = document.getElementById('btn-quick-reset');
    if (quickResetBtn) {
      quickResetBtn.addEventListener('click', () => {
        SYSTEM_CONFIGS.forEach(c => {
          if (c.id === 'scheletrico') {
            this.glbLoader.setSystemVisibility(c.id, c.defaultVisible);
          } else {
            const initStep = c.defaultVisible
              ? (c.id === 'pelle_corpo_esterno' ? 1 : 4)
              : 0;
            this.glbLoader.setSystemStep(c.id, initStep);
          }
        });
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
      if (!this.currentData) return '';
      const title = document.getElementById('panel-name')?.textContent || '';
      const desc = document.getElementById('panel-description')?.textContent || '';
      return `${title}. ${desc}`;
    });
  }

  updateUIFromState() {
    const states = this.glbLoader.getSystemsState();

    for (const [id, s] of Object.entries(states)) {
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
        stepLabel.textContent = STEP_LABELS[Math.max(0, Math.min(4, s.step))];
      }
    }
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

    if (window.innerWidth <= 950) {
      this.setMobilePanelState('medical', true);
    }

    document.getElementById('panel-system').textContent = (data.system || 'Z-ANATOMY').toUpperCase();
    document.getElementById('panel-name').textContent = data.name || 'Componente';
    document.getElementById('panel-wiki-desc').textContent = 'Ricerca su Wikipedia in italiano...';
    document.getElementById('panel-description').textContent = 'Caricamento riassunto da Wikipedia...';

    const wikiBtn = document.getElementById('btn-open-wikipedia');
    if (wikiBtn) wikiBtn.style.display = 'none';

    if (this.glbLoader) {
      this.glbLoader.highlightPart(mesh || data.id, true);
    }

    const cleanedName = cleanAnatomyName(data.name);
    const wikiData = await fetchWikipediaIT(cleanedName);

    if (wikiData && this.currentData === data) {
      this.currentData.description = wikiData.extract;
      this.currentData.wikiUrl = wikiData.wikiUrl;

      const mainTitle = wikiData.titleIT || wikiData.titleEN || cleanedName;
      const subTitle = wikiData.titleIT && wikiData.titleEN
        ? `(${wikiData.titleEN})`
        : (data.name !== mainTitle ? data.name : '');

      document.getElementById('panel-name').textContent = mainTitle;
      document.getElementById('panel-wiki-desc').textContent = subTitle;
      document.getElementById('panel-description').textContent = wikiData.extract;

      if (wikiBtn) {
        wikiBtn.style.display = 'flex';
        wikiBtn.onclick = () => window.open(wikiData.wikiUrl, '_blank');
      }

      if (this.eventBus) {
        this.eventBus.emit('organ:wikiLoaded', {
          name: mainTitle,
          titleEN: wikiData.titleIT ? wikiData.titleEN : null,
          system: data.system,
          extract: wikiData.extract,
          wikiUrl: wikiData.wikiUrl,
          language: wikiData.language
        });
      }
    }
  }
}
