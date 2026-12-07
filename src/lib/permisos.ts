import type { Accion, Permiso } from "@/lib/types";

/**
 * ¿Este rol tiene esta casilla en este módulo?
 *
 * ------------------------------------------------------------------------
 * ES LA MISMA REGLA QUE LA DE LA BASE, ESCRITA DOS VECES
 * ------------------------------------------------------------------------
 *
 * En la base vive `public.puede(modulo, accion)`, y es la que manda: la
 * pantalla se puede saltar, la política no. Esta copia existe para que el CRM
 * pueda esconder un botón antes de que alguien lo apriete, porque un botón que
 * siempre falla se lee como que el sistema está roto, no como que no te
 * corresponde.
 *
 * Que estén las dos obliga a que digan lo mismo. Por eso los dos valores por
 * omisión están escritos acá abajo con el mismo cuidado, y por eso la prueba
 * de `supabase/pruebas/banco/prueba-permisos-bases.mjs` compara las dos
 * respuestas contra los mismos casos.
 *
 * ------------------------------------------------------------------------
 * LOS DOS VALORES POR OMISIÓN, Y POR QUÉ SON DISTINTOS
 * ------------------------------------------------------------------------
 *
 *   SIN FILA, «VER» ES SÍ      No haber decidido no es haber dicho que no. Con
 *                              la regla al revés, el día que se agrega una
 *                              pantalla desaparecería para todos hasta que
 *                              alguien la habilite rol por rol, y nadie sabría
 *                              por qué.
 *
 *   SIN FILA, EL RESTO ES NO   Hacer algo requiere que alguien lo haya
 *                              habilitado. Subir una base crea cientos de
 *                              fichas de una vez; eso no puede quedar
 *                              habilitado por descuido.
 *
 * Y una tercera, que no es un valor por omisión sino una definición:
 * dirección puede todo. No es un privilegio suelto: es lo que impide que
 * alguien se destilde a sí mismo la pantalla donde se arreglan los permisos y
 * deje el CRM sin nadie que pueda volver a entrar.
 */
export function puede(
  permisos: readonly Permiso[],
  rolId: number | null,
  esAdmin: boolean,
  modulo: string,
  accion: Accion,
): boolean {
  if (esAdmin) return true;
  if (rolId == null) return false;

  const fila = permisos.find((p) => p.rolId === rolId && p.modulo === modulo);
  if (!fila) return accion === "ver";

  return fila[accion];
}

/** Las claves de los módulos en el catálogo de la base. */
export const MOD_BASES = "bases";
export const MOD_FORMULARIOS = "formularios";
export const MOD_PROGRAMAS = "programas";
export const MOD_CLIENTES = "clientes";
export const MOD_CANALES = "canales";

/**
 * ¿Este rol puede ver la pantalla de Canales?
 *
 * ============================================================================
 * POR QUÉ NO SIRVE `puede(...)` ACÁ
 * ============================================================================
 *
 * Porque `puede` deja VER por omisión: un rol sin fila para un módulo lo ve
 * igual. Es la decisión correcta para el resto del CRM —un módulo nuevo no
 * tiene por qué desaparecerle a nadie hasta que alguien lo marque— y es la
 * decisión equivocada para esta pantalla.
 *
 * Acá se conectan y desconectan las cuentas con las que el CRM le escribe a los
 * clientes. Un rol creado mañana, sin que nadie piense en esto, no puede
 * aparecer con la llave de la mensajería en la mano.
 *
 * Así que es al revés: sólo entra quien tiene la casilla marcada a propósito. Y
 * dirección, que puede todo por definición.
 */
/**
 * El módulo «Canales», oculto (13/11/2026).
 *
 * Se pidió quitarlo del CRM porque no se está usando: las cuentas de
 * WhatsApp, Instagram y Messenger ya están conectadas. Se oculta y no se
 * borra: la pantalla, sus rutas y los permisos guardados siguen ahí, y si un
 * día hay que volver a conectar una cuenta alcanza con poner esto en `true`.
 *
 * Con `false` nadie lo ve —tampoco dirección—: ni en la barra, ni con
 * `?mod=Canales`, ni en la tabla de permisos de Usuarios y Roles, ni en el
 * Manual CRM (que muestra sólo los capítulos de los módulos permitidos).
 *
 * Vuelve a verse el 07/12/2026: hace falta para grabar los videos de la
 * revisión de Meta (el botón «Connect Facebook» está acá). Lo ven dirección y
 * los roles con la casilla de Canales marcada.
 */
export const CANALES_VISIBLE = true;

export function puedeVerCanales(
  permisos: readonly Permiso[],
  rolId: number | null,
  esAdmin: boolean,
): boolean {
  if (!CANALES_VISIBLE) return false;
  if (esAdmin) return true;
  if (rolId == null) return false;
  return permisos.some((p) => p.rolId === rolId && p.modulo === MOD_CANALES && p.ver);
}

/**
 * Las cuatro casillas de un módulo, resueltas de una vez.
 *
 * Van juntas y no sueltas porque cada pantalla necesita varias a la vez
 * —Bases usa tres, Formularios usa tres— y pasarlas de a una serían cuatro
 * propiedades donde alcanza con una. Se resuelven acá arriba, una sola vez,
 * porque el mismo botón aparece en dos pantallas y calcularlo dos veces es la
 * forma más segura de tenerlo mal en una.
 */
export interface PermisosDeModulo {
  ver: boolean;
  crear: boolean;
  editar: boolean;
  eliminar: boolean;
}

export function permisosDeModulo(
  permisos: readonly Permiso[],
  rolId: number | null,
  esAdmin: boolean,
  modulo: string,
): PermisosDeModulo {
  return {
    ver: puede(permisos, rolId, esAdmin, modulo, "ver"),
    crear: puede(permisos, rolId, esAdmin, modulo, "crear"),
    editar: puede(permisos, rolId, esAdmin, modulo, "editar"),
    eliminar: puede(permisos, rolId, esAdmin, modulo, "eliminar"),
  };
}
