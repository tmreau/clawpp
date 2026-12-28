# Changelog

## 0.4.3 — 2026-12-28

- **Délégué : en attente de ses sous-agents** (#9). Une session qui a lancé des sous-agents et attend leur retour
  (`sessions_yield`, `agents_wait`…) reste à son pôle avec un sablier ⏳, au lieu de partir en détente.
  L'attente se propage aux sous-agents imbriqués, et cesse dès que plus aucun descendant ne tourne
  (succès, erreur, annulation, expiration). Libellés : « délégué » (attend ses sous-agents) et « en attente »
  (tour pas encore lancé).
- **Vue liste sans chevauchement** (#11). L'étape en cours d'un agent reste dans sa carte (2 lignes au plus,
  texte complet en infobulle) et ne masque plus le titre du pôle ni les autres agents ; les étiquettes d'état
  sont tronquées proprement. Page de démo (`scripts/demo/`) pour les vérifications visuelles.
- **L'agent lève la main** (#10). Quand une session attend ta réponse (question `ask_user`, approbation exec
  ou plugin), elle reste à son pôle et lève la main, dans la vue hôtel comme dans la liste. L'infobulle et le
  détail disent ce qu'elle demande, avec un bouton « Répondre dans la session ». Indices supplémentaires
  optionnels (`attention.observerHint`, `attention.questionHint`), désactivés par défaut.
- Outillage : `npm run lint` et `npm test` (tests `node:test`), ajoutés à la CI.
