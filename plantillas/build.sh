#!/usr/bin/env bash
# Build del espejo en Netlify (emdash-modo-liga). El plugin dispara el build hook
# con un cuerpo JSON {"tarea":"crawl"|"cert","forzar":true|false}; Netlify lo deja en
# INCOMING_HOOK_BODY. Sin cuerpo (deploy manual o por git) se hace la copia y se despliega.
#
# Créditos: cada despliegue de producción gasta créditos de Netlify. Salvo que se fuerce,
# la copia se compara con la publicada (manifiesto en /__modo-liga/manifiesto.json) y, si
# es igual, el build plugin plugins/sin-cambios cancela el build antes de desplegar.
#
# Variables (las no secretas ya están en netlify.toml → [build.environment]):
#   MODO_LIGA_ORIGEN   https://origen.<dominio>        (custom domain del Worker)
#   MODO_LIGA_SITIO    https://<dominio>
#   MODO_LIGA_MODO     copia-y-proxy | proxy-total | solo-copia   (opcional)
#   ESPEJO_FIRMA       secreto compartido con el Worker (UI de Netlify, ámbitos Builds y Runtime);
#                      también se acepta como MODO_LIGA_FIRMA.
# Para la tarea cert, además (secretas, en la UI de Netlify):
#   CF_Token, CF_Zone_ID (token Zone→DNS→Edit), NETLIFY_AUTH_TOKEN, NETLIFY_SITE_ID
set -euo pipefail

export MODO_LIGA_FIRMA="${MODO_LIGA_FIRMA:-${ESPEJO_FIRMA:-}}"
SITIO="${MODO_LIGA_SITIO:-${URL:-}}"
CLI=./node_modules/.bin/emdash-modo-liga

# Netlify instala las dependencias donde encuentra un lockfile (a menudo la raíz del
# repositorio, no esta carpeta): aquí se instala lo de espejo/ si falta.
# Si el plugin viene de git (#rama), Netlify guarda node_modules en caché y nunca lo
# actualizaría: se reinstala en cada build para seguir la rama.
if [ ! -x "$CLI" ] || grep -Eq '"emdash-modo-liga": *"(github:|git\+|https?://)' package.json; then
  echo "modo-liga: instalando dependencias de $(pwd)"
  rm -rf node_modules/emdash-modo-liga node_modules/.bin/emdash-modo-liga
  npm install --no-audit --no-fund --loglevel=warn
fi

TAREA="crawl"
FORZAR="1"   # sin cuerpo: deploy manual o por git, se despliega siempre
MARCA=.modo-liga-sin-cambios
rm -f "$MARCA"
if [ -n "${INCOMING_HOOK_BODY:-}" ]; then
  LEER='let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{let o={};try{o=JSON.parse(decodeURIComponent(s))}catch{try{o=JSON.parse(s)}catch{}}console.log((o.tarea||"crawl")+" "+(o.forzar===true?"1":"0"))})'
  read -r TAREA FORZAR < <(printf '%s' "$INCOMING_HOOK_BODY" | node -e "$LEER")
fi
echo "modo-liga: tarea=$TAREA forzar=$FORZAR"

copia() {
  if [ -z "${MODO_LIGA_ORIGEN:-}" ] || [ -z "$SITIO" ] || [ -z "$MODO_LIGA_FIRMA" ]; then
    echo "modo-liga: falta ESPEJO_FIRMA (o MODO_LIGA_ORIGEN / MODO_LIGA_SITIO). Se publica solo la página de aviso;" >&2
    echo "modo-liga: todo lo demás irá por proxy firmado al origen hasta el próximo build con el secreto." >&2
    "$CLI" aviso --sitio "${SITIO:-https://localhost}" --salida publico
    return 0
  fi
  "$CLI" crawl \
    --origen "$MODO_LIGA_ORIGEN" --sitio "$SITIO" \
    --modo "${MODO_LIGA_MODO:-copia-y-proxy}" --salida publico
}

certificado() {
  # Un certificado que no se puede renovar no debe dejar el espejo sin copia: se avisa y se sigue.
  for v in CF_Token CF_Zone_ID NETLIFY_AUTH_TOKEN NETLIFY_SITE_ID; do
    if [ -z "${!v:-}" ]; then
      echo "modo-liga: falta $v; no se renueva el certificado, solo se hace la copia." >&2
      copia
      return 0
    fi
  done
  DOMINIO=$(node -e 'console.log(new URL(process.argv[1]).hostname)' "$SITIO")
  curl -fsSL https://github.com/acmesh-official/acme.sh/archive/refs/tags/3.1.0.tar.gz | tar xz
  (cd acme.sh-3.1.0 && ./acme.sh --home "$HOME/.acme.sh" --issue --server letsencrypt --dns dns_cf \
      -d "$DOMINIO" -d "www.$DOMINIO" --keylength ec-256 --force)
  D="$HOME/.acme.sh/${DOMINIO}_ecc"
  node -e '
    const fs=require("fs");const [d,site]=process.argv.slice(1);const dom=d.split("/").pop().replace(/_ecc$/,"");
    const datos={site_id:site,certificate:fs.readFileSync(`${d}/${dom}.cer`,"utf8"),key:fs.readFileSync(`${d}/${dom}.key`,"utf8"),ca_certificates:fs.readFileSync(`${d}/ca.cer`,"utf8")};
    fetch(`https://api.netlify.com/api/v1/sites/${site}/ssl`,{method:"POST",headers:{authorization:`Bearer ${process.env.NETLIFY_AUTH_TOKEN}`,"content-type":"application/json"},body:JSON.stringify(datos)})
      .then(async r=>{console.log("provisionSiteTLSCertificate:",r.status);if(!r.ok){console.error(await r.text());process.exit(1)}});
  ' "$D" "$NETLIFY_SITE_ID"
  echo "Certificado subido."
  # El deploy necesita contenido: se hace la copia como siempre
  copia
}

case "$TAREA" in
  cert) certificado ;;
  *) copia ;;
esac

# ¿Cambió la copia? Escribe el manifiesto siempre; sin forzar, compara con el publicado.
REMOTO=""
if [ -n "${SITE_NAME:-}" ]; then REMOTO="https://${SITE_NAME}.netlify.app"; fi
if [ "$FORZAR" = "1" ] || [ -z "$REMOTO" ]; then
  "$CLI" manifiesto --salida publico
else
  "$CLI" manifiesto --salida publico --remoto "$REMOTO" --marca "$MARCA"
fi
