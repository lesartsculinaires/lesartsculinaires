import "server-only";

import { unstable_cache } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";

import { getAdminClient } from "@/lib/supabase/admin";
import { marcaDelPedido } from "@/lib/marca/servidor";
import type { ClaveMarca } from "@/lib/marcas";
import { traerTodo } from "@/lib/supabase/paginar";
import { getServerClient } from "@/lib/supabase/server";
import { SIN_ASIGNAR, SIN_DATO } from "@/lib/types";
import type {
  Catalogo,
  Estado,
  Etapa,
  Evento,
  Oportunidad,
  Producto,
  ProductoCategoria,
  TipoEvento,
} from "@/lib/types";

type Row = Record<string, unknown>;

const str = (v: unknown, fallback = ""): string =>
  v == null || v === "" ? fallback : String(v);

const numOrNull = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const num = (v: unknown, fallback = 0): number => numOrNull(v) ?? fallback;

export interface LoadResult<T> {
  data: T;
  error: string | null;
}

/** One `vw_pipeline` row → the flat shape the screens render. */
function toOportunidad(r: Row): Oportunidad {
  return {
    id: num(r.id),
    codigo: str(r.codigo),
    fechaRegistro: str(r.fecha_registro),
    fechaCierre: r.fecha_cierre ? str(r.fecha_cierre) : null,
    mes: str(r.mes),

    clienteId: num(r.cliente_id),
    cliente: str(r.cliente, SIN_DATO),
    telefono: r.telefono ? str(r.telefono) : null,
    correo: r.correo ? str(r.correo) : null,
    // Vienen en null mientras no se haya corrido la migración de la edad: la
    // vista vieja no trae estas columnas y la ficha tiene que seguir abriendo.
    edad: numOrNull(r.edad),
    // Nulo mientras no se haya corrido la migración de «Extranjero»: la vista
    // vieja no trae la columna y la ficha tiene que seguir abriendo.
    pais: r.pais ? str(r.pais) : null,
    // Nula mientras no se haya corrido la migración del cumpleaños.
    fechaNacimiento: r.fecha_nacimiento ? str(r.fecha_nacimiento) : null,
    responsableNombre: r.responsable_nombre ? str(r.responsable_nombre) : null,
    responsableTelefono: r.responsable_telefono ? str(r.responsable_telefono) : null,
    responsableCorreo: r.responsable_correo ? str(r.responsable_correo) : null,

    vendedorId: numOrNull(r.vendedor_id),
    vendedor: str(r.vendedor, SIN_ASIGNAR),
    productoId: numOrNull(r.producto_id),
    // Se completa después, de `oportunidad_programas`. Vacío mientras tanto:
    // la vista no los trae y la ficha tiene que poder dibujarse igual.
    programasInteres: [],
    etiquetaIds: [],
    ultimoToque: null,
    producto: str(r.producto, SIN_DATO),
    categoria: r.categoria ? (str(r.categoria) as ProductoCategoria) : null,
    territorioId: numOrNull(r.territorio_id),
    territorio: str(r.territorio, SIN_DATO),
    canalId: numOrNull(r.canal_id),
    canal: str(r.canal, SIN_DATO),
    etapaId: numOrNull(r.etapa_id),
    etapa: str(r.etapa, SIN_DATO),
    etapaOrden: numOrNull(r.etapa_orden),
    estadoId: numOrNull(r.estado_id),
    estado: str(r.estado, SIN_DATO),
    esFinal: r.es_final === true,
    // Nulos mientras no se haya corrido la migración del motivo: la vista
    // vieja no los trae y la aplicación tiene que seguir andando igual.
    motivoPerdidaId: numOrNull(r.motivo_perdida_id),
    motivoPerdida: r.motivo_perdida ? str(r.motivo_perdida) : null,

    valor: numOrNull(r.valor_oportunidad),
    cerrada: numOrNull(r.venta_cerrada),
    reserva: numOrNull(r.reserva),
    // Nula mientras no se haya corrido la migración del recordatorio: la vista
    // vieja no la trae y la aplicación tiene que seguir andando igual.
    reservaEn: r.reserva_en ? str(r.reserva_en) : null,
    descuento: r.descuento_promocion ? str(r.descuento_promocion) : null,

    // El horario cerrado con este alumno, y el que el programa tiene vigente.
    // Nulos mientras no se haya corrido la migración del horario: la vista
    // vieja no los trae y la aplicación tiene que seguir andando igual.
    horario: r.horario ? str(r.horario) : null,
    horarioPrograma: r.horario_programa ? str(r.horario_programa) : null,

    // El correlativo de la escuela, y dónde trabaja la persona. Nulos mientras
    // no se haya corrido la migración: la vista vieja no los trae y la ficha
    // tiene que seguir abriendo igual.
    correlativo: r.correlativo ? str(r.correlativo) : null,
    empresa: r.empresa ? str(r.empresa) : null,
    cargo: r.cargo ? str(r.cargo) : null,

    // La ficha del link de registro. Nulos mientras no se haya corrido la
    // migración del 30/11/2026: la vista vieja no los trae.
    dui: r.dui ? str(r.dui) : null,
    direccion: r.direccion ? str(r.direccion) : null,
    metodoPago: r.metodo_pago ? str(r.metodo_pago) : null,
    montoPago: numOrNull(r.monto_pago),
    fechaPago: r.fecha_pago ? str(r.fecha_pago).slice(0, 10) : null,
    solicita: r.solicita ? str(r.solicita) : null,

    // Vienen en null mientras no se haya corrido la migración de bases: la
    // vista vieja no las trae y la app tiene que seguir funcionando igual.
    creadoEn: r.created_at ? str(r.created_at) : null,
    importacionId: numOrNull(r.importacion_id),
  };
}

