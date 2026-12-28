// Étiquette d'une flèche d'invocation (pur, sans DOM : partagé par la page et les tests).
// L'étiquette n'est affichée qu'au survol de la flèche (ou après un tap sur écran tactile) ; ce texte sert aussi
// d'infobulle native (<title>) de la flèche.
export function linkLabel(e) {
    const cross = e.fa !== e.ta;
    if (e.isNew)
        return cross ? `${e.fa} invoque ${e.ta}` : "nouveau sous-agent";
    if (cross)
        return `${e.fa} → ${e.ta}`;
    return e.on ? "sous-agent" : "sous-agent (terminé)";
}
/** Largeur approximative du cartouche de l'étiquette (police mono 10 px). */
export const labelWidth = (text) => Math.max(30, text.length * 6.3 + 12);
