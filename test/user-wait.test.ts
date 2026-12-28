import { test } from "node:test";
import assert from "node:assert/strict";
import { HINT_MAX_AGE_MS, observerHint, parseApproval, parseQuestion, PendingStore, questionHint } from "../src/user-wait.ts";

const NOW = 1_800_000_000_000;
const S1 = "agent:dev:dashboard:s1";
const S2 = "agent:whisky:dashboard:s2";

const question = (id: string, extra: Record<string, unknown> = {}) => ({
  id, status: "pending", sessionKey: S1, agentId: "dev", createdAtMs: NOW - 1000, expiresAtMs: NOW + 900_000,
  questions: [{ id: "q", header: "Branche", question: "Quelle branche utiliser ?", options: [{ label: "main" }, { label: "dev" }] }],
  ...extra,
});
const approval = (id: string, sessionKey: string | null = S2, extra: Record<string, unknown> = {}) => ({
  id, createdAtMs: NOW - 500, expiresAtMs: NOW + 1_800_000,
  request: { command: "rm -rf /tmp/x && echo SECRET_TOKEN=abc", commandPreview: "rm -rf /tmp/x", sessionKey, agentId: "whisky" },
  ...extra,
});
const q = (id: string, extra: Record<string, unknown> = {}) => parseQuestion(question(id, extra), NOW)!;
const a = (id: string, sk: string | null = S2) => parseApproval(approval(id, sk), "exec", NOW)!;

test("parseQuestion : question en attente → demande rattachée à sa session, début de la question", () => {
  const p = parseQuestion(question("q1"), NOW);
  assert.deepEqual(p, { id: "q1", kind: "question", sessionKey: S1, agentId: "dev", createdAtMs: NOW - 1000, expiresAtMs: NOW + 900_000, title: "Quelle branche utiliser ?" });
  const long = parseQuestion(question("q2", { questions: [{ id: "q", header: "H", question: "x".repeat(300), options: [] }] }), NOW)!;
  assert.equal(long.title.length, 90);
  assert.ok(long.title.endsWith("…"));
  assert.equal(parseQuestion(question("q3", { questions: [{ id: "q", header: "Branche", options: [] }] }), NOW)!.title, "Branche");
});

test("parseQuestion : statuts résolus ignorés, requesterSessionKey en secours, entrées invalides rejetées", () => {
  for (const status of ["answered", "cancelled", "expired"]) assert.equal(parseQuestion(question("q", { status }), NOW), null);
  assert.equal(parseQuestion(question("q", { sessionKey: undefined, requesterSessionKey: S2 }), NOW)!.sessionKey, S2);
  assert.equal(parseQuestion(null, NOW), null);
  assert.equal(parseQuestion({ status: "pending" }, NOW), null);
  assert.equal(parseQuestion({ id: "x", questions: "?" }, NOW)!.title, "Question");
});

test("parseApproval : type d'approbation seulement (programme, jamais la commande complète ni ses arguments)", () => {
  const p = parseApproval(approval("a1"), "exec", NOW)!;
  assert.equal(p.kind, "exec");
  assert.equal(p.sessionKey, S2);
  assert.equal(p.title, "Approbation de commande (rm)");
  assert.ok(!p.title.includes("SECRET") && !p.title.includes("/tmp"));
  const argv = parseApproval({ id: "a2", request: { command: "x", commandArgv: ["/usr/bin/git", "push", "--force"] } }, "exec", NOW)!;
  assert.equal(argv.title, "Approbation de commande (git)");
  const env = parseApproval({ id: "a3", request: { command: "TOKEN=abc npm publish" } }, "exec", NOW)!;
  assert.equal(env.title, "Approbation de commande", "affectation de variable en tête : pas de nom de programme");
  const pl = parseApproval({ id: "p1", request: { title: "Publier sur Slack", sessionKey: S1 } }, "plugin", NOW)!;
  assert.equal(pl.title, "Approbation : Publier sur Slack");
  assert.equal(pl.expiresAtMs, Infinity);
});

