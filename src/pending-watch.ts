// Demandes en attente de réponse de l'utilisateur, côté navigateur : questions ask_user et approbations
// exec / plugin. Monté avec la page : sert uniquement à faire « lever la main » aux agents concernés.
//
// Lu avec les droits de l'opérateur connecté (`operator.questions` pour les questions, `operator.approvals` pour les
// approbations), en lecture seule : clawpp ne répond, n'approuve et ne résout jamais rien. Sans ces droits, la famille
// concernée est signalée indisponible et rien n'est inventé.

import type { ControlUiHost } from "openclaw/plugin-sdk/control-ui";
import { parseApproval, parseQuestion, PendingStore, type Pending, type PendingKind } from "./user-wait.js";

const LIST_REFRESH_MS = 30_000;

/** Sous-ensemble de l'hôte utilisé (facilite les tests). */
export type PendingHost = Pick<ControlUiHost, "request" | "onEvent" | "subscribe"> & { readonly connection: { readonly connected: boolean } };

export type PendingSnapshot = {
  /** Demandes en attente par session ("" : demandes sans session). */
  bySession: ReadonlyMap<string, readonly Pending[]>;
  /** Familles de demandes illisibles avec les droits actuels. */
  unavailable: ReadonlySet<PendingKind>;
};

export type PendingWatch = {
  snapshot(): PendingSnapshot;
  subscribe(listener: () => void): () => void;
  refresh(): Promise<void>;
};

const APPROVALS = {
  exec: { requested: "exec.approval.requested", resolved: "exec.approval.resolved", list: "exec.approval.list" },
  plugin: { requested: "plugin.approval.requested", resolved: "plugin.approval.resolved", list: "plugin.approval.list" },
} as const;

const idOf = (payload: unknown): string | null => {
  const id = (payload as { id?: unknown } | null)?.id;
  return typeof id === "string" && id.trim() ? id.trim() : null;
};

export function createPendingWatch(host: PendingHost, signal: AbortSignal): PendingWatch {
  const store = new PendingStore();
  const listeners = new Set<() => void>();
  let pruneTimer: ReturnType<typeof setTimeout> | null = null;
  let snap: PendingSnapshot = { bySession: new Map(), unavailable: new Set() };

  function changed(): void {
    store.prune(Date.now());
    if (pruneTimer) clearTimeout(pruneTimer);
    const next = store.nextExpiry();
    // Échéance : la main se baisse d'elle-même quand la question ou l'approbation expire.
    if (Number.isFinite(next)) pruneTimer = setTimeout(changed, Math.max(500, Math.min(next - Date.now() + 50, 2 ** 31 - 1)));
    snap = { bySession: store.bySession(), unavailable: new Set(store.unavailable) };
    for (const l of listeners) { try { l(); } catch { /* écouteur fautif */ } }
  }

  const offs: (() => void)[] = [];
  offs.push(host.onEvent("question.requested", (payload) => {
    const p = parseQuestion(payload, Date.now());
    if (p) { store.add(p); changed(); }
  }));
  offs.push(host.onEvent("question.resolved", (payload) => {
    const id = idOf(payload);
    if (id) { store.remove(id); changed(); }
  }));
  for (const kind of ["exec", "plugin"] as const) {
    offs.push(host.onEvent(APPROVALS[kind].requested, (payload) => {
      const p = parseApproval(payload, kind, Date.now());
      if (p) { store.add(p); changed(); }
    }));
    offs.push(host.onEvent(APPROVALS[kind].resolved, (payload) => {
      const id = idOf(payload);
      if (id) { store.remove(id); changed(); }
    }));
  }

  async function refreshKind(kind: PendingKind, method: string, parse: (raw: unknown, now: number) => Pending | null, pick: (res: unknown) => unknown[]) {
    store.beginRefresh(kind);
    try {
      const res = await host.request(method, {});
      const now = Date.now();
      store.endRefresh(kind, pick(res).map((r) => parse(r, now)).filter((p): p is Pending => !!p));
    } catch {
      store.failRefresh(kind);
    }
  }

  let inflight: Promise<void> | null = null;
  function refresh(): Promise<void> {
    if (inflight) return inflight;
    inflight = (async () => {
      if (!host.connection.connected || signal.aborted) return;
      await Promise.allSettled([
        refreshKind("question", "question.list", parseQuestion, (r) => {
          const q = (r as { questions?: unknown } | null)?.questions;
          return Array.isArray(q) ? q : [];
        }),
        refreshKind("exec", APPROVALS.exec.list, (r, now) => parseApproval(r, "exec", now), (r) => (Array.isArray(r) ? r : [])),
        refreshKind("plugin", APPROVALS.plugin.list, (r, now) => parseApproval(r, "plugin", now), (r) => (Array.isArray(r) ? r : [])),
      ]);
      if (!signal.aborted) changed();
    })().finally(() => { inflight = null; });
    return inflight;
  }

  void refresh();
  // Filet de sécurité : relecture périodique et à la reconnexion (événements manqués pendant une coupure).
  const timer = setInterval(() => { void refresh(); }, LIST_REFRESH_MS);
  let wasConnected = host.connection.connected;
  offs.push(host.subscribe(() => {
    const c = host.connection.connected;
    if (c && !wasConnected) void refresh();
    wasConnected = c;
  }));
  signal.addEventListener("abort", () => {
    clearInterval(timer);
    if (pruneTimer) clearTimeout(pruneTimer);
    for (const off of offs) off();
    listeners.clear();
  }, { once: true });

  return {
    snapshot: () => snap,
    subscribe(l) { listeners.add(l); return () => listeners.delete(l); },
    refresh,
  };
}
