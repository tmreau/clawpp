// Étiquette d'une flèche d'invocation (pur, sans DOM : partagé par la page et les tests).
// L'étiquette n'est affichée qu'au survol de la flèche (ou après un tap sur écran tactile) ; ce texte sert aussi
// d'infobulle native (<title>) de la flèche.

export type LinkInfo = {
  /** Agent appelant et agent appelé. */
  fa: string;
  ta: string;
  /** Lien en cours (l'enfant tourne encore). */
  on: boolean;
  /** Lien qui vient d'apparaître. */
  isNew: boolean;
};

export function linkLabel(e: LinkInfo): string {
  const cross = e.fa !== e.ta;
  if (e.isNew) return cross ? `${e.fa} invoque ${e.ta}` : "nouveau sous-agent";
  if (cross) return `${e.fa} → ${e.ta}`;
  return e.on ? "sous-agent" : "sous-agent (terminé)";
}

/** Largeur approximative du cartouche de l'étiquette (police mono 10 px). */
export const labelWidth = (text: string): number => Math.max(30, text.length * 6.3 + 12);
