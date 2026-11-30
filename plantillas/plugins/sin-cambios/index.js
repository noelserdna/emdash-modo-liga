// Build plugin local del espejo (emdash-modo-liga): si build.sh ha visto que la copia
// es igual a la que ya sirve Netlify, cancela el build antes de desplegar.
// Cada despliegue de producción gasta créditos de Netlify; un build cancelado, no.
import { existsSync } from "node:fs";

export const MARCA = ".modo-liga-sin-cambios";

export const onPostBuild = ({ utils }) => {
  if (existsSync(MARCA)) {
    utils.build.cancelBuild("modo-liga: la copia no ha cambiado; no se despliega (créditos de Netlify).");
  }
};
