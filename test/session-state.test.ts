import { test } from "node:test";
import assert from "node:assert/strict";
import { applyWaiting, AWAIT_STALE_MS, baseState, isLiveRun, waitSignals, withUserWait, type RunRow, type WaitNode } from "../src/session-state.ts";

const NOW = 1_800_000_000_000;

type Row = RunRow & { key: string; spawnedBy?: string };

/** Reproduit l'ingestion de la page : état de base, attente de l'utilisateur, puis attente des sous-agents. */
function resolve(rows: Row[], now = NOW, asking: ReadonlySet<string> = new Set()): Map<string, WaitNode> {
  const nodes: WaitNode[] = rows.map((r) => ({
    key: r.key,
    s: withUserWait(baseState(r), asking.has(r.key)),
    by: r.spawnedBy ?? null,
    upd: typeof r.updatedAt === "number" ? r.updatedAt : now,
    sig: waitSignals(r),
    waitingOn: [],
  }));
  applyWaiting(nodes, now);
  return new Map(nodes.map((n) => [n.key, n]));
}
const st = (m: Map<string, WaitNode>, k: string) => m.get(k)!.s;

const P = "agent:whisky:dashboard:p";
const C1 = "agent:dev:subagent:c1";
const C2 = "agent:dev:subagent:c2";
const G = "agent:dev:subagent:g";

test("état de base inchangé (travail, file, bloquée, pause)", () => {
  assert.equal(baseState({ hasActiveRun: true }), "work");
  assert.equal(baseState({ status: "running" }), "work");
  assert.equal(baseState({ status: "queued" }), "wait");
  for (const s of ["failed", "killed", "timeout", "interrupted"]) assert.equal(baseState({ status: s }), "block");
  assert.equal(baseState({ status: "done", abortedLastRun: true }), "block");
  assert.equal(baseState({ status: "done" }), "idle");
  assert.equal(baseState({}), "idle");
});

test("isLiveRun : un statut terminal ou hasActiveRun=false l'emporte sur un « running » collé", () => {
  assert.equal(isLiveRun({ status: "running", hasActiveRun: false }), false);
  assert.equal(isLiveRun({ status: "done", hasActiveRun: true }), false);
  assert.equal(isLiveRun({ status: "running" }), true);
  assert.equal(isLiveRun({ hasActiveRun: true }), true);
  assert.equal(isLiveRun({ status: "queued" }), true);
});

test("parent qui a yield pendant qu'un enfant tourne : délégué, pas en détente", () => {
  const m = resolve([
    { key: P, status: "done", hasActiveRun: false, hasActiveSubagentRun: true, yieldWaitReasons: ["children"], childSessions: [C1] },
    { key: C1, spawnedBy: P, status: "running", hasActiveRun: true, subagentRunState: "active" },
  ]);
  assert.equal(st(m, P), "await");
  assert.deepEqual(m.get(P)!.waitingOn, [C1]);
  assert.equal(st(m, C1), "work");
});

test("détection locale sans champ Gateway (ancienne Gateway) : enfant visible qui tourne", () => {
  const m = resolve([
    { key: P, status: "done" },
    { key: C1, spawnedBy: P, status: "running" },
  ]);
  assert.equal(st(m, P), "await");
  assert.deepEqual(m.get(P)!.waitingOn, [C1]);
});

test("lien parent → enfant par childSessions seul (sans spawnedBy sur l'enfant)", () => {
  const m = resolve([
    { key: P, status: "done", childSessions: [C1] },
    { key: C1, status: "queued" },
  ]);
  assert.equal(st(m, P), "await");
});

test("hasActiveSubagentRun=true suffit même si l'enfant est hors de la liste affichée", () => {
  const m = resolve([{ key: P, status: "done", hasActiveSubagentRun: true }]);
  assert.equal(st(m, P), "await");
  assert.deepEqual(m.get(P)!.waitingOn, []);
});

test("plusieurs enfants : attend tant qu'au moins un tourne", () => {
  const rows = (c2: Row): Row[] => [
    { key: P, status: "done", childSessions: [C1, C2] },
    { key: C1, spawnedBy: P, status: "done", hasActiveRun: false },
    c2,
  ];
  let m = resolve(rows({ key: C2, spawnedBy: P, status: "running", hasActiveRun: true }));
  assert.equal(st(m, P), "await");
  assert.deepEqual(m.get(P)!.waitingOn, [C2]);
  m = resolve(rows({ key: C2, spawnedBy: P, status: "done", hasActiveRun: false }));
  assert.equal(st(m, P), "idle");
});

test("enfants imbriqués : l'enfant qui attend son propre enfant reste aussi à son pôle", () => {
  const m = resolve([
    { key: P, status: "done", yieldWaitReasons: ["children"] },
    { key: C1, spawnedBy: P, status: "done", subagentRunState: "paused", yieldWaitReasons: ["children"] },
    { key: G, spawnedBy: C1, status: "running", hasActiveRun: true },
  ]);
  assert.equal(st(m, G), "work");
  assert.equal(st(m, C1), "await");
  assert.equal(st(m, P), "await");
  assert.deepEqual(m.get(P)!.waitingOn, [C1]);
  assert.deepEqual(m.get(C1)!.waitingOn, [G]);
});

test("cascade sans aucun champ Gateway : petit-enfant actif → enfant et parent délégués", () => {
  const m = resolve([
    { key: G, spawnedBy: C1, status: "running" },
    { key: C1, spawnedBy: P, status: "done" },
    { key: P, status: "done" },
  ]);
  assert.equal(st(m, C1), "await");
  assert.equal(st(m, P), "await");
});

