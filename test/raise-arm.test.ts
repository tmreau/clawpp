// Sprite « main levée » de la vue hôtel : bras le long de la tête, main au-dessus, plus de bras pendant à droite.
import { test } from "node:test";
import assert from "node:assert/strict";
import { avatarRows, LEGS, RAISE_EXTRA_ROWS, raiseArm } from "../src/hotel.ts";

const look = (o: Record<string, unknown> = {}) => ({ hair: "#000", skin: "#fc9", shirt: "#36f", pants: "#333", accent: "#f60", hairStyle: 0, robot: false, dev: false, suit: false, ...o }) as unknown as Parameters<typeof avatarRows>[0];

for (const [name, l] of [["personne", look()], ["casque dev", look({ dev: true })], ["casquette", look({ hairStyle: 3 })], ["robot", look({ robot: true })]] as const) {
  for (const pose of ["sit", "stand"] as const) {
    for (const view of ["f", "b"] as const) {
      test(`main levée : ${name}, ${pose}, vue ${view}`, () => {
        const rows = avatarRows(l, view, pose);
        const legs = LEGS[pose].length;
        const X = RAISE_EXTRA_ROWS;
        const torso = rows.length - legs - 7 + X;
        for (const frame of [0, 1] as const) {
          const r = raiseArm(rows, legs, frame);
          assert.equal(r.length, rows.length + X, "3 lignes ajoutées au-dessus (sprite ancré par le bas)");
          assert.ok(r.every((x) => x.length === 13), "largeur 13");
          // La main dépasse au-dessus de la tête : présente dans les lignes ajoutées, où il n'y avait rien.
          assert.ok(r.slice(0, X).some((x) => x.includes("h")), "main au-dessus de la tête");
          assert.ok(r.slice(0, 4).filter((x) => x.slice(10).includes("h")).length >= 3, "main bien visible");
          // Bras de 2 px le long de la tête jusqu'à l'épaule.
          for (let y = 4; y < torso; y++) assert.equal(r[y]!.slice(11, 13), "AA", `bras ligne ${y}`);
          // Plus de bras pendant le long du flanc droit.
          for (let y = torso + 2; y < torso + 7; y++) assert.equal(r[y]![11], ".", `flanc droit ligne ${y}`);
          // Le reste du corps est intact (colonnes 0 à 9, décalé de X lignes).
          for (let y = 0; y < rows.length; y++) assert.equal(r[y + X]!.slice(0, 10), rows[y]!.padEnd(13, ".").slice(0, 10), `corps ligne ${y}`);
        }
        assert.notDeepEqual(raiseArm(rows, legs, 0), raiseArm(rows, legs, 1), "deux images pour le signe de la main");
      });
    }
  }
}

test("halo et main levée : seulement en état « attend ta réponse », assis au bureau", async () => {
  const { raisesHand } = await import("../src/hotel.ts");
  assert.equal(raisesHand("user", true), true);
  assert.equal(raisesHand("user", false), false, "en chemin ou en détente : pas de halo");
  for (const st of ["work", "wait", "block", "await", "idle"] as const) assert.equal(raisesHand(st, true), false);
});
