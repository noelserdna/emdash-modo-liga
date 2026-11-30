// ¿La copia nueva del espejo es distinta de la que ya sirve Netlify?
//
// Cada despliegue de producción en Netlify gasta créditos (15 en el plan Personal),
// así que el build solo despliega si la copia ha cambiado. Para comparar sin token
// de la API, cada copia lleva su propio manifiesto (/__modo-liga/manifiesto.json:
// SHA-1 de cada archivo) y el build siguiente lo descarga del espejo publicado.
// Así no depende de la API de archivos de Netlify, que devuelve las rutas en
// minúsculas y lista también el netlify.toml procesado.
//
// En el HTML no cuenta el JSON de estado del modo liga (<script id="modo-liga-estado">):
// lleva la hora del próximo partido y cambiaría la copia cada semana sin que cambie
// nada del sitio. En el espejo ese dato no se usa (allí ya se está en la copia).
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";

export const RUTA_MANIFIESTO = "/__modo-liga/manifiesto.json";

export interface Manifiesto {
  version: 1;
  archivos: Record<string, string>;
}

const ESTADO_MODO_LIGA = /(<script\b[^>]*\bid=["']modo-liga-estado["'][^>]*>)[\s\S]*?(<\/script>)/gi;

/** Contenido que cuenta para decidir si la copia cambió. */
export function normalizar(ruta: string, datos: Buffer): Buffer {
  if (!/\.html?$/i.test(ruta)) return datos;
  return Buffer.from(datos.toString("utf8").replace(ESTADO_MODO_LIGA, "$1$2"), "utf8");
}

export async function crearManifiesto(carpeta: string): Promise<Manifiesto> {
  const archivos: Record<string, string> = {};
  const entradas = await readdir(carpeta, { recursive: true, withFileTypes: true });
  const rutas: string[] = [];
  for (const e of entradas) {
    if (!e.isFile()) continue;
    const completa = join(e.parentPath, e.name);
    const id = "/" + relative(carpeta, completa).split(sep).join("/");
    if (id !== RUTA_MANIFIESTO) rutas.push(id);
  }
  rutas.sort();
  for (const id of rutas) {
    const datos = normalizar(id, await readFile(join(carpeta, ...id.slice(1).split("/"))));
    archivos[id] = createHash("sha1").update(datos).digest("hex");
  }
  return { version: 1, archivos };
}

export function diferencias(nuevo: Manifiesto, publicado: Manifiesto): { distintos: string[]; sobran: string[] } {
  const distintos = Object.entries(nuevo.archivos).filter(([id, sha]) => publicado.archivos[id] !== sha).map(([id]) => id);
  const sobran = Object.keys(publicado.archivos).filter((id) => !(id in nuevo.archivos));
  return { distintos, sobran };
}

export async function leerPublicado(base: string, fetchFn: typeof fetch = fetch): Promise<Manifiesto | null> {
  const r = await fetchFn(new URL(RUTA_MANIFIESTO, base).toString(), { headers: { accept: "application/json" }, redirect: "follow" });
  if (!r.ok) return null;
  const m = (await r.json().catch(() => null)) as Manifiesto | null;
  return m && m.version === 1 && m.archivos && typeof m.archivos === "object" ? m : null;
}

export interface ResultadoComparacion {
  cambios: boolean;
  motivo: string;
  distintos: string[];
  sobran: string[];
}

/**
 * Escribe el manifiesto de `carpeta` y lo compara con el del espejo publicado en `remoto`.
 * Ante cualquier duda (sin manifiesto publicado, red caída) responde `cambios: true`:
 * mejor gastar un despliegue que dejar el espejo viejo.
 */
export async function compararConPublicado(carpeta: string, remoto: string | null, fetchFn: typeof fetch = fetch): Promise<ResultadoComparacion> {
  const nuevo = await crearManifiesto(carpeta);
  const destino = join(carpeta, ...RUTA_MANIFIESTO.slice(1).split("/"));
  await mkdir(join(destino, ".."), { recursive: true });
  await writeFile(destino, JSON.stringify(nuevo));
  if (!remoto) return { cambios: true, motivo: "sin-remoto", distintos: [], sobran: [] };
  let publicado: Manifiesto | null;
  try {
    publicado = await leerPublicado(remoto, fetchFn);
  } catch (e) {
    return { cambios: true, motivo: `error:${e instanceof Error ? e.message : String(e)}`, distintos: [], sobran: [] };
  }
  if (!publicado) return { cambios: true, motivo: "sin-manifiesto-publicado", distintos: [], sobran: [] };
  const { distintos, sobran } = diferencias(nuevo, publicado);
  const cambios = distintos.length + sobran.length > 0;
  return { cambios, motivo: cambios ? "cambios" : "igual", distintos, sobran };
}
