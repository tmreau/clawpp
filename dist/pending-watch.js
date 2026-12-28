// Demandes en attente de réponse de l'utilisateur, côté navigateur : questions ask_user et approbations
// exec / plugin. Monté avec la page : sert uniquement à faire « lever la main » aux agents concernés.
//
// Lu avec les droits de l'opérateur connecté (`operator.questions` pour les questions, `operator.approvals` pour les
// approbations), en lecture seule : clawpp ne répond, n'approuve et ne résout jamais rien. Sans ces droits, la famille
// concernée est signalée indisponible et rien n'est inventé.
import { parseApproval, parseQuestion, PendingStore } from "./user-wait.js";
const LIST_REFRESH_MS = 30_000;
const APPROVALS = {
    exec: { requested: "exec.approval.requested", resolved: "exec.approval.resolved", list: "exec.approval.list" },
    plugin: { requested: "plugin.approval.requested", resolved: "plugin.approval.resolved", list: "plugin.approval.list" },
};
const idOf = (payload) => {
    const id = payload?.id;
    return typeof id === "string" && id.trim() ? id.trim() : null;
};
export function createPendingWatch(host, signal) {
    const store = new PendingStore();
    const listeners = new Set();
    let pruneTimer = null;
    let snap = { bySession: new Map(), unavailable: new Set() };
    function changed() {
        store.prune(Date.now());
        if (pruneTimer)
            clearTimeout(pruneTimer);
        const next = store.nextExpiry();
        // Échéance : la main se baisse d'elle-même quand la question ou l'approbation expire.
        if (Number.isFinite(next))
            pruneTimer = setTimeout(changed, Math.max(500, Math.min(next - Date.now() + 50, 2 ** 31 - 1)));
        snap = { bySession: store.bySession(), unavailable: new Set(store.unavailable) };
        for (const l of listeners) {
            try {
                l();
            }
            catch { /* écouteur fautif */ }
        }
    }
    const offs = [];
    offs.push(host.onEvent("question.requested", (payload) => {
        const p = parseQuestion(payload, Date.now());
        if (p) {
            store.add(p);
            changed();
        }
    }));
    offs.push(host.onEvent("question.resolved", (payload) => {
        const id = idOf(payload);
        if (id) {
            store.remove(id);
            changed();
        }
    }));
    for (const kind of ["exec", "plugin"]) {
        offs.push(host.onEvent(APPROVALS[kind].requested, (payload) => {
            const p = parseApproval(payload, kind, Date.now());
            if (p) {
                store.add(p);
                changed();
            }
        }));
        offs.push(host.onEvent(APPROVALS[kind].resolved, (payload) => {
            const id = idOf(payload);
            if (id) {
                store.remove(id);
                changed();
            }
        }));
    }
    async function refreshKind(kind, method, parse, pick) {
        store.beginRefresh(kind);
        try {
            const res = await host.request(method, {});
            const now = Date.now();
            store.endRefresh(kind, pick(res).map((r) => parse(r, now)).filter((p) => !!p));
        }
        catch {
            store.failRefresh(kind);
        }
    }
    let inflight = null;
    function refresh() {
        if (inflight)
            return inflight;
        inflight = (async () => {
            if (!host.connection.connected || signal.aborted)
                return;
            await Promise.allSettled([
                refreshKind("question", "question.list", parseQuestion, (r) => {
                    const q = r?.questions;
                    return Array.isArray(q) ? q : [];
                }),
                refreshKind("exec", APPROVALS.exec.list, (r, now) => parseApproval(r, "exec", now), (r) => (Array.isArray(r) ? r : [])),
                refreshKind("plugin", APPROVALS.plugin.list, (r, now) => parseApproval(r, "plugin", now), (r) => (Array.isArray(r) ? r : [])),
            ]);
            if (!signal.aborted)
                changed();
        })().finally(() => { inflight = null; });
        return inflight;
    }
    void refresh();
    // Filet de sécurité : relecture périodique et à la reconnexion (événements manqués pendant une coupure).
    const timer = setInterval(() => { void refresh(); }, LIST_REFRESH_MS);
    let wasConnected = host.connection.connected;
    offs.push(host.subscribe(() => {
        const c = host.connection.connected;
        if (c && !wasConnected)
            void refresh();
        wasConnected = c;
    }));
    signal.addEventListener("abort", () => {
        clearInterval(timer);
        if (pruneTimer)
            clearTimeout(pruneTimer);
        for (const off of offs)
            off();
        listeners.clear();
    }, { once: true });
    return {
        snapshot: () => snap,
        subscribe(l) { listeners.add(l); return () => listeners.delete(l); },
        refresh,
    };
}