type Lista<T> = { data: T[]; error: string | null };
type ListasDelEmbudo = [
  Lista<Row>,
  Lista<{ oportunidad_id: number; producto_id: number }>,
  Lista<{ oportunidad_id: number; etiqueta_id: number }>,
  Lista<{ oportunidad_id: number; ultimo_toque: string | null }>,
];

/**
 * El embudo ya armado por la base, si se lo puede compartir.
 *
 * ============================================================================
 * POR QUÉ
 * ============================================================================
 *
 * El 12 de octubre de 2026 el CRM se cayó tres veces en la mañana con poca gente
 * conectada. Las tres empezaron con cinco o seis cargas completas de la portada
 * en los mismos veinte segundos, y cada una armaba de cero el embudo entero
 * —2592 leads, 2,3 MB, trece consultas— aunque la anterior, de hacía dos
 * segundos, hubiera traído exactamente lo mismo. Con eso alcanzó para que la
 * base pasara de 0,07 s a 17 s por consulta.
 *
 * `embudo_compartido()` lo arma una vez, lo guarda con una huella de los datos,
 * y mientras la huella no cambie lo devuelve tal cual en una sola consulta. Ver
 * la migración `embudo_compartido`.
 *
 * ============================================================================
 * CUÁNDO DEVUELVE NULL, Y QUÉ PASA AHÍ
 * ============================================================================
 *
 *   NO VE TODO         A quien no ve todas las oportunidades no se le comparte
 *                      nada: su embudo depende de su RLS y se arma como siempre.
 *   SIN MIGRACIÓN      La función no existe todavía. Mismo camino.
 *   LA BASE NO PUDO    Cualquier error, o que la espera por el armado de otro
 *                      pasara de cuatro segundos. Mismo camino.
 *
 * O sea que esto sólo puede ahorrar: en el peor caso cuesta una consulta corta y
 * se hace lo de antes.
 */
async function embudoCompartido(supabase: SupabaseClient): Promise<ListasDelEmbudo | null> {
  const { data, error } = await supabase.rpc("embudo_compartido");
  if (error) {
    // PGRST202 es «esa función no existe»: la migración todavía no corrió, y
    // eso es normal un rato después de desplegar. Lo demás sí vale anotarlo.
    if (error.code !== "PGRST202") console.warn("[queries] embudo compartido:", error.message);
    return null;
  }
  if (!data || typeof data !== "object") return null;

  const d = data as {
    embudo?: Row[];
    programas?: { oportunidad_id: number; producto_id: number }[];
    etiquetas?: { oportunidad_id: number; etiqueta_id: number }[];
    toques?: { oportunidad_id: number; ultimo_toque: string | null }[];
  };
  if (!Array.isArray(d.embudo)) return null;

  return [
    { data: d.embudo, error: null },
    { data: d.programas ?? [], error: null },
    { data: d.etiquetas ?? [], error: null },
    { data: d.toques ?? [], error: null },
  ];
}

