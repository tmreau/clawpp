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
const s = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
const n = (v, d) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : null);
const clip = (t, max = 80) => (t.length > max ? t.slice(0, max - 1) + "…" : t);
/** Question ask_user (QuestionRecord) → demande en attente ; null si elle n'est pas « pending » ou illisible. */
export function parseQuestion(raw, now) {
    const r = obj(raw);
    const id = s(r?.id);
    if (!r || !id || (r.status !== undefined && r.status !== "pending"))
        return null;
    const qs = Array.isArray(r.questions) ? r.questions.map(obj).filter(Boolean) : [];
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
export function parseApproval(raw, kind, now) {
    const r = obj(raw);
    const id = s(r?.id);
    if (!r || !id)
        return null;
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
/**
 * Registre des demandes en attente. Réconcilie la liste et les événements par identifiant, comme la
 * Control UI native : une transition qui croise l'appel de liste n'est ni perdue ni ressuscitée.
 */
export class PendingStore {
    items = new Map();
    refreshing = new Map();
    /** Familles dont la liste a échoué (droits insuffisants, méthode absente) : signal indisponible. */
    unavailable = new Set();
    /** Événement « requested ». */
    add(p) {
        this.items.set(p.id, p);
        const r = this.refreshing.get(p.kind);
        if (r) {
            r.added.set(p.id, p);
            r.removed.delete(p.id);
        }
    }
    /** Événement « resolved » (répondu, annulé, expiré, approuvé, refusé). */
    remove(id) {
        this.items.delete(id);
        for (const r of this.refreshing.values()) {
            r.removed.add(id);
            r.added.delete(id);
        }
    }
    /** À appeler juste avant l'appel de liste d'une famille. */
    beginRefresh(kind) {
        this.refreshing.set(kind, { added: new Map(), removed: new Set() });
    }
    /** Résultat de la liste : remplace la famille, en gardant les ajouts et retraits arrivés pendant l'appel. */
    endRefresh(kind, list) {
        const r = this.refreshing.get(kind) ?? { added: new Map(), removed: new Set() };
        this.refreshing.delete(kind);
        this.unavailable.delete(kind);
        for (const [id, p] of this.items)
            if (p.kind === kind)
                this.items.delete(id);
        for (const p of list)
            if (p.kind === kind && !r.removed.has(p.id))
                this.items.set(p.id, p);
        for (const [id, p] of r.added)
            if (!r.removed.has(id))
                this.items.set(id, p);
    }
    /** Échec de la liste : on garde ce que les événements ont apporté, et on signale la famille indisponible. */
    failRefresh(kind) {
        this.refreshing.delete(kind);
        this.unavailable.add(kind);
    }
    /** Retire les demandes échues ; renvoie true si quelque chose a changé. */
    prune(now) {
        let changed = false;
        for (const [id, p] of this.items)
            if (p.expiresAtMs <= now) {
                this.items.delete(id);
                changed = true;
            }
        return changed;
    }
    /** Prochaine échéance (pour programmer le prochain nettoyage). */
    nextExpiry() {
        let m = Infinity;
        for (const p of this.items.values())
            m = Math.min(m, p.expiresAtMs);
        return m;
    }
    list() {
        return [...this.items.values()].sort((a, b) => a.createdAtMs - b.createdAtMs || a.id.localeCompare(b.id));
    }
    /** Demandes groupées par session (les demandes sans session sont sous la clé ""). */
    bySession() {
        const out = new Map();
        for (const p of this.list()) {
            const k = p.sessionKey ?? "";
            let l = out.get(k);
            if (!l)
                out.set(k, l = []);
            l.push(p);
        }
        return out;
    }
}
// ---------- Indices optionnels (désactivés par défaut) ----------
/** Durée de validité d'un indice : au-delà, on n'y croit plus (pas d'attente fantôme sur une vieille session). */
export const HINT_MAX_AGE_MS = 24 * 3_600_000;
/** Observateur de la Gateway : health « waiting-on-user », récent. Évaluation par un modèle : indice, pas preuve. */
export function observerHint(row, now) {
    const od = obj(row.observerDigest);
    if (!od || od.health !== "waiting-on-user")
        return false;
    const at = n(od.updatedAt, 0);
    return at > 0 && now - at < HINT_MAX_AGE_MS;
}
/**
 * Heuristique de texte : le dernier message de l'agent finit par « ? » (en ignorant ponctuation de fin,
 * emoji, guillemets et Markdown), est récent, et aucune interaction n'a suivi. Faux positifs probables.
 */
export function questionHint(row, now) {
    const m = obj(row.lastAssistantMessage);
    const text = s(m?.text);
    if (!m || !text)
        return false;
    const at = n(m.timestamp, 0);
    if (!at || now - at > HINT_MAX_AGE_MS)
        return false;
    const after = n(row.lastInteractionAt, 0);
    if (after > at + 1000)
        return false;
    const tail = text.replace(/[\s*_`)\]"'»”.!…\p{Extended_Pictographic}\uFE0F\u200D]+$/gu, "");
    return tail.endsWith("?") || tail.endsWith("？");
}
/**
 * Registre des notifications. Une attente (épisode) = une session qui passe de « rien à répondre » à
 * « au moins une demande » ; elle se termine quand la dernière demande est résolue. Une seule notification
 * par épisode, même si d'autres demandes arrivent avant la réponse.
 */
export class NotifyLedger {
    active = new Set();
    primed = false;
    /**
     * Compare l'état courant aux épisodes connus.
     * - start : épisodes nouveaux à notifier ;
     * - end : épisodes terminés (fermer la notification) ;
     * Au premier appel (`prime`), les attentes déjà présentes sont enregistrées sans notifier : recharger la page
     * ne renvoie pas d'anciennes notifications.
     */
    diff(current) {
        const start = [];
        const end = [];
        for (const k of this.active)
            if (!current.has(k))
                end.push(k);
        for (const k of end)
            this.active.delete(k);
        for (const [k, ep] of current) {
            if (this.active.has(k))
                continue;
            this.active.add(k);
            if (this.primed)
                start.push(ep);
        }
        this.primed = true;
        return { start, end };
    }
    has(sessionKey) { return this.active.has(sessionKey); }
}
