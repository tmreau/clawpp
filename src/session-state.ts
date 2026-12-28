// États des sessions (pur, sans DOM ni import) : partagé par la page et par les tests (test/*.test.ts).
//
// - work  : un tour tourne (hasActiveRun / status running) ;
// - wait  : « en attente » — tour pas encore lancé (status queued / pending / waiting) ;
// - block : dernier tour en échec, tué, expiré ou interrompu ;
// - await : « délégué » — aucun tour ne tourne, mais la session attend ses sous-agents (sessions_spawn puis
//           sessions_yield / agents_wait / événement de complétion) : elle reste à son pôle ;
// - user  : la session attend une réponse de l'utilisateur (question ask_user, approbation en attente…,
//           voir user-wait.ts) : reste à son pôle, prioritaire sur tous les autres états ;
// - idle  : rien en cours, la session part en détente.
//
// Seule une session « idle » peut passer en « await » : un tour qui tourne, en attente de lancement ou en échec garde son état.

export type St = "work" | "wait" | "block" | "await" | "user" | "idle";

/**
 * Libellé court d'une carte de la vue liste, pour tenir sur une ligne : « t'attend », « délégué · 2 ».
 * `full` est le libellé complet de l'état, gardé par la légende, les infobulles, le détail et la vue hôtel.
 */
export function cardLabel(st: St, waitingCount: number, full: string): string {
  if (st === "user") return "t'attend";
  if (st === "await") return waitingCount > 0 ? `délégué · ${waitingCount}` : "délégué";
  return full;
}

/**
 * État final avec l'attente de l'utilisateur : une question ou une approbation en attente l'emporte sur tout
 * (pendant un ask_user ou une approbation, le tour tourne encore : sans ça, la session paraîtrait « au travail »).
 */
export function withUserWait(s: St, waitingUser: boolean): St {
  return waitingUser ? "user" : s;
}

/** Champs d'une ligne de session (sessions.list / host.sessions) utiles au calcul de l'état. Tous facultatifs. */
export type RunRow = {
  key?: unknown;
  status?: unknown;
  hasActiveRun?: unknown;
  abortedLastRun?: unknown;
  /** Gateway : au moins un descendant (enfant, petit-enfant…) a un run sous-agent non terminé (actif ou en pause). */
  hasActiveSubagentRun?: unknown;
  /** Gateway : état du run sous-agent de CETTE session (active | paused | interrupted | historical). */
  subagentRunState?: unknown;
  /** Gateway : raisons d'attente d'un sessions_yield (children | background-command | message). */
  yieldWaitReasons?: unknown;
  childSessions?: unknown;
  updatedAt?: unknown;
  lastActivityAt?: unknown;
};

/**
 * Au-delà de ce délai sans activité, un indice « faible » d'attente (yieldWaitReasons ou pause sans
 * confirmation de la Gateway) n'est plus cru : la session repart en détente. Garde-fou d'affichage
 * contre un champ resté collé ; les indices « forts » (hasActiveSubagentRun, enfant qui tourne) n'expirent pas.
 */
export const AWAIT_STALE_MS = 6 * 3_600_000;

const ERR = new Set(["killed", "failed", "timeout", "interrupted", "error"]);

/** État de base, sans l'attente de sous-agents (comportement historique de clawpp). */
export function baseState(row: RunRow): Exclude<St, "await"> {
  const st = row.status;
  if (row.hasActiveRun === true || st === "running") return "work";
  if (st === "queued" || st === "pending" || st === "waiting") return "wait";
  if ((typeof st === "string" && ERR.has(st)) || row.abortedLastRun === true) return "block";
  return "idle";
}

/**
 * Run réellement en cours, avec la sémantique de la Control UI : un statut terminal l'emporte,
 * puis hasActiveRun s'il est connu, puis le statut. Un statut « running » resté collé alors que
 * hasActiveRun vaut false ne compte pas : il ne doit pas retenir le parent en « délégué ».
 */
export function isLiveRun(row: RunRow): boolean {
  const st = row.status;
  if (typeof st === "string" && st !== "queued" && st !== "running") return false;
  if (typeof row.hasActiveRun === "boolean") return row.hasActiveRun;
  return st === "queued" || st === "running";
}