/**
 * Load every opportunity, newest first.
 *
 * Runs as the signed-in user, so RLS decides what comes back. A signed-out
 * request legitimately returns nothing rather than an error.
 */
export async function fetchOportunidades(): Promise<LoadResult<Oportunidad[]>> {
  const supabase = await getServerClient();
  if (!supabase) return { data: [], error: null };

  /*
   * De a tandas, porque Supabase corta en mil filas y no lo dice.
   *
   * Acá había una consulta suelta. Con 1053 leads devolvía 1000 y la
   * aplicación los tomaba por todos: al Gerente y al Jefe de ventas les
   * faltaban fichas en el tablero, siempre las más viejas, mientras que a una
   * asesora —que tiene 537— no le faltaba ninguna. Por eso se leía como que
   * «a veces» no veían el pipeline de Ventas.
   *
   * El segundo `order` por `id` no es decorativo: sin un orden que no empate
   * nunca, dos tandas distintas podrían devolver la misma fila dos veces y
   * saltearse otra.
   *
   * ==========================================================================
   * LAS CUATRO LISTAS SE PIDEN A LA VEZ
   * ==========================================================================
   *
   * El embudo, los programas, las etiquetas y el último toque no dependen uno
   * del otro: se cruzan por `oportunidad_id` recién acá, en memoria. Antes se
   * pedían en fila, y con sus tandas sumaban NUEVE viajes a la base esperando
   * cada uno al anterior. Con la base lenta del 10 de octubre a las 10:35 eso
   * pasaba los sesenta segundos en que Netlify corta la respuesta, y el
   * refresco cortado es la pantalla blanca de «Application error». Ahora son
   * dos: la primera tanda de cada una, con su total, y el resto todo junto.
   */
  const conTotal = (si: boolean) => (si ? { count: "exact" as const } : undefined);

  // En qué bases está cada lead (pueden ser varias). Va aparte del embudo
  // compartido y se pide a la par: son dos números por fila.
  const enBases = traerTodo<{ importacion_id: number; oportunidad_id: number }>((t) =>
    supabase
      .from("base_leads")
      .select("importacion_id, oportunidad_id", conTotal(t))
      .order("importacion_id")
      .order("oportunidad_id"),
  );

  const [embudo, programas, etiquetasPuestas, ultimosToques] =
    (await embudoCompartido(supabase)) ??
    (await Promise.all([
    traerTodo<Row>((t) =>
      supabase
        .from("vw_pipeline")
        .select("*", conTotal(t))
        .order("fecha_registro", { ascending: false })
        .order("id", { ascending: false }),
    ),
    traerTodo<{ oportunidad_id: number; producto_id: number }>((t) =>
      supabase
        .from("oportunidad_programas")
        .select("oportunidad_id, producto_id", conTotal(t))
        .order("oportunidad_id")
        .order("producto_id"),
    ),
    traerTodo<{ oportunidad_id: number; etiqueta_id: number }>((t) =>
      supabase
        .from("oportunidad_etiquetas")
        .select("oportunidad_id, etiqueta_id", conTotal(t))
        .order("oportunidad_id")
        .order("etiqueta_id"),
    ),
    traerTodo<{ oportunidad_id: number; ultimo_toque: string | null }>((t) =>
      supabase
        .from("vw_ultimo_toque")
        .select("oportunidad_id, ultimo_toque", conTotal(t))
        .order("oportunidad_id"),
    ),
  ]));

  const { data, error } = embudo;
  if (error) return { data: [], error };

  const filas = data.map(toOportunidad);

  // La vista sólo expone `created_at` después de la migración de bases. La
  // columna existe en la tabla desde siempre, así que se completa desde ahí:
  // el módulo de Bases puede agrupar por día de carga sin esperar a nadie.
  if (filas.length > 0 && filas[0].creadoEn == null) {
    // También de a tandas: `.limit(20000)` no levanta el techo de Supabase,
    // se aplica igual sobre lo que se devuelve.
    const { data: fechas } = await traerTodo<Row>(() =>
      supabase.from("oportunidades").select("id, created_at").order("id"),
    );

    if (fechas.length > 0) {
      const porId = new Map(
        fechas.map((r) => [num(r.id), r.created_at ? str(r.created_at) : null]),
      );
      for (const f of filas) f.creadoEn = porId.get(f.id) ?? null;
    }
  }

  /*
   * Los programas por los que preguntó cada lead.
   *
   * Se piden aparte y no desde `vw_pipeline` por dos razones. Una fila por
   * programa no cabe en una vista que devuelve una fila por lead sin inventar
   * una agregación que después hay que mantener en la vista. Y la otra es la
   * de siempre en este CRM: si la migración no se corrió todavía, la tabla no
   * existe, y eso no puede tumbar la pantalla entera. Sin ella cada lead
   * queda con su lista vacía y todo lo demás anda igual.
   */
  {
    const { data: intereses, error: errIntereses } = programas;

    if (errIntereses) {
      // PGRST205 es «esa tabla no existe». Cualquier otro error tampoco vale
      // una pantalla en blanco: se anota y se sigue.
      console.warn("[queries] sin programas de interés:", errIntereses);
    } else if (intereses.length > 0) {
      const porLead = new Map<number, number[]>();
      for (const i of intereses) {
        const suyos = porLead.get(i.oportunidad_id);
        if (suyos) suyos.push(i.producto_id);
        else porLead.set(i.oportunidad_id, [i.producto_id]);
      }
      for (const f of filas) f.programasInteres = porLead.get(f.id) ?? [];
    }
  }

  /*
   * Las bases de cada lead. Si la tabla no existe todavía —falta la
   * migración— cada lead queda en la base que lo creó, como antes.
   */
  {
    const { data: miembros, error: errBases } = await enBases;
    if (errBases) {
      console.warn("[queries] sin bases por lead:", errBases);
    } else if (miembros.length > 0) {
      const porLead = new Map<number, number[]>();
      for (const m of miembros) {
        const suyas = porLead.get(m.oportunidad_id);
        if (suyas) suyas.push(m.importacion_id);
        else porLead.set(m.oportunidad_id, [m.importacion_id]);
      }
      for (const f of filas) {
        const suyas = porLead.get(f.id);
        if (suyas) f.bases = suyas;
      }
    }
  }

  /*
   * Las etiquetas puestas en cada lead.
   *
   * Mismo camino que los programas de interés, y por los mismos motivos: una
   * fila por etiqueta no cabe en una vista de una fila por lead, y si la
   * migración no se corrió la tabla no existe y eso no puede dejar la pantalla
   * en blanco.
   *
   * Se traen los ids y no los nombres. El catálogo de etiquetas ya viaja
   * entero —es corto y lo necesitan la bandeja y la ficha— así que mandar
   * también el nombre y el color en cada fila sería repetir el mismo texto mil
   * veces para no hacer una búsqueda en un arreglo de diez.
   */
  {
    const { data: puestas, error: errEtiquetas } = etiquetasPuestas;

    if (errEtiquetas) {
      console.warn("[queries] sin etiquetas de leads:", errEtiquetas);
    } else if (puestas.length > 0) {
      const porLead = new Map<number, number[]>();
      for (const e of puestas) {
        const suyas = porLead.get(e.oportunidad_id);
        if (suyas) suyas.push(e.etiqueta_id);
        else porLead.set(e.oportunidad_id, [e.etiqueta_id]);
      }
      for (const f of filas) f.etiquetaIds = porLead.get(f.id) ?? [];
    }
  }

  /*
   * Cuándo tocó alguien cada lead por última vez.
   *
   * Una fila por lead, ya resuelta por la vista. Se pide aparte y no desde
   * `vw_pipeline` para no tocar la vista de la que cuelga el CRM entero por
   * un dato que usa una sola pantalla, y porque sin la migración corrida la
   * vista no existe: acá eso deja los leads sin fecha y todo lo demás anda
   * igual, mientras que dentro de `vw_pipeline` tumbaría todas las pantallas.
   */
  {
    const { data: toques, error: errToques } = ultimosToques;

    if (errToques) {
      console.warn("[queries] sin fechas de último toque:", errToques);
    } else if (toques.length > 0) {
      const porLead = new Map(toques.map((t) => [t.oportunidad_id, t.ultimo_toque]));
      for (const f of filas) f.ultimoToque = porLead.get(f.id) ?? null;
    }
  }

  return { data: filas, error: null };
}

