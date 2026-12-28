// Test d'intégration du guetteur navigateur avec un faux hôte Control UI et de faux document / Notification.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

// ---------- Faux environnement navigateur ----------
type Listener = (payload: unknown) => void;
class FakeNotification {
  static permission: NotificationPermission = "granted";
  static created: FakeNotification[] = [];
  static async requestPermission() { FakeNotification.permission = "granted"; return "granted" as const; }
  closed = false;
  onclick: (() => void) | null = null;
  title: string;
  options: { body?: string; tag?: string };
  constructor(title: string, options: { body?: string; tag?: string }) { this.title = title; this.options = options; FakeNotification.created.push(this); }
  close() { this.closed = true; }
}
const store = new Map<string, string>();
const g = globalThis as Record<string, unknown>;
g.Notification = FakeNotification;
g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
g.document = { hidden: true, addEventListener() {}, removeEventListener() {} };
const assigned: string[] = [];
g.window = { focus() {}, location: { assign: (u: string) => void assigned.push(u) } };

const { createUserWatch } = await import("../src/user-watch.ts");
const { DEFAULT_ATTENTION } = await import("../src/config-schema.ts");

const NOW = Date.now();
const S1 = "agent:dev:dashboard:s1";
const S2 = "agent:whisky:dashboard:s2";
const question = (id: string, sessionKey: string, agentId = "dev") => ({
  id, status: "pending", sessionKey, agentId, createdAtMs: NOW, expiresAtMs: NOW + 900_000,
  questions: [{ id: "q", header: `Q ${id}`, question: "Laquelle ?", options: [{ label: "a" }, { label: "b" }] }],
});

function fakeHost(lists: Record<string, () => Promise<unknown>>) {
  const ctrl = new AbortController();
  const events = new Map<string, Set<Listener>>();
  const opened: unknown[] = [];
  const toasts: unknown[] = [];
  const host = {
    signal: ctrl.signal,
    basePath: "/ui",
    connection: { connected: true },
    request: (method: string) => (lists[method] ?? (() => Promise.reject(new Error("unknown method"))))(),
    onEvent: (e: string, l: Listener) => { let s = events.get(e); if (!s) events.set(e, s = new Set()); s.add(l); return () => s!.delete(l); },
    subscribe: () => () => {},
    sessions: { selectedKey: "agent:main:main", normalizeKey: (k: string) => k, open: (p: unknown) => void opened.push(p) },
    dock: { openSessionKey: null as string | null },
    ui: { showToast: (t: unknown) => void toasts.push(t) },
  };
  const emit = (e: string, payload: unknown) => { for (const l of events.get(e) ?? []) l(payload); };
  return { host, emit, opened, toasts, stop: () => ctrl.abort() };
}

const names: Record<string, string> = { dev: "Dev", whisky: "Whisky" };
const make = (lists: Record<string, () => Promise<unknown>>) => {
  const f = fakeHost(lists);
  const w = createUserWatch(f.host as any, (id) => (id ? names[id] ?? id : "Un agent"));
  return { ...f, w };
};
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  FakeNotification.created = [];
  FakeNotification.permission = "granted";
  (g.document as { hidden: boolean }).hidden = true;
  store.clear();
  assigned.length = 0;
});

test("démarrage : attentes existantes visibles sans notification, famille illisible signalée", async () => {
  const { w, stop } = make({
    "question.list": async () => ({ questions: [question("q0", S1)] }),
    "exec.approval.list": async () => [],
    "plugin.approval.list": async () => { throw new Error("missing scope: operator.approvals"); },
  });
  await w.refresh();
  const snap = w.snapshot();
  assert.deepEqual([...snap.bySession.keys()], [S1]);
  assert.deepEqual(snap.episodes.map((e) => e.sessionKey), [S1]);
  assert.deepEqual([...snap.unavailable], ["plugin"]);
  assert.equal(FakeNotification.created.length, 0);
  stop();
});

test("nouvelle question : une notification, pas de doublon, fermée quand tout est répondu ; clic → session", async () => {
  const { w, emit, opened, stop } = make({ "question.list": async () => ({ questions: [] }), "exec.approval.list": async () => [], "plugin.approval.list": async () => [] });
  await w.refresh();
  emit("question.requested", question("q1", S2, "whisky"));
  assert.equal(FakeNotification.created.length, 1);
  const n = FakeNotification.created[0]!;
  assert.equal(n.title, "Whisky a une question");
  assert.equal(n.options.body, "Q q1");
  assert.equal(n.options.tag, `clawpp:${S2}`);
  emit("question.requested", question("q2", S2, "whisky"));
  assert.equal(FakeNotification.created.length, 1, "une seule notification par attente");
  emit("question.resolved", { id: "q1", status: "answered" });
  assert.equal(n.closed, false, "encore une question en attente");
  emit("question.resolved", { id: "q2", status: "cancelled" });
  assert.equal(n.closed, true, "effacée quand l'utilisateur a répondu");
  assert.equal(w.snapshot().episodes.length, 0);
  n.onclick?.();
  assert.deepEqual(opened, [{ sessionKey: S2, agentId: "whisky" }]);
  stop();
});

