import { test } from "node:test";
import assert from "node:assert/strict";

// Netlify rechaza un build plugin que exporta algo que no sea un evento ("Invalid event").
test("el build plugin sin-cambios solo exporta eventos de Netlify", async () => {
  const m = await import("../plantillas/plugins/sin-cambios/index.js");
  const eventos = new Set(["onPreBuild", "onBuild", "onPostBuild", "onSuccess", "onError", "onEnd"]);
  for (const k of Object.keys(m)) assert.ok(eventos.has(k), `export no permitido: ${k}`);
});