const EMPTY_CATALOGO: Catalogo = {
  vendedores: [],
  productos: [],
  territorios: [],
  canales: [],
  etapas: [],
  estados: [],
  motivosPerdida: [],
  tiposEvento: [],
};

/**
 * La etiqueta con la que se tira el catálogo guardado.
 *
 * La usan las tres acciones que pueden cambiarlo —crear o editar un programa, y
 * dar de alta o cambiar un vendedor—. Las otras cinco tablas del catálogo
 * (territorios, canales, etapas, estados, motivos, tipos de evento) no se tocan
 * desde la aplicación: cambian por migración, y ahí el despliegue tira todo.
 *
 * HOY ES REDUNDANTE, Y SE DEJA A PROPÓSITO. Comprobado en el banco quitándola:
 * la prueba siguió en verde, porque `revalidatePath("/")` —que ya estaba en
 * todas esas acciones— alcanza para tirarla. Alcanza porque `unstable_cache` le
 * cuelga a lo guardado las etiquetas implícitas de la petición en que se leyó,
 * y la de la portada es una de ellas. Eso no está documentado y el `unstable_`
 * del nombre avisa de qué tan en firme está: el día que cambie, el síntoma
 * sería un catálogo viejo que nadie nota —alguien crea un programa, no lo ve,
 * lo crea otra vez—. Nombrar la etiqueta cuesta una línea por acción y deja de
 * depender de eso. Lo que NO se puede decir es que la prueba la vigile: para
 * verla en rojo hubo que quitar las dos.
 */
