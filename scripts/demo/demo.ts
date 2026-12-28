// Page de démo : monte la vraie page clawpp avec un faux hôte Control UI et des sessions factices.
// Sert aux vérifications visuelles (captures headless) : `node scripts/demo/build.mjs`, puis ouvrir demo-dist/index.html.
import plugin from "../../src/control-ui.ts";

const now = Date.now();
const LONG = "Reading control UI and config schema, then comparing the session row projection with the Gateway protocol docs";
const agents = [
  { id: "whisky", name: "Whisky", identity: { name: "Whisky", emoji: "🥃" } },
  { id: "dev", name: "Dev", identity: { name: "Dev", emoji: "💻" } },
  { id: "research", name: "Research", identity: { name: "Research", emoji: "🔎" } },
  { id: "make-dev", name: "Make Dev", identity: { name: "Make Dev", emoji: "🛠️" } },
  { id: "make-ops", name: "Make Ops", identity: { name: "Make Ops", emoji: "⚙️" } },
];
type Row = Record<string, unknown>;
const row = (agentId: string, id: string, title: string, extra: Row = {}): Row => ({
  key: `agent:${agentId}:dashboard:${id}`, kind: "direct", agentId, displayName: title,
  updatedAt: now - 60_000, status: "done", hasActiveRun: false, ...extra,
});
const working = (head: string): Row => ({ status: "running", hasActiveRun: true, observerDigest: { headline: head } });
const sessions: Row[] = [
  row("whisky", "w1", "Coordination clawpp", { ...working(LONG), hasActiveSubagentRun: true }),
  row("research", "r1", "Veille OpenClaw notifications natives et Web Push", working("Searching docs for question.list and approval events across the Gateway protocol pages")),
  row("research", "r2", "Benchmark", working("Comparing")),
  row("research", "r3", "Résumé", {}),
  ...Array.from({ length: 11 }, (_, i) => row("make-ops", `o${i}`, `Ops tâche ${i + 1} avec un titre plutôt long pour tester`, i % 3 === 0 ? working(`${LONG} (#${i + 1})`) : i % 3 === 1 ? { status: "queued" } : {})),
  row("make-dev", "m1", "Feature : migration des campagnes", working(LONG)),
  row("make-dev", "m2", "Refacto API", working("Running tests")),
  row("dev", "d1", "Feature waiting state", { ...working(LONG), spawnedCwd: "/home/node/Workspace/clawpp" }),
  row("dev", "d2", "Sous-agent : tests", { key: "agent:dev:subagent:d2", spawnedBy: "agent:whisky:dashboard:w1", spawnDepth: 1, ...working("Writing node:test cases for nested children and abnormal endings") }),
  row("dev", "d3", "Sous-agent en pause", { key: "agent:dev:subagent:d3", spawnedBy: "agent:whisky:dashboard:w1", spawnDepth: 1, subagentRunState: "paused", yieldWaitReasons: ["children"], hasActiveSubagentRun: true }),
  row("dev", "d4", "Sous-agent : petit-enfant", { key: "agent:dev:subagent:d4", spawnedBy: "agent:dev:subagent:d3", spawnDepth: 2, ...working("Compiling") }),
];

const ctrl = new AbortController();
const noop = () => () => {};
const host = {
  apiVersion: 1, pluginId: "clawpp", signal: ctrl.signal, basePath: "", locale: "fr-FR",
  redact: (t: string) => t,
  connection: { connected: true, canRead: true, canWrite: false, canGrant: false, canAdmin: false, assistantAgentId: null },
  request: async (method: string) => (method === "question.list" ? { questions: [] } : []),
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
