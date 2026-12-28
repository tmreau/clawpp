// Sprite « main levée » de la vue hôtel : bras le long de la tête, main au-dessus, plus de bras pendant à droite.
import { test } from "node:test";
import assert from "node:assert/strict";
import { avatarRows, LEGS, raiseArm } from "../src/hotel.ts";

const look = (o: Record<string, unknown> = {}) => ({ hair: "#000", skin: "#fc9", shirt: "#36f", pants: "#333", accent: "#f60", hairStyle: 0, robot: false, dev: false, suit: false, ...o }) as unknown as Parameters<typeof avatarRows>[0];

for (const [name, l] of [["personne", look()], ["casque dev", look({ dev: true })], ["casquette", look({ hairStyle: 3 })], ["robot", look({ robot: true })]] as const) {
  for (const pose of ["sit", "stand"] as const) {
    for (const view of ["f", "b"] as const) {
      test(`main levée : ${name}, ${pose}, vue ${view}`, () => {
        const rows = avatarRows(l, view, pose);
        const legs = LEGS[pose].length;
        const torso = rows.length - legs - 7;
        for (const frame of [0, 1] as const) {
          const r = raiseArm(rows, legs, frame);
          assert.equal(r.length, rows.length, "même hauteur");
          assert.ok(r.every((x) => x.length === 13), "largeur 13");
          // Main ouverte (couleur « h ») dans le coin haut droit, au-dessus des épaules.
          const handRows = r.slice(0, 4).filter((x) => x.slice(11).includes("h")).length;
          assert.ok(handRows >= 2, "main levée visible");
          // Bras le long de la tête jusqu'à l'épaule.
          for (let y = 4; y < torso; y++) assert.equal(r[y]![12], "A", `bras ligne ${y}`);
          // Plus de bras pendant le long du flanc droit.
          for (let y = torso + 2; y < torso + 7; y++) assert.equal(r[y]![11], ".", `flanc droit ligne ${y}`);
          // Le reste du corps est intact (colonnes 0 à 10).
          for (let y = 4; y < r.length; y++) assert.equal(r[y]!.slice(0, 11), rows[y]!.padEnd(13, ".").slice(0, 11));
        }
        assert.notDeepEqual(raiseArm(rows, legs, 0), raiseArm(rows, legs, 1), "deux images pour le signe de la main");
      });
    }
  }
}
