// Remplaçants minimaux du SDK OpenClaw pour la page de démo (aucune Gateway).
export const defineControlUiPlugin = <T>(p: T): T => p;
export const createFeatureClient = () => ({
  invoke: async () => ({
    title: "Whisky Corp",
    polesPerFloor: 6,
    openPlanLabel: "Open plan",
    families: [{ id: "makeorg", label: "Make.org", prefix: "make-", emoji: "🏢", paths: [], polesPerFloor: 6 }],
  }),
});
