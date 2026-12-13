import { SYSTEM_CONFIGS } from '../config.js';
import { ANATOMY_METADATA, normalizeOrganKey } from './anatomy-metadata.js';
import { cleanAnatomyName } from '../wikipedia-service.js';

/**
 * Indice piatto di ricerca per singolo organo e macro-struttura.
 * Incrocia le mesh caricate in GLBModelLoader con anatomy-metadata.js e organ-wiki.json.
 * Supporta la ricerca immediata anche su apparati on-demand non ancora caricati in RAM.
 */
export class OrganIndex {
  constructor({ glbLoader, wikiService, eventBus = null }) {
    this.glbLoader = glbLoader;
    this.wikiService = wikiService;
    this.eventBus = eventBus;

    this.entries = [];
    this.entriesById = new Map();
    this.systemByCategoryName = new Map();

    for (const conf of SYSTEM_CONFIGS) {
      this.systemByCategoryName.set(conf.name.toLowerCase(), conf);
    }

    this.subscribeEvents();
  }

  subscribeEvents() {
    if (!this.eventBus) return;
    this.eventBus.on('systems:stateChanged', () => this.rebuild());
    this.eventBus.on('wiki:loaded', () => this.rebuild());
  }

  rebuild() {
    const wikiMap = this.wikiService ? this.wikiService.getWikiMapSync() : {};
    const byId = new Map();

    // 1. Pre-registra le macro-strutture (es. "cuore", "polmoni", "fegato", "stomaco", "reni", "tiroide")
    for (const [metaId, meta] of Object.entries(ANATOMY_METADATA)) {
      if (metaId === 'scheletro') continue;
      const conf = SYSTEM_CONFIGS.find(c => c.id === meta.systemId);
      const sysState = this.glbLoader?.systems?.[meta.systemId];
      const wikiEntry = wikiMap[metaId];
      const title = wikiEntry?.title || meta.titleIT || metaId;

      const entry = {
        id: metaId,
        isMacro: true,
        title,
        rawNames: [],
        systemId: meta.systemId,
        systemName: conf ? conf.name : meta.systemId,
        categoryType: conf ? conf.category : (meta.category || 'apparato'),
        loaded: Boolean(sysState && sysState.loaded),
        meshes: [],
        synonyms: Array.isArray(meta.synonyms) ? [...meta.synonyms] : [],
        searchBlob: ''
      };
      byId.set(metaId, entry);
    }

    // 2. Indicizza tutte le mesh attualmente caricate nei 13 apparati/sistemi
    if (this.glbLoader && this.glbLoader.systems) {
      for (const [sysId, sys] of Object.entries(this.glbLoader.systems)) {
        if (!sys.loaded || !sys.meshParts) continue;
        const conf = sys.config;

        for (let i = 0; i < sys.meshParts.length; i++) {
          const mesh = sys.meshParts[i];
          const rawName = mesh.name || '';
          const key = normalizeOrganKey(rawName);
          const cleaned = cleanAnatomyName(rawName);
          const wikiEntry = wikiMap[key];
          const title = (wikiEntry && wikiEntry.title) ? wikiEntry.title : cleaned;

          // Collega anche al macro-gruppo se presente
          const meta = mesh.userData.anatomyMeta;
          if (meta && meta.id && meta.id !== 'scheletrico' && byId.has(meta.id)) {
            const macroEntry = byId.get(meta.id);
            macroEntry.loaded = true;
            macroEntry.meshes.push(mesh);
            if (!macroEntry.rawNames.includes(rawName)) {
              macroEntry.rawNames.push(rawName);
            }
          }

          let item = byId.get(key);
          if (!item) {
            item = {
              id: key,
              isMacro: false,
              title,
              rawNames: [rawName],
              systemId: sysId,
              systemName: conf.name,
              categoryType: conf.category,
              loaded: true,
              meshes: [mesh],
              synonyms: [cleaned],
              searchBlob: ''
            };
            byId.set(key, item);
          } else {
            item.loaded = true;
            item.meshes.push(mesh);
            if (!item.rawNames.includes(rawName)) {
              item.rawNames.push(rawName);
            }
            if (!item.synonyms.includes(cleaned)) {
              item.synonyms.push(cleaned);
            }
          }
        }
      }
    }

    // 3. Integra voci da organ-wiki.json per apparati on-demand non ancora caricati in RAM
    for (const [key, w] of Object.entries(wikiMap)) {
      if (byId.has(key)) {
        const existing = byId.get(key);
        if (w.title && !existing.isMacro) existing.title = w.title;
        continue;
      }

      const conf = this.systemByCategoryName.get((w.category || '').toLowerCase());
      if (!conf) continue;

      const readableEN = key.replace(/_/g, ' ');
      byId.set(key, {
        id: key,
        isMacro: false,
        title: w.title || readableEN,
        rawNames: [readableEN],
        systemId: conf.id,
        systemName: conf.name,
        categoryType: conf.category,
        loaded: Boolean(this.glbLoader?.systems?.[conf.id]?.loaded),
        meshes: [],
        synonyms: [readableEN],
        searchBlob: ''
      });
    }

    // 4. Costruisci blob di ricerca normalizzato e ordina alfabeticamente per titolo
    const list = [];
    for (const entry of byId.values()) {
      entry.searchBlob = [
        entry.id,
        entry.title,
        entry.systemName,
        ...entry.rawNames,
        ...entry.synonyms
      ].join(' ').toLowerCase();
      list.push(entry);
    }

    list.sort((a, b) => a.title.localeCompare(b.title, 'it'));
    this.entries = list;
    this.entriesById = byId;
  }

