import { ASSET_PATHS } from '../config.js';
import { getAnatomyMetadataForMesh, normalizeOrganKey } from '../data/anatomy-metadata.js';
import { cleanAnatomyName } from '../wikipedia-service.js';

/**
 * Servizio unificato per la Wiki Interna (`js/data/organ-wiki.json`).
 * Tutte le schede anatomiche sono servite localmente senza chiamate esterne.
 */
export class WikiService {
  constructor(eventBus = null) {
    this.eventBus = eventBus;
    this.wikiMap = null;
    this.loadPromise = null;
  }

  async loadLocalWiki() {
    if (this.wikiMap) return this.wikiMap;
    if (this.loadPromise) return this.loadPromise;

    this.loadPromise = fetch(ASSET_PATHS.organWikiPath)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((json) => {
        this.wikiMap = json && typeof json === 'object' ? json : {};
        if (this.eventBus) {
          this.eventBus.emit('wiki:loaded', this.wikiMap);
        }
        return this.wikiMap;
      })
      .catch((err) => {
        console.warn('Wiki interna organ-wiki.json non disponibile:', err);
        this.wikiMap = {};
        return this.wikiMap;
      });

    return this.loadPromise;
  }

  getWikiMapSync() {
    return this.wikiMap || {};
  }

  hasCompiledText(entry) {
    if (!entry || typeof entry !== 'object') return false;
    return Boolean(
      (entry.summary && entry.summary.trim().length > 0) ||
      (entry.anatomy && entry.anatomy.trim().length > 0) ||
      (entry.physiology && entry.physiology.trim().length > 0)
    );
  }

  /**
   * Risolve le informazioni dell'organo/mesh dando priorità alla wiki interna JSON
   * e ricadendo su Wikipedia IT quando i campi locali sono vuoti.
   */
  async getOrganInfo({ rawName = '', systemId = null, systemName = '', organKey = null } = {}) {
    const wikiMap = await this.loadLocalWiki();
    const cleanedName = cleanAnatomyName(rawName || organKey || 'Struttura Anatomica');
    const normalizedKey = organKey || normalizeOrganKey(rawName || cleanedName);
    const cleanedKey = normalizeOrganKey(cleanedName);

    // Candidate lookup sicuro:
    // 1. chiave esatta normalizzata
    // 2. chiave da cleanedName
    // 3. fallback per suffissi laterali/inserzione incollati senza punto dall'export GLB (es. "Parietal_boner_1" -> "parietal_bone")
    const candidates = [normalizedKey, cleanedKey];
    for (const base of [normalizedKey, cleanedKey]) {
      if (!base) continue;
      if (/[lr]$/.test(base) && base.length > 2) {
        candidates.push(base.slice(0, -1));
      }
      if (/(el|er|ol|or|[eo]\d+[lr])$/.test(base)) {
        candidates.push(base.replace(/(el|er|ol|or|[eo]\d+[lr])$/, ''));
      }
    }

    let resolvedExactKey = normalizedKey;
    let exactEntry = null;
    for (const c of candidates) {
      if (c && wikiMap[c]) {
        resolvedExactKey = c;
        exactEntry = wikiMap[c];
        break;
      }
    }
    const meta = getAnatomyMetadataForMesh(rawName || cleanedName, systemId);
    const macroEntry = (meta && meta.id && meta.id !== 'scheletrico' && wikiMap[meta.id]) ? wikiMap[meta.id] : null;

    // 1. Priorità: voce locale esatta compilata, oppure macro-voce collegata (es. "cuore", "polmoni") compilata
    const compiledEntry = this.hasCompiledText(exactEntry)
      ? exactEntry
      : (this.hasCompiledText(macroEntry) ? macroEntry : null);

    if (compiledEntry) {
      const title = compiledEntry.title || cleanedName;
      const summary = (compiledEntry.summary || '').trim();
      const anatomy = (compiledEntry.anatomy || '').trim();
      const physiology = (compiledEntry.physiology || '').trim();
      const customTTS = (compiledEntry.ttsText || '').trim();
      const composedSummary = [summary, anatomy, physiology].filter(Boolean).join('\n\n');
      const ttsText = customTTS || [title, summary, anatomy, physiology].filter(Boolean).join('. ');

      return {
        source: 'local-wiki',
        key: this.hasCompiledText(exactEntry) ? resolvedExactKey : meta.id,
        title,
        subtitleEN: rawName && rawName !== title ? rawName : '',
        category: compiledEntry.category || systemName || 'Z-Anatomy',
        summary,
        anatomy,
        physiology,
        extract: composedSummary,
        ttsText,
        wikiUrl: null,
        language: 'it-local'
      };
    }

    // 2. Fallback esclusivamente locale se una mesh non è ancora mappata in organ-wiki.json
    const title = (exactEntry && exactEntry.title) || cleanedName;
    const localFallbackText = `${title}: struttura anatomica non ancora mappata nella wiki interna locale.`;

    return {
      source: 'local-missing',
      key: resolvedExactKey,
      title,
      subtitleEN: rawName && rawName !== title ? rawName : '',
      category: (exactEntry && exactEntry.category) || systemName || 'Z-Anatomy',
      summary: localFallbackText,
      anatomy: '',
      physiology: '',
      extract: localFallbackText,
      ttsText: localFallbackText,
      wikiUrl: null,
      language: 'it-local'
    };
  }
}
