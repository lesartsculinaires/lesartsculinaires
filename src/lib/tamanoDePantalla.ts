/**
 * EL TAMAÑO DEL CRM EN CADA COMPUTADORA (18/12/2026)
 * ==========================================================================
 *
 * Pedido: que el CRM se vea bien en todas las computadoras, en especial en las
 * de Raquel y Alexandra (laptops con Windows, Chrome y Edge).
 *
 * El CRM está medido en píxeles fijos, pensado para un monitor grande. En una
 * laptop de 1366 × 768, o en una de 1920 × 1080 con Windows al 125 % o 150 %,
 * al navegador le quedan unos 1280–1536 × 600–730 píxeles: el Inbox mostraba
 * cuatro chats y la tabla de Clientes se cortaba a la derecha.
 *
 * Lo que se hace: un `zoom` en el <html>, el mismo efecto que el Ctrl − del
 * navegador, pero elegido por el CRM según la pantalla:
 *
 *   - AUTOMÁTICO (lo de siempre): según el espacio que le queda al navegador.
 *     Pantalla chica → un poco más chico, para que entre más.
 *   - A MANO: «A− / A+» en la barra lateral. Se guarda en ESTA computadora
 *     (localStorage), así cada una queda como le acomoda a quien la usa.
 *
 * El detalle: con `zoom`, el navegador achica también `100vh` y `100vw`, y el
 * Inbox —que mide «toda la altura menos la cabecera»— quedaba corto. Por eso
 * el CRM no usa `vh`/`vw` sueltos sino `var(--vh)`/`var(--vw)`, que este mismo
 * guion calcula compensando el zoom.
 */

export const CLAVE_TAMANO = "crm.tamano";
export const EVENTO_TAMANO = "crm-tamano";
export const NIVELES = [80, 85, 90, 100, 110, 125] as const;

/**
 * El tamaño que se pone solo. `ancho` y `alto` son lo que le queda al
 * navegador (sin pestañas ni barra de tareas), en píxeles de CSS.
 */
export function tamanoAutomatico(ancho: number, alto: number): number {
  if (ancho < 760) return 100; // teléfono: tiene su propia pantalla
  if (ancho < 1300 || alto < 620) return 85;
  if (ancho < 1500 || alto < 760) return 90;
  if (ancho >= 2300 && alto >= 1200) return 110;
  return 100;
}

/** Lo guardado en esta computadora: un número, o null si es automático. */
export function tamanoGuardado(): number | null {
  try {
    const g = localStorage.getItem(CLAVE_TAMANO);
    const n = Number(g);
    return g && g !== "auto" && n >= 50 && n <= 200 ? n : null;
  } catch {
    return null;
  }
}

export function guardarTamano(nivel: number | null) {
  try {
    if (nivel == null) localStorage.removeItem(CLAVE_TAMANO);
    else localStorage.setItem(CLAVE_TAMANO, String(nivel));
  } catch {
    /* sin almacenamiento: dura hasta recargar */
  }
  window.dispatchEvent(new Event(EVENTO_TAMANO));
}

/**
 * El guion que va en el <head>: pone el tamaño ANTES de que se dibuje la
 * página (si no, se vería grande un instante y después saltaría), y lo vuelve
 * a calcular al cambiar el tamaño de la ventana o al tocar «A− / A+».
 *
 * Va escrito a mano y no con `.toString()` porque corre antes que React y
 * antes que cualquier otro código.
 */
export const GUION_TAMANO = `(function(){
var d=document.documentElement;
function auto(w,h){if(w<760)return 100;if(w<1300||h<620)return 85;if(w<1500||h<760)return 90;if(w>=2300&&h>=1200)return 110;return 100;}
function guardado(){try{var g=localStorage.getItem(${JSON.stringify(CLAVE_TAMANO)});var n=Number(g);if(g&&g!=="auto"&&n>=50&&n<=200)return n;}catch(e){}return null;}
function aplicar(){var g=guardado();var n=g==null?auto(innerWidth,innerHeight):g;var z=n/100;
d.style.zoom=n===100?"":String(z);
d.style.setProperty("--vh",(innerHeight/100/z)+"px");
d.style.setProperty("--vw",(innerWidth/100/z)+"px");
d.setAttribute("data-tamano",String(n));d.setAttribute("data-tamano-modo",g==null?"auto":"mano");}
aplicar();addEventListener("resize",aplicar);addEventListener(${JSON.stringify(EVENTO_TAMANO)},aplicar);
})();`;
