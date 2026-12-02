/**
 * Controller del Tutorial Interattivo con riconoscimento automatico del dispositivo
 * (Mouse PC, Touchscreen, Visore WebXR).
 */
export class TutorialController {
  constructor({ renderer, interaction }) {
    this.renderer = renderer;
    this.interaction = interaction;
    this.init();
  }

  detectDevice() {
    if (this.renderer && this.renderer.xr && this.renderer.xr.isPresenting) {
      return 'vr';
    }
    const isCoarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    const isTouchCapable = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
    if (
      (this.interaction && this.interaction.lastInputType === 'touch') ||
      isCoarse ||
      (isTouchCapable && window.innerWidth <= 1280)
    ) {
      return 'touch';
    }
    return 'mouse';
  }

  init() {
    const btnTutorial = document.getElementById('btn-tutorial');
    const modal = document.getElementById('tutorial-modal');
    const closeBtn = document.getElementById('tutorial-close-btn');
    const okBtn = document.getElementById('tutorial-ok-btn');
    const backdrop = document.getElementById('tutorial-backdrop');
    const tabs = document.querySelectorAll('.tutorial-tab');

    if (!btnTutorial || !modal) return;

    const openTutorial = (preferredDevice = null) => {
      const detected = preferredDevice || this.detectDevice();

      document.querySelectorAll('.detected-badge').forEach(b => b.classList.remove('visible'));
      const activeBadge = document.getElementById(`badge-detected-${detected}`);
      if (activeBadge) activeBadge.classList.add('visible');

      this.switchTab(detected);
      modal.classList.remove('hidden');
    };

    const closeTutorial = () => {
      modal.classList.add('hidden');
    };

    btnTutorial.addEventListener('click', () => openTutorial());
    if (closeBtn) closeBtn.addEventListener('click', closeTutorial);
    if (okBtn) okBtn.addEventListener('click', closeTutorial);
    if (backdrop) backdrop.addEventListener('click', closeTutorial);

    tabs.forEach(tab => {
      tab.addEventListener('click', () => {
        const target = tab.getAttribute('data-target');
        this.switchTab(target);
      });
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !modal.classList.contains('hidden')) {
        closeTutorial();
      } else if ((e.key === 'h' || e.key === 'H' || e.key === '?') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')) return;
        if (modal.classList.contains('hidden')) {
          openTutorial();
        } else {
          closeTutorial();
        }
      }
    });
  }

  switchTab(device) {
    const tabs = document.querySelectorAll('.tutorial-tab');
    const panes = document.querySelectorAll('.tutorial-pane');

    tabs.forEach(tab => {
      const isTarget = tab.getAttribute('data-target') === device;
      tab.classList.toggle('active', isTarget);
    });

    panes.forEach(pane => {
      const isTarget = pane.id === `pane-${device}`;
      pane.classList.toggle('hidden', !isTarget);
    });
  }
}
