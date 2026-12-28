import { test } from "node:test";
import assert from "node:assert/strict";
import { labelWidth, linkLabel } from "../src/link-label.ts";

test("étiquette de flèche : entre agents, sous-agent, nouveau lien, lien terminé", () => {
  assert.equal(linkLabel({ fa: "whisky", ta: "dev", on: true, isNew: false }), "whisky → dev");
  assert.equal(linkLabel({ fa: "whisky", ta: "dev", on: false, isNew: false }), "whisky → dev");
  assert.equal(linkLabel({ fa: "whisky", ta: "dev", on: true, isNew: true }), "whisky invoque dev");
  assert.equal(linkLabel({ fa: "dev", ta: "dev", on: true, isNew: false }), "sous-agent");
  assert.equal(linkLabel({ fa: "dev", ta: "dev", on: false, isNew: false }), "sous-agent (terminé)");
  assert.equal(linkLabel({ fa: "dev", ta: "dev", on: true, isNew: true }), "nouveau sous-agent");
});

test("étiquette de flèche : jamais vide (elle sert aussi d'infobulle au survol)", () => {
  for (const on of [true, false]) for (const isNew of [true, false]) for (const [fa, ta] of [["a", "b"], ["a", "a"]]) {
    assert.ok(linkLabel({ fa: fa!, ta: ta!, on, isNew }).length > 0);
  }
});

test("largeur du cartouche : minimum 30 px, croît avec le texte", () => {
  assert.equal(labelWidth(""), 30);
  assert.ok(labelWidth("whisky invoque make-product") > labelWidth("whisky → dev"));
});
