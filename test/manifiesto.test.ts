import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compararConPublicado, crearManifiesto, normalizar, RUTA_MANIFIESTO, type Manifiesto } from "../src/cli/manifiesto.ts";

const estado = (proxima: string) =>
  `<html><body><h1>Hola</h1><script type="application/json" id="modo-liga-estado">{"espejo":true,"proxima":"${proxima}"}</script></body></html>`;

async function copia(archivos: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "espejo-"));
  for (const [ruta, contenido] of Object.entries(archivos)) {
    await mkdir(join(dir, ruta, ".."), { recursive: true });
    await writeFile(join(dir, ruta), contenido);
  }
  return dir;
}

/** fetch falso que sirve un manifiesto publicado (o un 404). */
const publicado = (m: Manifiesto | null) =>
  (async (u: string) => {
    assert.equal(new URL(u).pathname, RUTA_MANIFIESTO);
    return m ? Response.json(m) : new Response("no", { status: 404 });
  }) as unknown as typeof fetch;

test("el JSON de estado del modo liga no cuenta; el resto del HTML sí", () => {
  const a = normalizar("/a.html", Buffer.from(estado("2026-11-08T12:30:00Z")));
  const b = normalizar("/a.html", Buffer.from(estado("2026-11-15T20:00:00Z")));
  assert.deepEqual(a, b);
  assert.notDeepEqual(normalizar("/a.html", Buffer.from(estado("x").replace("Hola", "Adiós"))), a);
  // Fuera del HTML no se toca nada
  assert.equal(normalizar("/a.json", Buffer.from(estado("x"))).toString(), estado("x"));
});

test("sin cambios: misma copia salvo la próxima ventana → no despliega", async () => {
  const antes = await copia({ "index.html": estado("2026-11-08T12:30:00Z"), "_astro/App.B5i7xE38.css": "body{}", "_headers": "/*\n  X: 1\n" });
  const m = await crearManifiesto(antes);
  const ahora = await copia({ "index.html": estado("2026-11-15T20:00:00Z"), "_astro/App.B5i7xE38.css": "body{}", "_headers": "/*\n  X: 1\n" });
  const r = await compararConPublicado(ahora, "https://espejo.netlify.app", publicado(m));
  assert.deepEqual(r, { cambios: false, motivo: "igual", distintos: [], sobran: [] });
  // El manifiesto queda escrito en la copia y no se incluye a sí mismo
  const escrito = JSON.parse(await readFile(join(ahora, RUTA_MANIFIESTO), "utf8")) as Manifiesto;
  assert.deepEqual(Object.keys(escrito.archivos), ["/_astro/App.B5i7xE38.css", "/_headers", "/index.html"]);
});

test("cambios: archivo distinto, nuevo o que ya no está", async () => {
  const m = await crearManifiesto(await copia({ "index.html": estado("x"), "viejo.html": "v" }));
  const ahora = await copia({ "index.html": estado("x").replace("Hola", "Hola de nuevo"), "nuevo.html": "n" });
  const r = await compararConPublicado(ahora, "https://espejo.netlify.app", publicado(m));
  assert.equal(r.cambios, true);
  assert.deepEqual(r.distintos.sort(), ["/index.html", "/nuevo.html"]);
  assert.deepEqual(r.sobran, ["/viejo.html"]);
});

test("ante la duda, despliega: sin manifiesto publicado, sin remoto o con la red caída", async () => {
  const dir = await copia({ "index.html": "a" });
  assert.equal((await compararConPublicado(dir, "https://espejo.netlify.app", publicado(null))).motivo, "sin-manifiesto-publicado");
  assert.equal((await compararConPublicado(dir, null)).cambios, true);
  const caida = (async () => { throw new Error("ECONNRESET"); }) as unknown as typeof fetch;
  const r = await compararConPublicado(dir, "https://espejo.netlify.app", caida);
  assert.deepEqual([r.cambios, r.motivo], [true, "error:ECONNRESET"]);
  await access(join(dir, RUTA_MANIFIESTO));
});