  getEntry(id) {
    return this.entriesById.get(id) || null;
  }

  /**
   * Ricerca con autocompletamento e ranking (esatto > prefisso > sottostringa; macro > singola mesh).
   */
  search(query, { limit = 25, category = 'all' } = {}) {
    if (this.entries.length === 0) this.rebuild();

    const q = (query || '').trim().toLowerCase();
    if (!q) {
      // Se query vuota, ritorna prima i macro-organi + primi elementi
      const base = this.entries.filter(e => category === 'all' || e.categoryType === category);
      const macros = base.filter(e => e.isMacro);
      const others = base.filter(e => !e.isMacro);
      return macros.concat(others).slice(0, limit);
    }

    const scored = [];
    for (let i = 0; i < this.entries.length; i++) {
      const e = this.entries[i];
      if (category !== 'all' && e.categoryType !== category) continue;
      if (!e.searchBlob.includes(q)) continue;

      const tLow = e.title.toLowerCase();
      let score = 10;
      if (tLow === q || e.id === q) score = 100;
      else if (tLow.startsWith(q) || e.id.startsWith(q)) score = 70;
      else if (e.synonyms.some(s => s.toLowerCase().startsWith(q))) score = 55;
      else if (tLow.includes(q)) score = 35;

      if (e.isMacro) score += 15;
      if (e.loaded) score += 5;

      scored.push({ entry: e, score });
    }

    scored.sort((a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title, 'it'));
    return scored.slice(0, limit).map(s => s.entry);
  }

  /**
   * Restituisce gruppi rapidi per il pannello VR 3D ('macro', 'A-C', 'D-L', 'M-R', 'S-Z').
   */
  getVRBucketEntries(bucket = 'macro', limit = 8) {
    if (this.entries.length === 0) this.rebuild();

    if (bucket === 'macro') {
      return this.entries.filter(e => e.isMacro).slice(0, limit);
    }

    const ranges = {
      'A-C': /^[a-c]/i,
      'D-L': /^[d-l]/i,
      'M-R': /^[m-r]/i,
      'S-Z': /^[s-z]/i
    };
    const rx = ranges[bucket] || /^[a-z]/i;
    return this.entries.filter(e => rx.test(e.title)).slice(0, limit);
  }
}