export const ETIQUETA_CATALOGO = "catalogo";

/**
 * El catálogo, leído una vez y compartido.
 *
 * ============================================================================
 * POR QUÉ SE GUARDA, Y QUÉ COSTABA NO GUARDARLO
 * ============================================================================
 *
 * La portada entera se vuelve a armar en cada refresco —cada minuto, y además
 * cada vez que Realtime avisa de un cambio—, y el catálogo son OCHO consultas
 * de las que ninguna cambia casi nunca. Medido el 6 de octubre de 2026, con el
 * equipo trabajando: 429 peticiones por minuto contra PostgREST, unas 618.000
 * al día para tres o cuatro personas.
 *
 * ============================================================================
 * POR QUÉ SE PUEDE COMPARTIR ENTRE PERSONAS, QUE ES LA PREGUNTA SERIA
 * ============================================================================
 *
 * Porque las ocho tablas tienen la MISMA política de lectura para todo el que
 * entró: `true`. Comprobado contra la base, una por una. O sea que el catálogo
 * que ve una asesora es byte por byte el que ve la jefa, y guardarlo una vez no
 * le muestra a nadie nada que no pudiera pedir por su cuenta.
 *
 * Se lee con el cliente de servicio y no con el de la sesión por una razón
 * técnica, no de permisos: lo guardado no puede depender de las galletas —Next
 * lo prohíbe, y con razón, porque si dependiera habría que guardar una copia
 * por persona y no se estaría guardando nada—. La página ya exigió sesión antes
 * de llegar acá.
 *
 * Si no hay llave de servicio, se lee como siempre y sin guardar: vale más un
 * CRM lento que uno que no abre.
 */