test("store : ajout et résolution par événements", () => {
  const st = new PendingStore();
  st.add(q("q1")); st.add(a("a1"));
  assert.deepEqual([...st.bySession().keys()].sort(), [S1, S2].sort());
  st.remove("q1");
  assert.deepEqual([...st.bySession().keys()], [S2]);
});

test("store : la liste remplace sa famille sans toucher aux autres", () => {
  const st = new PendingStore();
  st.add(q("old")); st.add(a("a1"));
  st.beginRefresh("question");
  st.endRefresh("question", [q("q2")]);
  assert.deepEqual(st.list().map((p) => p.id).sort(), ["a1", "q2"]);
});

test("store : une résolution qui croise l'appel de liste n'est pas ressuscitée", () => {
  const st = new PendingStore();
  st.beginRefresh("question");
  st.remove("q1"); // résolue pendant l'appel ; la liste (instantané antérieur) la contient encore
  st.endRefresh("question", [q("q1")]);
  assert.equal(st.list().length, 0);
});

test("store : une demande arrivée pendant l'appel de liste n'est pas perdue", () => {
  const st = new PendingStore();
  st.beginRefresh("question");
  st.add(q("q9")); // posée pendant l'appel ; absente de l'instantané
  st.endRefresh("question", []);
  assert.deepEqual(st.list().map((p) => p.id), ["q9"]);
});

test("store : échec de liste → famille indisponible, les événements restent ; succès suivant → disponible", () => {
  const st = new PendingStore();
  st.add(a("a1"));
  st.beginRefresh("exec");
  st.failRefresh("exec");
  assert.ok(st.unavailable.has("exec"));
  assert.equal(st.list().length, 1);
  st.beginRefresh("exec");
  st.endRefresh("exec", []);
  assert.ok(!st.unavailable.has("exec"));
  assert.equal(st.list().length, 0);
});

test("store : expiration (jamais d'attente bloquée au-delà de l'échéance)", () => {
  const st = new PendingStore();
  st.add({ ...q("q1"), expiresAtMs: NOW + 10 });
  st.add(a("a1"));
  assert.equal(st.nextExpiry(), NOW + 10);
  assert.equal(st.prune(NOW), false);
  assert.equal(st.prune(NOW + 10), true);
  assert.deepEqual(st.list().map((p) => p.id), ["a1"]);
});

test("store : demandes sans session regroupées sous la clé vide", () => {
  const st = new PendingStore();
  st.add(a("a1", null));
  assert.deepEqual([...st.bySession().keys()], [""]);
});

test("observerHint : seulement « waiting-on-user » récent", () => {
  assert.equal(observerHint({ observerDigest: { health: "waiting-on-user", updatedAt: NOW - 60_000 } }, NOW), true);
  assert.equal(observerHint({ observerDigest: { health: "on-track", updatedAt: NOW } }, NOW), false);
  assert.equal(observerHint({ observerDigest: { health: "waiting-on-user", updatedAt: NOW - HINT_MAX_AGE_MS - 1 } }, NOW), false);
  assert.equal(observerHint({}, NOW), false);
});

test("questionHint : dernier message de l'agent qui finit par « ? », récent, sans interaction ensuite", () => {
  const m = (text: string, timestamp = NOW - 60_000) => ({ lastAssistantMessage: { text, timestamp } });
  assert.equal(questionHint(m("Je fusionne la PR ?"), NOW), true);
  assert.equal(questionHint(m("On part sur laquelle ? 🙂"), NOW), true);
  assert.equal(questionHint(m("Tu valides **?**"), NOW), true);
  assert.equal(questionHint(m("C'est fait. Rien à faire de ton côté."), NOW), false);
  assert.equal(questionHint(m("Pourquoi ? Parce que le test échouait."), NOW), false);
  assert.equal(questionHint(m("Je fusionne ?", NOW - HINT_MAX_AGE_MS - 1), NOW), false);
  assert.equal(questionHint({ ...m("Je fusionne ?"), lastInteractionAt: NOW - 1000 }, NOW), false);
  assert.equal(questionHint({}, NOW), false);
});
