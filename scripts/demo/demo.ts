// Page de démo : monte la vraie page clawpp avec un faux hôte Control UI et des sessions factices.
// Sert aux vérifications visuelles (captures headless) : `node scripts/demo/build.mjs`, puis ouvrir demo-dist/index.html
// (jeu « stress » : libellés longs, nombreux agents) ou demo-dist/index.html?set=readme (captures du README).
import plugin from "../../src/control-ui.ts";

const now = Date.now();
type Row = Record<string, unknown>;
type Agent = { id: string; name: string; identity: { name: string; emoji: string } };
/** Jeu de données : agents, sessions et demandes en attente (questions ask_user, approbations exec / plugin). */
type DataSet = { agents: Agent[]; sessions: Row[]; questions: Row[]; exec: Row[]; plugin: Row[] };

const agent = (id: string, name: string, emoji: string): Agent => ({ id, name, identity: { name, emoji } });
const row = (agentId: string, id: string, title: string, extra: Row = {}): Row => ({
  key: `agent:${agentId}:dashboard:${id}`, kind: "direct", agentId, displayName: title,
  updatedAt: now - 60_000, status: "done", hasActiveRun: false, ...extra,
});
const sub = (agentId: string, id: string, title: string, parent: string, extra: Row = {}): Row =>
  row(agentId, id, title, { key: `agent:${agentId}:subagent:${id}`, spawnedBy: parent, spawnDepth: 1, ...extra });
const working = (head: string): Row => ({ status: "running", hasActiveRun: true, observerDigest: { headline: head } });
/** Attend ses sous-agents (sessions_yield) : « délégué » ⏳. */
const delegated: Row = { status: "done", hasActiveRun: false, hasActiveSubagentRun: true, yieldWaitReasons: ["children"] };
const question = (sessionKey: string, agentId: string, text: string): Row => ({
  id: `q-${sessionKey}`, status: "pending", sessionKey, agentId, createdAtMs: now - 90_000, expiresAtMs: now + 900_000,
  questions: [{ id: "q", header: "Question", question: text, options: [{ label: "Oui" }, { label: "Non" }] }],
});

// « stress » (par défaut) : beaucoup de sessions et des libellés très longs, pour vérifier qu'aucun libellé ne déborde.
const LONG = "Reading control UI and config schema, then comparing the session row projection with the Gateway protocol docs";
const stress: DataSet = {
  agents: [agent("whisky", "Whisky", "🥃"), agent("dev", "Dev", "💻"), agent("research", "Research", "🔎"), agent("make-dev", "Make Dev", "🛠️"), agent("make-ops", "Make Ops", "⚙️")],
  sessions: [
    row("whisky", "w1", "Coordination clawpp", { ...working(LONG), hasActiveSubagentRun: true }),
    row("research", "r1", "Veille OpenClaw notifications natives et Web Push", working("Searching docs for question.list and approval events across the Gateway protocol pages")),
    row("research", "r2", "Benchmark", working("Comparing")),
    row("research", "r3", "Résumé", {}),
    ...Array.from({ length: 11 }, (_, i) => row("make-ops", `o${i}`, `Ops tâche ${i + 1} avec un titre plutôt long pour tester`, i % 3 === 0 ? working(`${LONG} (#${i + 1})`) : i % 3 === 1 ? { status: "queued" } : {})),
    row("make-dev", "m1", "Feature : migration des campagnes", working(LONG)),
    row("make-dev", "m2", "Refacto API", working("Running tests")),
    row("make-dev", "m3", "Orchestration : 12 sous-agents", { ...delegated }),
    ...Array.from({ length: 12 }, (_, i) => sub("research", `m3-${i}`, `Lot ${i + 1}`, "agent:make-dev:dashboard:m3", working(`Traite le lot ${i + 1}`))),
    row("dev", "d1", "Feature waiting state", { ...working(LONG), spawnedCwd: "/home/node/Workspace/clawpp" }),
    row("dev", "d2", "Sous-agent : tests", { key: "agent:dev:subagent:d2", spawnedBy: "agent:whisky:dashboard:w1", spawnDepth: 1, ...working("Writing node:test cases for nested children and abnormal endings") }),
    row("dev", "d3", "Sous-agent en pause", { key: "agent:dev:subagent:d3", spawnedBy: "agent:whisky:dashboard:w1", spawnDepth: 1, subagentRunState: "paused", yieldWaitReasons: ["children"], hasActiveSubagentRun: true }),
    row("dev", "d4", "Sous-agent : petit-enfant", { key: "agent:dev:subagent:d4", spawnedBy: "agent:dev:subagent:d3", spawnDepth: 2, ...working("Compiling") }),
  ],
  questions: [], exec: [], plugin: [],
};