for (const end of ["done", "failed", "killed", "timeout", "interrupted"]) {
  test(`fin d'enfant (${end}) : le parent quitte l'attente`, () => {
    const m = resolve([
      { key: P, status: "done", hasActiveSubagentRun: false, yieldWaitReasons: ["children"] },
      { key: C1, spawnedBy: P, status: end, hasActiveRun: false, subagentRunState: "historical" },
    ]);
    assert.equal(st(m, P), "idle");
    assert.notEqual(st(m, C1), "await");
  });
}

test("statut « running » resté collé sur l'enfant (hasActiveRun=false) : ne retient pas le parent", () => {
  const m = resolve([
    { key: P, status: "done", hasActiveSubagentRun: false },
    { key: C1, spawnedBy: P, status: "running", hasActiveRun: false },
  ]);
  assert.equal(st(m, P), "idle");
});

test("yieldWaitReasons=children contredit par hasActiveSubagentRun=false : pas d'attente", () => {
  const m = resolve([{ key: P, status: "done", hasActiveSubagentRun: false, yieldWaitReasons: ["children"] }]);
  assert.equal(st(m, P), "idle");
});

test("indice faible (yieldWaitReasons) sans confirmation : expire après AWAIT_STALE_MS", () => {
  const recent = resolve([{ key: P, status: "done", yieldWaitReasons: ["children"], updatedAt: NOW - 60_000 }]);
  assert.equal(st(recent, P), "await");
  const stale = resolve([{ key: P, status: "done", yieldWaitReasons: ["children"], updatedAt: NOW - AWAIT_STALE_MS - 1 }]);
  assert.equal(st(stale, P), "idle");
  const pausedStale = resolve([{ key: C1, status: "done", subagentRunState: "paused", updatedAt: NOW - AWAIT_STALE_MS - 1 }]);
  assert.equal(st(pausedStale, C1), "idle");
});

test("indice fort (hasActiveSubagentRun) n'expire pas : la Gateway fait foi", () => {
  const m = resolve([{ key: P, status: "done", hasActiveSubagentRun: true, updatedAt: NOW - 2 * AWAIT_STALE_MS }]);
  assert.equal(st(m, P), "await");
});

test("le parent qui redémarre un tour repasse au travail, même si un enfant tourne encore", () => {
  const m = resolve([
    { key: P, status: "running", hasActiveRun: true, hasActiveSubagentRun: true },
    { key: C1, spawnedBy: P, status: "running" },
  ]);
  assert.equal(st(m, P), "work");
  assert.deepEqual(m.get(P)!.waitingOn, []);
});

test("un parent en échec reste « bloquée » (l'attente ne masque pas une erreur)", () => {
  const m = resolve([
    { key: P, status: "failed", hasActiveSubagentRun: true },
    { key: C1, spawnedBy: P, status: "running" },
  ]);
  assert.equal(st(m, P), "block");
});

test("liens cycliques ou auto-référents : pas de boucle infinie ni d'attente fantôme", () => {
  const m = resolve([
    { key: P, status: "done", spawnedBy: C1, childSessions: [C1, P] },
    { key: C1, status: "done", spawnedBy: P, childSessions: [P] },
  ]);
  assert.equal(st(m, P), "idle");
  assert.equal(st(m, C1), "idle");
});

test("attente de l'utilisateur : prioritaire sur travail (ask_user bloque un tour actif), file, échec et pause", () => {
  for (const row of [{ status: "running", hasActiveRun: true }, { status: "queued" }, { status: "failed" }, { status: "done" }]) {
    const m = resolve([{ key: P, ...row }], NOW, new Set([P]));
    assert.equal(st(m, P), "user");
  }
  assert.equal(withUserWait("work", false), "work");
});

test("enfant qui attend l'utilisateur : le parent reste délégué (attend cet enfant)", () => {
  const m = resolve([
    { key: P, status: "done", hasActiveSubagentRun: false },
    { key: C1, spawnedBy: P, status: "done", hasActiveRun: false },
  ], NOW, new Set([C1]));
  assert.equal(st(m, C1), "user");
  assert.equal(st(m, P), "await");
  assert.deepEqual(m.get(P)!.waitingOn, [C1]);
});

test("réponse donnée : l'enfant et le parent quittent l'attente", () => {
  const m = resolve([
    { key: P, status: "done", hasActiveSubagentRun: false },
    { key: C1, spawnedBy: P, status: "done", hasActiveRun: false },
  ]);
  assert.equal(st(m, C1), "idle");
  assert.equal(st(m, P), "idle");
});

test("champs inattendus (types invalides) : ignorés sans planter", () => {
  const m = resolve([{ key: P, status: 42, hasActiveSubagentRun: "yes", yieldWaitReasons: "children", childSessions: [null, 3, ""] } as unknown as Row]);
  assert.equal(st(m, P), "idle");
});

test("libellé court de carte : « t'attend », « délégué · N », les autres inchangés", async () => {
  const { cardLabel } = await import("../src/session-state.ts");
  assert.equal(cardLabel("user", 0, "attend ta réponse"), "t'attend");
  assert.equal(cardLabel("await", 2, "délégué"), "délégué · 2");
  assert.equal(cardLabel("await", 12, "délégué"), "délégué · 12");
  assert.equal(cardLabel("await", 0, "délégué"), "délégué");
  for (const [st, full] of [["work", "au travail"], ["wait", "en attente"], ["block", "bloquée"], ["idle", "en pause"]] as const) {
    assert.equal(cardLabel(st, 3, full), full);
  }
});
