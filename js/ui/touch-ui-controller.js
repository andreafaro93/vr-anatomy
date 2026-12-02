import { INTERACTION_CONFIG } from '../config.js';

/**
 * Controller della barra comandi flottante per dispositivi Touchscreen (Smartphone & Tablet).
 */
export class TouchUIController {
  constructor({ interaction, eventBus, onResetTransforms }) {
    this.interaction = interaction;
    this.eventBus = eventBus;
    this.onResetTransforms = onResetTransforms;

    this.pullBtn = document.getElementById('btn-touch-pull');
    this.pushBtn = document.getElementById('btn-touch-push');
    this.resetBtn = document.getElementById('btn-touch-reset');

    this.init();
    this.subscribeEvents();
  }

  subscribeEvents() {
    if (!this.eventBus) return;

    this.eventBus.on('organ:selected', () => {
      if (this.pullBtn) this.pullBtn.disabled = false;
      if (this.pushBtn) this.pushBtn.disabled = false;
    });

    this.eventBus.on('input:typeChanged', (inputType) => {
      this.syncTouchModeClass(inputType);
    });
  }

  init() {
    this.syncTouchModeClass(this.interaction ? this.interaction.lastInputType : 'mouse');

    const modeButtons = document.querySelectorAll('.touch-pill-btn[data-touch-mode]');
    modeButtons.forEach(btn => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-touch-mode');
        if (this.interaction) {
          this.interaction.setTouchMode(mode);
        }
        modeButtons.forEach(b => b.classList.toggle('active', b === btn));
      });
    });

    const step = INTERACTION_CONFIG.touchDollyStep;
    this.bindHoldAction(this.pullBtn, -step);
    this.bindHoldAction(this.pushBtn, step);

    if (this.resetBtn) {
      this.resetBtn.addEventListener('click', () => {
        if (typeof this.onResetTransforms === 'function') this.onResetTransforms();
        this.resetBtn.textContent = '✓';
        setTimeout(() => { this.resetBtn.textContent = '↺'; }, 1200);
      });
    }
  }

  bindHoldAction(btn, delta) {
    if (!btn) return;
    let holdTimeout = null;
    let holdInterval = null;

    const clearHold = () => {
      if (holdTimeout) { clearTimeout(holdTimeout); holdTimeout = null; }
      if (holdInterval) { clearInterval(holdInterval); holdInterval = null; }
    };

    const runStep = () => {
      if (this.interaction) this.interaction.dollySelectedMesh(delta);
    };

    btn.addEventListener('pointerdown', (e) => {
      if (btn.disabled) return;
      e.preventDefault();
      runStep();
      clearHold();
      holdTimeout = setTimeout(() => {
        holdInterval = setInterval(runStep, 90);
      }, 240);
    });

    btn.addEventListener('pointerup', clearHold);
    btn.addEventListener('pointercancel', clearHold);
    btn.addEventListener('pointerleave', clearHold);
  }

  syncTouchModeClass(inputType) {
    const isCoarsePointer = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if (inputType === 'touch' || isCoarsePointer || window.innerWidth <= 950) {
      document.body.classList.add('touch-mode');
    } else {
      document.body.classList.remove('touch-mode');
    }
  }
}
