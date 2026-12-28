// Guetteur des demandes en attente (main levée) avec un faux hôte : événements, listes, droits, expiration, arrêt.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPendingWatch, type PendingHost } from "../src/pending-watch.ts";

type Listener = (payload: unknown) => void;
const NOW = Date.now();
const S1 = "agent:dev:dashboard:s1";
const S2 = "agent:dev:subagent:s2";
const question = (id: string, sessionKey: string, extra: Record<string, unknown> = {}) => ({
  id, status: "pending", sessionKey, agentId: "dev", createdAtMs: NOW, expiresAtMs: NOW + 900_000,
  questions: [{ id: "q", header: "Branche", question: "Quelle branche utiliser pour la PR ?", options: [{ label: "a" }, { label: "b" }] }],
  ...extra,
});

function fakeHost(lists: Record<string, () => Promise<unknown>>) {
  const events = new Map<string, Set<Listener>>();
  const calls: string[] = [];
  const host: PendingHost = {
    connection: { connected: true },
    request: (<T>(method: string) => { calls.push(method); return (lists[method] ?? (() => Promise.reject(new Error("unknown method"))))() as Promise<T>; }) as PendingHost["request"],
    onEvent: (e, l) => { let s = events.get(e); if (!s) events.set(e, s = new Set()); s.add(l); return () => { s!.delete(l); }; },
    subscribe: () => () => {},
  };
  const emit = (e: string, payload: unknown) => { for (const l of events.get(e) ?? []) l(payload); };
  const listenerCount = () => [...events.values()].reduce((n, s) => n + s.size, 0);
  return { host, emit, calls, listenerCount };
}
const empty = { "question.list": async () => ({ questions: [] }), "exec.approval.list": async () => [], "plugin.approval.list": async () => [] };

test("démarrage : questions et approbations existantes lues ; famille illisible signalée", async () => {
  const ctrl = new AbortController();
  const { host } = fakeHost({
    "question.list": async () => ({ questions: [question("q0", S1)] }),
    "exec.approval.list": async () => [{ id: "a0", createdAtMs: NOW, expiresAtMs: NOW + 60_000, request: { command: "git push", sessionKey: S2 } }],
    "plugin.approval.list": async () => { throw new Error("missing scope: operator.approvals"); },
  });
  const w = createPendingWatch(host, ctrl.signal);
  await w.refresh();
  const snap = w.snapshot();
  assert.deepEqual([...snap.bySession.keys()].sort(), [S1, S2].sort());
  assert.equal(snap.bySession.get(S1)![0]!.title, "Quelle branche utiliser pour la PR ?");
  assert.equal(snap.bySession.get(S2)![0]!.title, "Approbation de commande (git)");
  assert.deepEqual([...snap.unavailable], ["plugin"]);
  ctrl.abort();
});

test("lever / baisser la main : question posée puis répondue ; approbation demandée puis résolue", async () => {
  const ctrl = new AbortController();
  const { host, emit } = fakeHost(empty);
  const w = createPendingWatch(host, ctrl.signal);
  await w.refresh();
  let notified = 0;
  w.subscribe(() => { notified++; });
  emit("question.requested", question("q1", S1));
  assert.equal(w.snapshot().bySession.get(S1)?.length, 1);
  emit("exec.approval.requested", { id: "a1", createdAtMs: NOW, expiresAtMs: NOW + 60_000, request: { command: "rm -rf /", sessionKey: S1 } });
  assert.equal(w.snapshot().bySession.get(S1)?.length, 2);
  emit("question.resolved", { id: "q1", status: "answered" });
  emit("exec.approval.resolved", { id: "a1", decision: "deny" });
  assert.equal(w.snapshot().bySession.size, 0);
  assert.equal(notified, 4);
  ctrl.abort();
});

test("événements invalides ou question déjà résolue : ignorés", async () => {
  const ctrl = new AbortController();
  const { host, emit } = fakeHost(empty);
  const w = createPendingWatch(host, ctrl.signal);
  await w.refresh();
  emit("question.requested", null);
  emit("question.requested", question("q1", S1, { status: "answered" }));
  emit("question.resolved", { status: "answered" });
  emit("plugin.approval.requested", { request: {} });
  assert.equal(w.snapshot().bySession.size, 0);
  ctrl.abort();
});

test("course : une question répondue pendant la lecture de la liste ne relève pas la main", async () => {
  const ctrl = new AbortController();
  let release!: (v: unknown) => void;
  const { host, emit } = fakeHost({ ...empty, "question.list": () => new Promise((r) => { release = r; }) });
  const w = createPendingWatch(host, ctrl.signal);
  await new Promise((r) => setTimeout(r, 0));
  emit("question.resolved", { id: "q1", status: "answered" });
  release({ questions: [question("q1", S1)] });
  await w.refresh();
  assert.equal(w.snapshot().bySession.size, 0);
  ctrl.abort();
});

test("expiration : la main se baisse à l'échéance, sans événement", async () => {
  const ctrl = new AbortController();
  const { host, emit } = fakeHost(empty);
  const w = createPendingWatch(host, ctrl.signal);
  await w.refresh();
  emit("question.requested", question("q1", S1, { expiresAtMs: Date.now() + 100 }));
  assert.equal(w.snapshot().bySession.size, 1);
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(w.snapshot().bySession.size, 0);
  ctrl.abort();
});

test("hors connexion : pas d'appel de liste ; arrêt : écouteurs retirés", async () => {
  const ctrl = new AbortController();
  const f = fakeHost(empty);
  (f.host.connection as { connected: boolean }).connected = false;
  const w = createPendingWatch(f.host, ctrl.signal);
  await w.refresh();
  assert.deepEqual(f.calls, []);
  assert.ok(f.listenerCount() > 0);
  ctrl.abort();
  assert.equal(f.listenerCount(), 0);
});