/** Indices d'attente lus sur la ligne elle-même. */
export type WaitSignals = {
  /** true / false : avis de la Gateway sur les descendants ; undefined : champ absent (ancienne Gateway, mode compact). */
  hasSub: boolean | undefined;
  /** sessions_yield en attente de ses enfants. */
  yieldChildren: boolean;
  /** Run sous-agent en pause (sessions_yield) : la tâche déléguée n'est pas finie. */
  paused: boolean;
  /** Run réellement en cours (sémantique stricte, voir isLiveRun). */
  live: boolean;
  /** Enfants déclarés par la Gateway (clés de session). */
  childKeys: string[];
};

export function waitSignals(row: RunRow): WaitSignals {
  const reasons = Array.isArray(row.yieldWaitReasons) ? row.yieldWaitReasons : [];
  const kids = Array.isArray(row.childSessions) ? row.childSessions.filter((k): k is string => typeof k === "string" && !!k) : [];
  return {
    hasSub: typeof row.hasActiveSubagentRun === "boolean" ? row.hasActiveSubagentRun : undefined,
    yieldChildren: reasons.includes("children"),
    paused: row.subagentRunState === "paused",
    live: isLiveRun(row),
    childKeys: kids,
  };
}

/** Session minimale pour le calcul de l'attente. `s` et `waitingOn` sont mis à jour en place. */
export type WaitNode = {
  key: string;
  s: St;
  /** Session parente (spawnedBy / parentSessionKey). */
  by: string | null;
  upd: number;
  sig: WaitSignals;
  /** Enfants encore en cours qui retiennent la session à son pôle (rempli par applyWaiting). */
  waitingOn: string[];
};

/**
 * Passe en « await » les sessions inactives qui attendent au moins un sous-agent, y compris en
 * cascade (un enfant qui attend lui-même ses enfants est « délégué », et son parent aussi).
 *
 * Indices, du plus fort au plus faible :
 * 1. hasActiveSubagentRun === true (Gateway, calculé sur tous les descendants) → attente ;
 * 2. un enfant visible (spawnedBy ou childSessions) dont le run tourne vraiment, ou qui attend lui-même ;
 * 3. yieldWaitReasons contient « children » (sauf si la Gateway dit explicitement qu'aucun descendant
 *    n'est actif) ou run sous-agent en pause — seulement si la session a bougé depuis moins de AWAIT_STALE_MS.
 *
 * Quand tous les enfants ont fini (succès, erreur, annulation, timeout), plus aucun indice ne tient :
 * la session retrouve son état de base (détente si aucun tour ne repart, travail sinon).
 */
export function applyWaiting(nodes: WaitNode[], now: number): void {
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  const kids = new Map<string, Set<string>>();
  const link = (parent: string, child: string) => {
    if (parent === child || !byKey.has(child)) return;
    let set = kids.get(parent);
    if (!set) kids.set(parent, set = new Set());
    set.add(child);
  };
  for (const n of nodes) {
    if (n.by) link(n.by, n.key);
    for (const c of n.sig.childKeys) link(n.key, c);
  }
  // Un enfant qui attend l'utilisateur retient aussi son parent : la tâche déléguée n'est pas finie.
  const holding = (c: WaitNode) => c.sig.live || c.s === "await" || c.s === "user";
  const activeKids = (n: WaitNode) => [...(kids.get(n.key) ?? [])].map((k) => byKey.get(k)!).filter(holding).map((c) => c.key);

  // Point fixe : idle → await est monotone, donc la boucle termine même avec des liens cycliques.
  for (let changed = true; changed;) {
    changed = false;
    for (const n of nodes) {
      if (n.s !== "idle") continue;
      const fresh = now - n.upd < AWAIT_STALE_MS;
      const strong = n.sig.hasSub === true || activeKids(n).length > 0;
      const weak = fresh && ((n.sig.yieldChildren && n.sig.hasSub !== false) || n.sig.paused);
      if (strong || weak) { n.s = "await"; changed = true; }
    }
  }
  for (const n of nodes) n.waitingOn = n.s === "await" ? activeKids(n) : [];
}