const catalogoGuardado = unstable_cache(
  /*
   * LA MARCA VA COMO ARGUMENTO, Y ES LO QUE SEPARA LAS DOS COPIAS (12/11/2026).
   *
   * Adentro de `unstable_cache` no se pueden leer las galletas, así que acá no
   * se sabe qué marca eligió la persona. Antes se preguntaba igual, la
   * pregunta fallaba en silencio y contestaba LAC: en crm-peñagroup, con HC
   * elegida, los leads de HC salían con los programas y vendedores de LAC
   * («Curso corto Bollería Francesa» en un lead de un diplomado de HC). Ahora
   * la marca se averigua afuera, en el pedido, y entra como argumento:
   * `unstable_cache` la suma a la llave, así que cada marca tiene su copia.
   */
  async (marca: ClaveMarca): Promise<LoadResult<Catalogo>> => {
    const admin = getAdminClient(marca);
    if (!admin) return { data: EMPTY_CATALOGO, error: null };

    const leido = await leerCatalogo(admin);

    /*
     * UNA LECTURA FALLIDA NO SE GUARDA. Esto es lo que lanza la excepción.
     *
     * `unstable_cache` guarda lo que la función devuelva, sea lo que sea. Si
     * devolviera el error, un solo tropiezo —la base fría, un corte de un
     * segundo, una migración a medio correr— dejaría al CRM entero con el
     * catálogo vacío durante CINCO MINUTOS, para todo el mundo a la vez: sin
     * programas en el alta, sin vendedores en los desplegables, sin etapas en
     * el pipeline. Y sin nada que lo arregle salvo esperar.
     *
     * No es hipotético: pasó en el banco mientras se arreglaba
     * `prueba-sin-migracion-instagram`. El catálogo se leyó en un momento en
     * que faltaban columnas, quedó guardado el fallo, y a partir de ahí la
     * pantalla ni siquiera dibujaba el menú. Dos corridas se fueron en
     * entenderlo.
     *
     * Lanzando, no se guarda nada y quien llama se vuelve a la lectura directa.
     * Un CRM un poco más lento es muchísimo mejor que un CRM vacío.
     */
    if (leido.error) throw new Error(leido.error);
    return leido;
  },
  ["catalogo"],
  {
    tags: [ETIQUETA_CATALOGO],
    /*
     * Un techo de cinco minutos, además de la etiqueta.
     *
     * La etiqueta es lo que hace que un programa recién creado se vea al
     * instante. Esto es el cinturón: si algún día alguien cambia un catálogo
     * por fuera de la aplicación —a mano en Supabase, o con una migración que
     * no redespliega— el CRM se pone al día solo en cinco minutos en vez de
     * quedarse con lo viejo hasta el próximo despliegue.
     */
    revalidate: 300,
  },
);

/** Load the six catalogue tables plus the activity types in one round trip. */
export async function fetchCatalogo(): Promise<LoadResult<Catalogo>> {
  const marca = marcaDelPedido();
  const admin = getAdminClient(marca);
  if (admin) {
    try {
      return await catalogoGuardado(marca);
    } catch (e) {
      /*
       * La lectura falló y por eso no quedó guardada. Se reintenta acá mismo,
       * sin caché: así el próximo pedido vuelve a intentarlo de verdad en vez
       * de recibir el fallo de hace cuatro minutos.
       */
      console.warn("[queries] el catálogo no se pudo guardar:", e);
      return leerCatalogo(admin);
    }
  }

  const supabase = await getServerClient();
  if (!supabase) return { data: EMPTY_CATALOGO, error: null };
  return leerCatalogo(supabase);
}

