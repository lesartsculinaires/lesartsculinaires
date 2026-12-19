"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { Autorizaciones } from "@/components/modules/Autorizaciones";
import { Bases } from "@/components/modules/Bases";
import { Calendario } from "@/components/modules/Calendario";
import { ChatDeLaFicha } from "@/components/modules/ChatDeLaFicha";
import { ClienteDrawer } from "@/components/modules/ClienteDrawer";
import { Clientes } from "@/components/modules/Clientes";
import { Dashboard } from "@/components/modules/Dashboard";
import { Equipos } from "@/components/modules/Equipos";
import { Formularios } from "@/components/modules/Formularios";
import { LlenadoTablero } from "@/components/modules/LlenadoTablero";
import { ConsumoCostos } from "@/components/modules/ConsumoCostos";
import { EnviosEnSegundoPlano } from "@/components/envios/EnviosEnSegundoPlano";
import { Canales } from "@/components/modules/Canales";
import { Envios } from "@/components/modules/Envios";
import { Inbox } from "@/components/modules/Inbox";
import { Pipeline } from "@/components/modules/Pipeline";
import { Programas } from "@/components/modules/Programas";
import { UsuariosRoles } from "@/components/modules/UsuariosRoles";
import { AvisoReservas } from "@/components/AvisoReservas";
import { Llamada } from "@/components/Llamada";
import { Notificaciones } from "@/components/Notificaciones";
import { Recordatorios as RelojRecordatorios } from "@/components/Recordatorios";
import { Recordatorios } from "@/components/modules/Recordatorios";
import { Frios } from "@/components/modules/Frios";
import { TableroComercial } from "@/components/modules/tablero/TableroComercial";
import { SinCopiar } from "@/components/SinCopiar";
import { Sonido } from "@/components/Sonido";
import { Plantillas } from "@/components/modules/Plantillas";
import { RegistroActividad } from "@/components/modules/RegistroActividad";
import { Sidebar } from "@/components/Sidebar";
import { AvisoDeVersionNueva } from "@/components/AvisoDeVersionNueva";
import { SyncBanner } from "@/components/SyncBanner";
import { useT } from "@/lib/i18n/idioma";
import { Actualizado } from "@/components/ui/Actualizado";
import { useAutoRefresco } from "@/hooks/useAutoRefresco";
import { useDatosDelModulo } from "@/hooks/useDatosDelModulo";
import { CON_CHAT_AL_LADO, queSeNecesita, type Conjunto } from "@/lib/datosDelModulo";
import type { DatosPerezosos } from "@/lib/datosPerezosos";
import { useAvisoDiario } from "@/hooks/useAvisoDiario";
import { useCampanita } from "@/hooks/useCampanita";
import { useCrm } from "@/hooks/useCrm";
import { useEnVivo } from "@/hooks/useEnVivo";
import { useLlamadaEnVivo } from "@/hooks/useLlamadaEnVivo";
import { avisosDeLaBarra } from "@/lib/avisos";
import { queSuena } from "@/lib/aviso";
import { pideRefresco } from "@/lib/refrescoEnVivo";
import {
  MAX_HILOS_POR_PEDIDO,
  conParche,
  hiloDelAviso,
  sumarParches,
  type ParcheBandeja,
} from "@/lib/parcheBandeja";
import { hilosDeLaBandeja } from "@/app/inbox-actions";
import { useAvisoDeEvento } from "@/hooks/useAvisoDeEvento";
import { useLimiteDeDispositivos } from "@/hooks/useLimiteDeDispositivos";
import { useMarca } from "@/components/marca/MarcaContexto";
import { FranjaDeMarca } from "@/components/marca/FranjaDeMarca";
import { MODO_UNIFICADO } from "@/lib/marcas";
import { AvisoDeAgenda } from "@/components/ui/AvisoDeAgenda";
import { ManualCrm } from "@/components/modules/ManualCrm";
import { horarioDelEvento } from "@/lib/calendario";
import { friosDe } from "@/lib/frios";
import { paraInterrumpir, recordatoriosDe } from "@/lib/recordatorios";
import {
  hoyEnSalvador,
  pendientesDe,
  seguimientosParaInterrumpir,
  type Seguimiento,
} from "@/lib/seguimientos";
import { CatalogoProvider } from "@/lib/catalog";
import { MOD_CANALES, MOD_CONSUMO, MOD_LLENADO, MOD_USUARIOS, MODULOS, modulosPermitidos } from "@/lib/modulos";
import {
  MOD_BASES,
  MOD_CLIENTES,
  MOD_FORMULARIOS,
  MOD_PROGRAMAS,
  permisosDeModulo,
  puedeVerCanales,
} from "@/lib/permisos";
import { ACCENT, T } from "@/lib/theme";
import { recordarModulo } from "@/lib/ultimoModulo";
import type { EstadoPlantillas } from "@/app/plantillas-actions";
import { areaDe, esDelArea, fichasAcademicas, sinLeerDelArea, type SinLeerPorFicha } from "@/lib/areas";
import { SIN_DUENO, activos } from "@/lib/types";
import type { Accesos, Catalogo, Etiqueta, Evento, Importacion, Oportunidad } from "@/lib/types";

/**
 * Plantillas mientras todavía no llegaron.
 *
 * Vale para el instante entre que se pide la pantalla y que contesta el
 * servidor. `puedeSincronizar` y `panel` van apagados a propósito: sin saber
 * qué hay del otro lado, ofrecer el botón de sincronizar sería ofrecer algo
 * que puede no existir.
 */
/*
 * Vacíos con identidad fija, para las listas que todavía no llegaron.
 *
 * Un `?? []` crea una lista nueva en cada dibujado, y para Clientes y Pipeline
 * eso es «cambiaron las bases»: volvían a armar los filtros y a filtrar tres
 * mil fichas cada vez, aunque no hubiera cambiado nada.
 */
const SIN_BASES: Importacion[] = [];
const SIN_ETIQUETAS: Etiqueta[] = [];

const SIN_PLANTILLAS: EstadoPlantillas = {
  plantillas: [],
  intentadoEn: null,
  logradoEn: null,
  error: null,
  puedeSincronizar: false,
  panel: "",
  faltaMigracion: false,
};

interface Props {
  oportunidades: Oportunidad[];
  catalogo: Catalogo;
  eventos: Evento[];
  /**
   * Los montones que no viajan en cada dibujado: la bandeja, las bases, las
   * plantillas, las etiquetas, los formularios y los envíos.
   *
   * Viene sólo lo que la pantalla inicial necesita; el resto lo pide el
   * navegador cuando se cambia de pantalla. Ver `datosDelModulo.ts`.
   */
  perezosos: DatosPerezosos;
  /**
   * Qué conjuntos trae `perezosos`, aunque alguno haya venido vacío.
   *
   * Hace falta aparte porque un conjunto vacío —la escuela todavía no tiene
   * formularios— no se distingue de uno que no se pidió mirando los datos. Sin
   * esto se volverían a pedir en cada dibujado, para siempre.
   */
  conjuntosServidos: Conjunto[];
  /** False cuando el servidor no tiene token de WhatsApp. */
  puedeResponderWhatsapp: boolean;
  /**
   * Qué canales tienen sus credenciales en el servidor.
   *
   * Distinto de que el CRM sepa hablarlos, que lo dice `canales.ts`. Sin esto
   * la pestaña de un canal recién implementado se enciende con el despliegue y
   * filtra a una lista vacía hasta que alguien carga los tokens, sin decir qué
   * falta.
   */
  canalesConectados: Record<string, boolean>;
  /** False cuando el servidor no tiene las llamadas de WhatsApp configuradas. */
  puedeLlamarPorWhatsapp: boolean;
  userEmail: string;
  accesos: Accesos;
  /** True when the roles tables do not exist yet. */
  faltaMigracionAccesos: boolean;
  /** False when the server has no service-role key to create logins with. */
  puedeCrearCuentas: boolean;
  /** Recordatorios que esta persona pidió no ver: id → hasta cuándo. */
  pospuestos: Record<number, string>;
  /** La tabla de pospuestos todavía no existe. */
  faltaMigracionRecordatorios: boolean;
  /** Los seguimientos que salieron de las notas, todavía pendientes. */
  seguimientos: Seguimiento[];
  /** La tabla de seguimientos todavía no existe. */
  faltaMigracionSeguimientos: boolean;
  /** Pedidos de autorización sin resolver, para el globito de la barra. */
  autorizacionesPendientes: number;
  /** Movimientos del equipo sin mirar, para el globito de Notificaciones. */
  actividadSinVer: number;
  /**
   * Mensajes sin leer, contados por el servidor.
   *
   * Se usa cuando la bandeja no está cargada, que es en catorce de las quince
   * pantallas. Ver `sinLeer` más abajo. Viene por ficha para contar sólo lo
   * del área de quien entró: ver `@/lib/areas`.
   */
  mensajesSinLeer: SinLeerPorFicha;
  /**
   * Módulo con el que abrir. Lo decide el servidor: la última pantalla donde
   * estuvo esta persona, o el modo elegido en el login la primera vez.
   */
  modInicial?: string;
  loadError: string | null;
  /** crm-peñagroup: si el selector ofrece «Ambas marcas» (puerta de Dirección). */
  veAmbasMarcas?: boolean;
}



