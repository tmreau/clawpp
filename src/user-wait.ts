// Sessions qui attendent une réponse de l'utilisateur (pur, sans DOM ni import : partagé par la page et les tests).
//
// Signaux structurés (fiables) : les demandes en attente de la Gateway.
// - questions ask_user : `question.list` + événements `question.requested` / `question.resolved` ;
// - approbations exec / plugin : `exec.approval.list`, `plugin.approval.list`
//   + événements `exec.approval.requested|resolved`, `plugin.approval.requested|resolved`.
// Chaque demande porte la clé de la session qui l'a émise (`sessionKey`) et une échéance (`expiresAtMs`).
//
// Indices optionnels (désactivés par défaut, voir config « attention ») :
// - observerHint : l'observateur de la Gateway (évaluation par un modèle) classe la session « waiting-on-user » ;
// - questionHint : le dernier message de l'agent finit par un point d'interrogation (heuristique de texte).

export type PendingKind = "question" | "exec" | "plugin";

export type Pending = {
  id: string;
  kind: PendingKind;
  /** Session qui attend (clé de session) ; null si la Gateway ne l'indique pas. */
  sessionKey: string | null;
  agentId: string | null;
  createdAtMs: number;
  expiresAtMs: number;
  /** Résumé court et sûr (en-tête de question, titre d'approbation) ; jamais de réponse ni de secret. */
  title: string;
};

const s = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const n = (v: unknown, d: number): number => (typeof v === "number" && Number.isFinite(v) ? v : d);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null);
const clip = (t: string, max = 80) => (t.length > max ? t.slice(0, max - 1) + "…" : t);

/** Question ask_user (QuestionRecord) → demande en attente ; null si elle n'est pas « pending » ou illisible. */
export function parseQuestion(raw: unknown, now: number): Pending | null {
  const r = obj(raw);
  const id = s(r?.id);
  if (!r || !id || (r.status !== undefined && r.status !== "pending")) return null;
  const qs = Array.isArray(r.questions) ? r.questions.map(obj).filter(Boolean) as Record<string, unknown>[] : [];
  const first = qs[0];
  // En-tête court en priorité ; le texte de la question ensuite (jamais les réponses ni les champs secrets).
  const title = s(first?.header) ?? s(first?.question) ?? s(obj(r.requiredAction)?.reason) ?? "Question";
  return {
    id,
    kind: "question",
    sessionKey: s(r.sessionKey) ?? s(r.requesterSessionKey),
    agentId: s(r.agentId),
    createdAtMs: n(r.createdAtMs, now),
    expiresAtMs: n(r.expiresAtMs, Infinity),
    title: clip(title.replace(/\s+/g, " ")),
  };
}

/** Approbation exec / plugin ({ id, request: { sessionKey, agentId, … }, createdAtMs, expiresAtMs }). */
export function parseApproval(raw: unknown, kind: "exec" | "plugin", now: number): Pending | null {
  const r = obj(raw);
  const id = s(r?.id);
  if (!r || !id) return null;
  const q = obj(r.request) ?? {};
  // Pas la commande complète : seulement son aperçu, ou le titre de l'approbation plugin.
  const title = kind === "plugin" ? s(q.title) ?? "Approbation" : `exec · ${s(q.commandPreview) ?? s(q.command) ?? "commande"}`;
  return {
    id,
    kind,
    sessionKey: s(q.sessionKey),
    agentId: s(q.agentId),
    createdAtMs: n(r.createdAtMs, now),
    expiresAtMs: n(r.expiresAtMs, Infinity),
    title: clip(title.replace(/\s+/g, " ")),
  };
}

/** Rafraîchissement en cours d'une famille de demandes : événements survenus pendant l'appel de liste. */
type Refresh = { added: Map<string, Pending>; removed: Set<string> };

/**
 * Registre des demandes en attente. Réconcilie la liste et les événements par identifiant, comme la
 * Control UI native : une transition qui croise l'appel de liste n'est ni perdue ni ressuscitée.
 */
export class PendingStore {
  private items = new Map<string, Pending>();
  private refreshing = new Map<PendingKind, Refresh>();
  /** Familles dont la liste a échoué (droits insuffisants, méthode absente) : signal indisponible. */
  readonly unavailable = new Set<PendingKind>();

  /** Événement « requested ». */
  add(p: Pending): void {
    this.items.set(p.id, p);
    const r = this.refreshing.get(p.kind);
    if (r) { r.added.set(p.id, p); r.removed.delete(p.id); }
  }

  /** Événement « resolved » (répondu, annulé, expiré, approuvé, refusé). */
  remove(id: string): void {
    this.items.delete(id);
    for (const r of this.refreshing.values()) { r.removed.add(id); r.added.delete(id); }
  }

  /** À appeler juste avant l'appel de liste d'une famille. */
  beginRefresh(kind: PendingKind): void {
    this.refreshing.set(kind, { added: new Map(), removed: new Set() });
  }