test("approbation exec en attente : notification, résolution → effacée", async () => {
  const { w, emit, stop } = make({ "question.list": async () => ({ questions: [] }), "exec.approval.list": async () => [], "plugin.approval.list": async () => [] });
  await w.refresh();
  emit("exec.approval.requested", { id: "ap1", createdAtMs: NOW, expiresAtMs: NOW + 60_000, request: { command: "git push", sessionKey: S1, agentId: "dev" } });
  assert.equal(FakeNotification.created[0]?.title, "Dev demande une approbation");
  emit("exec.approval.resolved", { id: "ap1", decision: "allow-once" });
  assert.equal(FakeNotification.created[0]?.closed, true);
  stop();
});

test("approbation sans session : le clic ouvre la page d'approbation", async () => {
  const { w, emit, opened, stop } = make({ "question.list": async () => ({ questions: [] }), "exec.approval.list": async () => [], "plugin.approval.list": async () => [] });
  await w.refresh();
  emit("plugin.approval.requested", { id: "pa 1", request: { title: "Publier", agentId: "dev" } });
  FakeNotification.created[0]!.onclick?.();
  assert.deepEqual(assigned, ["/ui/approve/pa%201"]);
  assert.equal(opened.length, 0);
  stop();
});

test("notifications refusées : repli bandeau dans l'UI (et compteur), pas de notification système", async () => {
  FakeNotification.permission = "denied";
  const { w, emit, toasts, stop } = make({ "question.list": async () => ({ questions: [] }), "exec.approval.list": async () => [], "plugin.approval.list": async () => [] });
  await w.refresh();
  emit("question.requested", question("q1", S1));
  assert.equal(FakeNotification.created.length, 0);
  assert.equal(toasts.length, 1);
  assert.match((toasts[0] as { message: string }).message, /Dev a une question/);
  assert.equal(w.snapshot().episodes.length, 1);
  stop();
});

test("pas de notification : sourdine locale, config notify=false, ou session déjà affichée", async () => {
  const { w, emit, host, toasts, stop } = make({ "question.list": async () => ({ questions: [] }), "exec.approval.list": async () => [], "plugin.approval.list": async () => [] });
  await w.refresh();
  w.setPrefs({ muted: true });
  emit("question.requested", question("q1", S1));
  w.setPrefs({ muted: false });
  w.setConfig({ ...DEFAULT_ATTENTION, notify: false });
  emit("question.requested", question("q2", S2));
  w.setConfig(DEFAULT_ATTENTION);
  (g.document as { hidden: boolean }).hidden = false;
  host.sessions.selectedKey = "agent:dev:dashboard:s3";
  emit("question.requested", question("q3", "agent:dev:dashboard:s3"));
  assert.equal(FakeNotification.created.length, 0);
  assert.equal(toasts.length, 0);
  assert.equal(w.snapshot().episodes.length, 3, "les attentes restent visibles dans la page");
  stop();
});

test("indices de la page : notifiés une fois, retirés quand l'indice disparaît", async () => {
  const { w, stop } = make({ "question.list": async () => ({ questions: [] }), "exec.approval.list": async () => [], "plugin.approval.list": async () => [] });
  await w.refresh();
  w.setHints(new Map([[S1, "dev"]]));
  assert.equal(FakeNotification.created.length, 1);
  assert.match(FakeNotification.created[0]!.title, /attend peut-être/);
  w.setHints(new Map([[S1, "dev"]]));
  assert.equal(FakeNotification.created.length, 1);
  w.setHints(new Map());
  assert.equal(FakeNotification.created[0]!.closed, true);
  stop();
});

test("course liste / événement : une question résolue pendant l'appel de liste n'est pas ressuscitée", async () => {
  let release!: (v: unknown) => void;
  const { w, emit, stop } = make({
    "question.list": () => new Promise((r) => { release = r; }),
    "exec.approval.list": async () => [],
    "plugin.approval.list": async () => [],
  });
  await tick();
  emit("question.resolved", { id: "q1", status: "answered" });
  release({ questions: [question("q1", S1)] });
  await w.refresh();
  assert.equal(w.snapshot().episodes.length, 0);
  stop();
});

test("arrêt du plugin : notifications affichées fermées", async () => {
  const { w, emit, stop } = make({ "question.list": async () => ({ questions: [] }), "exec.approval.list": async () => [], "plugin.approval.list": async () => [] });
  await w.refresh();
  emit("question.requested", question("q1", S1));
  stop();
  assert.equal(FakeNotification.created[0]!.closed, true);
});