// « readme » : une journée ordinaire, pour les captures du README (?set=readme). Données factices.
const WS = "/home/node/Workspace/clawpp";
const readme: DataSet = {
  agents: [
    agent("whisky", "Whisky", "🥃"), agent("dev", "Dev", "💻"), agent("research", "Research", "🔎"), agent("writer", "Writer", "✍️"),
    agent("make-dev", "Make Dev", "🛠️"), agent("make-ops", "Make Ops", "⚙️"), agent("make-product", "Make Product", "📐"),
  ],
  sessions: [
    // RDC : la direction délègue la veille et attend ; les sessions en pause de tous les étages sont en détente.
    row("whisky", "main", "Point de la semaine", { key: "agent:whisky:main", ...delegated }),
    row("whisky", "mail", "Tri des mails", { updatedAt: now - 3_600_000 }),
    row("writer", "w-old", "Newsletter de décembre", { updatedAt: now - 2 * 3_600_000 }),
    row("research", "r-old", "Comparatif des agendas partagés", { updatedAt: now - 5 * 3_600_000 }),
    row("make-ops", "o-old", "Rotation des certificats", { updatedAt: now - 3 * 3_600_000 }),
    // +1 Open plan : pôle dev (clawpp), Research, Writer.
    row("dev", "feat", "Feature : vue liste sans chevauchement", { ...working("Vérifie les captures de la vue liste aux trois largeurs"), spawnedCwd: WS }),
    row("dev", "pr", "PR : état délégué", { ...delegated, spawnedCwd: WS }),
    sub("dev", "tests", "Sous-agent : tests node:test", "agent:dev:dashboard:pr", { ...working("Écrit les tests des fins anormales (timeout, annulation)"), spawnedCwd: WS }),
    sub("dev", "lint", "Sous-agent : lint et build", "agent:dev:dashboard:pr", { ...working("Lance npm run build"), spawnedCwd: WS }),
    row("research", "veille", "Veille OpenClaw : notifications", working("Lit la doc Web Push et Chat apps")),
    row("research", "synth", "Synthèse pour Whisky", {}),
    sub("research", "src", "Sous-agent : sources", "agent:whisky:main", working("Recense les notes de version de décembre")),
    row("writer", "billet", "Billet : un open plan pour agents", { status: "queued" }),
    row("writer", "relire", "Relecture du README", working("Relit la section Configuration")),
    // +2 Make.org : pôle dev de la famille, Ops, Product.
    row("make-dev", "camp", "Feature : export des campagnes", { ...delegated, spawnedCwd: "/home/node/Workspace/makeorg/api" }),
    sub("make-dev", "mig", "Sous-agent : migration SQL", "agent:make-dev:dashboard:camp", { ...working("Écrit la migration des index"), spawnedCwd: "/home/node/Workspace/makeorg/api" }),
    sub("make-dev", "front", "Sous-agent : écran d'export", "agent:make-dev:dashboard:camp", { ...working("Branche le bouton Exporter"), spawnedCwd: "/home/node/Workspace/makeorg/front" }),
    row("make-ops", "deploy", "Déploiement staging", working("Surveille le rollout de l'API")),
    row("make-ops", "alerts", "Alertes de la nuit", { status: "failed", lastRunError: "timeout" }),
    row("make-product", "onboard", "Parcours d'inscription", {}),
    row("make-product", "kpi", "Tableau de bord KPI", working("Agrège les inscriptions par semaine")),
    row("make-product", "faq", "FAQ consultations", { status: "queued" }),
  ],
  questions: [
    question("agent:make-product:dashboard:onboard", "make-product", "On garde le parcours actuel ou on teste la nouvelle page d'accueil ?"),
  ],
  exec: [
    { id: "a-lint", createdAtMs: now - 20_000, expiresAtMs: now + 900_000, request: { command: "npm publish --dry-run", commandArgv: ["npm", "publish", "--dry-run"], sessionKey: "agent:dev:subagent:lint", agentId: "dev" } },
  ],
  plugin: [
    { id: "p-synth", createdAtMs: now - 40_000, expiresAtMs: now + 900_000, request: { title: "Publier la synthèse sur Slack", description: "", sessionKey: "agent:research:dashboard:synth", agentId: "research" } },
  ],
};

const data = new URLSearchParams(location.search).get("set") === "readme" ? readme : stress;
const { agents, sessions } = data;

const ctrl = new AbortController();
const noop = () => () => {};
const host = {
  apiVersion: 1, pluginId: "clawpp", signal: ctrl.signal, basePath: "", locale: "fr-FR",
  redact: (t: string) => t,
  connection: { connected: true, canRead: true, canWrite: false, canGrant: false, canAdmin: false, assistantAgentId: null },
  request: async (method: string) => (method === "question.list" ? { questions: data.questions }
    : method === "exec.approval.list" ? data.exec : method === "plugin.approval.list" ? data.plugin : []),
  onEvent: noop, subscribe: noop,
  sessions: {
    rows: [], selectedKey: "", normalizeKey: (k: string) => k, refresh: async () => {},
    observe: (_q: unknown, listener: (s: unknown) => void) => {
      setTimeout(() => listener({ loading: false, error: null, result: { sessions } }), 0);
      return { refresh: async () => {}, dispose: () => {} };
    },
    open: () => {}, create: async () => null, patch: async () => {},
  },
  agents: { rows: agents, selectedId: null, defaultId: "whisky", scopeId: null, select() {}, setScope() {}, refresh: async () => {} },
  dock: { openSession() {}, close() {}, openSessionKey: null },
  navigation: { openPage() {}, pageHref: () => "#" },
  ui: {
    showToast() {}, invalidate() {}, registerNavigation: noop, pinNavigation() {}, unpinNavigation() {}, isNavigationPinned: () => false,
    registerPanel: noop, openPanel() {}, registerAction: noop, registerAccessory: noop, registerWidget: noop, registerInlineView: noop,
    registerNoticeView: noop, registerReplacement: noop, selectReplacement() {},
    registerPage(page: { mount: (c: HTMLElement, ctx: unknown) => unknown }) {
      const container = document.getElementById("app")!;
      page.mount(container, { host, signal: ctrl.signal, presented: true });
      return () => {};
    },
  },
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
void (plugin as any).activate(host);
