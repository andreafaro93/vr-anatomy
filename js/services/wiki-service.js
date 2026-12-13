import { ASSET_PATHS } from '../config.js';
import { getAnatomyMetadataForMesh, normalizeOrganKey } from '../data/anatomy-metadata.js';
import { cleanAnatomyName, fetchWikipediaIT } from '../wikipedia-service.js';

/**
 * Servizio unificato per la Wiki Interna (`js/data/organ-wiki.json`)
 * con fallback automatico alle API Wikipedia IT quando i campi descrittivi sono vuoti (`""`).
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
        console.warn('Wiki interna organ-wiki.json non disponibile, uso fallback Wikipedia:', err);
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

    const exactEntry = wikiMap[normalizedKey] || null;
    const meta = getAnatomyMetadataForMesh(rawName || cleanedName, systemId);
    const macroEntry = (meta && meta.id && wikiMap[meta.id]) ? wikiMap[meta.id] : null;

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
        key: this.hasCompiledText(exactEntry) ? normalizedKey : meta.id,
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

    // 2. Fallback automatico su Wikipedia IT (mantenendo eventuale titolo locale se presente)
    const wikiData = await fetchWikipediaIT(cleanedName);
    const title = wikiData.titleIT || (exactEntry && exactEntry.title) || wikiData.titleEN || cleanedName;
    const subTitle = wikiData.titleIT && wikiData.titleEN
      ? `(${wikiData.titleEN})`
      : (rawName !== title ? rawName : '');

    return {
      source: 'wikipedia',
      key: normalizedKey,
      title,
      subtitleEN: subTitle,
      category: (exactEntry && exactEntry.category) || systemName || 'Z-Anatomy',
      summary: wikiData.extract,
      anatomy: '',
      physiology: '',
      extract: wikiData.extract,
      ttsText: `${title}. ${wikiData.extract}`,
      wikiUrl: wikiData.wikiUrl,
      language: wikiData.language
    };
  }
}