  /** Résultat de la liste : remplace la famille, en gardant les ajouts et retraits arrivés pendant l'appel. */
  endRefresh(kind: PendingKind, list: readonly Pending[]): void {
    const r = this.refreshing.get(kind) ?? { added: new Map(), removed: new Set() };
    this.refreshing.delete(kind);
    this.unavailable.delete(kind);
    for (const [id, p] of this.items) if (p.kind === kind) this.items.delete(id);
    for (const p of list) if (p.kind === kind && !r.removed.has(p.id)) this.items.set(p.id, p);
    for (const [id, p] of r.added) if (!r.removed.has(id)) this.items.set(id, p);
  }

  /** Échec de la liste : on garde ce que les événements ont apporté, et on signale la famille indisponible. */
  failRefresh(kind: PendingKind): void {
    this.refreshing.delete(kind);
    this.unavailable.add(kind);
  }

  /** Retire les demandes échues ; renvoie true si quelque chose a changé. */
  prune(now: number): boolean {
    let changed = false;
    for (const [id, p] of this.items) if (p.expiresAtMs <= now) { this.items.delete(id); changed = true; }
    return changed;
  }

  /** Prochaine échéance (pour programmer le prochain nettoyage). */
  nextExpiry(): number {
    let m = Infinity;
    for (const p of this.items.values()) m = Math.min(m, p.expiresAtMs);
    return m;
  }

  list(): Pending[] {
    return [...this.items.values()].sort((a, b) => a.createdAtMs - b.createdAtMs || a.id.localeCompare(b.id));
  }

  /** Demandes groupées par session (les demandes sans session sont sous la clé ""). */
  bySession(): Map<string, Pending[]> {
    const out = new Map<string, Pending[]>();
    for (const p of this.list()) {
      const k = p.sessionKey ?? "";
      let l = out.get(k);
      if (!l) out.set(k, l = []);
      l.push(p);
    }
    return out;
  }
}

// ---------- Indices optionnels (désactivés par défaut) ----------

/** Durée de validité d'un indice : au-delà, on n'y croit plus (pas d'attente fantôme sur une vieille session). */
export const HINT_MAX_AGE_MS = 24 * 3_600_000;

export type HintRow = {
  observerDigest?: unknown;
  lastAssistantMessage?: unknown;
  lastInteractionAt?: unknown;
  updatedAt?: unknown;
};

/** Observateur de la Gateway : health « waiting-on-user », récent. Évaluation par un modèle : indice, pas preuve. */
export function observerHint(row: HintRow, now: number): boolean {
  const od = obj(row.observerDigest);
  if (!od || od.health !== "waiting-on-user") return false;
  const at = n(od.updatedAt, 0);
  return at > 0 && now - at < HINT_MAX_AGE_MS;
}

/**
 * Heuristique de texte : le dernier message de l'agent finit par « ? » (en ignorant ponctuation de fin,
 * emoji, guillemets et Markdown), est récent, et aucune interaction n'a suivi. Faux positifs probables.
 */
export function questionHint(row: HintRow, now: number): boolean {
  const m = obj(row.lastAssistantMessage);
  const text = s(m?.text);
  if (!m || !text) return false;
  const at = n(m.timestamp, 0);
  if (!at || now - at > HINT_MAX_AGE_MS) return false;
  const after = n(row.lastInteractionAt, 0);
  if (after > at + 1000) return false;
  const tail = text.replace(/[\s*_`)\]"'»”.!…\p{Extended_Pictographic}\uFE0F\u200D]+$/gu, "");
  return tail.endsWith("?") || tail.endsWith("？");
}

// ---------- Notifications : une par attente ----------

/** Attente d'une session : début de l'épisode et demandes en cours. */
export type WaitEpisode = { sessionKey: string; agentId: string | null; items: readonly Pending[]; hint: boolean };

/**
 * Registre des notifications. Une attente (épisode) = une session qui passe de « rien à répondre » à
 * « au moins une demande » ; elle se termine quand la dernière demande est résolue. Une seule notification
 * par épisode, même si d'autres demandes arrivent avant la réponse.
 */
export class NotifyLedger {
  private active = new Set<string>();
  private primed = false;

  /**
   * Compare l'état courant aux épisodes connus.
   * - start : épisodes nouveaux à notifier ;
   * - end : épisodes terminés (fermer la notification) ;
   * Au premier appel (`prime`), les attentes déjà présentes sont enregistrées sans notifier : recharger la page
   * ne renvoie pas d'anciennes notifications.
   */
  diff(current: ReadonlyMap<string, WaitEpisode>): { start: WaitEpisode[]; end: string[] } {
    const start: WaitEpisode[] = [];
    const end: string[] = [];
    for (const k of this.active) if (!current.has(k)) end.push(k);
    for (const k of end) this.active.delete(k);
    for (const [k, ep] of current) {
      if (this.active.has(k)) continue;
      this.active.add(k);
      if (this.primed) start.push(ep);
    }
    this.primed = true;
    return { start, end };
  }

  has(sessionKey: string): boolean { return this.active.has(sessionKey); }
}