async function leerCatalogo(supabase: SupabaseClient): Promise<LoadResult<Catalogo>> {
  const [vend, prod, terr, can, eta, est, motivos, tipos] = await Promise.all([
    // Sin filtrar por `activo`: se traen todos y cada pantalla decide. Los
    // desplegables usan `activos()`; los que sólo tienen que poner un nombre a
    // algo que ya pasó —un evento del calendario, una ficha vieja— necesitan
    // también a los dados de baja, o mostrarían un hueco donde hay un dato.
    // Con `*` por lo mismo que los productos: `academico` llega con una
    // migración, y nombrarla antes de correrla tumbaría el catálogo.
    supabase.from("vendedores").select("*").order("nombre"),
    // Con `*` y no con la lista de columnas: el horario del programa se agrega
    // en una migración, y nombrarlo acá tumbaría el catálogo entero —y con él
    // el CRM— en el rato que va entre el despliegue del código y la corrida
    // del SQL. La tabla es chica y no tiene nada que esconder.
    supabase.from("productos").select("*").order("nombre"),
    supabase.from("territorios").select("id, nombre").order("nombre"),
    supabase.from("canales").select("id, nombre").order("nombre"),
    supabase.from("etapas").select("id, nombre, orden").order("orden"),
    supabase.from("estados").select("id, nombre, es_final").order("id"),
    supabase.from("motivos_perdida").select("id, nombre").eq("activo", true).order("orden"),
    supabase
      .from("tipos_evento")
      .select("id, nombre, codigo, color, duracion_min")
      .order("orden"),
  ]);

  // `motivos` queda afuera del control de errores a propósito: su tabla puede
  // no existir todavía, y eso no puede tumbar el catálogo entero. Sin ella el
  // desplegable de motivos sale vacío y el resto del CRM anda igual.
  const firstError =
    [vend, prod, terr, can, eta, est, tipos].find((r) => r.error)?.error ?? null;

  const rows = (r: { data: unknown }): Row[] =>
    Array.isArray(r.data) ? (r.data as Row[]) : [];

  const catalogo: Catalogo = {
    vendedores: rows(vend).map((r) => ({
      id: num(r.id),
      nombre: str(r.nombre),
      activo: r.activo !== false,
      correo: r.correo ? str(r.correo) : null,
      telefono: r.telefono ? str(r.telefono) : null,
      academico: r.academico === true,
      esAgente: r.es_agente === true,
    })),
    productos: rows(prod).map(
      (r): Producto => ({
        id: num(r.id),
        nombre: str(r.nombre),
        categoria: str(r.categoria, "Otro") as ProductoCategoria,
        precio: numOrNull(r.precio),
        horario: r.horario ? str(r.horario) : null,
        activo: r.activo !== false,
      }),
    ),
    territorios: rows(terr).map((r) => ({ id: num(r.id), nombre: str(r.nombre) })),
    canales: rows(can).map((r) => ({ id: num(r.id), nombre: str(r.nombre) })),
    etapas: rows(eta).map(
      (r): Etapa => ({ id: num(r.id), nombre: str(r.nombre), orden: num(r.orden) }),
    ),
    motivosPerdida: rows(motivos).map((r) => ({ id: num(r.id), nombre: str(r.nombre) })),
    estados: rows(est).map(
      (r): Estado => ({
        id: num(r.id),
        nombre: str(r.nombre),
        esFinal: r.es_final === true,
      }),
    ),
    tiposEvento: rows(tipos).map(
      (r): TipoEvento => ({
        id: num(r.id),
        nombre: str(r.nombre),
        codigo: str(r.codigo),
        color: str(r.color, "#6B665F"),
        duracionMin: num(r.duracion_min, 30),
      }),
    ),
  };

  return { data: catalogo, error: firstError ? firstError.message : null };
}

export async function fetchEventos(): Promise<LoadResult<Evento[]>> {
  const supabase = await getServerClient();
  if (!supabase) return { data: [], error: null };

  const { data, error } = await supabase
    .from("eventos")
    .select("*")
    .order("inicia_en");

  if (error) return { data: [], error: error.message };

  const eventos = ((data ?? []) as Row[]).map(
    (r): Evento => ({
      id: num(r.id),
      oportunidadId: num(r.oportunidad_id),
      tipoId: num(r.tipo_id),
      vendedorId: numOrNull(r.vendedor_id),
      // Nulo mientras la migración 20261103120000 no esté corrida, y en los
      // eventos de antes. El aviso lo trata como «no sé quién lo agendó», que
      // es la verdad.
      creadoPor: numOrNull(r.creado_por),
      iniciaEn: str(r.inicia_en),
      duracionMin: num(r.duracion_min, 30),
      canal: str(r.canal, "Llamada") as Evento["canal"],
      estado: str(r.estado, "Pendiente") as Evento["estado"],
      resultado: r.resultado ? str(r.resultado) : null,
      proximaAccion: r.proxima_accion ? str(r.proxima_accion) : null,
    }),
  );

  return { data: eventos, error: null };
}
