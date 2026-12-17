"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";

import { useMarca } from "@/components/marca/MarcaContexto";
import { EN, MOLDES_EN } from "@/lib/i18n/en";
import { GALLETA_IDIOMA, type Idioma } from "@/lib/i18n/galleta";

/**
 * El idioma de la pantalla: castellano (el de siempre) o inglés.
 *
 * Se agregó el 21/10/2026 para grabar el video que pide la revisión de Meta,
 * cuyos revisores leen inglés. El CRM está escrito en castellano y sigue
 * siendo su idioma: el inglés es una traducción de lo que se ve en el flujo
 * que revisa Meta (entrada, menú, Inbox, Canales), no de cada rincón.
 *
 * ------------------------------------------------------------------------
 * CÓMO FUNCIONA
 * ------------------------------------------------------------------------
 *
 * `t("texto en castellano")` devuelve el mismo texto, o su traducción si el
 * idioma es inglés y está en el diccionario (`en.ts`). La CLAVE es el propio
 * texto en castellano, así que el código se sigue leyendo en castellano y lo
 * que no se tradujo queda en castellano en vez de verse roto.
 *
 * El idioma se guarda en una galleta (`lac.idioma`) y no en el navegador
 * solamente: el servidor la lee al dibujar la primera vez, y así la pantalla
 * no parpadea de castellano a inglés al cargar.
 *
 * Lo que escriben los clientes y las asesoras —mensajes, notas, nombres—
 * nunca se traduce: es contenido, no interfaz.
 */
export type { Idioma };

interface Valor {
  idioma: Idioma;
  cambiar: (i: Idioma) => void;
  t: (es: string) => string;
}

const Contexto = createContext<Valor>({
  idioma: "es",
  cambiar: () => {},
  t: (es) => es,
});

/** El texto en el idioma elegido. Lo que no está en el diccionario queda igual. */
export const traducir = (idioma: Idioma, es: string): string => {
  if (idioma !== "en") return es;
  const exacto = EN[es];
  if (exacto !== undefined) return exacto;
  /*
   * Los textos que llevan un número o un nombre adentro —«Venció hace 5
   * días», «6 pendientes para hoy», el error de Meta con su texto al final—
   * no pueden ser una clave fija. Se prueban contra los moldes de `en.ts`.
   */
  for (const [molde, en] of MOLDES_EN) {
    const m = molde.exec(es);
    if (m) return en(m);
  }
  return es;
};

export function IdiomaProvider({ inicial, children }: { inicial: Idioma; children: ReactNode }) {
  const [idioma, setIdioma] = useState<Idioma>(inicial);

  const cambiar = useCallback((i: Idioma) => {
    setIdioma(i);
    try {
      // Un año; para todo el sitio. No lleva nada personal.
      document.cookie = `${GALLETA_IDIOMA}=${i}; path=/; max-age=31536000; samesite=lax`;
      document.documentElement.lang = i;
    } catch {
      // Sin galleta, el cambio vale mientras la pestaña siga abierta.
    }
  }, []);

  const valor = useMemo<Valor>(
    () => ({ idioma, cambiar, t: (es) => traducir(idioma, es) }),
    [idioma, cambiar],
  );

  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

/**
 * El nombre del agente de IA de la marca (17/12/2026).
 *
 * Los textos están escritos con «Mathieu», el agente de LAC. En HC el agente
 * es Miranda: se cambia el nombre después de traducir, y en inglés también el
 * «his» que lo acompaña. Así no hay que duplicar cada texto por marca.
 */
export const conElAgente = (
  texto: string,
  agente: { nombre: string; femenino: boolean },
): string => {
  if (agente.nombre === "Mathieu" || !texto.includes("Mathieu")) return texto;
  let s = texto;
  if (agente.femenino) {
    s = s
      .replace(/\bhis next message\b/g, "her next message")
      .replace(/\bhe learned\b/g, "she learned")
      .replace(/Mathieu, el agente IA/g, "Mathieu, la agente IA");
  }
  return s.replace(/Mathieu/g, agente.nombre);
};

/** `const t = useT();` y después `t("Texto en castellano")`. */
export const useT = () => {
  const t = useContext(Contexto).t;
  const { agente } = useMarca();
  return useMemo(
    () => (agente.nombre === "Mathieu" ? t : (es: string) => conElAgente(t(es), agente)),
    [t, agente],
  );
};

/** El idioma actual y cómo cambiarlo, para el selector. */
export const useIdioma = () => {
  const { idioma, cambiar } = useContext(Contexto);
  return { idioma, cambiar };
};
