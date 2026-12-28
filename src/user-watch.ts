// Guetteur des sessions qui attendent l'utilisateur, côté navigateur. Démarré à l'activation du plugin :
// il tourne tant que le Control UI est ouvert, même si la page clawpp n'est pas affichée.
//
// Sources : demandes en attente de la Gateway (voir user-wait.ts), lues avec les droits de l'opérateur connecté
// (`operator.questions` pour les questions, `operator.approvals` pour les approbations). Sans ces droits, la famille
// concernée est signalée indisponible et rien n'est inventé.

import type { ControlUiHost } from "openclaw/plugin-sdk/control-ui";
import { DEFAULT_ATTENTION, type AttentionConfig } from "./config-schema.js";
import { NotifyLedger, parseApproval, parseQuestion, PendingStore, type Pending, type PendingKind, type WaitEpisode } from "./user-wait.js";

const LIST_REFRESH_MS = 30_000;
const PREFS_KEY = "clawpp:attention-prefs";

/** Préférences locales à ce navigateur (par-dessus la config du plugin). */
export type LocalPrefs = { muted: boolean; soundOff: boolean };

export type UserWatchSnapshot = {
  /** Demandes en attente par session ("" : demandes sans session). */
  bySession: ReadonlyMap<string, readonly Pending[]>;
  /** Sessions signalées par un indice optionnel (observateur, « ? »), fournies par la page. */
  hinted: ReadonlyMap<string, string | null>;
  /** Familles de demandes illisibles avec les droits actuels. */
  unavailable: ReadonlySet<PendingKind>;
  /** Attentes en cours (une par session), dans l'ordre d'arrivée. */
  episodes: readonly WaitEpisode[];
  permission: NotificationPermission | "unsupported";
  prefs: LocalPrefs;
  config: AttentionConfig;
};

export type UserWatch = {
  snapshot(): UserWatchSnapshot;
  subscribe(listener: () => void): () => void;
  /** Indices de la page : clé de session → agentId. */
  setHints(hints: ReadonlyMap<string, string | null>): void;
  setConfig(cfg: AttentionConfig): void;
  setPrefs(p: Partial<LocalPrefs>): void;
  /** À appeler depuis un clic (les navigateurs exigent un geste de l'utilisateur). */
  requestPermission(): Promise<void>;
  /** Ouvre la session (ou la page d'approbation) d'une attente. */
  open(ep: WaitEpisode): void;
  refresh(): Promise<void>;
};

const QUESTION_EVENTS = { requested: "question.requested", resolved: "question.resolved" } as const;
const APPROVAL_EVENTS = {
  exec: { requested: "exec.approval.requested", resolved: "exec.approval.resolved", list: "exec.approval.list" },
  plugin: { requested: "plugin.approval.requested", resolved: "plugin.approval.resolved", list: "plugin.approval.list" },
} as const;

function readPrefs(): LocalPrefs {
  try {
    const r = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") as Partial<LocalPrefs>;
    return { muted: r.muted === true, soundOff: r.soundOff === true };
  } catch { return { muted: false, soundOff: false }; }
}

const permissionNow = (): NotificationPermission | "unsupported" =>
  typeof Notification === "undefined" ? "unsupported" : Notification.permission;

/** Deux bips courts (WebAudio, sans fichier). Silencieux si le navigateur bloque l'audio sans geste préalable. */
function beep(): void {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    const t = ctx.currentTime;
    for (const [i, f] of [[0, 880], [1, 1175]] as const) {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.value = f; o.type = "sine";
      g.gain.setValueAtTime(0.0001, t + i * 0.18);
      g.gain.exponentialRampToValueAtTime(0.18, t + i * 0.18 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.18 + 0.16);
      o.connect(g).connect(ctx.destination);
      o.start(t + i * 0.18); o.stop(t + i * 0.18 + 0.17);
    }
    setTimeout(() => void ctx.close().catch(() => {}), 800);
  } catch { /* audio indisponible */ }
}

const KIND_LABEL: Record<PendingKind, string> = { question: "a une question", exec: "demande une approbation", plugin: "demande une approbation" };