export default function CrmApp({
  veAmbasMarcas = false,
  oportunidades: initial,
  catalogo,
  eventos,
  perezosos,
  conjuntosServidos,
  puedeResponderWhatsapp,
  canalesConectados,
  puedeLlamarPorWhatsapp,
  userEmail,
  accesos,
  faltaMigracionAccesos,
  puedeCrearCuentas,
  pospuestos,
  faltaMigracionRecordatorios,
  seguimientos,
  faltaMigracionSeguimientos,
  autorizacionesPendientes,
  actividadSinVer,
  mensajesSinLeer,
  modInicial,
  loadError,
}: Props) {
  const t = useT();
  const marca = useMarca();
  // crm-peñagroup: una sesión por dispositivo según el rol.
  useLimiteDeDispositivos();
  const router = useRouter();
  const { state, oportunidades, actions, syncError } = useCrm(initial, modInicial);

  /*
   * El `?mod=` de la dirección se quita apenas se usó.
   *
   * Es una intención de ENTRADA —«abrí en esta pantalla»— y `modInicial` ya la
   * consumió. Pero la dirección no cambia cuando se cambia de pantalla, así que
   * se quedaba ahí TODA LA SESIÓN diciendo una cosa que dejó de ser verdad, y
   * cada refresco volvía a pedir esa dirección. Los dos casos reales:
   *
   *     /?mod=admin     quien entra «como administrador»
   *     /?mod=Canales   quien vuelve de conectar una cuenta de Meta
   *
   * El servidor mandaba los datos de la pantalla nombrada ahí y no de la que se
   * estaba mirando, y la bandeja se reemplazaba por «Cargando…»: se perdía el
   * hilo abierto y el texto escrito sin enviar.
   *
   * El servidor ya lo distingue por su lado (`pantallaProbable` y
   * `Sec-Fetch-Dest`), pero eso depende de una cabecera que no se pudo
   * comprobar que Netlify reenvíe. Con la dirección limpia no hace falta
   * ninguna cabecera: no queda nada que creerle.
   *
   * ==========================================================================
   * POR QUÉ `router.replace` Y NO `history.replaceState`
   * ==========================================================================
   *
   * Se probó primero con `history.replaceState`, que es lo que ya hace `Canales`
   * con sus propios parámetros. La barra del navegador quedaba limpia y NO
   * SERVÍA DE NADA: el router de Next guarda su propia copia de la dirección y
   * `router.refresh()` seguía pidiendo `/?mod=Canales`, medido en el banco. Para
   * `Canales` no importa —ahí sólo es estética— pero acá es todo el asunto.
   *
   * `router.replace` sí actualiza esa copia. Cuesta una vuelta más del servidor,
   * una sola vez, y sólo en la entrada de quien trae un `?mod=`.
   */
  useEffect(() => {
    const u = new URL(window.location.href);
    if (!u.searchParams.has("mod")) return;
    u.searchParams.delete("mod");
    router.replace(u.pathname + u.search + u.hash, { scroll: false });
  }, [router]);

  /*
   * ==========================================================================
   * LOS DATOS DE LA PANTALLA ABIERTA, Y SÓLO LOS DE ÉSA
   * ==========================================================================
   *
   * Acá llegaban la bandeja entera, los envíos, los formularios, las bases,
   * las plantillas y las etiquetas en cada dibujado, los mirara o no la
   * pantalla que se estaba viendo. Ahora el servidor manda los de la pantalla
   * inicial y esto pide la diferencia cuando se cambia de pantalla.
   *
   * `initial` hace de sello: el servidor arma ese arreglo de nuevo en cada
   * dibujado, así que cambiar de identidad es exactamente «llegaron datos
   * nuevos». Es el mismo criterio con el que se calcula hace cuánto se
   * refrescó, unas líneas más abajo.
   *
   * `state.sel` entra porque la ficha del cliente se abre ENCIMA de cualquier
   * pantalla y necesita las etiquetas del lead. Ver `queSeNecesita`.
   */
  const soloLaPantalla = useMemo(() => queSeNecesita(state.mod), [state.mod]);
  const necesarios = useMemo(
    () => queSeNecesita(state.mod, state.sel != null),
    [state.mod, state.sel],
  );
  const {
    datos: perez,
    cargando: enCamino,
    error: errorPerezosos,
  } = useDatosDelModulo(necesarios, perezosos, conjuntosServidos, initial);

  /*
   * Lo que falta PARA LA PANTALLA, que no es lo mismo que lo que falta.
   *
   * La ficha del cliente suma las etiquetas a la lista, y si esto no las
   * separara, abrir un lead desde el Pipeline haría desaparecer el tablero
   * entero detrás de un «Cargando…» por el rato que tardan diez filas. Lo que
   * pasa en cambio es que la ficha se abre con sus etiquetas en blanco medio
   * segundo, que es un parpadeo chico y en un solo recuadro.
   */
  const faltanDatos = enCamino.filter((c) => soloLaPantalla.includes(c));

  /*
   * Y con los nombres de siempre, para que las quince pantallas no se enteren.
   *
   * Lo que no llegó se dibuja vacío. No es un disimulo: mientras falta, lo que
   * se muestra es el cartel de «Cargando…» de más abajo, no la pantalla con
   * las listas en blanco. Los valores vacíos están para que nada reviente en
   * ese instante, no para que nadie los lea.
   */
  /*
   * ==========================================================================
   * LA BANDEJA, CON LOS HILOS QUE CAMBIARON PUESTOS ENCIMA
   * ==========================================================================
   *
   * Medido en el banco el 27/10/2026 con el volumen de producción: cada
   * mensaje que entraba —y cada tilde de entregado o leído— hacía que cada
   * Inbox abierto volviera a pedir la pantalla entera, 3,8 MB, y abrir un chat
   * sin leer bajaba 15 MB. Ahora, para lo que sólo toca un chat, se pide ese
   * chat y se acomoda acá. Lo demás —un lead que se mueve, una nota— sigue
   * refrescando como siempre. Ver `parcheBandeja.ts`.
   */
  /** El menú de módulos en el teléfono. Ver «TELÉFONO» en globals.css. */
  const [menuAbierto, setMenuAbierto] = useState(false);
  const [parche, setParche] = useState<ParcheBandeja | null>(null);
  /** El número rojo al día, para las pantallas que no tienen la bandeja. */
  const [sinLeerAlDia, setSinLeerAlDia] = useState<SinLeerPorFicha | null>(null);
  const bandejaDelServidor = perez.bandeja;
  // Cuando el servidor vuelve a dibujar, lo suyo ya trae todo: el parche sobra.
  useEffect(() => setParche(null), [bandejaDelServidor]);
  useEffect(() => setSinLeerAlDia(null), [initial]);
  const { conversaciones, mensajes } = useMemo(
    () =>
      bandejaDelServidor
        ? conParche(bandejaDelServidor.conversaciones, bandejaDelServidor.mensajes, parche)
        : { conversaciones: [], mensajes: [] },
    [bandejaDelServidor, parche],
  );

  const hilosPorPedir = useRef<Set<number>>(new Set());
  const relojDeHilos = useRef<number | null>(null);
  /**
   * Pide estos hilos (y el número rojo) y los acomoda en la bandeja.
   *
   * Junta lo que llegue en un cuarto de segundo en un solo pedido: un masivo
   * manda cientos de tildes seguidos, y cada uno no vale un viaje. Si el
   * pedido falla, se cae al refresco de siempre: nunca queda la pantalla vieja.
   */
  const sincronizarHilos = useCallback(
    (ids: readonly number[]) => {
      for (const id of ids) hilosPorPedir.current.add(id);
      if (relojDeHilos.current != null) return;
      relojDeHilos.current = window.setTimeout(async () => {
        relojDeHilos.current = null;
        const lote = [...hilosPorPedir.current];
        hilosPorPedir.current.clear();
        // Una ráfaga de muchos hilos —un masivo saliendo— se trae entera.
        if (lote.length > MAX_HILOS_POR_PEDIDO) {
          router.refresh();
          return;
        }
        try {
          const r = await hilosDeLaBandeja(lote);
          if (!r.ok) {
            router.refresh();
            return;
          }
          if (lote.length) {
            setParche((p) =>
              sumarParches(p, { ids: lote, conversaciones: r.conversaciones, mensajes: r.mensajes }),
            );
          }
          if (r.sinLeer != null) setSinLeerAlDia(r.sinLeer);
        } catch {
          router.refresh();
        }
      }, 250);
    },
    [router],
  );
  const hayBandeja = bandejaDelServidor != null;
  const hayBandejaRef = useRef(hayBandeja);
  hayBandejaRef.current = hayBandeja;
  /** Para la bandeja: con un hilo, sólo ese hilo; sin él, la pantalla entera. */
  const refrescarBandeja = useCallback(
    (hilo?: number) => {
      if (typeof hilo === "number" && hayBandejaRef.current) sincronizarHilos([hilo]);
      else router.refresh();
    },
    [router, sincronizarHilos],
  );
  const faltaMigracionInbox = perez.bandeja?.faltaMigracion ?? false;
  const etiquetas = perez.etiquetas?.etiquetas ?? SIN_ETIQUETAS;
  const plantillas = perez.plantillas ?? SIN_PLANTILLAS;
  const importaciones = perez.bases?.data ?? SIN_BASES;
  const faltaMigracionBases = perez.bases?.faltaMigracion ?? false;
  const formularios = perez.formularios?.data ?? [];
  const faltaMigracionFormularios = perez.formularios?.faltaMigracion ?? false;
  const envios = perez.envios?.envios ?? [];
  const faltaMigracionEnvios = perez.envios?.faltaMigracion ?? false;

  /**
   * A donde lleva un aviso o una notificación: la ficha de la que habla.
   *
   * Si la oportunidad ya no está —se borró después de que quedara anotada en el
   * registro— se abre Clientes igual, sin selección, en vez de dejar el clic
   * sin efecto y que parezca que la pantalla no responde.
   */
  const abrirFicha = (oportunidadId: number) => {
    const existe = oportunidades.some((o) => o.id === oportunidadId);
    actions.verEnClientes({}, existe ? oportunidadId : null);
  };
  const accent = ACCENT;

  // Los cambios de otras personas llegan por websocket y se ven al momento.
  // Algunos además suenan: un mensaje de un cliente, o que alguien mueva un
  // lead. Quién es «yo» se pasa para no sonarle a nadie por lo que acaba de
  // hacer él mismo.
  const campanita = useCampanita();
  const yo = accesos.yo?.id ?? null;
  const enVivo = useEnVivo(
    (c) => campanita.avisar(queSuena(c, yo)),
    /*
     * Un mensaje o un chat que cambió no vale la pantalla entera (27/10/2026).
     *
     * Con la bandeja a la vista se pide ese hilo, unos KB. Sin ella, un
     * mensaje nuevo sólo mueve el número rojo de la barra, y eso es lo único
     * que se pide. Envíos sigue como antes: cuenta tildes de toda la campaña.
     * Lo demás —leads, notas, citas— refresca como siempre: ver `pideRefresco`.
     */
    (c) => {
      const hilo =
        state.mod !== "Envíos" && (c.tabla === "mensajes" || c.tabla === "conversaciones")
          ? hiloDelAviso(c.tabla, c.fila)
          : null;
      if (hilo == null) return pideRefresco(c, state.mod);
      if (hayBandejaRef.current) sincronizarHilos([hilo]);
      else if (c.tabla === "mensajes" && c.evento === "INSERT") sincronizarHilos([]);
      return false;
    },
  );

  /*
   * Las llamadas van por su propio canal y no por el de arriba.
   *
   * El de arriba termina en `router.refresh()` con cada aviso, y un refresco
   * en el medio de una frase la corta: es justo lo que la escuela pidió que no
   * pasara. Éste no refresca nada —lee la fila del aviso y la deja en un
   * estado local—, así que lo que se está escribiendo no se entera.
   */
  const llamadas = useLlamadaEnVivo();
  /*
   * El pedido de llamar, con un número que SÓLO SUBE.
   *
   * El número no es decorado: es lo que distingue «llamar otra vez al mismo
   * hilo» de «el mismo pedido dibujándose de nuevo». Si se reiniciara al
   * atenderlo, el segundo intento después de un error de permiso volvería a
   * valer 1, el componente lo reconocería como el que ya hizo, y el botón
   * parecería roto justo cuando la persona está reintentando.
   */
  const [pedidoDeLlamada, setPedidoDeLlamada] = useState<{
    conversacionId: number;
    n: number;
  } | null>(null);
  const cuantasVecesPidio = useRef(0);

  /*
   * El hilo que hay que abrir en la bandeja, pedido desde otra pantalla.
   *
   * Hoy lo pide «Ver el chat» de la tarjeta de llamada. Antes ese botón sólo
   * cambiaba de módulo y dejaba la bandeja sin conversación elegida: quien
   * atendía una llamada llegaba a una lista de cien hilos y tenía que buscar
   * el del cliente que tenía en la oreja.
   *
   * El número sube en cada pedido para que abrir el mismo hilo dos veces
   * seguidas vuelva a abrirlo, aunque en el medio la persona lo haya cerrado.
   */
  const [hiloAAbrir, setHiloAAbrir] = useState<{ conversacionId: number; n: number } | null>(null);
  const cuantosHilosPidio = useRef(0);
  const abrirElHilo = useCallback((conversacionId: number) => {
    cuantosHilosPidio.current += 1;
    setHiloAAbrir({ conversacionId, n: cuantosHilosPidio.current });
    actions.setMod("Inbox");
  }, [actions]);

  /*
   * El repique. Suena sólo cuando la llamada está sonando de verdad y esta
   * pantalla la está mostrando: si sonara con la tarjeta de la esquina de
   * alguien que ya la vio atender, el equipo escucharía teléfonos fantasma.
   *
   * ==========================================================================
   * Y CALLA APENAS ALGUIEN LA AGARRA, SIN ESPERAR AL CAMBIO DE ESTADO
   * ==========================================================================
   *
   * Antes esto miraba sólo `estado === "sonando"`. El problema que reportó la
   * escuela: alguien contesta y en las demás computadoras el teléfono sigue
   * sonando un rato, así que nadie sabe si ya la agarraron o hay que correr a
   * atenderla.
   *
   * `atendida_por` se escribe en el MISMO momento en que alguien la agarra
   * —`atender_llamada` lo hace en una sola sentencia— y suele llegar antes que
   * el estado definitivo. Mirarlo acá es lo que convierte esos segundos de
   * teléfono fantasma en silencio inmediato.
   *
   * Se compara contra uno mismo y no se apaga a secas porque en una llamada
   * SALIENTE la fila nace con `atendida_por` puesto: es de quien marcó, y a esa
   * persona el tono de llamada le tiene que seguir sonando hasta que atiendan.
   */
  const laAgarroOtro =
    llamadas.llamada?.atendidaPor != null && llamadas.llamada.atendidaPor !== yo;
  const suena = llamadas.llamada?.estado === "sonando" && !laAgarroOtro;
  const repicar = campanita.repicar;
  useEffect(() => {
    repicar(Boolean(suena));
    return () => repicar(false);
  }, [suena, repicar]);

  /** El hilo de la llamada, para saber de quién es y cómo se llama quien llama. */
  const hiloDeLaLlamada =
    llamadas.llamada?.conversacionId == null
      ? null
      : (conversaciones.find((c) => c.id === llamadas.llamada!.conversacionId) ?? null);

  /*
   * Y por debajo sigue el refresco solo. No sobra: un websocket se cae en
   * silencio —wifi de hotel, laptop suspendida, proxy de oficina— y sin esto
   * la pantalla se quedaría quieta sin que nadie lo note.
   *
   * ==========================================================================
   * PERO EL RITMO AHORA DEPENDE DE SI EL WEBSOCKET ESTÁ ANDANDO
   * ==========================================================================
   *
   * Acá había un minuto fijo, con esta nota al lado: «con el websocket andando
   * los cambios llegan en menos de un segundo y esto no llega a usarse nunca.
   * Cada vuelta son veinte consultas a Supabase por pestaña abierta». Las dos
   * frases eran ciertas, y juntas decían que estábamos pagando esas veinte
   * consultas por minuto y por pestaña para no enterarnos de nada nuevo.
   *
   * Lo que costaba, medido en producción el 8 de octubre de 2026: la base
   * atendió 14.000 peticiones en una hora con cuatro personas trabajando, y a
   * esa altura de la tarde tardaba 4,4 segundos en el peor cinco por ciento
   * —contra 0,5 a las nueve de la mañana, con el MISMO número de peticiones—.
   * La máquina no daba abasto, y buena parte de lo que le pedíamos era esto.
   *
   * Así que el reloj se adapta a lo que hace falta de verdad:
   *
   *   EN VIVO ANDANDO   Tres minutos. El websocket ya avisa de las ocho tablas
   *                     que la pantalla dibuja, en menos de un segundo. Este
   *                     reloj es una red de seguridad, no el camino: que la red
   *                     se revise cada tres minutos en vez de cada uno no
   *                     atrasa a nadie, porque cuando se usa es porque el
   *                     camino bueno ya falló.
   *
   *   EN VIVO CAÍDO     Un minuto, como siempre. Acá el reloj SÍ es el camino:
   *   O SIN PUBLICAR    si no refresca él no refresca nadie, y la pantalla se
   *                     queda con datos viejos sin avisar. No es momento de
   *                     ahorrar.
   *
   * O sea: no se pierde frescura donde importa, y se deja de gastar donde no
   * aportaba nada. «conectando» cuenta como caído a propósito —todavía no
   * sabemos si va a andar, y suponer que sí es suponer lo que conviene—.
   */
  useAutoRefresco(enVivo === "conectado" ? 180_000 : 60_000);

  /**
   * Dejar anotado en qué pantalla está, para volver acá la próxima vez.
   *
   * Va en un efecto sobre `mod` y no dentro del botón de la barra lateral
   * porque al módulo se llega por varios caminos: la barra, el salto a
   * Clientes desde Programas o desde Equipos, y el clic en una notificación.
   * Anotándolo en cada uno habría que acordarse siempre; acá se anota solo,
   * venga de donde venga.
   */
  useEffect(() => recordarModulo(state.mod), [state.mod]);

  // `initial` sólo cambia de identidad cuando el servidor manda datos nuevos;
  // los re-render del navegador reusan el mismo arreglo. Sirve entonces como
  // marca honesta de cuándo llegó lo que se está viendo.
  const [refrescado, setRefrescado] = useState<number | null>(null);
  useEffect(() => setRefrescado(Date.now()), [initial]);

  const seleccionada =
    state.sel != null
      ? (oportunidades.find((o) => o.id === state.sel) ?? null)
      : null;

  const { mod } = state;

  /**
   * El rol de quien entró, para no decirle «Ventas» a un administrador.
   *
   * Sale del rol que tiene asignada su cuenta. Si las tablas de roles no
   * existen todavía no se puede saber, y entonces vale más no decir nada que
   * suponer: `esAdmin` es false en ese caso por precaución, no porque se haya
   * comprobado que la persona no lo es.
   */
  const rolActual = accesos.roles.find((r) => r.id === accesos.yo?.rolId);
  /**
   * Entra a los chats que atiende el agente de IA: dirección, o un rol con
   * «Desbloquear agente para contestar» (19/12/2026). El servidor lo comprueba
   * igual (`lib/agente/bloqueo`); esto es para que la pantalla no lo bloquee.
   */
  const puedeDesbloquearAgente = accesos.esAdmin || rolActual?.desbloqueaAgente === true;
  const rol =
    rolActual?.nombre ??
    (faltaMigracionAccesos ? null : accesos.esAdmin ? "Administrador" : "Ventas");

  /**
   * Si esta persona ve las oportunidades de todo el equipo.
   *
   * Es lo mismo que hace cumplir la base: administrador, o un rol con el
   * alcance puesto. Acá no decide quién ve qué —eso ya está resuelto antes de
   * que los datos lleguen— sino si tiene sentido ofrecerle mirar el tablero de
   * un asesor en particular. A quien sólo ve lo suyo, no.
   */
  const veTodoElEquipo = accesos.esAdmin || rolActual?.veTodo === true;

  /**
   * El área de la bandeja de quien entró: ventas, académico, o las dos
   * (administración). Decide qué chats ve y qué cuenta su número rojo. Ver
   * `@/lib/areas`.
   */
  const area = areaDe(accesos.esAdmin, accesos.yo?.vendedorId ?? null, catalogo.vendedores);
  const academicas = useMemo(() => fichasAcademicas(catalogo.vendedores), [catalogo.vendedores]);

  /**
   * Las oportunidades que se muestran en los tableros.
   *
   * Casi siempre son todas las que llegaron, porque la base ya devolvió las
   * que esta persona puede ver. La excepción es el rol que ve todos los
   * clientes pero trabaja su propio tablero: ahí se filtra acá, y sólo acá,
   * para que Clientes las siga listando enteras.
   *
   * Vale para el Dashboard Y para el Pipeline, y eso no es un detalle: antes
   * el Pipeline lo usaba y el Dashboard no, así que un rol que sólo trabaja lo
   * suyo veía su embudo en el Pipeline y los números de TODO EL EQUIPO en el
   * tablero. Dos pantallas del mismo CRM contestando distinto a la misma
   * pregunta —«¿cómo voy?»— y ninguna de las dos diciendo cuál era cuál.
   *
   * Si la persona no tiene ficha de vendedor no se filtra nada. Filtrar contra
   * un vendedor que no existe dejaría el tablero vacío sin explicación, y un
   * tablero vacío se lee como «se perdieron los leads».
   */
  const delTablero = useMemo(() => {
    const soloMios = rolActual?.pipelineSoloPropios === true;
    const yo = accesos.yo?.vendedorId ?? null;
    if (!soloMios || yo == null) return oportunidades;
    return oportunidades.filter((o) => o.vendedorId === yo);
  }, [oportunidades, rolActual, accesos.yo]);

  /**
   * Los módulos que esta persona tiene en la barra.
   *
   * Sale de lo que dirección marcó en Usuarios y Roles. Ojo con lo que esto
   * es y lo que no: ordena la pantalla, no protege los datos. Quién puede ver
   * qué información lo siguen decidiendo las políticas de la base, que no se
   * enteran de esta lista. Sirve para que una asesora no tenga a la vista seis
   * pantallas que no usa.
   */
  /*
   * Canales entra sólo con la casilla marcada, no por ser dirección.
   *
   * Es lo que permite el rol «Revisor»: alguien que entra a conectar su cuenta
   * de Instagram para que Meta pueda aprobar la aplicación, y que no tiene por
   * qué ver el resto del CRM.
   */
  const verCanales = useMemo(
    () => puedeVerCanales(accesos.permisos, accesos.yo?.rolId ?? null, accesos.esAdmin),
    [accesos],
  );

  const permitidos = useMemo(
    () =>
      modulosPermitidos(
        [
          // El llenado del Tablero, pegado al Tablero y sólo para administradores.
          ...MODULOS.flatMap((m) => (m === "Tablero Comercial" && accesos.esAdmin ? [m, MOD_LLENADO] : [m])),
          ...(accesos.esAdmin || faltaMigracionAccesos ? [MOD_USUARIOS] : []),
          // Consumo y costos: sólo administradores, sin casilla para otros roles.
          ...(accesos.esAdmin ? [MOD_CONSUMO] : []),
          ...(verCanales ? [MOD_CANALES] : []),
        ],
        accesos.modulos,
        accesos.permisos,
        accesos.yo?.rolId ?? null,
        accesos.esAdmin,
      ),
    [accesos, faltaMigracionAccesos],
  );

  /*
   * Qué se puede hacer en Bases: subir una, y abrir una para ver qué trajo.
   *
   * Sale de las casillas «crear» y «editar» del rol, las mismas que dibuja
   * Usuarios y Roles. Va acá arriba y no dentro del módulo porque el botón de
   * subir está en dos pantallas —Bases y Clientes— y las dos tienen que
   * respetar la misma decisión; calcularlo dos veces sería tenerlo mal en una.
   *
   * Como todo lo de esta pantalla, ordena la vista y no protege nada: quien
   * manda es `public.puede()` en la base, que decide aunque nadie mire.
   */
  const casillas = useMemo(() => {
    const rolId = accesos.yo?.rolId ?? null;
    const de = (modulo: string) =>
      permisosDeModulo(accesos.permisos, rolId, accesos.esAdmin, modulo);
    return {
      bases: de(MOD_BASES),
      formularios: de(MOD_FORMULARIOS),
      /*
       * Programas y Clientes se resuelven acá por el mismo motivo que los
       * otros dos: el permiso lo decide el rol, no el hecho de ser dirección.
       *
       * Hasta ahora estas dos pantallas preguntaban `esAdmin` a secas, y por
       * eso el rol «Jefe de Ventas» tenía las casillas marcadas y no le
       * aparecía ningún botón.
       */
      programas: de(MOD_PROGRAMAS),
      clientes: de(MOD_CLIENTES),
      /*
       * Las partes del Tablero Comercial que cada rol puede llenar. Sólo
       * esconden los lápices: la base vuelve a decidir con
       * `puede_llenar_tablero()` en cada guardado.
       */
      tablero: {
        ver: de("tablero").ver,
        mk: de("tablero.mk").editar,
        ventas: de("tablero.ventas").editar,
        actividad: de("tablero.actividad").editar,
        metas: de("tablero.metas").editar,
      },
      /*
       * Las reglas del equipo en el Inbox, estrictas: sólo con la casilla
       * marcada en el rol. Sin fila no se ven, y ser administrador no alcanza
       * —se pidieron para el equipo de ventas—. Ver `ReglasDelEquipo`.
       */
      reglasDelInbox:
        rolId != null &&
        accesos.permisos.some((p) => p.rolId === rolId && p.modulo === "inbox.reglas" && p.ver),
      /*
       * «Copiar texto del CRM» (28/11/2026), estricta como la de arriba: sin
       * fila no se copia. Los administradores sí, siempre. Con la casilla se
       * quita el bloqueo de `SinCopiar` y del CSS (ver «puede-copiar» en
       * globals.css).
       */
      copiar:
        accesos.esAdmin ||
        (rolId != null &&
          accesos.permisos.some((p) => p.rolId === rolId && p.modulo === "copiar" && p.ver)),
    };
  }, [accesos]);

  /*
   * Si la pantalla abierta ya no está permitida, se cae a la primera que sí.
   *
   * Pasa de verdad: dirección destilda un módulo mientras alguien lo tiene
   * abierto, y en el siguiente refresco esa persona se queda mirando una
   * pantalla que su barra ya no ofrece, sin forma de volver salvo recargando.
   */
  useEffect(() => {
    if (permitidos.length === 0) return;
    if (!permitidos.includes(mod)) actions.setMod(permitidos[0]);
  }, [permitidos, mod, actions]);

  /**
   * Las reservas con el plazo corriendo.
   *
   * Se calculan de las mismas oportunidades que ya están en pantalla: no hay
   * una consulta aparte de recordatorios. Eso, además de ahorrar un viaje,
   * hace que cada quien vea recordatorios sólo de sus fichas sin una línea
   * escrita para conseguirlo —la base ya le manda nada más las suyas—.
   *
   * `hoy` se fija una vez y no se recalcula en cada dibujado: el número de
   * días es información que se lee, y que cambie sola mientras alguien la mira
   * es peor que quede un rato vieja. El refresco automático la pone
   * al día.
   */
  const [hoy] = useState(() => new Date());
  const recordatorios = recordatoriosDe(oportunidades, hoy, pospuestos);
  const urgentes = paraInterrumpir(recordatorios);

  /**
   * Los seguimientos que salieron de las notas.
   *
   * Estos sí vienen de una consulta aparte —son filas propias, no una lectura
   * de las oportunidades—, pero el reparto funciona igual: la vista respeta la
   * política de la ficha, así que a cada quien le llegan nada más los suyos.
   *
   * El día se toma en la hora de El Salvador y no en la del servidor: Netlify
   * trabaja en UTC, y a las siete de la tarde allá ya es mañana. Sin esto,
   * media tarde de cada día los recordatorios de hoy se leerían como vencidos.
   */
  /**
   * El número rojo de mensajes sin leer de la barra lateral.
   *
   * ==========================================================================
   * POR QUÉ LO CUENTA EL SERVIDOR Y NO SE SUMA ACÁ
   * ==========================================================================
   *
   * Porque se ve en TODAS las pantallas, y sumarlo acá obligaba a tener la
   * bandeja entera en la mano: cada hilo con sus marcas y cada mensaje con su
   * texto, sus reacciones y sus archivos. Las dos consultas más caras del CRM
   * —1.080 ms y 680 ms de promedio el 8 de octubre de 2026— pagadas por
   * alguien que está mirando el Pipeline y nada más quiere ver un número.
   *
   * `contarSinLeer()` pide sólo los hilos que tienen algo sin leer, y de ellos
   * una sola columna. Las reglas de qué cuenta —no las archivadas, no las
   * silenciadas, y personas (hilos) y no mensajes— están ahí, escritas una
   * sola vez.
   *
   * Cuando la bandeja SÍ está cargada se usa lo que ella dice, que es más
   * fresco: al marcar un hilo como leído, el número baja en el acto en vez de
   * esperar al próximo dibujado del servidor.
   */
  const sinLeer = perez.bandeja
    ? conversaciones
        .filter((c) => !c.archivada && !c.silenciada && esDelArea(area, c.vendedorId, academicas))
        // Personas, no mensajes (08/12/2026): un hilo con algo sin leer es uno.
        .reduce((s, c) => s + ((c.sinLeer ?? 0) > 0 ? 1 : 0), 0)
    : sinLeerDelArea(sinLeerAlDia ?? mensajesSinLeer, area, academicas);

  const pendientes = pendientesDe(seguimientos, hoyEnSalvador(hoy));

  /*
   * Los números rojos de la barra, todos juntos.
   *
   * Qué se cuenta y por qué está en `@/lib/avisos`, aparte de esta pantalla:
   * es una regla —«lo que está sin atender y vence hoy o ya venció»— y las
   * reglas se prueban mejor solas que a través de un navegador.
   */
  const avisos = avisosDeLaBarra({
    mensajesSinLeer: sinLeer,
    // Todas las de la pantalla, no sólo las de hoy: el globito tiene que
    // decir lo mismo que se ve al abrir el módulo. Las pospuestas las
    // descuenta `avisosDeLaBarra`, que es donde vive esa regla.
    reservas: recordatorios,
    seguimientos: pendientes,
    // La cartera fría. Se cuenta sobre TODAS las oportunidades y no sobre
    // `delTablero`, igual que la pantalla: lo que la base no manda no se
    // cuenta, y eso ya deja a cada asesora con lo suyo.
    frios: friosDe(oportunidades).length,
    autorizacionesPendientes,
    // Se apaga solo al abrir el módulo: `Notificaciones` marca lo visto, y el
    // próximo refresco de la pantalla trae el número ya en cero.
    actividadSinVer: mod === "Notificaciones" ? 0 : actividadSinVer,
  });
  const llamadasDeHoy = seguimientosParaInterrumpir(pendientes);

  /*
   * El aviso de que falta poco para una llamada agendada.
   *
   * Le salta a quien tiene que atenderla y a quien la agendó —pueden ser dos
   * personas distintas: la jefa agenda y la asesora atiende—. La regla vive en
   * `@/lib/avisoDeEvento`, aparte de esta pantalla, porque lo que puede fallar
   * es el reloj y eso se prueba mejor pasándole la hora que esperando diez
   * minutos con un navegador abierto.
   */
  const agenda = useAvisoDeEvento(
    eventos,
    { vendedorId: accesos.yo?.vendedorId ?? null },
    (evento) => {
      const o = oportunidades.find((x) => x.id === evento.oportunidadId);
      const tipo = catalogo.tiposEvento.find((t) => t.id === evento.tipoId);
      return `${tipo?.nombre ?? "Evento"} con ${o?.cliente ?? "un cliente"}`;
    },
  );

  // Cuando salta una alerta de la agenda nueva, suena el timbre del CRM (si
  // está prendido): la ventana emergente se ve, pero si la persona está en
  // otra pestaña hace falta oírla.
  const alertasAntes = useRef(0);
  const sonarCampanita = campanita.avisar;
  useEffect(() => {
    const ahora = agenda.pendientes.length;
    if (ahora > alertasAntes.current) sonarCampanita("mensaje");
    alertasAntes.current = ahora;
  }, [agenda.pendientes.length, sonarCampanita]);

  // La ventana emergente: sólo por lo de hoy y lo vencido, y una vez por día.
  const aviso = useAvisoDiario(
    "lac.reservas.visto",
    urgentes.length > 0 || llamadasDeHoy.length > 0,
  );

  return (
    <CatalogoProvider value={catalogo}>
      {/* Los envíos masivos siguen mientras se trabaja en cualquier módulo (08/12/2026). */}
      <EnviosEnSegundoPlano onVerEnvios={() => actions.setMod("Envíos")}>
      {!casillas.copiar && <SinCopiar />}

      {/*
        La llamada, encima de todo y fuera de cualquier pantalla.

        Va acá y no dentro de la bandeja a propósito: una llamada entra
        mientras alguien está en el Pipeline, en una ficha o en el Dashboard, y
        metida en la bandeja sólo la vería quien ya estaba mirando la bandeja
        —que es justamente quien menos falta le hace—.
      */}
      <Llamada
        llamada={llamadas.llamada}
        yo={{ usuarioId: accesos.yo?.id ?? null, vendedorId: accesos.yo?.vendedorId ?? null }}
        /*
         * El nombre sale del hilo si está a mano, y SI NO, DE LA PROPIA
         * LLAMADA.
         *
         * Antes salía sólo del hilo, y eso andaba porque la bandeja entera
         * estaba siempre cargada. Ahora no: en catorce de las quince pantallas
         * no está, y la tarjeta se habría quedado diciendo «Llamada entrante»
         * a secas justo cuando hay que decidir en segundos si atender.
         *
         * La fila de la llamada ya trae el nombre y el teléfono —se piden en
         * `useLlamadaEnVivo`—, así que no hace falta cargar nada: el hilo
         * primero, porque puede tener un nombre más nuevo, y la llamada
         * después.
         */
        nombreDeQuienLlama={
          hiloDeLaLlamada?.nombrePerfil ??
          llamadas.llamada?.nombre ??
          (() => {
            const tel = hiloDeLaLlamada?.telefono ?? llamadas.llamada?.telefono;
            return tel ? `+${tel}` : null;
          })()
        }
        nombreDelDueno={
          // El catálogo de asesoras sí lo ve todo el equipo, así que el dueño
          // de la llamada se puede nombrar aunque el hilo no se pueda ver.
          catalogo.vendedores.find((v) => v.id === llamadas.llamada?.vendedorId)?.nombre ?? null
        }
        haciendo={{ tecleoHaceMs: llamadas.tecleoHaceMs, arrastrando: llamadas.arrastrando }}
        pedido={pedidoDeLlamada}
        accent={accent}
        onSoltar={llamadas.soltar}
        onPoner={llamadas.poner}
        onVerHilo={abrirElHilo}
      />
      {MODO_UNIFICADO && <FranjaDeMarca />}
      <div
        className={casillas.copiar ? "lac puede-copiar" : "lac"}
        style={{ minHeight: "calc(100 * var(--vh, 1vh))", background: T.fondo, display: "flex" }}
      >
        {/*
          En el teléfono la barra lateral es un menú que se despliega con ☰
          (29/10/2026). Muestra los mismos módulos que en la computadora —los
          que permite el rol— y se cierra sola al elegir uno. Ver «TELÉFONO»
          en globals.css.
        */}
        {menuAbierto && (
          <div
            className="solo-telefono velo-del-menu"
            onClick={() => setMenuAbierto(false)}
            aria-hidden
          />
        )}
        <div className="barra-lateral" data-abierta={menuAbierto ? "si" : "no"}>
          <Sidebar
            accent={accent}
            mod={mod}
            userEmail={userEmail}
            rol={rol}
            nombre={accesos.yo?.nombre ?? null}
            modulos={permitidos}
            avisos={avisos}
            veAmbas={veAmbasMarcas}
            onSelect={(m) => {
              setMenuAbierto(false);
              actions.setMod(m);
            }}
          />
        </div>

        <main className="principal" style={{ flex: 1, minWidth: 0, padding: "24px 28px" }}>
          {process.env.NEXT_PUBLIC_ENTORNO === "pruebas" && (
            <p
              style={{
                margin: "0 0 16px",
                padding: "9px 14px",
                fontSize: 12.5,
                fontWeight: 600,
                borderRadius: 9,
                background: "var(--crm-resalte)",
                color: "var(--crm-ink)",
              }}
            >
              Entorno de pruebas. Lo que hagas acá no es la operación real.
            </p>
          )}

          <header
            className="encabezado"
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-end",
              marginBottom: 22,
              flexWrap: "wrap",
              gap: 12,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <button
                type="button"
                className="solo-telefono boton-del-menu"
                onClick={() => setMenuAbierto(true)}
                aria-label={t("Abrir el menú")}
                aria-expanded={menuAbierto}
                style={{
                  width: 40,
                  height: 40,
                  flexShrink: 0,
                  borderRadius: 9,
                  border: `1px solid ${T.border}`,
                  background: T.surface,
                  color: accent,
                  fontSize: 20,
                  lineHeight: 1,
                  position: "relative",
                }}
              >
                ☰
                {/* El punto rojo es el de mensajes sin leer: es lo que hace
                    falta saber desde el teléfono sin abrir el menú. */}
                {(avisos["Inbox"] ?? 0) > 0 && (
                  <span
                    aria-hidden
                    style={{
                      position: "absolute",
                      top: 6,
                      right: 6,
                      width: 8,
                      height: 8,
                      borderRadius: 4,
                      background: "#C0392B",
                    }}
                  />
                )}
              </button>
              <div>
              <p
                className="mono solo-escritorio"
                style={{
                  margin: "0 0 4px",
                  fontSize: 11,
                  letterSpacing: "0.1em",
                  color: accent,
                  textTransform: "uppercase",
                }}
              >
                {rol ? t(rol) : t("Sesión activa")}
              </p>
              <h1 className="dsp titulo-del-modulo" style={{ margin: 0, fontSize: 26, fontWeight: 700 }}>
                {t(mod)}
              </h1>
              </div>
            </div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 14,
                flexWrap: "wrap",
                justifyContent: "flex-end",
              }}
            >
              <p className="mono solo-escritorio" style={{ margin: 0, fontSize: 11.5, color: T.faint }}>
                {/* Los dados de baja no se cuentan: el pie dice con qué se está
                    trabajando ahora, no cuánta gente pasó por acá. */}
                {oportunidades.length} {t("oportunidades")} ·{" "}
                {activos(catalogo.vendedores).length}{" "}
                {t("vendedores")} · {catalogo.productos.length} {t("programas")}
              </p>
              {/* En el teléfono se recarga deslizando hacia abajo: el botón
                  ocupa el lugar de los íconos que sí hacen falta. */}
              <span className="solo-escritorio">
              <Actualizado
                en={refrescado}
                accent={accent}
                enVivo={enVivo}
                onRefrescar={() => router.refresh()}
              />
              </span>
              <Sonido
                encendido={campanita.encendido}
                bloqueado={campanita.bloqueado}
                accent={accent}
                ajustes={campanita.ajustes}
                onAlternar={campanita.alternar}
                onAjustar={campanita.cambiarAjuste}
              />
              <RelojRecordatorios
                lista={recordatorios}
                seguimientos={pendientes}
                accent={accent}
                onAbrirFicha={abrirFicha}
                onVerTodos={() => actions.setMod("Recordatorios")}
              />
              <Notificaciones accent={accent} catalogo={catalogo} onAbrirFicha={abrirFicha} />
            </div>
          </header>

          {faltaMigracionAccesos && mod === MOD_USUARIOS && (
            <p
              style={{
                margin: "0 0 14px",
                padding: "11px 14px",
                fontSize: 12.5,
                lineHeight: 1.5,
                borderRadius: 9,
                background: "#F6EEDC",
                color: "#7A5A12",
              }}
            >
              Las tablas de usuarios y roles todavía no existen. Corré la migración{" "}
              <code>supabase/migrations/20260730120000_usuarios_roles_permisos.sql</code>{" "}
              en Supabase → SQL Editor y recargá.
            </p>
          )}

          <AvisoDeVersionNueva />

          <SyncBanner
            loadError={loadError}
            syncError={syncError}
            vacio={!loadError && oportunidades.length === 0}
            onDismiss={actions.dismissSyncError}
          />

          {/*
            Lo que falló al pedir los datos de esta pantalla.

            Va aparte de `SyncBanner`, que habla de las oportunidades y de lo
            que se guarda. Acá el aviso es otro: la pantalla no se puede
            dibujar porque lo suyo no llegó, y recargar es lo que lo arregla.
          */}
          {errorPerezosos && (
            <p
              style={{
                margin: "0 0 14px",
                padding: "11px 14px",
                fontSize: 12.5,
                lineHeight: 1.5,
                borderRadius: 9,
                background: "#F8E6E6",
                color: "#8A2B2B",
              }}
            >
              {errorPerezosos}
            </p>
          )}

          {/*
            ======================================================================
            MIENTRAS LLEGA LO DE ESTA PANTALLA, NO SE DIBUJA LA PANTALLA
            ======================================================================

            La alternativa era dibujarla con las listas vacías y rellenar
            cuando llegue. Suena más suave y es peor: una bandeja sin hilos no
            se lee como «todavía no cargó» sino como «no hay conversaciones», y
            un Formularios vacío invita a crear uno que ya existe. Medio
            segundo de «Cargando…» es honesto; medio segundo diciendo que no
            hay nada, no.

            No pasa al entrar: el servidor manda los datos de la pantalla
            inicial ya armados. Esto se ve nada más al cambiar de pantalla a
            una que necesita algo que no estaba.
          */}
          {faltanDatos.length > 0 ? (
            <p style={{ fontSize: 13, color: T.muted, padding: "28px 2px" }}>Cargando…</p>
          ) : (
          <>
          {mod === "Dashboard" && (
            <Dashboard
              oportunidades={delTablero}
              accent={accent}
              proyeccion={{ puedeCambiarMeta: casillas.tablero.metas, completo: casillas.tablero.ver }}
            />
          )}

          {mod === "Tablero Comercial" && (
            <TableroComercial
              accent={accent}
              empresa={marca.nombre}
              permisos={casillas.tablero}
              miFicha={accesos.yo?.vendedorId ?? null}
            />
          )}

          {mod === MOD_LLENADO && accesos.esAdmin && <LlenadoTablero accent={accent} />}

          {mod === MOD_CONSUMO && accesos.esAdmin && <ConsumoCostos accent={accent} />}

          {mod === "Clientes" && (
            <Clientes
              oportunidades={oportunidades}
              importaciones={importaciones}
              etiquetas={etiquetas}
              esAdmin={accesos.esAdmin}
              area={area}
              puedeCompletarPauta={casillas.clientes.editar}
              puedeSubirBases={casillas.bases.crear}
              accent={accent}
              query={state.q}
              filtros={state.filtros}
              selected={state.sel}
              menu={state.menu}
              onQuery={actions.setQuery}
              onFiltro={actions.setFiltro}
              onToggleMenu={actions.toggleMenu}
              onSelect={actions.select}
              onLimpiar={actions.limpiarFiltros}
              onRefresh={() => router.refresh()}
              plantillas={plantillas.plantillas}
            />
          )}

          {mod === "Envíos" && (
            <Envios
              envios={envios}
              faltaMigracion={faltaMigracionEnvios}
              accent={accent}
              onRefrescar={() => router.refresh()}
            />
          )}

          {mod === "Inbox" && (
            <Inbox
              conversaciones={conversaciones}
              area={area}
              reglas={{
                ver: casillas.reglasDelInbox,
                miVendedorId: accesos.yo?.vendedorId ?? null,
              }}
              mensajes={mensajes}
              oportunidades={oportunidades}
              etiquetas={etiquetas}
              plantillas={plantillas.plantillas}
              canalesConectados={canalesConectados}
              faltaMigracion={faltaMigracionInbox}
              puedeResponder={puedeResponderWhatsapp}
              soloNotas={!accesos.esAdmin && rolActual?.soloSusEnvios === true}
              esAdmin={puedeDesbloquearAgente}
              abrirHilo={hiloAAbrir}
              onLlamar={
                puedeLlamarPorWhatsapp
                  ? (conversacionId) => {
                      cuantasVecesPidio.current += 1;
                      setPedidoDeLlamada({ conversacionId, n: cuantasVecesPidio.current });
                    }
                  : null
              }
              accent={accent}
              onRefrescar={refrescarBandeja}
              /*
               * La ficha se abre encima de la bandeja, sin irse a Clientes.
               *
               * Quien está atendiendo un chat abre la ficha para mirar un dato
               * —qué programa quería, cuánto le cotizaron— y tiene que volver
               * a contestar: cambiar de pantalla le cuesta perder el hilo
               * abierto y buscarlo otra vez entre todos. La ficha se dibuja
               * fuera de todos los módulos, así que alcanza con marcar cuál
               * está abierta. Es lo mismo que ya se hizo en el Pipeline.
               *
               * Acá llega la oportunidad, no el cliente, y por eso esto es una
               * línea. Antes llegaba el cliente y había que buscarle el lead
               * con una regla propia; cuando no lo encontraba —una persona de
               * WhatsApp sin lead abierto— la única salida era saltar a
               * Clientes, donde esa persona tampoco está porque esa pantalla
               * también lista oportunidades. La bandeja ya sabe cuál es el
               * lead de cada hilo: lo muestra debajo del nombre.
               */
              onVerFicha={actions.select}
            />
          )}

          {mod === "Bases" && (
            <Bases
              oportunidades={oportunidades}
              importaciones={importaciones}
              faltaMigracion={faltaMigracionBases}
              puedeAbrir={casillas.bases.editar}
              puedeSubir={casillas.bases.crear}
              esAdmin={accesos.esAdmin}
              accent={accent}
              onAbrir={(id) => actions.verEnClientes({}, id)}
              onRefrescar={() => router.refresh()}
            />
          )}

          {mod === "Pipeline" && (
            <Pipeline
              oportunidades={delTablero}
              accent={accent}
              drag={state.drag}
              over={state.over}
              onSetDrag={actions.setDrag}
              onSetOver={actions.setOver}
              onEditar={actions.editar}
              /*
               * La ficha se abre encima del tablero, sin irse a Clientes.
               *
               * Antes esto llamaba a `verEnClientes`, que cambia de pantalla.
               * Quien está trabajando el embudo abre una ficha para mirar un
               * dato y seguir moviendo tarjetas, y el salto le costaba dos
               * pasos cada vez: volver a Pipeline y reencontrar dónde estaba
               * —con la columna desplazada y el asesor elegido perdido—.
               *
               * `select` solo marca cuál está abierta. La ficha se dibuja
               * fuera de todos los módulos, así que aparece igual y el tablero
               * queda atrás, intacto.
               */
              onOpen={actions.select}
              puedeElegirAsesor={veTodoElEquipo}
              vendedorId={state.pipeVend}
              onVendedor={actions.setPipeVend}
              importaciones={importaciones}
              filtros={state.pipeFiltros}
              onFiltro={actions.setPipeFiltro}
              onLimpiar={actions.limpiarPipeFiltros}
              menu={state.menu}
              onToggleMenu={actions.toggleMenu}
            />
          )}

          {mod === "Calendario" && (
            <Calendario
              eventos={eventos}
              oportunidades={oportunidades}
              accent={accent}
              onRefresh={() => router.refresh()}
              onAbrirFicha={abrirFicha}
              miVendedorId={accesos.yo?.vendedorId ?? null}
            />
          )}

          {mod === "Equipos" && (
            <Equipos
              oportunidades={oportunidades}
              accent={accent}
              vend={state.vend}
              onSelectVend={actions.setVend}
              onOpen={(id) => actions.verEnClientes({}, id)}
              onVerTodos={(vendedorId) => actions.verEnClientes({ vendedor: vendedorId })}
              esAdmin={accesos.esAdmin}
              onRefrescar={() => router.refresh()}
              onVerSinAsignar={() => actions.verEnClientes({ vendedor: SIN_DUENO })}
            />
          )}

          {mod === MOD_CANALES &&
            (verCanales ? (
              <Canales accent={accent} />
            ) : (
              <p style={{ fontSize: 13, color: T.muted }}>
                Esta sección necesita el permiso de Canales.
              </p>
            ))}

          {mod === MOD_USUARIOS &&
            (accesos.esAdmin || faltaMigracionAccesos ? (
              <UsuariosRoles
                accesos={accesos}
                accent={accent}
                puedeCrearCuentas={puedeCrearCuentas}
                onRefresh={() => router.refresh()}
              />
            ) : (
              <p style={{ fontSize: 13, color: T.muted }}>
                Esta sección es solo para administradores.
              </p>
            ))}

          {mod === "Plantillas" && (
            <Plantillas
              estado={plantillas}
              accent={accent}
              onRefrescar={() => router.refresh()}
            />
          )}

          {mod === "Formularios" && (
            <Formularios
              formularios={formularios}
              faltaMigracion={faltaMigracionFormularios}
              puedeCrear={casillas.formularios.crear}
              puedeEditar={casillas.formularios.editar}
              accent={accent}
              onVerFicha={abrirFicha}
              onRefrescar={() => router.refresh()}
            />
          )}

          {mod === "Recordatorios" && (
            <Recordatorios
              lista={recordatorios}
              seguimientos={pendientes}
              faltaMigracion={faltaMigracionRecordatorios}
              faltaMigracionSeguimientos={faltaMigracionSeguimientos}
              puedeElegirAsesor={veTodoElEquipo}
              accent={accent}
              onAbrirFicha={abrirFicha}
              onRefrescar={() => router.refresh()}
            />
          )}

          {mod === "Fríos" && (
            /*
             * Mira TODAS las oportunidades, no `delTablero`.
             *
             * `delTablero` está recortado por el filtro «sólo los míos» de los
             * roles que lo tienen puesto, y acá eso sobra: la pantalla ya trae
             * su propio filtro por asesora, con el contador de cuántos le
             * tocan a cada una, que es justamente lo que se viene a mirar.
             * Aplicar los dos dejaría a la gerencia eligiendo entre asesoras y
             * viendo siempre la misma lista.
             *
             * Lo que no se puede saltear —y no se saltea— es lo que la base no
             * manda: una asesora recibe nada más sus leads, así que acá ve su
             * cartera y nada más, sin que esta pantalla tenga que saberlo.
             */
            <Frios
              oportunidades={oportunidades}
              puedeElegirAsesor={veTodoElEquipo}
              accent={accent}
              /* La ficha se abre ENCIMA de esta lista, como en el Pipeline y
                 en la bandeja, y no con `abrirFicha`, que salta a Clientes.
                 Acá importa más que en ningún lado: se entra a repasar una
                 cartera de cuarenta leads, y si abrir el primero cambiara de
                 pantalla habría que volver a Fríos y buscar dónde se iba
                 después de cada uno. */
              onAbrirFicha={actions.select}
            />
          )}

          {mod === "Notificaciones" && (
            <RegistroActividad
              accent={accent}
              catalogo={catalogo}
              usuarios={accesos.usuarios}
              esAdmin={accesos.esAdmin}
              onAbrirFicha={abrirFicha}
            />
          )}

          {mod === "Programas" && (
            <Programas
              oportunidades={oportunidades}
              accent={accent}
              categoria={state.categoria}
              onCategoria={actions.setCategoria}
              onVerLeads={(productoId, mes) =>
                actions.verEnClientes({ producto: productoId, mes })
              }
              permisos={casillas.programas}
              onRefrescar={() => router.refresh()}
            />
          )}

          {mod === "Autorizaciones" && (
            <Autorizaciones
              accent={accent}
              esAdmin={accesos.esAdmin}
              onAbrirFicha={abrirFicha}
            />
          )}

          {/* El manual: lo ven todos, y cada uno sólo los capítulos de lo que puede ver. */}
          {mod === "Manual CRM" && (
            <ManualCrm accent={accent} permitidos={permitidos} onIrA={(m) => actions.setMod(m)} />
          )}
          </>
          )}

          {seleccionada && (
            <ClienteDrawer
              oportunidad={seleccionada}
              etiquetas={etiquetas}
              // Enteros y no filtrados por el lead abierto: esta pantalla ya
              // los tiene, y la ficha cambia de lead sin volver a pedir nada.
              seguimientos={pendientes}
              todas={oportunidades}
              accent={accent}
              menu={state.menu}
              onToggleMenu={actions.toggleMenu}
              onEditar={actions.editar}
              onEditarCliente={actions.editarCliente}
              onClose={() => actions.select(null)}
              // Saltar de un lead al otro de la misma persona sin cerrar la
              // ficha: es lo que se hace apenas se ve que hay otro.
              onIrALead={(id) => actions.select(id)}
              // Ventas pidió ver el chat al lado de la ficha para ir llenando
              // los datos mientras lo leen. Sólo en el Pipeline.
              lateral={
                CON_CHAT_AL_LADO.has(mod) ? (
                  <ChatDeLaFicha
                    oportunidad={seleccionada}
                    conversaciones={conversaciones}
                    mensajes={mensajes}
                    oportunidades={oportunidades}
                    etiquetas={etiquetas}
                    plantillas={plantillas.plantillas}
                    canalesConectados={canalesConectados}
                    puedeResponder={puedeResponderWhatsapp}
              soloNotas={!accesos.esAdmin && rolActual?.soloSusEnvios === true}
              esAdmin={puedeDesbloquearAgente}
                    accent={accent}
                    onRefrescar={refrescarBandeja}
                    onLlamar={
                      puedeLlamarPorWhatsapp
                        ? (conversacionId) => {
                            cuantasVecesPidio.current += 1;
                            setPedidoDeLlamada({ conversacionId, n: cuantasVecesPidio.current });
                          }
                        : null
                    }
                    cargando={enCamino.includes("bandeja")}
                  />
                ) : undefined
              }
            />
          )}

          {aviso.mostrar && (
            <AvisoReservas
              lista={urgentes}
              seguimientos={llamadasDeHoy}
              accent={accent}
              onAbrirFicha={(id) => {
                abrirFicha(id);
                aviso.cerrar();
              }}
              onCerrar={aviso.cerrar}
            />
          )}

          {/*
            El aviso de agenda va en una esquina y no tapa la pantalla.

            A diferencia del de reservas —que salta una vez por día y es sobre
            plata—, éste puede saltar seis veces en una tarde y llega justo
            mientras alguien le está escribiendo a un cliente. Taparle la
            pantalla ahí le hace perder lo que estaba escribiendo.
          */}
          <AvisoDeAgenda
            avisos={agenda.pendientes}
            accent={accent}
            rotular={(a) => {
              const o = oportunidades.find((x) => x.id === a.evento.oportunidadId);
              const tipo = catalogo.tiposEvento.find((t) => t.id === a.evento.tipoId);
              const asesora = catalogo.vendedores.find((v) => v.id === a.evento.vendedorId);
              return {
                titulo: `${tipo?.nombre ?? "Evento"} con ${o?.cliente ?? "un cliente"}`,
                detalle:
                  [o?.producto, asesora?.nombre].filter(Boolean).join(" · ") || null,
                horario: horarioDelEvento(a.evento.iniciaEn, a.evento.duracionMin),
                color: tipo?.color ?? null,
              };
            }}
            onAbrirFicha={(id) => abrirFicha(id)}
            onDescartar={(a) => agenda.descartar(a.evento)}
          />

          {/* Click-away layer: any open dropdown closes when the page is clicked. */}
          {state.menu && (
            <div
              onClick={actions.closeMenu}
              style={{ position: "fixed", inset: 0, zIndex: 60 }}
            />
          )}
        </main>
      </div>
      </EnviosEnSegundoPlano>
    </CatalogoProvider>
  );
}
