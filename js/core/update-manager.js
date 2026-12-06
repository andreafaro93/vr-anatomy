/**
 * Registro centralizzato per il loop di aggiornamento (Tick / Delta).
 * Riceve delta (clampato per evitare spike al cambio tab) ed elapsedTime dal renderLoop principale.
 */
export class UpdateManager {
  constructor({ maxDelta = 0.1 } = {}) {
    this.maxDelta = maxDelta;
    this.entries = new Map();
    this.sortedEntries = [];
    this._dirty = false;
  }

  /**
   * Registra una callback di update con priorità opzionale (valori più bassi = eseguiti prima).
   */
  register(id, callback, { priority = 0, enabled = true } = {}) {
    if (!id || typeof callback !== 'function') return () => {};
    this.entries.set(id, { id, callback, priority, enabled });
    this._dirty = true;
    return () => this.unregister(id);
  }

  unregister(id) {
    if (this.entries.delete(id)) {
      this._dirty = true;
    }
  }

  setEnabled(id, enabled) {
    const entry = this.entries.get(id);
    if (entry) {
      entry.enabled = Boolean(enabled);
    }
  }

  rebuildSortedList() {
    this.sortedEntries.length = 0;
    for (const entry of this.entries.values()) {
      this.sortedEntries.push(entry);
    }
    this.sortedEntries.sort((a, b) => a.priority - b.priority);
    this._dirty = false;
  }

  /**
   * Esegue tutte le callback attive in ordine di priorità senza allocazioni per frame.
   */
  update(rawDelta, elapsedTime, xrFrame = null) {
    if (this._dirty) {
      this.rebuildSortedList();
    }

    const delta = rawDelta > this.maxDelta ? this.maxDelta : (rawDelta < 0 ? 0 : rawDelta);
    const list = this.sortedEntries;
    for (let i = 0; i < list.length; i++) {
      const entry = list[i];
      if (entry.enabled) {
        entry.callback(delta, elapsedTime, xrFrame);
      }
    }
  }

  clear() {
    this.entries.clear();
    this.sortedEntries.length = 0;
    this._dirty = false;
  }
}