export function createUserWatch(host: ControlUiHost, agentName: (id: string | null) => string): UserWatch {
  const store = new PendingStore();
  const ledger = new NotifyLedger();
  const listeners = new Set<() => void>();
  const shown = new Map<string, Notification>();
  let hinted: ReadonlyMap<string, string | null> = new Map();
  let config: AttentionConfig = DEFAULT_ATTENTION;
  let prefs = readPrefs();
  let ready = false;
  let pruneTimer: ReturnType<typeof setTimeout> | null = null;
  const signal = host.signal;

  const emit = () => { for (const l of listeners) { try { l(); } catch { /* écouteur fautif */ } } };

  /** Une attente par session ; les demandes sans session ont chacune la leur. */
  function episodes(): WaitEpisode[] {
    const out = new Map<string, WaitEpisode>();
    for (const [k, items] of store.bySession()) {
      if (k) out.set(k, { sessionKey: k, agentId: items[0]?.agentId ?? k.split(":")[1] ?? null, items, hint: false });
      else for (const p of items) out.set(`approval:${p.id}`, { sessionKey: `approval:${p.id}`, agentId: p.agentId, items: [p], hint: false });
    }
    for (const [k, agentId] of hinted) if (!out.has(k)) out.set(k, { sessionKey: k, agentId: agentId ?? k.split(":")[1] ?? null, items: [], hint: true });
    return [...out.values()];
  }

  const isViewing = (key: string) => {
    if (document.hidden) return false;
    try {
      const norm = (k: string) => host.sessions.normalizeKey(k);
      return norm(host.sessions.selectedKey) === norm(key) || (!!host.dock?.openSessionKey && norm(host.dock.openSessionKey) === norm(key));
    } catch { return false; }
  };

  function open(ep: WaitEpisode): void {
    try { window.focus(); } catch { /* ignoré */ }
    const first = ep.items[0];
    if (ep.sessionKey.startsWith("approval:") && first) {
      // Approbation sans session : page d'approbation authentifiée de la Gateway.
      window.location.assign(`${host.basePath.replace(/\/$/, "")}/approve/${encodeURIComponent(first.id)}`);
      return;
    }
    host.sessions.open({ sessionKey: ep.sessionKey, ...(ep.agentId ? { agentId: ep.agentId } : {}) } as Parameters<ControlUiHost["sessions"]["open"]>[0]);
  }

  function describe(ep: WaitEpisode): { title: string; body: string } {
    const who = agentName(ep.agentId);
    const p = ep.items[0];
    if (!p) return { title: `${who} attend peut-être ta réponse`, body: "Indice (non confirmé par la Gateway)" };
    const more = ep.items.length > 1 ? ` (+${ep.items.length - 1})` : "";
    return { title: `${who} ${KIND_LABEL[p.kind]}`, body: p.title + more };
  }

  function notify(ep: WaitEpisode): void {
    if (!config.notify || prefs.muted || isViewing(ep.sessionKey)) return;
    const { title, body } = describe(ep);
    if (permissionNow() === "granted") {
      try {
        const n = new Notification(title, { body, tag: `clawpp:${ep.sessionKey}`, icon: undefined });
        n.onclick = () => { n.close(); open(ep); };
        shown.set(ep.sessionKey, n);
        return;
      } catch { /* constructeur interdit (ex. Chrome Android) : repli dans la page */ }
    }
    // Repli : bandeau de l'hôte + son (le compteur de la page et de la barre latérale reste affiché).
    try { host.ui.showToast({ message: `✋ ${title} — ${body}`, severity: "info", placement: "background" }); } catch { /* hôte ancien */ }
    if (config.sound && !prefs.soundOff) beep();
  }

  function evaluate(): void {
    if (!ready) return;
    const cur = new Map(episodes().map((e) => [e.sessionKey, e]));
    const { start, end } = ledger.diff(cur);
    for (const k of end) { shown.get(k)?.close(); shown.delete(k); }
    for (const ep of start) notify(ep);
  }

  function schedulePrune(): void {
    if (pruneTimer) clearTimeout(pruneTimer);
    const next = store.nextExpiry();
    if (!Number.isFinite(next)) return;
    pruneTimer = setTimeout(() => { if (store.prune(Date.now())) changed(); else schedulePrune(); }, Math.max(500, Math.min(next - Date.now() + 50, 2 ** 31 - 1)));
  }

  function changed(): void {
    store.prune(Date.now());
    schedulePrune();
    evaluate();
    emit();
  }

  // Événements en direct.
  const offs: (() => void)[] = [];
  offs.push(host.onEvent(QUESTION_EVENTS.requested, (payload) => {
    const p = parseQuestion(payload, Date.now());
    if (p) { store.add(p); changed(); }
  }));
  offs.push(host.onEvent(QUESTION_EVENTS.resolved, (payload) => {
    const id = (payload as { id?: unknown } | null)?.id;
    if (typeof id === "string" && id.trim()) { store.remove(id.trim()); changed(); }
  }));
  for (const kind of ["exec", "plugin"] as const) {
    offs.push(host.onEvent(APPROVAL_EVENTS[kind].requested, (payload) => {
      const p = parseApproval(payload, kind, Date.now());
      if (p) { store.add(p); changed(); }
    }));
    offs.push(host.onEvent(APPROVAL_EVENTS[kind].resolved, (payload) => {
      const id = (payload as { id?: unknown } | null)?.id;
      if (typeof id === "string" && id.trim()) { store.remove(id.trim()); changed(); }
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

  let refreshing: Promise<void> | null = null;
  function refresh(): Promise<void> {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      if (!host.connection.connected) return;
      await Promise.allSettled([
        refreshKind("question", "question.list", parseQuestion, (r) => (Array.isArray((r as { questions?: unknown })?.questions) ? (r as { questions: unknown[] }).questions : [])),
        refreshKind("exec", APPROVAL_EVENTS.exec.list, (r, now) => parseApproval(r, "exec", now), (r) => (Array.isArray(r) ? r : [])),
        refreshKind("plugin", APPROVAL_EVENTS.plugin.list, (r, now) => parseApproval(r, "plugin", now), (r) => (Array.isArray(r) ? r : [])),
      ]);
      // Premier tour : les attentes déjà en cours sont enregistrées sans notifier (voir NotifyLedger).
      ready = true;
      changed();
    })().finally(() => { refreshing = null; });
    return refreshing;
  }

  void refresh();
  const timer = setInterval(() => { void refresh(); }, LIST_REFRESH_MS);
  const onVis = () => { if (!document.hidden) void refresh(); };
  document.addEventListener("visibilitychange", onVis);
  // Reconnexion : l'hôte publie un nouvel instantané ; on relit les listes quand la connexion revient.
  let wasConnected = host.connection.connected;
  offs.push(host.subscribe(() => {
    const c = host.connection.connected;
    if (c && !wasConnected) void refresh();
    wasConnected = c;
  }));
  signal.addEventListener("abort", () => {
    clearInterval(timer);
    if (pruneTimer) clearTimeout(pruneTimer);
    document.removeEventListener("visibilitychange", onVis);
    for (const off of offs) off();
    for (const n of shown.values()) n.close();
    shown.clear();
    listeners.clear();
  }, { once: true });

  return {
    snapshot: () => ({
      bySession: store.bySession(),
      hinted,
      unavailable: new Set(store.unavailable),
      episodes: episodes(),
      permission: permissionNow(),
      prefs: { ...prefs },
      config,
    }),
    subscribe(l) { listeners.add(l); return () => listeners.delete(l); },
    setHints(h) {
      const sig = (m: ReadonlyMap<string, string | null>) => [...m.keys()].sort().join("|");
      if (sig(h) === sig(hinted)) return;
      hinted = new Map(h);
      changed();
    },
    setConfig(cfg) {
      if (JSON.stringify(cfg) === JSON.stringify(config)) return;
      config = cfg;
      emit();
    },
    setPrefs(p) {
      prefs = { ...prefs, ...p };
      try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* stockage indisponible */ }
      if (prefs.muted) { for (const n of shown.values()) n.close(); shown.clear(); }
      emit();
    },
    async requestPermission() {
      if (typeof Notification === "undefined" || Notification.permission !== "default") return;
      try { await Notification.requestPermission(); } catch { /* refusé ou ancien navigateur */ }
      emit();
    },
    open,
    refresh,
  };
}
