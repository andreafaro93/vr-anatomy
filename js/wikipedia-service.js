/**
 * Utility di pulizia dei nomi tecnici delle mesh Z-Anatomy.
 * (Collegamento esterno a Wikipedia rimosso: tutte le schede provengono da js/data/organ-wiki.json.)
 */

/**
 * Pulisce il nome tecnico della mesh Z-Anatomy per visualizzazione e lookup locale.
 * Es. "Frontal bone 1" → "Frontal bone", "Femur.R" → "Femur"
 */
export function cleanAnatomyName(rawName) {
  if (!rawName) return 'Struttura Anatomica';

  let name = String(rawName);

  // Rimuovi percorsi, estensioni GLB/GLTF
  name = name.replace(/^.*\//, '');
  name = name.replace(/\.gl[bt]f?/gi, '');

  // Sostituisci trattini bassi e punti con spazi
  name = name.replace(/[_.]+/g, ' ');

  // Rimuovi numeri SOLO in coda (es. "Frontal bone 1" → "Frontal bone")
  name = name.replace(/\s*\b\d+\b\s*$/, '');

  // Rimuovi suffissi laterali (Left/Right/sn/dx ecc.)
  name = name.replace(/\b(left|right|sinistro|sinistra|destro|destra|sn|dx|ant|post|sup|inf)\b/gi, '');
  name = name.replace(/\b[LR]\b/g, '');

  // Pulisci spazi multipli e trailing
  name = name.replace(/\s+/g, ' ').trim();

  // Se rimasto troppo corto, usa il raw ripulito da soli numeri
  if (!name || name.length < 2) {
    name = String(rawName).replace(/\d+/g, '').replace(/[_.]+/g, ' ').trim();
  }

  // Maiuscola iniziale
  return name.charAt(0).toUpperCase() + name.slice(1);
}
