/**
 * Servizio di sintesi vocale (Web Speech API) per la lettura delle schede anatomiche.
 */
export class TTSService {
  constructor(buttonElement) {
    this.button = buttonElement;
    this.isSupported = 'speechSynthesis' in window;
    this.textProvider = null;

    if (!this.isSupported && this.button) {
      this.button.style.display = 'none';
      return;
    }

    if (this.button) {
      this.button.addEventListener('click', () => this.toggle());
    }
  }

  setTextProvider(providerFn) {
    this.textProvider = providerFn;
  }

  toggle() {
    if (!this.isSupported) return;

    if (window.speechSynthesis.speaking) {
      this.stop();
      return;
    }

    const text = typeof this.textProvider === 'function' ? this.textProvider() : '';
    if (!text) return;

    this.speak(text);
  }

  speak(text, lang = 'it-IT') {
    if (!this.isSupported || !text) return;

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = lang;
    utterance.rate = 1.0;

    if (this.button) {
      this.button.innerHTML = '<span>⏹️</span> Ferma Lettura';
    }

    const resetLabel = () => {
      if (this.button) {
        this.button.innerHTML = '<span>🔊</span> Ascolta Descrizione';
      }
    };

    utterance.onend = resetLabel;
    utterance.onerror = resetLabel;

    window.speechSynthesis.speak(utterance);
  }

  stop() {
    if (!this.isSupported) return;
    window.speechSynthesis.cancel();
    if (this.button) {
      this.button.innerHTML = '<span>🔊</span> Ascolta Descrizione';
    }
  }
}
