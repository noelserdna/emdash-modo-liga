// Build plugin local del espejo (emdash-modo-liga): si build.sh ha visto que la copia
// es igual a la que ya sirve Netlify, cancela el build antes de desplegar.
// Cada despliegue de producción gasta créditos de Netlify; un build cancelado, no.
// Netlify toma cada export como un evento: aquí solo se exporta onPostBuild.
import { existsSync } from "node:fs";

const MARCA = ".modo-liga-sin-cambios";

export const onPostBuild = ({ utils }) => {
  if (existsSync(MARCA)) {
    utils.build.cancelBuild("modo-liga: la copia no ha cambiado; no se despliega (créditos de Netlify).");
  }
};
