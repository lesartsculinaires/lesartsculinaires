"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { llaveDeLaMarca } from "@/lib/marca/navegador";

import { IconoDeCanal } from "@/components/IconoDeCanal";
import { archivar, marcar, marcarLeida } from "@/app/whatsapp-actions";
import { AvisoDeReglas, BotonReglas } from "@/components/modules/ReglasDelEquipo";
import {
  aceptarSolicitud,
  buscarEnMensajes,
  abrirLeadDelHilo,
  asignar,
  enviarArchivo,
  historialDeConversacion,
  noEraLead,
  responderConversacion,
  urlsDeMedia,
  contactosDeMensajes,
  contestadasDelDia,
  type ContestadaDelDia,
} from "@/app/inbox-actions";
import {
  ACEPTA_ADJUNTOS,
  BALDE_WHATSAPP,
  CARPETA_SALIENTE,
  TOPE_DOCUMENTO_BYTES,
  revisarVideo,
} from "@/lib/whatsapp/adjuntos";
import { porQueFalloElServidor } from "@/lib/crm/fallaDelServidor";
import { porQueNoLlego } from "@/lib/whatsapp/porQueNoLlego";
import { cuantosPendientes, estaPendiente } from "@/lib/pendientes";
import type { ContactoCompartido } from "@/lib/whatsapp/contactos";
import { ContactoDelMensaje } from "@/components/modules/ContactoDelMensaje";
import { TelefonosDelMensaje } from "@/components/modules/TelefonosDelMensaje";
import { telefonosEnTexto } from "@/lib/telefonosEnTexto";
import { getBrowserClient } from "@/lib/supabase/browser";
import { useCatalogo } from "@/lib/catalog";
import { T, softer } from "@/lib/theme";
import { insertarEnCursor } from "@/lib/texto";
import { alternarMarca, textoPlano, type Marca } from "@/lib/formatoDeWhatsapp";
import { enSalvador } from "@/lib/format";
import { pedirPermisoDeLlamada } from "@/app/llamadas-actions";
import { canalDe, tituloDeHilo } from "@/lib/canales";
import {
  comoSeExplica,
  comoSeLlamaElBoton,
  queOfrecer,
} from "@/lib/permisoDeLlamada";
import { coincideHilo, hayBusqueda } from "@/lib/buscarEnBandeja";
import { AccionesDelHilo } from "@/components/modules/AccionesDelHilo";
import { ModoDelAgente } from "@/components/modules/ModoDelAgente";
import { useMarca } from "@/components/marca/MarcaContexto";
import { revisarSolicitudesOcultas, type RevisionOcultas } from "@/app/ocultas-actions";
import { CLAVE_ACADEMICO, CanalesDeLaBandeja } from "@/components/modules/CanalesDeLaBandeja";
import { esDelArea, type Area } from "@/lib/areas";
import { GrabadorDeVoz } from "@/components/modules/GrabadorDeVoz";
import { ReaccionesDelMensaje } from "@/components/modules/ReaccionesDelMensaje";
import { SelectorEmoji } from "@/components/ui/SelectorEmoji";
import { BarraDeFormato, BOTONES } from "@/components/ui/BarraDeFormato";
import { TextoConFormato } from "@/components/ui/TextoConFormato";
import { EstadoDelLead } from "@/components/modules/EstadoDelLead";
import { EtiquetasConversacion } from "@/components/modules/EtiquetasConversacion";
import { marcarConversacion } from "@/app/etiquetas-actions";
import { MandarPlantilla } from "@/components/modules/MandarPlantilla";
import { NuevoChat } from "@/components/modules/NuevoChat";
import { DeDondeVino } from "@/components/modules/DeDondeVino";
import { EntrenamientoMathieu, MORADO } from "@/components/modules/EntrenamientoMathieu";
import { resumenEntrenamiento, type ResumenEntrenamiento } from "@/app/entrenamiento-actions";
import { ConocimientosMathieu } from "@/components/modules/ConocimientosMathieu";
import { resumenConocimientos, type ResumenConocimientos } from "@/app/conocimientos-actions";
import { CitaMensaje } from "@/components/modules/CitaMensaje";
import { MediaMensaje } from "@/components/modules/MediaMensaje";
import { VisorArchivo } from "@/components/ui/VisorArchivo";
import { AcuseDeMensaje } from "@/components/ui/AcuseDeMensaje";
import { COMO_SE_DICE, acuseDe } from "@/lib/acuses";
import { activosCon } from "@/lib/types";
import { hoyEnElSalvador } from "@/lib/reporte";
import type { Conversacion, Etiqueta, Mensaje, Oportunidad, Plantilla } from "@/lib/types";
import { useT } from "@/lib/i18n/idioma";
import {
  clientesDelEnvio,
  listasParaFiltrarLaBandeja,
  type OpcionDeFiltro,
} from "@/app/filtros-bandeja-actions";

/**
 * Un mensaje mandado desde esta pantalla, todavía provisorio o ya confirmado.
 *
 * `despuesDe` es el mayor `id` real que había en el hilo al apretar Enter. Sirve
 * para una sola cosa: reconocer, entre lo que llega del servidor, el eco de este
 * mismo envío si le gana a la confirmación. Un `id` mayor y con el mismo texto
 * sólo puede ser el suyo.
 */
type EnviadoAca = Mensaje & { despuesDe?: number };

/** Dónde queda el borrador del chat mientras se recarga la pestaña. */
const CLAVE_BORRADOR = llaveDeLaMarca("lac.inbox.borrador");

/** Cuántos chats se dibujan de una vez en la lista. Ver `filasDeLaLista`. */
const POR_PAGINA_DE_CHATS = 250;

interface Props {
  conversaciones: Conversacion[];
  mensajes: Mensaje[];
  faltaMigracion: boolean;
  /** False cuando el servidor no tiene token de WhatsApp: no se puede responder. */
  puedeResponder: boolean;
  /**
   * Rol de «solo sus envíos» (12/11/2026): no le escribe al cliente. La caja
   * queda en nota interna, sin plantillas ni «Nuevo chat». El servidor lo
   * frena igual (`puedeContestar`); esto es para que no lo intente.
   */
  soloNotas?: boolean;
  /**
   * Puede entrar a los chats del agente: dirección (17/12/2026) o un rol con
   * «Desbloquear agente para contestar» (19/12/2026). El nombre quedó del
   * principio, cuando era sólo dirección.
   *
   * Dirección (17/12/2026): entra siempre a los chats que atiende el agente.
   * Al resto del equipo esos chats se le bloquean hasta que el agente marca
   * «Necesita atención». El servidor lo frena igual (`lib/agente/bloqueo`).
   */
  esAdmin?: boolean;
  accent: string;
  /** Para mostrar la etapa y el estado reales del lead de cada conversación. */
  oportunidades: Oportunidad[];
  etiquetas: Etiqueta[];
  /** Para poder reabrir un hilo dormido. Sólo se ofrecen las aprobadas. */
  plantillas: Plantilla[];
  /** Qué canales tienen sus credenciales puestas en el servidor. */
  canalesConectados: Record<string, boolean>;
  /**
   * Volver a pedir los datos. Con el id de un hilo, sólo ese hilo —unos KB—;
   * sin id, la pantalla entera. Ver `parcheBandeja.ts`.
   */
  onRefrescar: (hilo?: number) => void;
  /**
   * Abre la ficha de un lead encima de la bandeja.
   *
   * Recibe la oportunidad, no el cliente, y eso es lo que arregla el salto a
   * Clientes. Quien sabe qué lead corresponde a cada hilo es esta pantalla
   * —ya lo calcula para mostrar la etapa y el estado—, así que resolverlo
   * afuera obligaba a repetir la búsqueda con otra regla, y cuando no
   * encontraba nada la única salida que le quedaba era cambiar de pantalla.
   */
  onVerFicha: (oportunidadId: number) => void;
  /**
   * Llamar por WhatsApp a la conversación abierta.
   *
   * La bandeja no llama: pide que se llame. El micrófono y la conexión de
   * audio viven en un solo lugar —el componente de la llamada— y no acá, que
   * es lo que evita terminar con dos llamadas abiertas y ninguna que se pueda
   * colgar. Nulo cuando el servidor no tiene las llamadas configuradas: ahí no
   * se muestra el botón, en vez de mostrarlo y que falle al apretarlo.
   */
  onLlamar: ((conversacionId: number) => void) | null;
  /**
   * Un hilo que hay que abrir apenas se entra a la bandeja.
   *
   * Lo usa «Ver el chat» de la tarjeta de llamada: quien está atendiendo una
   * llamada aprieta ahí para leer de qué venían hablando, y llegar a una
   * bandeja sin conversación elegida —que es lo que pasaba— le obliga a
   * buscarla en la lista con el cliente en la oreja.
   *
   * Va con un número de pedido y no sólo con el id porque el mismo hilo se
   * puede pedir dos veces seguidas: sin el número, el segundo pedido no se
   * distinguiría del primero y no volvería a abrirlo si mientras tanto la
   * persona cerró el hilo.
   */
  abrirHilo: { conversacionId: number; n: number } | null;
  /**
   * Sólo el hilo, sin la lista de conversaciones.
   *
   * Es como se dibuja a la izquierda de la ficha de un lead (`ChatDeLaFicha`):
   * ahí ya se sabe de quién es el chat, la lista sobra y el espacio es poco.
   * Se quita también lo que sale de la bandeja —«Ver ficha», el estado del
   * lead, que la ficha de al lado ya muestra— y no se guarda el borrador, que
   * es de la bandeja de verdad y no tiene que pisarlo.
   */
  soloHilo?: boolean;
  /**
   * El área de quien mira: sólo ve y cuenta los chats de su área. Null = las
   * dos, como la ve administración. Ver `@/lib/areas`.
   */
  area?: Area | null;
  /**
   * Las reglas del equipo de ventas: si se ven, y de quién es quien mira.
   * Null o `ver: false` = no se muestra nada. Ver `ReglasDelEquipo`.
   */
  reglas?: { ver: boolean; miVendedorId: number | null } | null;
}

/** Etiqueta legible de un mensaje sin texto. */
const ETIQUETA: Record<string, string> = {
  image: "📷 Foto",
  video: "🎥 Video",
  audio: "🎤 Nota de voz",
  document: "📄 Documento",
  sticker: "Sticker",
  location: "📍 Ubicación",
  contacts: "Contacto compartido",
  order: "🛒 Pedido del catálogo",
  request_welcome: "👋 Abrió el chat",
  system: "ℹ️ Aviso de WhatsApp",
  unknown: "⚠️ Mensaje que no se pudo recibir",
  unsupported: "⚠️ WhatsApp no deja recibir este tipo de mensaje acá",
  reaction: "Reacción",
  story_mention: "📸 Te mencionó en su historia",
  story_reply: "📸 Respondió a tu historia",
};

/**
 * El texto de la burbuja.
 *
 * Cuando el archivo se ve —la foto, el audio— la etiqueta «📷 Foto» sobra y
 * además confunde: parecería el mensaje. Se muestra sólo el pie de foto, si lo
 * hay. La etiqueta queda para cuando no hay nada que mostrar, que es el caso
 * de una ubicación, un sticker o un archivo que no se pudo bajar.
 */
const contenido = (m: Mensaje): string => {
  // Una llamada no es un mensaje que alguien escribió, y en un hilo de texto
  // hay que poder distinguirla de un vistazo: es lo que separa «me dijo que
  // no» de «no le contestamos el teléfono».
  if (m.tipo === "llamada") return `📞 ${m.texto ?? "Llamada"}`;
  if (m.texto) return m.texto;
  if (m.mediaRuta) return "";
  /*
   * Si el tipo no está en la tabla, se dice CUÁL es en vez de «Mensaje».
   *
   * Una burbuja que dice «Mensaje» y nada más deja a quien atiende sabiendo
   * que la persona mandó algo, sin saber qué y sin poder pedir que lo
   * arreglen. Con el nombre del tipo, el reporte se vuelve accionable —y Meta
   * agrega tipos nuevos cada tanto, así que esto va a volver a pasar—.
   */
  return ETIQUETA[m.tipo] ?? `Mensaje de tipo «${m.tipo}»`;
};

const hora = (iso: string) => enSalvador(new Date(iso), { hour: "2-digit", minute: "2-digit" });

const dia = (iso: string) => enSalvador(new Date(iso), { day: "2-digit", month: "short" });
/** La hora si fue hoy; si no, también el día. */
const horaCorta = (iso: string) =>
  dia(iso) === dia(new Date().toISOString()) ? hora(iso) : `${dia(iso)} ${hora(iso)}`;

/*
 * SEPARADORES DE FECHA (18/12/2026), como en WhatsApp: en la lista de chats y
 * dentro de la conversación, un renglón con el día cada vez que cambia.
 * Siempre en la hora de El Salvador, que es donde trabaja el equipo.
 */
/** El día en El Salvador, como clave comparable («2026-12-18»). */
const claveDeDia = (iso: string): string =>
  new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/El_Salvador" });
/** «Hoy», «Ayer» o «Martes 16 de diciembre» (con el año si no es este). */
function nombreDelDia(iso: string): string {
  const clave = claveDeDia(iso);
  const hoy = claveDeDia(new Date().toISOString());
  const ayer = claveDeDia(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());
  if (clave === hoy) return "Hoy";
  if (clave === ayer) return "Ayer";
  const mismoAnio = clave.slice(0, 4) === hoy.slice(0, 4);
  const texto = enSalvador(new Date(iso), {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(mismoAnio ? {} : { year: "numeric" }),
  });
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

/** El verde de los chats que lleva el agente IA (26/11/2026). */
/**
 * El renglón con el día: en la lista de chats, pegado a la izquierda; dentro
 * de la conversación, centrado como en WhatsApp.
 */
function SeparadorDeDia({ iso, texto, enHilo = false }: { iso?: string; texto?: string; enHilo?: boolean }) {
  const t = useT();
  const rotulo = texto ?? (iso ? t(nombreDelDia(iso)) : "");
  if (enHilo) {
    return (
      <div data-separador-dia={rotulo} role="separator" style={{ display: "flex", justifyContent: "center", margin: "10px 0" }}>
        <span
          style={{
            padding: "3px 10px",
            borderRadius: 8,
            background: T.surface,
            border: `1px solid ${T.border}`,
            color: T.muted,
            fontSize: 11,
            fontWeight: 600,
          }}
        >
          {rotulo}
        </span>
      </div>
    );
  }
  return (
    <div
      data-separador-dia={rotulo}
      role="separator"
      style={{
        position: "sticky",
        top: 0,
        zIndex: 1,
        padding: "5px 12px",
        background: T.paper,
        borderBottom: `1px solid ${T.border}`,
        color: T.muted,
        fontSize: 11,
        fontWeight: 700,
        letterSpacing: "0.02em",
      }}
    >
      {rotulo}
    </div>
  );
}

/**
 * Un pedazo del mensaje alrededor de la palabra buscada (18/12/2026), para que
 * en la fila se vea dónde aparece y no el comienzo de un mensaje largo.
 */
function recorteAlrededor(texto: string, termino: string): string {
  const sinTildes = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const plano = sinTildes(texto);
  const palabra = sinTildes(termino).trim().split(/\s+/)[0] ?? "";
  const donde = palabra ? plano.indexOf(palabra) : -1;
  if (donde <= 25) return texto;
  return "…" + texto.slice(donde - 25);
}

/** El color de los mensajes de la persona destacada (Alexandra / Raquel). */
const COLOR_DESTACADA = "#0E6B5C";

const AGENTE_VERDE = {
  fondo: "#E8F6EE",
  /** La fila abierta: el mismo verde, más fuerte, para que se note cuál es. */
  abierta: "#C9EBD7",
  raya: "#2E9E62",
  fuerte: "#1F8A52",
  texto: "#14532D",
} as const;

/** Horas desde el último mensaje entrante: define la ventana de WhatsApp. */
function horasDesdeEntrante(msgs: Mensaje[]): number | null {
  const ultimo = [...msgs].reverse().find((m) => m.direccion === "entrante");
  if (!ultimo) return null;
  return (Date.now() - new Date(ultimo.creadoEn).getTime()) / 3_600_000;
}

/**
 * ¿Se le puede escribir libremente a esta conversación?
 *
 * Cada red abre una ventana cada vez que la persona escribe, y NO duran lo
 * mismo: WhatsApp da 24 horas, Instagram y Messenger dan siete días cuando
 * contesta una persona de verdad —que en esta bandeja es siempre—. Cuánto dura
 * cada una está en `@/lib/canales`; acá sólo se cuenta.
 *
 * Hay dos formas de estar afuera y las dos importan:
 *
 *   escribió hace más de 24 horas   la ventana se cerró.
 *   nunca escribió                  nunca se abrió. Es el caso de un chat que
 *                                   abrimos nosotros desde «Nuevo chat».
 *
 * El segundo es el que se pasaba por alto: sin mensajes entrantes no hay horas
 * que contar, y tratar eso como «ventana abierta» mostraría el cuadro de texto
 * para que el mensaje falle recién en Meta, con un error que no explica nada.
 */
function ventanaAbierta(msgs: Mensaje[], horasDeLaVentana: number): boolean {
  const horas = horasDesdeEntrante(msgs);
  return horas != null && horas < horasDeLaVentana;
}

/**
 * Bandeja de WhatsApp.
 *
 * Dos columnas: los hilos a la izquierda, la conversación abierta a la
 * derecha. Un hilo sin cliente muestra «Crear lead», que es la decisión que
 * el sistema deja a una persona a propósito.
 */
export function Inbox({
  conversaciones,
  mensajes,
  faltaMigracion,
  puedeResponder,
  soloNotas = false,
  esAdmin = false,
  accent,
  oportunidades,
  etiquetas,
  plantillas,
  canalesConectados,
  onRefrescar,
  onVerFicha,
  onLlamar,
  abrirHilo,
  soloHilo = false,
  area = null,
  reglas = null,
}: Props) {
  const t = useT();
  const cat = useCatalogo();
  const [abierta, setAbierta] = useState<number | null>(null);

  const [verArchivadas, setVerArchivadas] = useState(false);
  const [verTodas, setVerTodas] = useState(false);
  const [soloSinAsignar, setSoloSinAsignar] = useState(false);
  /**
   * Sólo los hilos que esperan algo: sin leer, o marcados a mano.
   *
   * Sin esto había que recorrer red por red buscando el punto azul, y la
   * marcada a mano no se distinguía de las demás salvo por la negrita. Es el
   * filtro que más se usa en una jornada y no existía.
   */
  const [soloPendientes, setSoloPendientes] = useState(false);
  /** «Monitoreo Agente»: los chats con una alerta del agente sin atender. */
  const [soloMonitoreo, setSoloMonitoreo] = useState(false);
  /** «Solicitudes» (14/12/2026): primer mensaje de alguien nuevo por Instagram o Messenger, sin anuncio. */
  const [soloSolicitudes, setSoloSolicitudes] = useState(false);
  /*
   * Las vistas propias de Instagram (17/12/2026), como en la app: «General» es
   * todo Instagram junto —activas, solicitudes, ocultas y archivadas— para
   * revisar que no se pierda nadie, y «Solicitudes ocultas» las que Instagram
   * filtró como posible spam. Sólo con la sección de Instagram abierta.
   */
  const [vistaIg, setVistaIg] = useState<null | "general" | "ocultas">(null);
  /*
   * «Entrenamiento Mathieu» (27/11/2026): el chat fijo para enseñarle al
   * agente. `resumenEnt` dice si quien mira puede usarlo (Raquel, Alexandra y
   * los administradores; nadie más lo ve) y lo que lleva la fila; `entrenando` lo abre, a
   * pantalla completa, a veces con un chat y un mensaje ya elegidos.
   */
  const [resumenEnt, setResumenEnt] = useState<ResumenEntrenamiento | null>(null);
  const [entrenando, setEntrenando] = useState<null | { conversacionId: number; mensajeId: number } | "fijo">(null);
  const recargarResumenEnt = useCallback(() => {
    void resumenEntrenamiento().then(setResumenEnt).catch(() => setResumenEnt(null));
  }, []);
  useEffect(() => {
    if (!soloHilo) recargarResumenEnt();
  }, [soloHilo, recargarResumenEnt]);
  /*
   * «Conocimientos de Mathieu» (11/12/2026): lo que sabe el agente, para verlo
   * y corregirlo. Lo ven los mismos que el entrenamiento; la base lo decide.
   */
  const [resumenCon, setResumenCon] = useState<ResumenConocimientos | null>(null);
  const [conociendo, setConociendo] = useState(false);
  const recargarResumenCon = useCallback(() => {
    void resumenConocimientos().then(setResumenCon).catch(() => setResumenCon(null));
  }, []);
  useEffect(() => {
    if (!soloHilo) recargarResumenCon();
  }, [soloHilo, recargarResumenCon]);
  /** Null = sin filtrar por etiqueta. */
  const [porEtiqueta, setPorEtiqueta] = useState<number | null>(null);
  /** Null = todas las redes juntas, que es como se trabaja hoy. */
  /**
   * Qué secciones de canal están desplegadas. Vacío = se ve todo junto.
   *
   * --------------------------------------------------------------------------
   * POR QUÉ UN CONJUNTO Y NO «UNO O NINGUNO»
   * --------------------------------------------------------------------------
   *
   * Era `porCanal: string | null`: o un canal, o todos. Con las secciones
   * desplegables se pueden tener dos abiertas a la vez —WhatsApp e Instagram
   * mientras se espera una respuesta por las dos— y eso no se puede expresar
   * con un solo valor.
   *
   * Vacío quiere decir «Todos», que es como se entra. No es lo mismo que
   * «ninguno»: con las cuatro replegadas no se esconde nada, se ve la bandeja
   * mezclada de siempre.
   */
  const [abiertos, setAbiertos] = useState<ReadonlySet<string>>(() => new Set());

  /**
   * Despliega una sección y repliega las demás. `null` vuelve a «Todos».
   *
   * --------------------------------------------------------------------------
   * POR QUÉ SE ABRE UNA SOLA Y NO VARIAS
   * --------------------------------------------------------------------------
   *
   * La primera versión dejaba varias abiertas a la vez, y al probarla se vio
   * por qué no sirve: con dos o tres desplegadas la lista queda igual que
   * «Todos» —los mismos hilos mezclados— pero con tres secciones marcadas como
   * abiertas, así que la pantalla dice que estás filtrando cuando no estás
   * filtrando nada.
   *
   * Y rompía el gesto que la gente espera: tocar «Instagram» quiere decir
   * «mostrame Instagram», no «agregá Instagram a lo que ya estaba». La prueba
   * del banco lo tenía escrito desde antes —tocar una red deja la suya y se
   * lleva las otras— y fue la que lo puso en evidencia.
   *
   * Tocar la que ya está abierta la repliega y vuelve a «Todos», que es la
   * forma de salir sin tener que buscar el botón de «Todos».
   */
  const alternarCanal = useCallback((clave: string | null) => {
    setAbiertos((antes) => {
      if (clave == null || antes.has(clave)) return new Set<string>();
      return new Set([clave]);
    });
  }, []);
  /**
   * De qué asesora son los hilos que se están mirando. Null = de todas.
   *
   * Lo pidió la escuela para poder repasar la bandeja de una persona sin
   * leerla entera. Vive acá y no en `CrmApp` porque, a diferencia del tablero,
   * la bandeja no se abandona para ir a otra pantalla y volver: se entra, se
   * contesta y se sale.
   */
  const [porVendedor, setPorVendedor] = useState<number | null>(null);

  /*
   * Los chats de la gente de una base, o de quienes recibieron un envío masivo.
   *
   * Lo pidió la escuela el 27/10/2026 para el área académica: quien sube una
   * base y le manda un masivo tiene que poder ver juntas las respuestas, sin
   * que se le mezclen con el trabajo diario de ventas. No se esconde nada a
   * nadie: es un recorte de la lista de quien lo pone. Ver
   * `filtros-bandeja-actions.ts`.
   */
  const [listasDeFiltro, setListasDeFiltro] = useState<{
    bases: OpcionDeFiltro[];
    envios: OpcionDeFiltro[];
  } | null>(null);
  useEffect(() => {
    if (soloHilo) return;
    let vivo = true;
    listasParaFiltrarLaBandeja()
      .then((r) => vivo && setListasDeFiltro(r))
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, [soloHilo]);
  const [porBase, setPorBase] = useState<number | null>(null);

  /*
   * Los filtros plegados, para ver más chats.
   *
   * Pedido el 27/10/2026: con la asesora, el día, las redes y las etiquetas a
   * la vista, en una laptop la lista arrancaba por la mitad de la columna y se
   * veían seis nombres. Plegados queda la búsqueda y las pestañas de arriba;
   * lo que esté puesto se sigue aplicando y se dice en una línea.
   *
   * Se recuerda en este navegador: es una preferencia de cada persona, no un
   * dato del CRM. Si el navegador no deja guardar, arranca desplegado.
   */
  const [filtrosPlegados, setFiltrosPlegados] = useState(false);
  useEffect(() => {
    try {
      const guardado = localStorage.getItem("lac.inbox.filtrosPlegados");
      // En el teléfono arrancan plegados si la persona no eligió otra cosa:
      // ahí la lista entra en media pantalla.
      if (guardado === "1" || (guardado == null && window.matchMedia("(max-width: 760px)").matches)) {
        setFiltrosPlegados(true);
      }
    } catch {}
  }, []);
  const plegarFiltros = (plegar: boolean) => {
    setFiltrosPlegados(plegar);
    try {
      localStorage.setItem("lac.inbox.filtrosPlegados", plegar ? "1" : "0");
    } catch {}
  };
  const [porEnvio, setPorEnvio] = useState<number | null>(null);
  /** Las personas de la base: la que las creó y las que las sumó al unificar. */
  const clientesDeLaBase = useMemo(() => {
    if (porBase == null) return null;
    return new Set(
      oportunidades
        .filter((o) => o.importacionId === porBase || (o.bases ?? []).includes(porBase))
        .map((o) => o.clienteId),
    );
  }, [porBase, oportunidades]);
  const [delEnvio, setDelEnvio] = useState<{ id: number; ids: ReadonlySet<number>; error: string | null } | null>(null);
  useEffect(() => {
    if (porEnvio == null) return;
    let vivo = true;
    clientesDelEnvio(porEnvio)
      .then((r) => vivo && setDelEnvio({ id: porEnvio, ids: new Set(r.clienteIds), error: r.ok ? null : r.error }))
      .catch(() => vivo && setDelEnvio({ id: porEnvio, ids: new Set(), error: "No se pudo consultar el envío." }));
    return () => {
      vivo = false;
    };
  }, [porEnvio]);
  /** Null = sin filtro. Vacío mientras se consulta: mejor nada que la lista de otro envío. */
  const clientesDelEnvioPuesto: ReadonlySet<number> | null =
    porEnvio == null ? null : delEnvio?.id === porEnvio ? delEnvio.ids : new Set<number>();

  /*
   * «Contestadas el día»: las conversaciones que recibieron respuesta en una
   * fecha. Lo pidió la escuela el 14/10/2026 para que ventas vea qué contestó
   * cada una un día dado. Con una asesora elegida arriba, son las que contestó
   * ELLA ese día —no las que tiene asignadas—, que es la pregunta.
   */
  const [diaContestadas, setDiaContestadas] = useState<string | null>(null);
  const [contestadas, setContestadas] = useState<ContestadaDelDia[] | null>(null);
  const [errorContestadas, setErrorContestadas] = useState<string | null>(null);
  // Hoy cambia con cada respuesta: se vuelve a pedir cuando llega la bandeja nueva.
  const selloContestadas = diaContestadas === hoyEnElSalvador() ? conversaciones : null;
  useEffect(() => {
    if (!diaContestadas) {
      setContestadas(null);
      setErrorContestadas(null);
      return;
    }
    let vivo = true;
    setContestadas(null);
    contestadasDelDia(diaContestadas)
      .then((r) => {
        if (!vivo) return;
        setErrorContestadas(r.ok ? null : r.error);
        setContestadas(r.ok ? r.filas : []);
      })
      .catch(() => {
        if (vivo) {
          setErrorContestadas("No se pudo consultar ese día. Probá de nuevo.");
          setContestadas([]);
        }
      });
    return () => {
      vivo = false;
    };
  }, [diaContestadas, selloContestadas]);
  const contestadasIds = useMemo(() => {
    if (!diaContestadas || !contestadas) return null;
    return new Set(
      contestadas
        .filter((f) => porVendedor == null || f.vendedorId === porVendedor)
        .map((f) => f.conversacionId),
    );
  }, [diaContestadas, contestadas, porVendedor]);

  /** Lo que está filtrando la lista, dicho en palabras. Ver `filtrosPlegados`. */
  const filtrosPuestos = [
    ...[...abiertos].map((k) => (k === CLAVE_ACADEMICO ? t("Académico") : canalDe(k).nombre)),
    ...(porVendedor != null ? [cat.vendedores.find((v) => v.id === porVendedor)?.nombre ?? "una asesora"] : []),
    ...(porEtiqueta != null ? [etiquetas.find((e) => e.id === porEtiqueta)?.nombre ?? "una etiqueta"] : []),
    ...(porBase != null ? [`base «${listasDeFiltro?.bases.find((b) => b.id === porBase)?.nombre ?? porBase}»`] : []),
    ...(porEnvio != null ? [`envío «${listasDeFiltro?.envios.find((e) => e.id === porEnvio)?.nombre ?? porEnvio}»`] : []),
    ...(diaContestadas ? [`contestadas el ${diaContestadas.split("-").reverse().join("/")}`] : []),
  ];
  const [nuevoChat, setNuevoChat] = useState(false);
  const fotoRef = useRef<HTMLInputElement | null>(null);
  const [mandandoFoto, setMandandoFoto] = useState(false);
  /**
   * En qué va el envío, para poder decirlo.
   *
   * Con archivos chicos daba igual, pero veinte megas por una conexión de oficina son
   * bastantes segundos: un botón que dice «Enviando…» todo ese rato parece
   * colgado. Diciendo «Subiendo…» primero se entiende que está avanzando.
   */
  const [fase, setFase] = useState<"subiendo" | "enviando" | null>(null);
  /**
   * La foto elegida, esperando confirmación.
   *
   * Antes se mandaba en el mismo instante en que se elegía del disco. Elegir
   * la equivocada era mandársela al cliente sin ninguna pantalla de por medio,
   * y eso no se puede deshacer: del otro lado ya la vio.
   */
  const [porEnviar, setPorEnviar] = useState<{ archivo: File; url: string } | null>(null);
  const [notaElegida, setNota] = useState(false);
  /**
   * El selector de plantillas, abierto a mano con la ventana todavía ABIERTA.
   *
   * ==========================================================================
   * POR QUÉ HACE FALTA
   * ==========================================================================
   *
   * Las plantillas aparecían sólo cuando ya no se podía escribir libre: eran la
   * salida de emergencia de un callejón sin salida. Pero el equipo de ventas
   * las usa también dentro de las 24 horas —la invitación al workshop con su
   * imagen es la misma esté abierta o cerrada la ventana—, y ahí no había forma
   * de mandarlas desde el chat: había que armar un envío masivo de una persona.
   *
   * Cerrada la ventana el selector se sigue mostrando solo, porque ahí es
   * obligatorio y esconderlo detrás de un botón sería esconder la única salida.
   */
  const [plantillaAMano, setPlantillaAMano] = useState(false);
  const [texto, setTexto] = useState("");

  /*
   * El borrador sobrevive a una recarga.
   *
   * Cuando se publica una versión nueva del CRM hay que recargar, y recargar
   * borraba lo que la asesora estaba escribiendo y la sacaba del chat. Ahora el
   * chat abierto y el texto se guardan en esta pestaña (sessionStorage: no
   * sale de la computadora ni pasa a otras pestañas) y vuelven solos al
   * recargar, si no pasó más de una hora.
   */
  const recuperado = useRef(false);
  useEffect(() => {
    if (soloHilo) return;
    if (recuperado.current) return;
    recuperado.current = true;
    try {
      const guardado = JSON.parse(sessionStorage.getItem(CLAVE_BORRADOR) ?? "null") as
        | { abierta: number | null; texto: string; en: number }
        | null;
      if (!guardado || Date.now() - guardado.en > 60 * 60_000) return;
      if (guardado.abierta != null) setAbierta((a) => a ?? guardado.abierta);
      if (guardado.texto) setTexto((t) => t || guardado.texto);
    } catch {
      // Sin almacenamiento (ventana privada, bloqueado): se sigue sin borrador.
    }
  }, []);
  useEffect(() => {
    if (soloHilo || !recuperado.current) return;
    try {
      sessionStorage.setItem(CLAVE_BORRADOR, JSON.stringify({ abierta, texto, en: Date.now() }));
    } catch {
      // Idem: no guardar el borrador no impide trabajar.
    }
  }, [abierta, texto, soloHilo]);
  /**
   * Lo que se mandó desde esta pantalla, para dibujarlo SIN esperar a la base.
   *
   * ==========================================================================
   * POR QUÉ LA BURBUJA SALE ANTES QUE EL SERVIDOR
   * ==========================================================================
   *
   * El mensaje se mandaba, y la burbuja aparecía recién cuando terminaban DOS
   * cosas una tras otra: la acción del servidor —tres consultas seguidas— y el
   * refresco completo que se pedía a continuación. Entre cinco y ocho segundos
   * en una tarde cargada; 7,9 s medidos en el banco con la base a 700 ms por
   * consulta. En ese rato el texto seguía en el recuadro y el hilo no cambiaba:
   * parecía que no había salido, y el cliente ya lo tenía. Quien atendía
   * apretaba Enter otra vez y el cliente lo recibía dos veces.
   *
   * Pasó desde el 11 de septiembre con Gerencia, Jefatura y Ventas por igual.
   * El 3 de octubre, tres veces el mismo texto con 5,3 y 5,7 segundos de por
   * medio; el 8, tres veces a las 12:21, 12:22 y 12:22. Dos de cada uno, con
   * `wamid` distinto, que prueba que WhatsApp aceptó dos envíos y no que la
   * pantalla dibujó dos veces.
   *
   * Ahora, al apretar Enter el recuadro se vacía y la burbuja aparece EN ESE
   * INSTANTE, marcada «enviando». Cuando el servidor confirma, se cambia por la
   * verdadera —la que devuelve él, con su `id` de la base—.
   *
   * ==========================================================================
   * POR QUÉ NO SE VEN DOS BURBUJAS: EL `id`
   * ==========================================================================
   *
   * Al volver la confirmación la burbuja provisional se reemplaza por una con
   * el `id` real, y `delHilo` junta todo POR `id`. Cuando después llega la
   * misma por el refresco o el websocket, es la misma clave: se pisan, no se
   * suman. No se compara texto ni hora, que es como se terminan viendo dos
   * burbujas o perdiendo una.
   *
   * La única excepción es la ventana entre que el servidor ya guardó y la
   * confirmación vuelve —el websocket puede ganarle— y ahí `delHilo` esconde
   * la provisional, que es sólo cosmética: no puede perder nada.
   */
  const [enviadosAca, setEnviadosAca] = useState<EnviadoAca[]>([]);
  /** Para darle a cada burbuja provisional un `id` que no choque con uno real. */
  const contadorProvisorio = useRef(0);
  /**
   * Los envíos que van o esperan turno, por su texto.
   *
   * Es la red de abajo, no el mecanismo principal —el principal es que el
   * recuadro se vacía y no queda nada que reenviar—. Sirve para el caso en que
   * el segundo Enter llegue antes de que React redibuje: el texto todavía figura
   * en el recuadro, pero ya está en camino, y no se manda de nuevo.
   *
   * Un `useRef` y no un `useState` porque tiene que valer en el mismo instante.
   */
  const enCamino = useRef<Set<string>>(new Set());
  /**
   * La cola: de a un envío por vez, en el orden en que se escribieron.
   *
   * Hace falta desde que el recuadro se vacía al instante: la persona puede
   * escribir el siguiente mientras el primero todavía va, y dos acciones a la
   * vez pueden llegar a Meta en cualquier orden. Un cliente que lee «Gracias»
   * antes que «Hola» es un problema distinto, igual de feo.
   */
  const cola = useRef<Promise<void>>(Promise.resolve());
  /** El hilo que está a la vista AHORA, para saber si un fallo es de éste. */
  const hiloALaVista = useRef<number | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const finRef = useRef<HTMLDivElement | null>(null);
  /** Para meter el emoji donde está el cursor y no siempre al final. */
  const cajaTexto = useRef<HTMLTextAreaElement | null>(null);
  /** El grabador está ocupando la fila del mensaje. */
  const [grabando, setGrabando] = useState(false);
  /** Lo escrito en la barra de búsqueda de la lista de hilos. */
  const [busqueda, setBusqueda] = useState("");
  /** Se está mandando la solicitud de permiso para llamar. */
  const [pidiendoPermiso, setPidiendoPermiso] = useState(false);
  /** Se le está abriendo el lead a un hilo que no lo tenía. */
  const [abriendoLead, setAbriendoLead] = useState(false);
  /*
   * Abrir el hilo que pidió la tarjeta de llamada.
   *
   * Se sale de cualquier filtro puesto —archivadas, sin asignar, una etiqueta,
   * una red, una asesora— porque el hilo pedido puede no estar en lo que se
   * está mirando, y abrirlo sin que aparezca en la lista dejaría la pantalla
   * contradiciéndose. Pasa seguido con el de asesora: la llamada entra de un
   * lead que es de otra persona.
   */
  const ultimoPedido = useRef<number>(0);
  useEffect(() => {
    if (abrirHilo == null || abrirHilo.n <= ultimoPedido.current) return;
    ultimoPedido.current = abrirHilo.n;
    setAbierta(abrirHilo.conversacionId);
    setBusqueda("");
    setPorEtiqueta(null);
    setAbiertos(new Set());
    setPorVendedor(null);
    setSoloSinAsignar(false);
    setSoloPendientes(false); setSoloSolicitudes(false); setVistaIg(null);
    setVerArchivadas(false);
    setVerTodas(true);
  }, [abrirHilo]);
  const soft = softer(accent);

  /**
   * Cómo se llama en el CRM la persona de cada hilo.
   *
   * El nombre del CRM es por el que se busca más seguido: en la ficha dice
   * «María José Retana Hernández» y su WhatsApp dice «Majo». Sin esto, buscar
   * lo que se tiene a la vista no encontraría nada.
   */
  const nombreEnElCrm = useMemo(() => {
    const m = new Map<number, string>();
    for (const o of oportunidades) if (!m.has(o.clienteId)) m.set(o.clienteId, o.cliente);
    return (clienteId: number | null) => (clienteId == null ? null : m.get(clienteId) ?? null);
  }, [oportunidades]);

  /**
   * El lead de cada persona: el que abre la ficha desde acá.
   *
   * Una sola regla para toda la bandeja —la abierta más reciente, y si no hay
   * ninguna abierta la más reciente— y una sola lista, la que ya está en
   * pantalla. Cuando esto se resolvía afuera se usaba otra regla, «la primera
   * del arreglo», y el hilo podía estar mostrando la etapa de un lead mientras
   * «Ver ficha» abría otro.
   *
   * Devuelve null cuando esa persona no tiene ninguno. No es un error: es el
   * caso en que el webhook no llegó a abrirle el lead, y lo que corresponde
   * entonces es ofrecer abrirlo, no mandar a nadie a otra pantalla.
   */
  const leadDe = useMemo(() => {
    const m = new Map<number, Oportunidad>();
    for (const o of oportunidades) {
      const previo = m.get(o.clienteId);
      if (!previo) m.set(o.clienteId, o);
      else if (previo.fechaCierre != null && o.fechaCierre == null) m.set(o.clienteId, o);
    }
    return (clienteId: number | null) => (clienteId == null ? null : m.get(clienteId) ?? null);
  }, [oportunidades]);

  const buscando = hayBusqueda(busqueda);

  /*
   * PALABRAS CLAVE EN TODOS LOS MENSAJES (18/12/2026).
   *
   * Lo cargado en la bandeja alcanza para nombre, teléfono, @usuario, viñetas
   * y último mensaje. Para cualquier otra palabra dicha en la conversación
   * —«beca», «sábado», «comprobante»— se le pregunta a la base, un momento
   * después de que se deja de escribir. Por chat se guarda el mensaje que
   * coincide, para mostrarlo en la fila en vez del último.
   */
  const [coincidencias, setCoincidencias] = useState<Map<number, string>>(() => new Map());
  const [buscandoEnMensajes, setBuscandoEnMensajes] = useState(false);
  useEffect(() => {
    if (!buscando) {
      setCoincidencias(new Map());
      setBuscandoEnMensajes(false);
      return;
    }
    let vigente = true;
    setBuscandoEnMensajes(true);
    const espera = window.setTimeout(() => {
      void buscarEnMensajes(busqueda)
        .then((r) => {
          if (!vigente) return;
          setCoincidencias(new Map(r.resultados.map((x) => [x.conversacionId, x.texto])));
        })
        .catch(() => {})
        .finally(() => {
          if (vigente) setBuscandoEnMensajes(false);
        });
    }, 350);
    return () => {
      vigente = false;
      window.clearTimeout(espera);
    };
  }, [buscando, busqueda]);

  /** El nombre de cada viñeta, para que se pueda buscar por viñeta. */
  const nombreDeEtiqueta = useMemo(() => new Map(etiquetas.map((e) => [e.id, e.nombre])), [etiquetas]);

  /** Las fichas del área académica. Ver la sección «Académico». */
  const academicos = useMemo(
    () => new Set(cat.vendedores.filter((v) => v.academico).map((v) => v.id)),
    [cat.vendedores],
  );

  /*
   * Los chats del área de quien mira. Los contadores salen de acá, y la lista
   * también, salvo al buscar: un nombre se encuentra aunque sea de la otra
   * área, para no decirle a un cliente «no estás». Ver `@/lib/areas`.
   */
  const delArea = useMemo(
    () => (area == null ? conversaciones : conversaciones.filter((c) => esDelArea(area, c.vendedorId, academicos))),
    [conversaciones, area, academicos],
  );

  const lista = useMemo(
    () =>
      conversaciones
        .filter(
          (c) =>
            /*
             * Con algo escrito, los filtros se apagan.
             *
             * La escuela lo pidió como «buscar un cliente en todos los
             * canales», y son cuatro los filtros que estorban, no uno: red,
             * etiqueta, archivadas y sin asignar. Si la búsqueda los
             * respetara, no encontrar a alguien no querría decir que no está
             * —querría decir que está detrás de un filtro que nadie recuerda
             * haber puesto—, y eso es una respuesta falsa a una pregunta que
             * se hace con el cliente al teléfono.
             *
             * Al borrar el texto, los filtros vuelven a mandar.
             */
            (buscando ||
              (vistaIg === "general" && c.canal === "instagram" && esDelArea(area, c.vendedorId, academicos)) ||
              (vistaIg === "ocultas" && c.canal === "instagram" && c.solicitudOculta === true) ||
              (vistaIg == null &&
              // `verTodas` ignora el archivado: es «todos los chats», que es
              // distinto de las activas y de las archivadas por separado.
              // Con un día elegido manda el día: una conversación contestada
              // ese día cuenta aunque después se haya archivado, y la asesora
              // elegida es quien contestó, no a quién está asignada.
              (esDelArea(area, c.vendedorId, academicos) &&
              (contestadasIds != null
                ? contestadasIds.has(c.id)
                : (verTodas || c.archivada === verArchivadas) &&
                  /*
                   * Las solicitudes viven en su pestaña (14/12/2026): fuera de
                   * «Activas» y de las demás de trabajo hasta que alguien las
                   * acepta o les contesta. «Todas» y «Archivadas» las muestran.
                   */
                  (soloSolicitudes ? c.solicitud === true && c.solicitudOculta !== true : verTodas || verArchivadas || c.solicitud !== true) &&
                  (!soloSinAsignar || c.vendedorId == null) &&
                  (!soloPendientes || estaPendiente(c)) &&
                  (!soloMonitoreo || c.alertaAgente != null) &&
                  (porVendedor == null || c.vendedorId === porVendedor)) &&
                (abiertos.size === 0 ||
                  (abiertos.has(CLAVE_ACADEMICO)
                    ? c.vendedorId != null && academicos.has(c.vendedorId)
                    : abiertos.has(c.canal))) &&
                (porEtiqueta == null || c.etiquetaIds.includes(porEtiqueta)) &&
                (clientesDeLaBase == null || (c.clienteId != null && clientesDeLaBase.has(c.clienteId))) &&
                (clientesDelEnvioPuesto == null ||
                  (c.clienteId != null && clientesDelEnvioPuesto.has(c.clienteId)))))) &&
            (!buscando ||
              coincidencias.has(c.id) ||
              coincideHilo(
                c,
                busqueda,
                nombreEnElCrm(c.clienteId),
                c.etiquetaIds.map((id) => nombreDeEtiqueta.get(id)),
              )),
        )
        /*
         * Las fijadas arriba, el resto por actividad.
         *
         * El orden por actividad lo trae la consulta y sigue valiendo para
         * todo lo demás; acá sólo se levantan las fijadas. `sort` sobre una
         * copia —`filter` ya devolvió una— así que no se toca el arreglo que
         * llegó por props.
         *
         * Sin esto, fijar no serviría de nada: el lead que se está trabajando
         * hoy pero no escribe desde ayer queda debajo de cualquier consulta
         * nueva que no importa, que es justo el problema que fijar resuelve.
         */
        .sort((a, b) => Number(b.fijada) - Number(a.fijada)),
    [conversaciones, verArchivadas, verTodas, soloSinAsignar, soloPendientes, soloMonitoreo, soloSolicitudes, vistaIg, porVendedor, abiertos, porEtiqueta, buscando, busqueda, coincidencias, nombreDeEtiqueta, nombreEnElCrm, contestadasIds, clientesDeLaBase, clientesDelEnvioPuesto, academicos, area],
  );

  /** Cuántos hilos hay de cada red, para la fila de pestañas. */
  /*
   * La sección «Académico»: los chats asignados a una ficha académica (hoy,
   * Sussy). Pedido el 28/10/2026. Ver `CanalesDeLaBandeja`.
   */
  const deAcademico = useMemo(() => {
    // Con un área puesta no hace falta: ventas no ve lo académico, y para
    // académico la bandeja entera ya es esa sección.
    if (academicos.size === 0 || area != null) return null;
    let total = 0;
    let sinLeer = 0;
    for (const c of conversaciones) {
      if (c.archivada || c.vendedorId == null || !academicos.has(c.vendedorId)) continue;
      total += 1;
      if (estaPendiente(c)) sinLeer += 1;
    }
    return { total, sinLeer };
  }, [conversaciones, academicos, area]);

  const porRed = useMemo(() => {
    const m: Record<string, number> = {};
    for (const c of delArea) {
      if (c.archivada) continue;
      m[c.canal] = (m[c.canal] ?? 0) + 1;
    }
    return m;
  }, [delArea]);

  /**
   * Cuántos hilos tienen algo sin ver, por red.
   *
   * Suma dos cosas que para quien atiende son la misma: los mensajes que entró
   * el cliente y nadie abrió, y los hilos que alguien marcó a mano como no
   * leídos para volver después. El porqué está en `CanalesDeLaBandeja`.
   */
  const sinLeerPorRed = useMemo(() => {
    const m: Record<string, number> = {};
    for (const c of delArea) {
      if (c.archivada) continue;
      if (estaPendiente(c)) m[c.canal] = (m[c.canal] ?? 0) + 1;
    }
    return m;
  }, [delArea]);

  /** Hay conversaciones de más de una red: recién ahí sirve marcarlas. */
  const variasRedes = Object.keys(porRed).length > 1;

  /** Lo que no es solicitud: lo que cuentan las pestañas de trabajo. */
  const sinSolicitudes = useMemo(() => delArea.filter((c) => c.solicitud !== true), [delArea]);

  const sinAsignar = useMemo(
    () => sinSolicitudes.filter((c) => !c.archivada && c.vendedorId == null).length,
    [sinSolicitudes],
  );

  /** Cuántos hilos activos esperan algo. Es el número de la pestaña. */
  const pendientes = useMemo(() => cuantosPendientes(sinSolicitudes), [sinSolicitudes]);

  /** Cuántas solicitudes esperan que alguien las acepte o les conteste. */
  const solicitudes = useMemo(
    () => delArea.filter((c) => !c.archivada && c.solicitud === true && c.solicitudOculta !== true).length,
    [delArea],
  );
  /** Las ocultas de Instagram que nadie aceptó todavía. */
  const ocultas = useMemo(
    () => conversaciones.filter((c) => c.canal === "instagram" && c.solicitudOculta === true).length,
    [conversaciones],
  );
  /** La sección de Instagram, sola, está abierta: ahí van sus vistas propias. */
  const soloInstagram = abiertos.size === 1 && abiertos.has("instagram");
  useEffect(() => {
    if (!soloInstagram) setVistaIg(null);
  }, [soloInstagram]);

  /*
   * Al abrir Instagram se le piden a Meta las ocultas (el servidor no vuelve a
   * preguntar si lo hizo hace menos de diez minutos). Si trajo chats nuevos,
   * se recarga la bandeja para que aparezcan.
   */
  const [revisionOcultas, setRevisionOcultas] = useState<RevisionOcultas | null>(null);
  const [buscandoOcultas, setBuscandoOcultas] = useState(false);
  const refrescarOcultasRef = useRef(onRefrescar);
  refrescarOcultasRef.current = onRefrescar;
  const buscarOcultas = useCallback((forzar: boolean) => {
    setBuscandoOcultas(true);
    void revisarSolicitudesOcultas(forzar)
      .then((r) => {
        setRevisionOcultas(r);
        if (r.nuevas > 0 || forzar) refrescarOcultasRef.current();
      })
      .catch(() => {})
      .finally(() => setBuscandoOcultas(false));
  }, []);
  useEffect(() => {
    if (soloInstagram) buscarOcultas(false);
  }, [soloInstagram, buscarOcultas]);
  /** La pestaña se ofrece donde hay Instagram o Messenger. */
  const hayRedesDeMeta = useMemo(
    () => solicitudes > 0 || delArea.some((c) => c.canal === "instagram" || c.canal === "messenger"),
    [delArea, solicitudes],
  );

  /** Cuántos chats tienen una alerta del agente sin atender. */
  const conAlerta = useMemo(
    () => delArea.filter((c) => !c.archivada && c.alertaAgente != null).length,
    [delArea],
  );

  const actual = useMemo(
    () => conversaciones.find((c) => c.id === abierta) ?? null,
    [conversaciones, abierta],
  );

  /*
   * CHAT BLOQUEADO POR EL AGENTE (17/12/2026).
   *
   * Mientras el agente de IA lleva el chat, la asesora no le escribe al
   * cliente: el agente vende hasta cerrar. Se desbloquea cuando el agente pone
   * la viñeta «Necesita atención» (necesita ayuda o llegó un comprobante que
   * no puede validar). Dirección entra siempre. La asesora puede dejar notas
   * internas. Ver `lib/agente/bloqueo.ts`.
   */
  const idAtencion = useMemo(
    () => etiquetas.find((e) => e.nombre.trim().toLowerCase() === "necesita atención")?.id ?? null,
    [etiquetas],
  );
  // Sin la viñeta en la marca no se bloquea: no habría cómo desbloquear.
  const bloqueadoPorAgente =
    !esAdmin &&
    idAtencion != null &&
    actual?.agenteActivo === true &&
    !actual.etiquetaIds.includes(idAtencion);
  /** Sólo notas: por el rol, o porque el agente tiene el chat. */
  const soloNotasAqui = soloNotas || bloqueadoPorAgente;
  const nota = soloNotasAqui || notaElegida;

  /*
   * En el teléfono, lo de arriba del chat —asesora, llamar, abrir lead, el
   * estado del lead, las etiquetas— se pliega detrás de «⋯» para que la
   * conversación tenga la pantalla, como en WhatsApp. Cada chat abre plegado.
   */
  const [detallesEnTelefono, setDetallesEnTelefono] = useState(false);
  useEffect(() => setDetallesEnTelefono(false), [abierta]);
  /*
   * En una laptop de pantalla baja (18/12/2026) la etapa, el estado y las
   * viñetas se pliegan detrás de «Etapa y etiquetas ▾» para que los mensajes
   * tengan lugar. Lo que se elija queda en esta computadora para todos los
   * chats. En un monitor grande y en el teléfono no se usa (ver globals.css).
   */
  const [detallesEnLaptop, setDetallesEnLaptop] = useState(false);
  useEffect(() => {
    try {
      setDetallesEnLaptop(localStorage.getItem("crm.detalles-del-hilo") === "si");
    } catch {
      /* sin almacenamiento: plegado */
    }
  }, []);
  const cambiarDetallesEnLaptop = () =>
    setDetallesEnLaptop((v) => {
      try {
        localStorage.setItem("crm.detalles-del-hilo", v ? "no" : "si");
      } catch {
        /* sin almacenamiento */
      }
      return !v;
    });

  /*
   * El historial de un hilo que quedó fuera de la ventana de la bandeja.
   *
   * La bandeja trae los últimos 4.000 mensajes de todas las conversaciones
   * juntas. Alcanza de sobra para lo que se está trabajando, y deja afuera un
   * hilo que lleva meses callado: al abrirlo se vería vacío, como si nunca se
   * hubiera hablado con esa persona.
   *
   * ==========================================================================
   * ANTES SE PEDÍA SÓLO SI EL HILO ESTABA VACÍO, Y ESO NO ALCANZABA
   * ==========================================================================
   *
   * La condición era «cero mensajes cargados». Parecía suficiente: si algo del
   * hilo entró en la ventana, se supuso que había entrado todo.
   *
   * No es así. La ventana es de los últimos mensajes de la bandeja ENTERA, sin
   * mirar de qué hilo son, así que corta hilos por la mitad: los de hoy entran
   * y los de la semana pasada no. Un hilo con dos mensajes recientes no cuenta
   * como vacío, no se pedía nunca, y el historial anterior no aparecía jamás.
   *
   * Es lo que reportó la escuela: «los mensajes anteriores no aparecen», con la
   * plantilla de hoy y la respuesta del cliente a la vista y nada más atrás.
   *
   * Ahora se pide SIEMPRE al abrir un hilo, y lo que llega se UNE con lo que
   * haya en la ventana en vez de reemplazarlo: la unión es la que conserva los
   * mensajes que entran en vivo mientras uno está mirando la conversación.
   */
  const [traidos, setTraidos] = useState<Record<number, Mensaje[]>>({});

  const delHilo = useMemo(() => {
    if (abierta == null) return [];
    const enLaVentana = mensajes.filter((m) => m.conversacionId === abierta);
    const delServidor = traidos[abierta];
    const mios = enviadosAca.filter((m) => m.conversacionId === abierta);

    // Todavía no llegó el historial ni mandé nada: se dibuja lo que hay, que es
    // lo que permite que el hilo aparezca al instante.
    if (!delServidor && mios.length === 0) return enLaVentana;

    /*
     * Unidos por id, y manda el servidor.
     *
     * Van de menos a más fiable, porque el último que escribe una clave gana:
     * lo que mandé yo desde esta pantalla, después el historial traído, y por
     * último lo de la ventana. Los de la ventana son más nuevos en el sentido
     * que importa: si un acuse cambió el estado de un mensaje —«enviado» a
     * «leído»— o si le pusieron una reacción, eso llegó por ahí.
     *
     * Y por eso no hay doble burbuja: lo que mandé, una vez confirmado, tiene
     * el `id` de la base, y cuando el refresco trae el mismo mensaje es la misma
     * clave. Se pisa, no se suma.
     */
    const porId = new Map<number, Mensaje>();
    for (const m of mios) porId.set(m.id, m);
    for (const m of delServidor ?? []) porId.set(m.id, m);
    for (const m of enLaVentana) porId.set(m.id, m);

    /*
     * Una provisoria se esconde si el servidor ya trajo ESE mismo mensaje.
     *
     * Pasa si el websocket le gana a la confirmación: el refresco llega con el
     * mensaje real mientras la acción todavía no volvió, y por un instante
     * habría las dos. Es la única forma de ver doble, y se ve igual que el
     * defecto que se está curando aunque en la base haya uno solo.
     *
     * Se reconoce por tres cosas juntas —mismo texto, mismo tipo de mensaje y un
     * `id` mayor que el último que había al mandar—. Un `id` posterior con el
     * mismo texto sólo puede ser el eco de este envío. Y esto sólo esconde a la
     * PROVISORIA, que es cosmética: no puede hacer desaparecer un mensaje real.
     */
    const reales = [...porId.values()].filter((m) => m.id > 0);
    const visibles = [...porId.values()].filter((m) => {
      if (m.id > 0) return true;
      const t = m as EnviadoAca;
      return !reales.some(
        (r) =>
          r.id > (t.despuesDe ?? 0) &&
          r.direccion === "saliente" &&
          r.privado === t.privado &&
          r.texto === t.texto &&
          // Un mensaje ya confirmado de los míos no es un eco: es el mío.
          !mios.some((x) => x.id === r.id && x.id > 0 && x !== t),
      );
    });

    // En orden de conversación, que es como se dibuja. El id desempata los que
    // caen en el mismo instante, como los de una misma campaña.
    return visibles.sort(
      (a, b) =>
        // Las provisorias van siempre al final: son lo último que se escribió.
        Number(a.id < 0) - Number(b.id < 0) ||
        a.creadoEn.localeCompare(b.creadoEn) ||
        a.id - b.id,
    );
  }, [mensajes, abierta, traidos, enviadosAca]);

  /*
   * Cuál es el hilo que se ve, para quien vuelve de una acción que tardó.
   *
   * Si el envío falla cuando ya se cambió de hilo, el texto NO puede volver al
   * recuadro: caería en la conversación equivocada, y la próxima persona a la
   * que se le escriba lo recibiría.
   */
  useEffect(() => {
    hiloALaVista.current = abierta;
  }, [abierta]);

  useEffect(() => {
    if (abierta == null) return;
    // Ya se pidió el de este hilo: lo nuevo entra por la ventana y se une
    // arriba, así que no hace falta volver a pedirlo al cambiar de hilo y
    // volver.
    if (traidos[abierta]) return;

    let vigente = true;
    void historialDeConversacion(abierta).then((r) => {
      // Si mientras tanto se cambió de hilo, lo que llegó ya no es de acá.
      if (vigente && r.ok) setTraidos((v) => ({ ...v, [abierta]: r.mensajes }));
    });
    return () => {
      vigente = false;
    };
  }, [abierta, traidos]);

  /**
   * Las direcciones firmadas de los archivos del hilo abierto.
   *
   * Se piden al abrir la conversación y no al cargar la bandeja: firmar
   * cientos de archivos que nadie va a mirar es trabajo tirado, y para cuando
   * alguien llegara a ese hilo las firmas ya habrían caducado.
   */
  const [urls, setUrls] = useState<Record<string, string>>({});

  /**
   * Los contactos compartidos del hilo abierto.
   *
   * Se piden aparte del hilo porque salen de `mensajes.payload` —el cuerpo
   * entero que mandó Meta— y la consulta de la bandeja trae hasta cuatro mil
   * mensajes: sumarlo ahí multiplicaría lo que viaja en cada refresco para un
   * dato que aparece en uno de cada mil. Es el mismo criterio que las
   * direcciones firmadas de los archivos.
   */
  const [contactos, setContactos] = useState<Record<number, ContactoCompartido[]>>({});

  useEffect(() => {
    const ids = delHilo.filter((m) => m.tipo === "contacts").map((m) => m.id);

    if (ids.length === 0) {
      setContactos({});
      return;
    }

    let vigente = true;
    void contactosDeMensajes(ids).then((r) => {
      if (vigente) setContactos(r);
    });
    return () => {
      vigente = false;
    };
  }, [delHilo]);

  useEffect(() => {
    const rutas = delHilo
      .map((m) => m.mediaRuta)
      .filter((r): r is string => r != null);

    if (rutas.length === 0) {
      setUrls({});
      return;
    }

    let vigente = true;
    void urlsDeMedia(rutas).then((r) => {
      if (vigente) setUrls(r);
    });
    return () => {
      vigente = false;
    };
    // Se rehace cuando cambia el hilo o le llega un mensaje nuevo con archivo.
  }, [delHilo]);

  // Al abrir un hilo se baja al último mensaje: nadie quiere empezar a leer
  // por arriba una conversación de tres semanas.
  useEffect(() => {
    finRef.current?.scrollIntoView({ block: "end" });
  }, [abierta, delHilo.length]);

  /*
   * Abrirla es haberla leído.
   *
   * Depende del id y del número, no del objeto ni de `onRefrescar`: los dos
   * se rearman en cada dibujado, y con ellos esto se disparaba dos veces por
   * hilo —medido el 27/10/2026: abrir un chat sin leer bajaba 15 MB—.
   */
  /** La marca de esta pantalla: decide si hay botón de modos del agente. */
  const marcaDelChat = useMarca();
  const refrescarRef = useRef(onRefrescar);
  refrescarRef.current = onRefrescar;
  const idActual = actual?.id ?? null;
  const sinLeerActual = actual?.sinLeer ?? 0;
  /*
   * También con la marca «pendiente» y el contador en cero (04/12/2026).
   *
   * Pasa cuando se le manda algo al cliente después de marcarla —un masivo,
   * por ejemplo—: el envío pone `sin_leer` en cero y la marca queda. Mirando
   * sólo el contador, abrir el hilo ya no la apagaba y la pastilla quedaba
   * para siempre. Marcarla con el hilo abierto no se anula: el menú lo
   * cierra antes de marcar (ver `AccionesDelHilo`).
   */
  const pendienteActual = actual?.noLeida ?? false;
  useEffect(() => {
    if (idActual != null && (sinLeerActual > 0 || pendienteActual)) {
      void marcarLeida(idActual).then(() => refrescarRef.current(idActual));
    }
  }, [idActual, sinLeerActual, pendienteActual]);

  /*
   * Al cambiar de conversación se limpia el aviso y la nota interna.
   *
   * Depende del id y no del objeto, y ahí está la diferencia que importa:
   * `actual` se rearma en cada refresco —lo trae la carga en vivo— así que con
   * el objeto como dependencia esto se disparaba sin que nadie cambiara de
   * hilo. El efecto era que cualquier aviso duraba lo que tardaba el siguiente
   * refresco: «No era lead» archivaba, escribía su explicación, llegaba el
   * refresco por el propio archivado y el mensaje desaparecía antes de que
   * alguien lo leyera.
   */
  useEffect(() => {
    setAviso(null);
    setNota(false);
    // El selector de plantillas también: abierto en un chat, quedarse abierto
    // en el siguiente haría parecer que ahí hay algo a medio mandar.
    setPlantillaAMano(false);
  }, [actual?.id]);

  /**
   * La venta de la que habla esta conversación.
   *
   * Se toma la abierta más reciente: si alguien ya cursó un diplomado y ahora
   * pregunta por otro, lo que importa es en qué anda ahora, no lo que cerró el
   * año pasado.
   */
  const suOportunidad = useMemo(
    () => leadDe(actual?.clienteId ?? null),
    [leadDe, actual],
  );

  /**
   * De qué red es el hilo abierto.
   *
   * De acá sale todo lo que cambia entre una red y otra: cuánto dura la
   * ventana, si hay plantillas para reabrir, si se puede reaccionar. Antes eso
   * estaba escrito fijo en esta pantalla, que es lo que había que sacar para
   * que agregar Instagram no sea rehacerla.
   */
  const canal = canalDe(actual?.canal);
  const ventanaCerrada = !ventanaAbierta(delHilo, canal.ventanaHoras);
  /** Nunca escribió: el aviso tiene que decir otra cosa. */
  const nuncaEscribio = horasDesdeEntrante(delHilo) == null;

  /*
   * Qué se puede hacer con el teléfono en este hilo.
   *
   * WhatsApp no deja llamarle a nadie que no lo haya aceptado antes, así que
   * el botón no es siempre el mismo: a veces llama, a veces pide el permiso, y
   * a veces no hay nada que ofrecer porque cualquier cosa fallaría. La regla
   * está en `lib/permisoDeLlamada.ts` y se prueba sin navegador.
   */
  const ultimoEntrante = useMemo(() => {
    const m = [...delHilo].reverse().find((x) => x.direccion === "entrante");
    return m?.creadoEn ?? null;
  }, [delHilo]);

  const permiso = {
    hasta: actual?.permisoLlamadaHasta ?? null,
    permanente: actual?.permisoLlamadaPermanente === true,
    pedidoEn: actual?.permisoLlamadaPedidoEn ?? null,
    respuesta: actual?.permisoLlamadaRespuesta ?? null,
  };
  const conElTelefono = queOfrecer(permiso, ultimoEntrante);
  const textoDelBoton = comoSeLlamaElBoton(conElTelefono);

  /**
   * Manda la solicitud de permiso.
   *
   * Se refresca al terminar aunque haya salido bien: lo que cambia es la fecha
   * del último pedido, y de ella depende que el botón pase a decir «ya se le
   * pidió». Sin el refresco, quien lo apretó seguiría viendo el mismo botón y
   * se lo mandaría dos veces a la misma persona.
   */
  const pedirElPermiso = async (conversacionId: number) => {
    setPidiendoPermiso(true);
    const r = await pedirPermisoDeLlamada(conversacionId);
    setPidiendoPermiso(false);
    setAviso(
      r.ok
        ? "Se le mandó la solicitud. Cuando la acepte vas a poder llamarlo."
        : (r.error ?? "No se pudo mandar la solicitud."),
    );
    onRefrescar(conversacionId);
  };

  /**
   * Le abre el lead a esta persona y le muestra la ficha en el acto.
   *
   * La ficha se abre con el id que devolvió el servidor y no esperando a que
   * el refresco traiga la fila nueva: son dos viajes distintos y el segundo
   * puede tardar, y quien apretó el botón se quedaría mirando la bandeja sin
   * saber si pasó algo. El refresco va igual, para que la etapa y el estado
   * aparezcan debajo del nombre.
   */
  const abrirElLead = async (conversacionId: number) => {
    setAbriendoLead(true);
    const r = await abrirLeadDelHilo(conversacionId);
    setAbriendoLead(false);

    if (!r.ok || r.oportunidadId == null) {
      setAviso(r.error ?? "No se pudo abrir el lead.");
      return;
    }

    onRefrescar();
    onVerFicha(r.oportunidadId);
  };

  /**
   * Manda el archivo elegido.
   *
   * Son dos pasos y el primero es el que cambió todo: el archivo sube derecho
   * de acá al bucket de Supabase, sin pasar por el servidor de la aplicación.
   * Antes iba adentro de la llamada al servidor y ahí el techo eran 6 MB, así
   * que un PDF de veinte megas no había forma de mandarlo. Por este camino el
   * tope pasa a ser el del bucket.
   *
   * El segundo paso le pasa al servidor nada más la ruta, y el servidor se
   * encarga de WhatsApp. Si eso falla, él borra lo que se acaba de subir.
   *
   * El mensaje escrito en la caja va junto al archivo: es lo que uno espera al
   * escribir algo y después adjuntar, y ahorra mandar dos mensajes.
   */
  /**
   * Cuánto se espera antes de dar por perdido un envío.
   *
   * Existe porque sin esto no había nada que cortara: una subida que se queda
   * a medias —conexión que se cae, wifi que cambia de antena— dejaba el visor
   * diciendo «Subiendo…» para siempre, y como el visor no se dejaba cerrar
   * mientras creía que estaba mandando, no quedaba más salida que recargar la
   * página. Dos minutos alcanzan de sobra para lo que se manda por acá.
   */
  const ESPERA_MAXIMA_MS = 120_000;

  /**
   * La misma promesa, pero que se rinde en vez de esperar para siempre.
   *
   * `Promise.race` con un reloj. El temporizador se limpia igual si gana la
   * promesa: sin eso quedarían timers vivos por cada archivo mandado.
   */
  const conTiempoLimite = <T,>(promesa: Promise<T>): Promise<T> => {
    let reloj: ReturnType<typeof setTimeout>;
    return Promise.race([
      promesa,
      new Promise<never>((_, rechazar) => {
        reloj = setTimeout(() => rechazar(new Error("TIEMPO")), ESPERA_MAXIMA_MS);
      }),
    ]).finally(() => clearTimeout(reloj)) as Promise<T>;
  };

  /**
   * El envío que está en curso, si hay alguno.
   *
   * Hace falta para dos cosas: poder cancelarlo, y que un resultado que llega
   * tarde —después de que la persona cerró el visor— no vuelva a encender un
   * cartel sobre una pantalla en la que ya está haciendo otra cosa.
   */
  const enCurso = useRef<{
    ruta: string;
    nombre: string;
    cancelado: boolean;
    /** Ya se le pidió al servidor que lo mande: desde acá no hay vuelta atrás. */
    enServidor: boolean;
    /** Se cerró la ventana con el envío ya en el servidor. Ver `cancelarEnvio`. */
    oculto: boolean;
  } | null>(null);

  /**
   * Qué archivo se mandó a qué hilo, y cuándo.
   *
   * Para preguntar antes de mandar el mismo archivo dos veces seguidas al mismo
   * cliente. Es lo que pasó el 9 de octubre de 2026: «TEMARIO BOLLERIA
   * FRANCESA.png» le llegó CUATRO veces a la misma clienta en dos minutos y
   * medio, porque cada intento tardaba ~30 segundos sin que nada se viera en el
   * hilo. Se mira nombre y tamaño, que alcanza para «es el mismo archivo» sin
   * leerlo entero.
   */
  const mandadosHace = useRef<Map<string, number>>(new Map());
  const VENTANA_REPETIDO_MS = 3 * 60_000;

  /** Traduce a algo que se entienda lo que devuelve un envío que falló. */
  const porQueFallo = (e: unknown, nombre: string): string => {
    const dice = e instanceof Error ? e.message : String(e);

    if (dice === "TIEMPO") {
      return `«${nombre}» tardó demasiado y se canceló. Puede ser la conexión: probá de nuevo.`;
    }
    // La pestaña es de una versión anterior del CRM (15/10/2026: «No se pudo
    // enviar «LAC - PENSUM BARISMO.pdf»: Server Action … was not found»).
    const delServidor = porQueFalloElServidor(e);
    if (delServidor.recargar) return `«${nombre}» no salió. ${delServidor.dice}`;
    // El caso más probable la primera vez, y el más difícil de adivinar: la
    // base todavía no tiene el permiso que deja subir al bucket.
    if (/row-level security|Unauthorized|violates|403/i.test(dice)) {
      return (
        "El servidor no deja subir el archivo. Falta correr la migración " +
        "20260921120000_adjuntos_grandes.sql en Supabase."
      );
    }
    if (/mime|content type/i.test(dice)) {
      return `El tipo de «${nombre}» no está permitido en el servidor todavía.`;
    }
    return `No se pudo enviar «${nombre}»: ${dice}`;
  };

  /**
   * Manda el archivo elegido.
   *
   * Son dos pasos y el primero es el que cambió todo: el archivo sube derecho
   * de acá al bucket de Supabase, sin pasar por el servidor de la aplicación.
   * Antes iba adentro de la llamada al servidor y ahí el techo eran 6 MB, así
   * que un PDF de veinte megas no había forma de mandarlo. Por este camino el
   * tope pasa a ser el del bucket.
   *
   * El segundo paso le pasa al servidor nada más la ruta, y el servidor se
   * encarga de WhatsApp. Si eso falla, él borra lo que se acaba de subir.
   *
   * Todo va adentro de un `try`, y eso no es prolijidad: los dos pasos pueden
   * lanzar en vez de devolver un error —una conexión que se corta, el servidor
   * que contesta 500— y sin atraparlo el visor quedaba trabado sin forma de
   * salir.
   *
   * El mensaje escrito en la caja va junto al archivo: es lo que uno espera al
   * escribir algo y después adjuntar, y ahorra mandar dos mensajes.
   */
  const mandarFoto = async (archivo: File) => {
    if (!actual) return;

    // Un video tiene sus propias reglas (MP4, 16 MB) y su propio consejo: se
    // dice antes de subir decenas de megas que después se van a rechazar.
    const errorDeVideo = revisarVideo(archivo);
    if (errorDeVideo) {
      setAviso(errorDeVideo);
      return;
    }

    if (archivo.size > TOPE_DOCUMENTO_BYTES) {
      setAviso(
        `«${archivo.name}» pesa ${(archivo.size / 1024 / 1024).toFixed(1)} MB y el tope es ` +
          `${TOPE_DOCUMENTO_BYTES / 1024 / 1024} MB.`,
      );
      return;
    }

    /*
     * ¿Ya se mandó este mismo archivo a este mismo hilo hace un rato?
     *
     * Se pregunta, no se prohíbe: puede ser a propósito. Pero la pregunta es la
     * que hacía falta el 9 de octubre: la asesora no veía la imagen en el hilo
     * y no tenía forma de saber que ya había salido.
     */
    const huella = `${actual.id}|${archivo.name}|${archivo.size}`;
    const antes = mandadosHace.current.get(huella);
    if (antes != null && Date.now() - antes < VENTANA_REPETIDO_MS) {
      const segundos = Math.max(1, Math.round((Date.now() - antes) / 1000));
      const seguir = window.confirm(
        `«${archivo.name}» ya se le mandó a este cliente hace ${segundos} segundos. ` +
          "Puede tardar en aparecer en el hilo.\n\n¿Mandarlo otra vez?",
      );
      if (!seguir) return;
    }

    // Un nombre nuevo y sin relación con el original: dos personas mandando
    // «Lista de precios.pdf» el mismo día no se pisan, y el nombre de verdad
    // viaja aparte, que es el que va a ver el cliente.
    const ruta = `${CARPETA_SALIENTE}/${actual.id}/${crypto.randomUUID()}`;
    const envio = { ruta, nombre: archivo.name, cancelado: false, enServidor: false, oculto: false };
    const pie = texto;
    enCurso.current = envio;

    setMandandoFoto(true);
    setFase("subiendo");
    setAviso(null);

    try {
      const { error: errSubida } = await conTiempoLimite(
        getBrowserClient()
          .storage.from(BALDE_WHATSAPP)
          .upload(ruta, archivo, { contentType: archivo.type, upsert: false }),
      );

      if (envio.cancelado) return;
      if (errSubida) {
        setAviso(porQueFallo(errSubida, archivo.name));
        return;
      }

      setFase("enviando");
      // Desde acá el servidor ya puede estar hablando con WhatsApp, y eso no se
      // frena desde el navegador. Ver `cancelarEnvio`.
      envio.enServidor = true;
      mandadosHace.current.set(huella, Date.now());
      const r = await conTiempoLimite(
        enviarArchivo({
          conversacionId: actual.id,
          ruta,
          nombre: archivo.name,
          mime: archivo.type,
          bytes: archivo.size,
          pie,
        }),
      );

      if (envio.cancelado) return;

      if (r.ok) {
        // Sólo se borra el pie si sigue siendo el mismo: con la ventana cerrada,
        // la persona puede estar escribiendo otra cosa.
        setTexto((t) => (t === pie ? "" : t));
        if (envio.oculto) setAviso(`«${archivo.name}» se envió.`);
        else cerrarVisor();
        onRefrescar(actual.id);
      } else {
        // El servidor no lo mandó: ahí sí se puede volver a intentar.
        mandadosHace.current.delete(huella);
        setAviso(r.error);
      }
    } catch (e) {
      if (envio.cancelado) return;
      setAviso(porQueFallo(e, archivo.name));
    } finally {
      if (!envio.cancelado) {
        setMandandoFoto(false);
        setFase(null);
      }
      enCurso.current = null;
    }
  };

  /**
   * Salir del envío, esté donde esté.
   *
   * Se puede en cualquier momento, incluso a mitad de la subida: quedarse
   * mirando una barra que no avanza, sin poder cerrar, es peor que perder la
   * subida y volver a empezar. Lo que haya llegado al bucket se borra —la
   * política deja borrar lo propio bajo «saliente/»— para no dejar un archivo
   * que nadie va a ver.
   */
  const cancelarEnvio = () => {
    const envio = enCurso.current;

    /*
     * ========================================================================
     * SI YA ESTÁ EN EL SERVIDOR, NO SE CANCELA: SE CIERRA LA VENTANA
     * ========================================================================
     *
     * Antes este botón decía «Cancelar» también durante «Enviando…», y mentía.
     * Para ese momento el servidor ya le había pasado la imagen a WhatsApp: el
     * botón cerraba la ventana, borraba el archivo del bucket e IGNORABA el
     * resultado. La imagen le llegaba al cliente igual, en el hilo no aparecía
     * nada, y la asesora la volvía a mandar. El 9 de octubre de 2026 una
     * clienta recibió así cuatro veces el mismo temario.
     *
     * Ahora: la ventana se cierra, el archivo NO se borra —es la copia que el
     * hilo va a mostrar, y la que WhatsApp puede estar descargando— y cuando el
     * servidor contesta se refresca el hilo y se avisa cómo terminó.
     */
    if (envio?.enServidor) {
      envio.oculto = true;
      cerrarVisor();
      setAviso(
        `«${envio.nombre}» ya estaba en manos de WhatsApp y se sigue enviando. ` +
          "Va a aparecer en el hilo en unos segundos: no hace falta mandarlo de nuevo.",
      );
      return;
    }

    if (envio) {
      envio.cancelado = true;
      void getBrowserClient()
        .storage.from(BALDE_WHATSAPP)
        .remove([envio.ruta])
        .catch(() => {
          // Si no llegó a subir no hay nada que borrar, y si falla el borrado
          // tampoco hay que molestar a nadie con eso.
        });
      enCurso.current = null;
    }
    setMandandoFoto(false);
    setFase(null);
    cerrarVisor();
  };

  /**
   * Suelta la dirección temporal del navegador.
   *
   * `createObjectURL` reserva memoria hasta que se la libera. En una jornada
   * con muchas fotos, no soltarlas deja el navegador cada vez más pesado sin
   * ninguna señal de por qué.
   */
  const cerrarVisor = () => {
    setPorEnviar((p) => {
      if (p) URL.revokeObjectURL(p.url);
      return null;
    });
  };

  /**
   * Mete un emoji donde está el cursor.
   *
   * Al final del texto sería lo fácil y estaría mal la mitad de las veces: se
   * escribe el mensaje entero, se relee y recién ahí se quiere poner la carita
   * después del saludo. El cursor vuelve justo detrás de lo insertado para
   * poder seguir escribiendo —o poner otro— sin tocar el mouse.
   */
  const ponerEmoji = (emoji: string) => {
    const caja = cajaTexto.current;
    const desde = caja?.selectionStart ?? texto.length;
    const hasta = caja?.selectionEnd ?? texto.length;
    const { valor, cursor } = insertarEnCursor(texto, desde, hasta, emoji);

    setTexto(valor);
    // En el siguiente cuadro: React todavía no escribió el valor nuevo, y
    // mover el cursor antes lo dejaría donde estaba.
    requestAnimationFrame(() => {
      caja?.focus();
      caja?.setSelectionRange(cursor, cursor);
    });
  };

  /**
   * Pone o quita una marca de formato alrededor de lo seleccionado.
   *
   * Vuelve a enfocar el cuadro y deja la selección donde estaba: sin eso, cada
   * pulsación obliga a volver a marcar el texto con el ratón, y poner dos
   * palabras en negrita se vuelve un ejercicio de paciencia. Es la misma razón
   * por la que `ponerEmoji` devuelve el cursor.
   */
  const ponerFormato = (marca: Marca) => {
    const caja = cajaTexto.current;
    const desde = caja?.selectionStart ?? texto.length;
    const hasta = caja?.selectionEnd ?? texto.length;
    const r = alternarMarca(texto, desde, hasta, marca);

    setTexto(r.valor);
    requestAnimationFrame(() => {
      caja?.focus();
      caja?.setSelectionRange(r.inicio, r.fin);
    });
  };

  /**
   * Manda lo escrito, y lo muestra AL INSTANTE.
   *
   * ==========================================================================
   * QUÉ PASA, EN ORDEN
   * ==========================================================================
   *
   *   1. Se vacía el recuadro y aparece la burbuja, marcada «enviando». Sin
   *      esperar a nada: ni a la base, ni a Meta, ni al servidor.
   *   2. El envío se pone en la cola y sale cuando le toca.
   *   3. Si salió, la burbuja provisoria se cambia por la verdadera, con su `id`.
   *   4. Si NO salió, la burbuja se retira y el texto vuelve al recuadro con el
   *      motivo.
   *
   * Hecho así, un segundo Enter no encuentra nada que mandar: el recuadro ya
   * está vacío. Eso es lo que corta de raíz los mensajes dobles —antes el texto
   * seguía ahí hasta que el servidor terminaba, cinco segundos en una tarde
   * cargada, y volver a apretar parecía lo razonable—.
   */
  const enviar = () => {
    if (!actual || !texto.trim()) return;

    const cuerpo = texto;
    const hilo = actual.id;
    const aQuien = actual.nombrePerfil;
    const esNota = nota;
    const huella = `${hilo}|${esNota ? "n" : "m"}|${cuerpo.trim()}`;

    /*
     * La red de abajo: el mismo texto, al mismo hilo, ya en camino.
     *
     * No es lo que evita los dobles —es el recuadro vacío—. Es para el segundo
     * Enter que llega antes de que React redibuje, cuando el recuadro todavía
     * dice lo mismo. Mandar el mismo texto dos veces seguidas a propósito, a
     * los pocos milisegundos, no es una cosa que alguien quiera.
     */
    if (enCamino.current.has(huella)) return;
    enCamino.current.add(huella);

    const temporal = -(contadorProvisorio.current += 1);
    const despuesDe = delHilo.reduce((mayor, m) => (m.id > mayor ? m.id : mayor), 0);

    setEnviadosAca((v) => [
      // Un tope por si alguien pasa el día entero con la pestaña abierta: son
      // burbujas de esta sesión, y las viejas ya las trae el servidor.
      ...v.slice(-49),
      {
        id: temporal,
        conversacionId: hilo,
        direccion: "saliente",
        tipo: "text",
        texto: cuerpo.trim(),
        estado: "enviando",
        error: null,
        creadoEn: new Date().toISOString(),
        privado: esNota,
        reacciones: [],
        // Todavía no existe en WhatsApp: no se le puede reaccionar.
        reaccionable: false,
        mediaRuta: null,
        mediaMime: null,
        mediaNombre: null,
        mediaError: null,
        origen: null,
        despuesDe,
      },
    ]);
    setTexto("");
    setAviso(null);

    /** Retira la provisoria, y devuelve el texto si no salió. */
    const deshacer = (devolverTexto: boolean, motivo: string | null) => {
      setEnviadosAca((v) => v.filter((m) => m.id !== temporal));

      if (!devolverTexto) {
        if (motivo) setAviso(motivo);
        return;
      }

      if (hiloALaVista.current === hilo) {
        // Si ya empezó a escribir otra cosa, no se le pisa: van las dos.
        setTexto((ahora) => (ahora.trim() === "" ? cuerpo : `${cuerpo}\n${ahora}`));
        if (motivo) setAviso(motivo);
      } else if (motivo) {
        // Se cambió de hilo mientras tanto: el texto NO puede volver al recuadro
        // —caería en otra conversación—, así que se dice acá con todas las letras.
        setAviso(`No salió el mensaje a ${aQuien ?? "un cliente"}: «${cuerpo.trim()}». ${motivo}`);
      }
    };

    cola.current = cola.current.then(async () => {
      try {
        const r = await responderConversacion(hilo, cuerpo, esNota);

        if (r.ok) {
          // La verdadera ocupa el lugar de la provisoria. Si no vino —ver
          // `guardarSaliente`— se retira sin más, y el refresco la trae.
          setEnviadosAca((v) =>
            v.flatMap((m) =>
              m.id !== temporal ? [m] : r.mensaje ? [{ ...r.mensaje, despuesDe }] : [],
            ),
          );
          onRefrescar(hilo);
          return;
        }

        /*
         * Si el mensaje YA SALIÓ y lo que falló fue anotarlo, el texto NO vuelve.
         *
         * Tenerlo de nuevo a mano en el recuadro invita a mandarlo otra vez, y
         * el cliente ya lo tiene: es fabricar el doble que se está curando.
         */
        deshacer(!r.yaSalio, r.error);
        if (r.yaSalio) onRefrescar(hilo);
      } catch (e) {
        /*
         * Una llamada que no contesta NO puede dejar el botón en «Enviando…».
         *
         * ======================================================================
         * LO QUE LE PASÓ A VENTAS
         * ======================================================================
         *
         * Cuando la llamada LANZA —el CRM se desplegó con la pestaña abierta, la
         * sesión venció, se cortó el wifi— lo que se rompe es la respuesta, no
         * el envío: EL MENSAJE PUEDE HABER SALIDO IGUAL. Quien atiende lo manda
         * de nuevo y el cliente lo recibe dos veces. Pasó: el mensaje estaba
         * entregado y leído mientras la pantalla seguía girando.
         *
         * Por eso lo primero es RECARGAR EL HILO. No hay forma de saber desde acá
         * si salió, y el hilo sí lo sabe: que lo diga él en vez de que alguien
         * adivine. El texto vuelve al recuadro —si no salió, no se pierde— y el
         * aviso dice que se mire el hilo antes de mandarlo de nuevo.
         */
        onRefrescar(hilo);
        const falla = porQueFalloElServidor(e);
        deshacer(
          true,
          `${falla.dice} Fijate en el hilo antes de mandarlo de nuevo: si el mensaje ya aparece, salió.`,
        );
      } finally {
        enCamino.current.delete(huella);
      }
    });
  };

  const cambiarVendedor = async (vendedorId: number | null) => {
    if (!actual) return;
    setAviso(null);
    const r = await asignar(actual.id, vendedorId);
    if (r.ok) onRefrescar();
    else setAviso(r.error);
  };

  const descartar = async () => {
    if (!actual) return;
    setAviso(null);
    const r = await noEraLead(actual.id);
    if (r.ok) { setAbierta(null); onRefrescar(); }
    else setAviso(r.error);
  };

  if (faltaMigracion) {
    return (
      <p
        style={{
          margin: 0,
          padding: "14px 16px",
          fontSize: 13,
          lineHeight: 1.6,
          borderRadius: 9,
          background: "#F6EEDC",
          color: "#7A5A12",
        }}
      >
        {t("La bandeja todavía no tiene sus tablas. Corré")}{" "}
        <code>supabase/migrations/20260814120000_whatsapp_inbox.sql</code> {t("en Supabase → SQL Editor y recargá.")}
      </p>
    );
  }

  const th: CSSProperties = {
    padding: "11px 14px",
    borderBottom: `1px solid ${T.border}`,
  };


  /*
   * Las filas de la lista, armadas una vez y guardadas.
   *
   * El texto del recuadro vive en este mismo componente, así que cada tecla lo
   * vuelve a dibujar entero. Con la lista adentro eran ~1.000 filas por tecla
   * —Alexandra tiene 995 chats desde el 27/10/2026— y eso es lo que el equipo
   * sentía como «escribo y tarda en aparecer». Ahora las filas sólo se vuelven
   * a armar cuando cambian los chats, el abierto o los filtros.
   *
   * Y se dibujan de a 250: más abajo hay un botón para ver las siguientes. El
   * buscador sigue buscando en todos.
   */
  const [tope, setTope] = useState(POR_PAGINA_DE_CHATS);
  const filasDeLaLista = useMemo(
    () =>
      lista.slice(0, tope).map((c) => {
        const activa = c.id === abierta;
        const lead = leadDe(c.clienteId);
        return (
          /*
           * Un `div` con dos botones adentro, y no un botón con otro.
           *
           * La fila entera era un `<button>`. Meter el «⋮» adentro sería
           * un botón dentro de un botón: HTML inválido, y el navegador
           * reacomoda el árbol por su cuenta —saca el de adentro— así que
           * React deja de reconocer lo que dibujó y el menú queda pintado
           * pero muerto. Es exactamente el error que ya pasó con el aviso
           * de las 24 horas, y está documentado más abajo.
           */
          <div
            key={c.id}
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: 2,
              padding: "0 8px 0 0",
              borderBottom: `1px solid ${T.border}`,
              /*
               * En verde cuando el agente IA lleva el hilo (26/11/2026): la
               * asesora ve de un vistazo qué chats está atendiendo el agente
               * y no le pisa la conversación. La raya a la izquierda queda
               * también con la fila abierta, que tiene su propio fondo.
               */
              background: c.agenteActivo ? (activa ? AGENTE_VERDE.abierta : AGENTE_VERDE.fondo) : activa ? soft : "transparent",
              boxShadow: c.agenteActivo ? `inset 3px 0 0 ${AGENTE_VERDE.raya}` : undefined,
            }}
            data-agente={c.agenteActivo ? "si" : undefined}
          >
          <button
            type="button"
            onClick={() => setAbierta(c.id)}
            className="row"
            data-conv={c.id}
            style={{
              display: "block",
              flex: 1,
              minWidth: 0,
              textAlign: "left",
              padding: "10px 6px 10px 14px",
              background: "transparent",
            }}
          >
            <span style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <span
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                  minWidth: 0,
                  // Negrita también con la marca puesta a mano: para quien
                  // recorre la lista, «pendiente» y «sin abrir» son lo
                  // mismo —algo que todavía debe atenderse— y distinguirlos
                  // con dos pesos de letra distintos no ayudaría a nadie.
                  fontSize: 13,
                  fontWeight: estaPendiente(c) ? 600 : 400,
                  color: T.ink,
                }}
              >
                {c.fijada && (
                  <span title={t("Fijada arriba")} style={{ fontSize: 10, flexShrink: 0 }}>
                    📌
                  </span>
                )}
                {c.agenteActivo && (
                  <span
                    title={t("El agente IA lleva este chat")}
                    aria-label={t("El agente IA lleva este chat")}
                    style={{ fontSize: 12, flexShrink: 0 }}
                  >
                    🤖
                  </span>
                )}
                {/*
                  La red, sólo cuando hay más de una.

                  Hoy todo es WhatsApp: poner el mismo icono verde en las
                  cuarenta filas no distinguiría nada y sería ruido. En
                  cuanto entre la primera conversación de Instagram, la
                  marca aparece sola en todas.
                */}
                {variasRedes && (
                  <span
                    /*
                      El nombre de la red va en el `title` del envoltorio y
                      no en el dibujo.

                      El icono es decorativo —`aria-hidden`— porque al lado
                      está el nombre de quien escribió, no el de la red. El
                      `title` acá es para el mouse: pasar por encima y que
                      diga «Instagram» es la única forma de saber de qué red
                      es esa marca la primera vez que se la ve.
                    */
                    title={canalDe(c.canal).nombre}
                    style={{ display: "flex", flexShrink: 0 }}
                  >
                  <IconoDeCanal
                    canal={c.canal}
                    tamano={11}
                    /*
                      En un solo tono a propósito.

                      Cuarenta filas con cuatro logotipos de color compiten
                      con lo único que importa acá, que es el nombre de
                      quien escribió y si tiene algo sin leer. El color de
                      marca va donde sí ayuda a reconocer: el encabezado de
                      cada sección.
                    */
                    mono
                    style={{ opacity: 0.55 }}
                  />
                  </span>
                )}
                <span
                  style={{
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {tituloDeHilo(c)}
                </span>
                {c.silenciada && (
                  <span title={t("Silenciada: no cuenta para el número rojo")} style={{ fontSize: 10, flexShrink: 0 }}>
                    🔕
                  </span>
                )}
              </span>
              <span className="mono" style={{ fontSize: 10.5, color: T.faint, flexShrink: 0 }}>
                {dia(c.ultimoMensajeEn)}
              </span>
            </span>

            <span
              style={{
                display: "block",
                marginTop: 3,
                fontSize: 11.5,
                color: T.muted,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {/*
                Sin las marcas, y sólo donde son marcas.

                La fila es una línea recortada: ahí un `*Hola*` gasta dos
                caracteres del poco lugar que hay en decorar algo que no se
                puede decorar. Se quitan según el canal del hilo, porque en
                Instagram esos asteriscos son asteriscos de verdad y
                borrarlos sería cambiar lo que dijo la persona.
              */}
              {soloMonitoreo && c.alertaAgente?.motivo
                ? `${t("Motivo")}: ${c.alertaAgente.motivo}`
                : buscando && coincidencias.has(c.id)
                ? /* Buscando una palabra: el mensaje donde aparece, recortado
                     alrededor de la palabra para que se vea en la línea. */
                  `🔎 ${recorteAlrededor(textoPlano(coincidencias.get(c.id) ?? ""), busqueda)}`
                : c.ultimoTexto == null
                ? "—"
                : canalDe(c.canal).puede.formato === "si"
                  ? textoPlano(c.ultimoTexto)
                  : c.ultimoTexto}
            </span>

            <span style={{ display: "flex", gap: 4, marginTop: 5, alignItems: "center", flexWrap: "wrap" }}>
              {/* Las etiquetas van primero: es lo que se busca de un
                  vistazo cuando se recorre la lista. */}
              {c.etiquetaIds.map((id) => {
                const e = etiquetas.find((x) => x.id === id);
                if (!e) return null;
                return (
                  <span key={id} className="pill" style={chip("#fff", e.color)}>
                    {e.nombre}
                  </span>
                );
              })}
              {c.alertaAgente && (
                <span
                  className="pill"
                  data-pastilla-alerta
                  title={c.alertaAgente.motivo ?? t("El agente pidió que alguien atienda este chat")}
                  style={chip("#fff", "#C62828")}
                >
                  {c.alertaAgente.urgente ? "🚨" : "⚠️"} {t("Sin respuesta")} · {horaCorta(c.alertaAgente.en)}
                </span>
              )}
              {c.agenteActivo && (
                <span className="pill" data-pastilla-agente style={chip("#fff", AGENTE_VERDE.fuerte)}>
                  🤖 {t("Agente IA")}
                </span>
              )}
              {c.vendedorId == null ? (
                <span className="pill" style={chip("#8A5200", "#FFF6D6")}>{t("sin asignar")}</span>
              ) : (
                <span className="pill" style={chip(T.muted, T.paper)}>
                  {cat.vendedores.find((v) => v.id === c.vendedorId)?.nombre ?? t("asignada")}
                </span>
              )}
              {/* Con la marca puesta a mano se dice con todas las letras.
                  El número solo —«1»— se leería como un mensaje sin abrir,
                  que es lo contrario de lo que pasó: alguien lo leyó y
                  decidió dejarlo pendiente. */}
              {c.noLeida ? (
                <span className="pill" style={chip("#fff", accent)}>{t("pendiente")}</span>
              ) : (
                c.sinLeer > 0 && (
                  <span
                    className="pill"
                    style={chip("#fff", c.silenciada ? T.faint : accent)}
                  >
                    {c.sinLeer}
                  </span>
                )
              )}
            </span>
          </button>

          {/* A la altura del nombre, que es el primer renglón de la fila:
              el «⋮» centrado sobre tres renglones quedaría apuntando al
              texto de la vista previa, que no es lo que se acciona. */}
          <div style={{ marginTop: 9 }}>
            <AccionesDelHilo
              conversacion={c}
              accent={accent}
              abierta={activa}
              onCambio={() => onRefrescar(c.id)}
              onCerrar={() => setAbierta(null)}
              /* Nulo cuando esa persona no tiene lead: el menú no ofrece
                 una ficha que no existe. Abrirlo se hace desde el hilo,
                 que es donde se ve de quién se trata. */
              onVerFicha={
                lead ? () => onVerFicha(lead.id) : null
              }
            />
          </div>
          </div>
        );
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lista, tope, abierta, leadDe, variasRedes, etiquetas, cat.vendedores, accent, soft, onRefrescar, onVerFicha, t, soloMonitoreo, buscando, busqueda, coincidencias],
  );

  /*
   * La lista con un separador cada vez que cambia el día del último mensaje
   * (18/12/2026). Los fijados van arriba, bajo «Fijados», porque ahí no manda
   * la fecha sino que alguien los quiso tener a mano.
   */
  const filasConDias = useMemo(() => {
    const visibles = lista.slice(0, tope);
    const salida: ReactNode[] = [];
    let anterior: string | null = null;
    visibles.forEach((c, i) => {
      const clave = c.fijada ? "fijados" : claveDeDia(c.ultimoMensajeEn);
      if (clave !== anterior) {
        salida.push(
          c.fijada ? (
            <SeparadorDeDia key={`dia-fijados`} texto={`📌 ${t("Fijados")}`} />
          ) : (
            <SeparadorDeDia key={`dia-${clave}`} iso={c.ultimoMensajeEn} />
          ),
        );
        anterior = clave;
      }
      salida.push(filasDeLaLista[i]);
    });
    return salida;
  }, [lista, tope, filasDeLaLista, t]);

  if (conociendo && resumenCon?.puede) {
    return (
      <ConocimientosMathieu
        onVolver={() => {
          setConociendo(false);
          recargarResumenCon();
        }}
        onCambio={recargarResumenCon}
      />
    );
  }

  if (entrenando && resumenEnt?.puede) {
    return (
      <EntrenamientoMathieu
        key={entrenando === "fijo" ? "fijo" : `${entrenando.conversacionId}-${entrenando.mensajeId}`}
        resumen={resumenEnt}
        inicial={entrenando === "fijo" ? null : entrenando}
        onVolver={() => {
          setEntrenando(null);
          recargarResumenEnt();
        }}
        onCambio={recargarResumenEnt}
      />
    );
  }

  return (
    /*
     * En el teléfono se ve una columna a la vez, como en WhatsApp: la lista, o
     * el chat abierto con una flecha para volver (29/10/2026). Lo decide
     * `data-hilo-abierto` desde el CSS —ver «TELÉFONO» en globals.css—, así
     * en la computadora no cambia nada.
     */
    <div
      className={soloHilo ? undefined : "bandeja"}
      data-hilo-abierto={actual ? "si" : "no"}
      style={{
        display: "grid",
        gridTemplateColumns: soloHilo ? "1fr" : "minmax(240px, 320px) 1fr",
        gap: 12,
        height: soloHilo ? "100%" : "calc(calc(100 * var(--vh, 1vh)) - 150px)",
        minHeight: soloHilo ? 0 : 420,
      }}
    >
      {/* ------------------------------------------------------- los hilos */}
      {!soloHilo && (
      <div
        className="bandeja-lista"
        style={{
          background: T.surface,
          border: `1px solid ${T.border}`,
          borderRadius: 10,
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        {/*
          Las pastillas se acomodan en dos renglones antes que salirse.

          La columna de los hilos es angosta y se angosta más en una laptop:
          sin `flexWrap`, la última —«Todas»— se salía del panel y quedaba
          cortada por la mitad, con la mitad del filtro invisible y sin manera
          de saber que estaba ahí.
        */}
        <div style={{ ...th, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          <button
            type="button"
            onClick={() => { setVerArchivadas(false); setSoloSinAsignar(false); setVerTodas(false); setSoloPendientes(false); setSoloSolicitudes(false); setVistaIg(null); setSoloMonitoreo(false); setDiaContestadas(null); }}
            style={pestana(!verTodas && !verArchivadas && !soloSinAsignar && !soloPendientes && !soloMonitoreo && !soloSolicitudes && vistaIg == null, accent)}
          >
            {soloInstagram ? t("Principal") : t("Activas")}
          </button>
          {/*
            PENDIENTES, y va segunda.
            ------------------------------------------------------------------
            Junto a «Activas» porque es la pregunta con que se empieza el día
            —«¿qué me falta contestar?»— y antes se respondía recorriendo red
            por red buscando el punto azul.

            Junta las dos cosas que dejan un hilo debiendo: los mensajes que
            nadie abrió y los que alguien leyó y volvió a marcar a mano. La
            segunda era la que se perdía: el hilo se ve igual que los demás y
            el contador dice cero.
          */}
          <button
            type="button"
            onClick={() => {
              setSoloPendientes(true);
              setSoloSolicitudes(false); setVistaIg(null);
              setSoloMonitoreo(false);
              setDiaContestadas(null);
              setVerArchivadas(false);
              setSoloSinAsignar(false);
              setVerTodas(false);
            }}
            style={pestana(soloPendientes && vistaIg == null, accent)}
          >
            {t("Pendientes")}
            {pendientes > 0 && (
              <span
                style={{
                  minWidth: 17,
                  padding: "0 5px",
                  borderRadius: 9,
                  fontSize: 10.5,
                  fontWeight: 700,
                  lineHeight: "16px",
                  textAlign: "center",
                  background: soloPendientes ? "rgba(255,255,255,0.25)" : T.paper,
                  color: soloPendientes ? "#fff" : T.muted,
                }}
              >
                {pendientes}
              </span>
            )}
          </button>
          {/* Académico no tiene «Sin asignar»: lo que entra sin dueño es de
              ventas. Ver `@/lib/areas`. */}
          {area !== "academico" && (
          <button
            type="button"
            onClick={() => { setVerArchivadas(false); setSoloSinAsignar(true); setVerTodas(false); setSoloPendientes(false); setSoloSolicitudes(false); setVistaIg(null); setSoloMonitoreo(false); setDiaContestadas(null); }}
            style={pestana(!verTodas && !verArchivadas && soloSinAsignar && vistaIg == null, accent)}
          >
            {t("Sin asignar")}
            {sinAsignar > 0 && (
              /* El número, en su propia pastilla. Suelto al lado del texto se
                 lee como parte del nombre —«sin asignar 2»— en vez de como una
                 cantidad. */
              <span
                style={{
                  minWidth: 17,
                  padding: "0 5px",
                  borderRadius: 9,
                  fontSize: 10.5,
                  fontWeight: 700,
                  lineHeight: "16px",
                  textAlign: "center",
                  background: soloSinAsignar ? "rgba(255,255,255,0.25)" : T.paper,
                  color: soloSinAsignar ? "#fff" : T.muted,
                }}
              >
                {sinAsignar}
              </span>
            )}
          </button>
          )}
          {/*
            SOLICITUDES (14/12/2026).
            ------------------------------------------------------------------
            Como en Instagram y Messenger: el primer mensaje de alguien nuevo
            que no viene de un anuncio espera acá a que alguien lo acepte o le
            conteste. El número va en naranja mientras haya alguna, para que
            nadie la pierda de vista.
          */}
          {hayRedesDeMeta && (
            <button
              type="button"
              data-pestana-solicitudes
              onClick={() => {
                setSoloSolicitudes(true);
                setSoloPendientes(false);
                setSoloMonitoreo(false);
                setDiaContestadas(null);
                setVerArchivadas(false);
                setSoloSinAsignar(false);
                setVerTodas(false);
              }}
              style={pestana(soloSolicitudes && vistaIg == null, accent)}
            >
              {t("Solicitudes")}
              {solicitudes > 0 && (
                <span
                  data-solicitudes={solicitudes}
                  style={{
                    minWidth: 17,
                    padding: "0 5px",
                    borderRadius: 9,
                    fontSize: 10.5,
                    fontWeight: 700,
                    lineHeight: "16px",
                    textAlign: "center",
                    background: soloSolicitudes ? "rgba(255,255,255,0.25)" : "#E8590C",
                    color: "#fff",
                  }}
                >
                  {solicitudes}
                </span>
              )}
            </button>
          )}
          {/*
            GENERAL Y SOLICITUDES OCULTAS (17/12/2026), sólo en Instagram.
            ------------------------------------------------------------------
            Como en la app de Instagram. «General» junta todo Instagram en una
            lista para revisar que no se pierda nadie. «Solicitudes ocultas»
            son las que Instagram filtró como posible spam: el CRM se las pide
            a Meta, porque Meta no avisa cuando caen ahí.
          */}
          {soloInstagram && (
            <button
              type="button"
              data-pestana-general
              onClick={() => {
                setSoloSolicitudes(false); setSoloPendientes(false); setSoloMonitoreo(false);
                setDiaContestadas(null); setVerArchivadas(false); setSoloSinAsignar(false); setVerTodas(false);
                setVistaIg("general");
              }}
              style={pestana(vistaIg === "general", accent)}
            >
              {t("General")}
            </button>
          )}
          {soloInstagram && (
            <button
              type="button"
              data-pestana-ocultas
              onClick={() => {
                setSoloSolicitudes(false); setSoloPendientes(false); setSoloMonitoreo(false);
                setDiaContestadas(null); setVerArchivadas(false); setSoloSinAsignar(false); setVerTodas(false);
                setVistaIg("ocultas");
              }}
              style={pestana(vistaIg === "ocultas", accent)}
            >
              {t("Solicitudes ocultas")}
              {ocultas > 0 && (
                <span
                  data-ocultas={ocultas}
                  style={{
                    minWidth: 17,
                    padding: "0 5px",
                    borderRadius: 9,
                    fontSize: 10.5,
                    fontWeight: 700,
                    lineHeight: "16px",
                    textAlign: "center",
                    background: vistaIg === "ocultas" ? "rgba(255,255,255,0.25)" : "#E8590C",
                    color: "#fff",
                  }}
                >
                  {ocultas}
                </span>
              )}
            </button>
          )}
          {/*
            MONITOREO AGENTE (26/11/2026).
            ------------------------------------------------------------------
            Los chats donde el agente IA avisó que el cliente necesita atención
            —dejó de contestar en un momento que importa— y nadie del equipo
            le escribió todavía. El número es cuántos son, en rojo mientras
            haya alguno: es lo primero que hay que atender.
          */}
          <button
            type="button"
            data-pestana-monitoreo
            onClick={() => {
              setSoloMonitoreo(true);
              setSoloPendientes(false); setSoloSolicitudes(false); setVistaIg(null);
              setDiaContestadas(null);
              setVerArchivadas(false);
              setSoloSinAsignar(false);
              setVerTodas(false);
            }}
            style={pestana(soloMonitoreo && vistaIg == null, accent)}
          >
            🤖 {t("Monitoreo Agente")}
            {conAlerta > 0 && (
              <span
                data-alertas={conAlerta}
                style={{
                  minWidth: 17,
                  padding: "0 5px",
                  borderRadius: 9,
                  fontSize: 10.5,
                  fontWeight: 700,
                  lineHeight: "16px",
                  textAlign: "center",
                  background: soloMonitoreo ? "rgba(255,255,255,0.25)" : "#C62828",
                  color: "#fff",
                }}
              >
                {conAlerta}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => { setVerArchivadas(true); setSoloSinAsignar(false); setVerTodas(false); setSoloPendientes(false); setSoloSolicitudes(false); setVistaIg(null); setSoloMonitoreo(false); setDiaContestadas(null); }}
            style={pestana(!verTodas && verArchivadas && vistaIg == null, accent)}
          >
            {t("Archivadas")}
          </button>
          <button
            type="button"
            onClick={() => { setVerTodas(true); setSoloSinAsignar(false); setSoloPendientes(false); setSoloSolicitudes(false); setVistaIg(null); setSoloMonitoreo(false); setDiaContestadas(null); }}
            style={pestana(verTodas && vistaIg == null, accent)}
          >
            {t("Todas")}
          </button>

          <span style={{ flex: 1 }} />

          {/*
            Qué contestó Meta la última vez que se le pidieron las ocultas, en
            su propio renglón (order) debajo de las pestañas. Si Meta no las
            entrega, se dice acá con su error: así nadie cree que no hay
            ocultas cuando lo que pasa es que Meta no las manda.
          */}
          {vistaIg === "ocultas" && (
            <div
              data-revision-ocultas
              style={{
                order: 99,
                flexBasis: "100%",
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                gap: 8,
                fontSize: 11.5,
                color: revisionOcultas && !revisionOcultas.ok ? "#9E2F29" : T.muted,
              }}
            >
              <span style={{ flex: 1, minWidth: 180 }}>
                {buscandoOcultas
                  ? t("Preguntándole a Meta por las solicitudes ocultas…")
                  : !revisionOcultas
                    ? t("Todavía no se le preguntó a Meta.")
                    : revisionOcultas.ok
                      ? `${t("Revisado con Meta")} ${
                          revisionOcultas.revisadoEn
                            ? new Date(revisionOcultas.revisadoEn).toLocaleTimeString("es-SV", { hour: "2-digit", minute: "2-digit" })
                            : ""
                        } · ${revisionOcultas.encontradas} ${t("en la carpeta de ocultas")}`
                      : `${t("Meta no entregó las ocultas")}: ${revisionOcultas.error ?? ""}`}
              </span>
              <button
                type="button"
                data-buscar-ocultas
                disabled={buscandoOcultas}
                onClick={() => buscarOcultas(true)}
                style={{
                  height: 24,
                  padding: "0 10px",
                  fontSize: 11.5,
                  fontWeight: 600,
                  borderRadius: 12,
                  border: `1px solid ${T.border}`,
                  background: T.surface,
                  color: T.ink,
                  cursor: buscandoOcultas ? "default" : "pointer",
                }}
              >
                {t("Buscar ahora")}
              </button>
            </div>
          )}

          {reglas?.ver && <BotonReglas accent={accent} />}

          {!soloNotas && (
          <button
            type="button"
            onClick={() => setNuevoChat(true)}
            title={t("Escribirle a alguien que ya está en el CRM")}
            style={{
              height: 24,
              padding: "0 10px",
              fontSize: 11.5,
              fontWeight: 600,
              borderRadius: 12,
              background: accent,
              color: "#fff",
              whiteSpace: "nowrap",
            }}
          >
            {t("+ Nuevo chat")}
          </button>
          )}
        </div>

        {nuevoChat && (
          <NuevoChat
            oportunidades={oportunidades}
            conversaciones={conversaciones}
            plantillas={plantillas}
            canalesConectados={canalesConectados}
            accent={accent}
            onCerrar={() => setNuevoChat(false)}
            onAbierta={(id) => {
              setNuevoChat(false);
              // Se sale de cualquier filtro: si el hilo estaba archivado o el
              // filtro de etiqueta lo esconde, abrirlo y no verlo confundiría.
              setVerArchivadas(false);
              setVerTodas(true);
              setSoloSinAsignar(false);
              setSoloPendientes(false); setSoloSolicitudes(false); setVistaIg(null);
              setPorEtiqueta(null);
              setPorVendedor(null);
              setAbierta(id);
              onRefrescar();
            }}
          />
        )}

      {/*
        Lo que se está por mandar, antes de mandarlo.

        Se ve la foto entera —no la miniatura que quedaría en el hilo— y el pie
        se puede escribir acá mismo. Es la única pantalla entre elegir un
        archivo del disco y que lo tenga el cliente.
      */}
      {porEnviar && (
        <VisorArchivo
          url={porEnviar.url}
          mime={porEnviar.archivo.type}
          nombre={porEnviar.archivo.name}
          titulo={`Se va a enviar: ${porEnviar.archivo.name}`}
          onCerrar={cancelarEnvio}
          pie={
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <input
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                placeholder={t("Un mensaje junto al archivo (opcional)")}
                style={{
                  flex: 1,
                  minWidth: 180,
                  height: 34,
                  padding: "0 10px",
                  fontSize: 13,
                  border: `1px solid ${T.border}`,
                  borderRadius: 7,
                  background: T.surface,
                  color: T.ink,
                }}
              />
              <button
                type="button"
                onClick={cancelarEnvio}
                title={
                  fase === "enviando"
                    ? t("Ya está en manos de WhatsApp: se cierra esta ventana, pero el envío sigue")
                    : undefined
                }
                style={{
                  height: 34,
                  padding: "0 14px",
                  fontSize: 13,
                  borderRadius: 7,
                  border: `1px solid ${T.border}`,
                  background: T.surface,
                  color: T.ink,
                }}
              >
                {/* «Cancelar» sólo cuando de verdad cancela: mientras sube. */}
                {fase === "enviando" ? t("Cerrar") : t("Cancelar")}
              </button>
              <button
                type="button"
                onClick={() => void mandarFoto(porEnviar.archivo)}
                disabled={mandandoFoto}
                style={{
                  height: 34,
                  padding: "0 18px",
                  fontSize: 13,
                  fontWeight: 600,
                  borderRadius: 7,
                  background: accent,
                  color: "#fff",
                  cursor: mandandoFoto ? "wait" : "pointer",
                }}
              >
                {fase === "subiendo" ? t("Subiendo…") : fase === "enviando" ? t("Enviando…") : t("Enviar")}
              </button>
            </div>
          }
        />
      )}

        {/*
          La barra de búsqueda.

          Va arriba de todo, y arriba de los filtros a propósito: mientras hay
          algo escrito los filtros no se aplican —se busca en las cuatro redes,
          en las archivadas y en las de cualquier asesora— y verla por encima
          deja claro que manda ella.
        */}
        <div style={{ padding: "9px 12px 8px", borderBottom: `1px solid ${T.border}` }}>
          <div style={{ display: "flex", gap: 6 }}>
          <div style={{ position: "relative", flex: 1, minWidth: 0 }}>
            <span
              aria-hidden
              style={{
                position: "absolute",
                left: 9,
                top: "50%",
                transform: "translateY(-50%)",
                fontSize: 12,
                color: T.faint,
                pointerEvents: "none",
              }}
            >
              🔍
            </span>
            <input
              type="search"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder={t("Buscar por nombre, teléfono o palabra clave")}
              aria-label={t("Buscar una conversación")}
              style={{
                width: "100%",
                height: 32,
                boxSizing: "border-box",
                padding: "0 30px 0 27px",
                fontSize: 12.5,
                borderRadius: 7,
                border: `1px solid ${buscando ? accent : T.border}`,
                background: T.surface,
                color: T.ink,
              }}
            />
            {buscando && (
              <button
                type="button"
                onClick={() => setBusqueda("")}
                aria-label={t("Limpiar la búsqueda")}
                title={t("Limpiar la búsqueda")}
                style={{
                  position: "absolute",
                  right: 6,
                  top: "50%",
                  transform: "translateY(-50%)",
                  fontSize: 14,
                  lineHeight: 1,
                  color: T.faint,
                  padding: "2px 4px",
                  cursor: "pointer",
                }}
              >
                ×
              </button>
            )}
          </div>
            {!soloHilo && (
              <button
                type="button"
                data-plegar-filtros
                onClick={() => plegarFiltros(!filtrosPlegados)}
                aria-expanded={!filtrosPlegados}
                title={filtrosPlegados ? t("Mostrar los filtros") : t("Ocultar los filtros para ver más chats")}
                style={{
                  flexShrink: 0,
                  height: 32,
                  padding: "0 9px",
                  fontSize: 12,
                  borderRadius: 7,
                  border: `1px solid ${filtrosPlegados && filtrosPuestos.length > 0 ? accent : T.border}`,
                  background: filtrosPlegados && filtrosPuestos.length > 0 ? softer(accent) : T.surface,
                  color: T.ink,
                  whiteSpace: "nowrap",
                }}
              >
                {t("Filtros")}
                {filtrosPlegados && filtrosPuestos.length > 0 ? ` ${filtrosPuestos.length}` : ""}{" "}
                {filtrosPlegados ? "▾" : "▴"}
              </button>
            )}
          </div>

          {/*
            Plegados, lo que está puesto se dice en una línea: un filtro que no
            se ve y sigue mandando es la forma más rápida de creer que faltan
            chats.
          */}
          {filtrosPlegados && filtrosPuestos.length > 0 && !buscando && (
            <p data-filtros-puestos style={{ margin: "6px 0 0", fontSize: 11.5, color: T.muted, lineHeight: 1.45 }}>
              {t("Filtrando:")} {filtrosPuestos.join(" · ")}.{" "}
              <button
                type="button"
                onClick={() => {
                  setPorVendedor(null);
                  setPorBase(null);
                  setPorEnvio(null);
                  setDiaContestadas(null);
                  setPorEtiqueta(null);
                  alternarCanal(null);
                }}
                style={{ fontSize: 11.5, color: accent, padding: 0 }}
              >
                {t("Quitar todos")}
              </button>
            </p>
          )}

          {/*
            Decir que se está buscando en todo.

            Sin este renglón, alguien que tenía puesto el filtro «sin asignar»
            ve aparecer hilos asignados y cree que el filtro se rompió. Con él,
            entiende que la búsqueda es a propósito más amplia.
          */}
          {buscando && (
            <p style={{ margin: "6px 0 0", fontSize: 11, color: T.muted }}>
              {lista.length === 0
                ? buscandoEnMensajes
                  ? t("Buscando en los mensajes…")
                  : t("No hay ninguna conversación con eso.")
                : `${lista.length} ${lista.length === 1 ? "conversación" : "conversaciones"}, buscando en nombres, viñetas y en todos los mensajes, de todas las redes y también en las archivadas.`}
            </p>
          )}

          {!filtrosPlegados && (
          <>
          {/*
            De quién son los hilos.

            Una lista y no pastillas como las redes o las etiquetas: los
            asesores son varios y crecen, y una fila de pastillas con seis
            nombres se come la mitad de la columna, que ya es angosta.

            «Sin asignar» no está acá aunque parezca que corresponde. Es una de
            las pestañas de arriba —con su contador, porque es una fila de
            trabajo y no un filtro— y tenerlo en los dos lugares dejaría dos
            controles que se contradicen: elegir un asesor con la pestaña «sin
            asignar» puesta no puede dar nada nunca.
          */}
          {activosCon(cat.vendedores, porVendedor).length > 1 && (
            <select
              value={porVendedor ?? ""}
              onChange={(e) =>
                setPorVendedor(e.target.value === "" ? null : Number(e.target.value))
              }
              aria-label={t("Filtrar por asesor")}
              title={t("Ver sólo los hilos de una asesora")}
              style={{
                width: "100%",
                height: 30,
                marginTop: 7,
                boxSizing: "border-box",
                padding: "0 8px",
                fontSize: 12.5,
                borderRadius: 7,
                border: `1px solid ${porVendedor == null ? T.border : accent}`,
                background: porVendedor == null ? T.surface : softer(accent),
                color: T.ink,
              }}
            >
              <option value="">{t("Todas las asesoras")}</option>
              {/* Igual que en la ficha: no se ofrece a quien está de baja, pero
                  si el filtro puesto es el suyo su nombre no desaparece. */}
              {activosCon(cat.vendedores, porVendedor).map((v) => (
                <option key={v.id} value={v.id}>{v.nombre}</option>
              ))}
            </select>
          )}

          {listasDeFiltro && (listasDeFiltro.bases.length > 0 || listasDeFiltro.envios.length > 0) && (
            <div data-filtros-de-base style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, marginTop: 7 }}>
              {listasDeFiltro.bases.length > 0 && (
                <select
                  value={porBase ?? ""}
                  onChange={(e) => setPorBase(e.target.value === "" ? null : Number(e.target.value))}
                  aria-label={t("Filtrar por base")}
                  title={t("Ver sólo los chats de la gente de una base subida")}
                  style={{
                    minWidth: 0,
                    height: 30,
                    boxSizing: "border-box",
                    padding: "0 8px",
                    fontSize: 12.5,
                    borderRadius: 7,
                    border: `1px solid ${porBase == null ? T.border : accent}`,
                    background: porBase == null ? T.surface : softer(accent),
                    color: T.ink,
                  }}
                >
                  <option value="">{t("Todas las bases")}</option>
                  {listasDeFiltro.bases.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.nombre} · {dia(b.creadoEn)}
                    </option>
                  ))}
                </select>
              )}
              {listasDeFiltro.envios.length > 0 && (
                <select
                  value={porEnvio ?? ""}
                  onChange={(e) => setPorEnvio(e.target.value === "" ? null : Number(e.target.value))}
                  aria-label={t("Filtrar por envío masivo")}
                  title={t("Ver sólo los chats de quienes recibieron un envío masivo")}
                  style={{
                    minWidth: 0,
                    height: 30,
                    boxSizing: "border-box",
                    padding: "0 8px",
                    fontSize: 12.5,
                    borderRadius: 7,
                    border: `1px solid ${porEnvio == null ? T.border : accent}`,
                    background: porEnvio == null ? T.surface : softer(accent),
                    color: T.ink,
                  }}
                >
                  <option value="">{t("Todos los envíos")}</option>
                  {listasDeFiltro.envios.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.nombre} · {dia(e.creadoEn)}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
          {(porBase != null || porEnvio != null) && !buscando && (
            <p data-resumen-filtro-base style={{ margin: "6px 0 0", fontSize: 12, color: delEnvio?.error && porEnvio != null ? "#9E2F29" : T.muted, lineHeight: 1.45 }}>
              {porEnvio != null && delEnvio?.id !== porEnvio
                ? t("Buscando…")
                : porEnvio != null && delEnvio?.error
                  ? delEnvio.error
                  : `${lista.length} ${lista.length === 1 ? "chat" : "chats"} ${
                      porBase != null && porEnvio != null
                        ? "de esa base que recibieron ese envío"
                        : porBase != null
                          ? "de gente de esa base"
                          : "de quienes recibieron ese envío"
                    }.`}{" "}
              <button
                type="button"
                onClick={() => {
                  setPorBase(null);
                  setPorEnvio(null);
                }}
                style={{ fontSize: 12, color: accent, padding: 0 }}
              >
                {t("Quitar")}
              </button>
            </p>
          )}

          <div data-contestadas style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 7 }}>
            <label htmlFor="inbox-contestadas" style={{ fontSize: 12, color: T.muted, whiteSpace: "nowrap" }}>
              {t("Contestadas el")}
            </label>
            <input
              id="inbox-contestadas"
              type="date"
              value={diaContestadas ?? ""}
              max={hoyEnElSalvador()}
              onChange={(e) => {
                setDiaContestadas(e.target.value || null);
                // Con un día puesto, las pestañas de trabajo no aplican.
                setSoloPendientes(false); setSoloSolicitudes(false); setVistaIg(null);
                setSoloSinAsignar(false);
              }}
              style={{
                flex: 1,
                minWidth: 0,
                height: 30,
                boxSizing: "border-box",
                padding: "0 6px",
                fontSize: 12.5,
                borderRadius: 7,
                border: `1px solid ${diaContestadas ? accent : T.border}`,
                background: diaContestadas ? softer(accent) : T.surface,
                color: T.ink,
              }}
            />
            {diaContestadas && (
              <button
                type="button"
                onClick={() => setDiaContestadas(null)}
                style={{ height: 30, padding: "0 10px", fontSize: 12, borderRadius: 7, border: `1px solid ${T.border}`, background: T.surface, color: T.ink }}
              >
                {t("Quitar")}
              </button>
            )}
          </div>
          {diaContestadas && (
            <p data-resumen-contestadas style={{ margin: "6px 0 0", fontSize: 12, color: errorContestadas ? "#9E2F29" : T.muted, lineHeight: 1.45 }}>
              {errorContestadas
                ? errorContestadas
                : contestadas == null
                  ? t("Buscando…")
                  : (() => {
                      const filas = contestadas.filter((f) => porVendedor == null || f.vendedorId === porVendedor);
                      const conv = new Set(filas.map((f) => f.conversacionId)).size;
                      const msjs = filas.reduce((a, f) => a + f.mensajes, 0);
                      const quien = porVendedor == null ? "" : ` por ${cat.vendedores.find((v) => v.id === porVendedor)?.nombre ?? "esa asesora"}`;
                      return `${conv} ${conv === 1 ? "conversación contestada" : "conversaciones contestadas"}${quien} ese día, con ${msjs} ${msjs === 1 ? "mensaje" : "mensajes"}.`;
                    })()}
            </p>
          )}
          </>
          )}
        </div>

        {/*
          Las redes.

          Va arriba de las etiquetas porque es un corte más grueso: primero por
          dónde llegó, después cómo está marcada. Y a diferencia de las
          etiquetas, esta fila aparece siempre —aunque hoy todo sea WhatsApp—
          porque además de filtrar dice qué redes están previstas y qué le
          falta a cada una.
        */}
        {/*
          El área académica no ve la lista de canales: su bandeja entera es
          lo suyo, y en su lugar dice de qué área es. Pedido el 29/10/2026.
        */}
        {area === "academico" && (
          <div
            data-area-de-la-bandeja="academico"
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "baseline",
              columnGap: 8,
              rowGap: 2,
              padding: "9px 12px",
              borderBottom: `1px solid ${T.border}`,
              fontSize: 12.5,
            }}
          >
            <strong style={{ color: accent, whiteSpace: "nowrap" }}>{t("🎓 Área académica")}</strong>
            <span style={{ color: T.muted, fontSize: 11.5 }}>
              {t("Tus chats y las respuestas de tus masivos")}
            </span>
          </div>
        )}
        {!filtrosPlegados && area !== "academico" && (
          <CanalesDeLaBandeja
            cuantos={porRed}
            sinLeer={sinLeerPorRed}
            abiertos={abiertos}
            conectados={canalesConectados}
            accent={accent}
            onAlternar={alternarCanal}
            academico={deAcademico}
          />
        )}

        {/* Filtro por etiqueta. Sólo aparece si hay etiquetas creadas: una fila
            de controles vacía en una bandeja recién estrenada es ruido. */}
        {!filtrosPlegados && etiquetas.some((e) => e.activa) && (
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 4,
              padding: "8px 12px",
              borderBottom: `1px solid ${T.border}`,
            }}
          >
            {etiquetas
              .filter((e) => e.activa)
              .map((e) => {
                const puesta = porEtiqueta === e.id;
                return (
                  <button
                    key={e.id}
                    type="button"
                    onClick={() => setPorEtiqueta(puesta ? null : e.id)}
                    style={{
                      height: 20,
                      padding: "0 8px",
                      fontSize: 10.5,
                      fontWeight: 600,
                      borderRadius: 10,
                      border: `1px solid ${e.color}`,
                      background: puesta ? e.color : "transparent",
                      color: puesta ? "#fff" : e.color,
                    }}
                  >
                    {e.nombre}
                  </button>
                );
              })}
          </div>
        )}

        <div className="bandeja-filas" style={{ overflowY: "auto", flex: 1 }}>
          {lista.length === 0 && (
            <p style={{ margin: 0, padding: 16, fontSize: 12.5, color: T.muted, lineHeight: 1.6 }}>
              {/*
                El aviso habla del canal que se está mirando.
                ----------------------------------------------------------------
                Decía siempre «al número de WhatsApp del instituto». Con el
                filtro puesto en Instagram eso es directamente falso, y manda a
                revisar la integración equivocada: se lee que se espera un
                mensaje de WhatsApp en una pestaña que dice Instagram.

                Sin filtro no se nombra ninguna red. Es el caso de todos los
                días —la bandeja mezcla los canales— y nombrar uno solo ahí
                volvería a mentir, esta vez al revés.
              */}
              {vistaIg === "ocultas"
                ? t("No hay solicitudes ocultas: Instagram no filtró ningún chat como posible spam.")
                : vistaIg === "general"
                ? t("Todavía no ha escrito nadie por Instagram.")
                : soloSolicitudes
                ? t("No hay solicitudes: nadie nuevo escribió por Instagram ni Messenger sin venir de un anuncio.")
                : soloMonitoreo
                ? t("No hay alertas del agente sin atender.")
                : soloPendientes
                ? /*
                     Con «Pendientes» puesto, la lista vacía es una BUENA
                     noticia y tiene que leerse así. El texto de abajo —«todavía
                     no ha escrito nadie»— sería falso y alarmante: hay
                     conversaciones, lo que no hay es nada por contestar.
                   */
                  t("No queda nada pendiente: todos los hilos están leídos y contestados.")
                : verArchivadas
                ? t("No hay conversaciones archivadas.")
                : abiertos.has(CLAVE_ACADEMICO) || area === "academico"
                ? t("Todavía no hay chats asignados al área académica.")
                : abiertos.size === 0
                  ? t("Todavía no ha escrito nadie. Cuando llegue el primer mensaje, va a aparecer acá.")
                  : abiertos.size === 1
                    ? `Todavía no ha escrito nadie por ${canalDe([...abiertos][0]).nombre}. ` +
                      `Cuando llegue el primer mensaje ${canalDe([...abiertos][0]).porDondeLlega}, va a aparecer acá.`
                    : `Todavía no ha escrito nadie por ${[...abiertos]
                        .map((k) => canalDe(k).nombre)
                        .join(" ni ")}.`}
            </p>
          )}

          {/*
            ENTRENAMIENTO MATHIEU, fijo arriba de todo (27/11/2026).
            ------------------------------------------------------------------
            No es un chat con un cliente: abre la pantalla donde Raquel y
            Alexandra le enseñan a Mathieu (se aplica al momento). Sólo lo
            ven ellas y los administradores. En morado para que no se
            confunda con un lead ni con el verde del agente.
          */}
          {resumenEnt?.puede && !buscando && (
            <button
              type="button"
              data-fila-entrenamiento
              onClick={() => setEntrenando("fijo")}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 4,
                width: "100%",
                textAlign: "left",
                padding: "10px 14px",
                border: "none",
                borderBottom: `1px solid ${MORADO.borde}`,
                background: MORADO.fondo,
                boxShadow: `inset 4px 0 0 ${MORADO.fuerte}`,
                cursor: "pointer",
              }}
            >
              <span style={{ display: "flex", justifyContent: "space-between", gap: 8, width: "100%" }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: T.ink }}>📌 🤖 {t("Entrenamiento Mathieu")}</span>
                <span style={{ fontSize: 10.5, color: MORADO.texto }}>{t("fijo")}</span>
              </span>
              <span style={{ fontSize: 11.5, color: MORADO.texto, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {resumenEnt.ultimo
                  ? `${resumenEnt.ultimo.quien ?? t("Equipo")}: ${resumenEnt.ultimo.situacion}`
                  : t("Elige un lead y enséñale cómo contestar")}
              </span>
              <span style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                <span className="pill" style={chip("#fff", MORADO.fuerte)}>{t("Chat interno")}</span>
                <span className="pill" data-cambios-activos={resumenEnt.activos} style={chip(MORADO.texto, "#fff")}>
                  {resumenEnt.activos} {resumenEnt.activos === 1 ? t("cambio activo") : t("cambios activos")}
                </span>
                {resumenEnt.hoy > 0 && (
                  <span className="pill" style={chip("#14532D", "#E8F6EE")}>
                    {resumenEnt.hoy} {t("hoy")}
                  </span>
                )}
              </span>
            </button>
          )}

          {/*
            CONOCIMIENTOS DE MATHIEU, fijo debajo del entrenamiento (11/12/2026).
            Lo que sabe el agente: aprobar lo que el aprendizaje diario deja
            pendiente, ver lo que aprende cada día y editar cualquier tema.
          */}
          {resumenCon?.puede && !buscando && (
            <button
              type="button"
              data-fila-conocimientos
              onClick={() => setConociendo(true)}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 4,
                width: "100%",
                textAlign: "left",
                padding: "10px 14px",
                border: "none",
                borderBottom: `1px solid ${MORADO.borde}`,
                background: MORADO.fondo,
                boxShadow: `inset 4px 0 0 ${MORADO.fuerte}`,
                cursor: "pointer",
              }}
            >
              <span style={{ display: "flex", justifyContent: "space-between", gap: 8, width: "100%" }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: T.ink }}>📌 📚 {t("Conocimientos de Mathieu")}</span>
                <span style={{ fontSize: 10.5, color: MORADO.texto }}>{t("fijo")}</span>
              </span>
              <span style={{ fontSize: 11.5, color: MORADO.texto }}>
                {t("Lo que sabe Mathieu: aprobar, ver lo aprendido y corregir")}
              </span>
              {resumenCon.pendientes > 0 && (
                <span style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                  <span className="pill" data-pendientes-con={resumenCon.pendientes} style={chip("#7A4B00", "#FFF4DB")}>
                    {resumenCon.pendientes} {t("por aprobar")}
                  </span>
                </span>
              )}
            </button>
          )}

          {filasConDias}
          {lista.length > tope && (
            <button
              type="button"
              onClick={() => setTope((n) => n + POR_PAGINA_DE_CHATS)}
              style={{
                display: "block",
                width: "100%",
                padding: "12px 14px",
                fontSize: 12.5,
                color: accent,
                background: "transparent",
                border: "none",
                borderBottom: `1px solid ${T.border}`,
                cursor: "pointer",
              }}
            >
              {t("Mostrar más")} ({lista.length - tope})
            </button>
          )}
        </div>
      </div>
      )}

      {/* --------------------------------------------------- la conversación */}
      <div
        className="bandeja-hilo"
        data-detalles={detallesEnTelefono ? "si" : "no"}
        data-detalles-laptop={detallesEnLaptop ? "si" : "no"}
        style={{
          background: T.surface,
          border: `1px solid ${T.border}`,
          borderRadius: 10,
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        {!actual ? (
          <p style={{ margin: "auto", fontSize: 13, color: T.muted }}>
            {soloHilo
              ? t("Este cliente todavía no tiene una conversación.")
              : t("Elegí una conversación de la izquierda.")}
          </p>
        ) : (
          <>
            <div className="encabezado-del-hilo" style={{ ...th, display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
              <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                {/* Sólo en el teléfono: volver a la lista, como en WhatsApp. */}
                {!soloHilo && (
                  <button
                    type="button"
                    className="solo-telefono"
                    onClick={() => setAbierta(null)}
                    aria-label={t("Volver a los chats")}
                    style={{
                      width: 34,
                      height: 34,
                      flexShrink: 0,
                      fontSize: 22,
                      lineHeight: 1,
                      color: accent,
                      background: "transparent",
                    }}
                  >
                    ‹
                  </button>
                )}
              <span style={{ minWidth: 0 }}>
                <span style={{ display: "block", fontSize: 14, fontWeight: 600 }}>
                  {tituloDeHilo(actual)}
                </span>
                <span
                  className="mono"
                  style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11, color: T.faint }}
                >
                  {/*
                    Acá sí va siempre, aunque haya una sola red.

                    Es donde se decide qué escribir, y qué se puede escribir
                    depende de por dónde sale: las plantillas son de WhatsApp,
                    la ventana de Instagram dura siete días. Saber por dónde se
                    está contestando no puede depender de mirar el ícono de la
                    fila de la izquierda.
                  */}
                  <span aria-hidden>{canal.icono}</span>
                  <span style={{ color: canal.color, fontWeight: 600 }}>{canal.nombre}</span>
                  {/*
                    El dato con el que quien atiende ubica a la persona.

                    En WhatsApp es el teléfono, con su «+» de número. En
                    Instagram es el @usuario, que es con lo que se mira el
                    perfil antes de contestar —lo que allá resuelve el número—.
                    Cuando Meta no entrega el usuario no se pone nada: el IGSID
                    son diecisiete dígitos que no le dicen nada a nadie, y
                    mostrarlos ahí sólo ensucia el encabezado.
                  */}
                  {actual.telefono ? (
                    <>
                      <span>·</span>
                      <span>+{actual.telefono}</span>
                    </>
                  ) : actual.usuario ? (
                    <>
                      <span>·</span>
                      <span>@{actual.usuario}</span>
                    </>
                  ) : null}
                </span>
              </span>
              </span>

              {!soloHilo && (
                <button
                  type="button"
                  className="solo-telefono"
                  onClick={() => setDetallesEnTelefono((v) => !v)}
                  aria-expanded={detallesEnTelefono}
                  aria-label={detallesEnTelefono ? t("Ocultar las opciones del chat") : t("Opciones del chat")}
                  style={{
                    width: 38,
                    height: 34,
                    flexShrink: 0,
                    fontSize: 20,
                    lineHeight: 1,
                    borderRadius: 8,
                    border: `1px solid ${detallesEnTelefono ? accent : T.border}`,
                    background: detallesEnTelefono ? softer(accent) : T.surface,
                    color: accent,
                  }}
                >
                  ⋯
                </button>
              )}

              <span className="acciones-del-hilo" style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                {!soloHilo && (
                  <button
                    type="button"
                    className="solo-pantalla-baja"
                    data-ver-detalles-laptop
                    onClick={cambiarDetallesEnLaptop}
                    aria-expanded={detallesEnLaptop}
                    style={{
                      height: 30,
                      padding: "0 10px",
                      borderRadius: 7,
                      fontSize: 12,
                      border: `1px solid ${detallesEnLaptop ? accent : T.border}`,
                      background: detallesEnLaptop ? softer(accent) : T.surface,
                      color: accent,
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {t("Etapa y etiquetas")} {detallesEnLaptop ? "▴" : "▾"}
                  </button>
                )}
                <select
                  value={actual.vendedorId ?? ""}
                  onChange={(e) =>
                    void cambiarVendedor(e.target.value === "" ? null : Number(e.target.value))
                  }
                  title={t("A quién le toca dar seguimiento")}
                  style={{
                    height: 30,
                    padding: "0 8px",
                    fontSize: 12.5,
                    borderRadius: 6,
                    border: `1px solid ${actual.vendedorId == null ? "var(--crm-resalte)" : T.border}`,
                    background: actual.vendedorId == null ? "#FFF6D6" : T.surface,
                    color: T.ink,
                  }}
                >
                  <option value="">{t("Sin asignar")}</option>
                  {/* Igual que en la ficha: no se ofrece a quien está de baja,
                      pero si el hilo ya es suyo su nombre no desaparece. */}
                  {activosCon(cat.vendedores, actual.vendedorId).map((v) => (
                    <option key={v.id} value={v.id}>{v.nombre}</option>
                  ))}
                </select>

                {/*
                  El teléfono: llamar, o pedir permiso para poder.

                  Un solo botón y no dos, y cuál es lo decide la regla. WhatsApp
                  no deja llamarle a nadie que no lo haya aceptado antes, así
                  que un botón «Llamar» siempre visible fallaría para casi
                  todos los clientes —y quien atiende se enteraría con el
                  cliente del otro lado esperando—.

                  Cuando no hay nada que ofrecer no hay botón: ni «Llamar» que
                  va a fallar, ni «Pedir permiso» a alguien que ya dijo que no.
                  El porqué se lee abajo, en la línea de estado.

                  Sólo por WhatsApp: en Instagram no existen las llamadas.
                */}
                {onLlamar && canal.clave === "whatsapp" && textoDelBoton && !bloqueadoPorAgente && (
                  <button
                    type="button"
                    onClick={() => {
                      if (conElTelefono === "llamar") return onLlamar(actual.id);
                      void pedirElPermiso(actual.id);
                    }}
                    disabled={pidiendoPermiso}
                    title={comoSeExplica(conElTelefono, permiso)}
                    style={boton(conElTelefono === "llamar" ? "#2F6B4F" : accent)}
                  >
                    📞 {pidiendoPermiso ? t("Mandando…") : textoDelBoton}
                  </button>
                )}

                {/*
                  La ficha, o abrirla si todavía no hay.

                  Nunca lleva a otra pantalla. Antes, cuando esta persona no
                  tenía lead, «Ver ficha» saltaba a Clientes —donde tampoco
                  está, porque esa pantalla lista oportunidades— y el hilo
                  abierto se perdía por nada.

                  Que no tenga lead pasa cuando el webhook no llegó a abrirlo:
                  guarda el mensaje y sigue aunque el alta falle, a propósito,
                  para no perder lo que escribió el cliente. Éste es el clic
                  que lo completa.
                */}
                {soloHilo ? null : suOportunidad ? (
                  <button
                    type="button"
                    onClick={() => onVerFicha(suOportunidad.id)}
                    title={`Ver la ficha de ${suOportunidad.codigo}, sin salir de la bandeja`}
                    style={boton(accent)}
                  >
                    {t("Ver ficha")}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void abrirElLead(actual.id)}
                    disabled={abriendoLead}
                    title={t("Esta persona todavía no tiene lead: se le abre uno y se ve su ficha")}
                    style={boton(accent)}
                  >
                    {abriendoLead ? t("Abriendo…") : t("Abrir lead")}
                  </button>
                )}
                {/* «No era lead» borra al cliente y «Archivar» lo saca de la
                    bandeja: con la ficha del mismo lead al lado, no van acá. */}
                {!soloHilo && (
                  <>
                    <button
                      type="button"
                      onClick={descartar}
                      title={t("Número equivocado o proveedor: quita el cliente creado y archiva")}
                      style={boton(T.muted)}
                    >
                      {t("No era lead")}
                    </button>
                    <button
                      type="button"
                      onClick={() => void archivar(actual.id, !actual.archivada).then(() => onRefrescar(actual.id))}
                      style={boton(T.muted)}
                    >
                      {actual.archivada ? t("Desarchivar") : t("Archivar")}
                    </button>
                  </>
                )}
              </span>
            </div>

            {/* Las reglas del equipo que se olvidan justo acá: un chat sin
                dueña, o el de otra persona. Ver `ReglasDelEquipo`. */}
            {reglas?.ver && (
              <AvisoDeReglas
                vendedorId={actual.vendedorId}
                miVendedorId={reglas.miVendedorId}
                nombreDeLaDuena={
                  cat.vendedores.find((v) => v.id === actual.vendedorId)?.nombre ?? null
                }
                onDejarNoLeido={async () => {
                  const id = actual.id;
                  const r = await marcar(id, "no_leida", true);
                  if (!r.ok) {
                    window.alert(r.error ?? t("No se pudo dejar en «No leído»."));
                    return;
                  }
                  setAbierta(null);
                  onRefrescar(id);
                }}
              />
            )}

            {/* En qué anda la venta, y las etiquetas de la conversación. Van
                juntos pero son cosas distintas: lo de arriba es el pipeline de
                verdad —la misma fila que ve la ficha— y lo de abajo es lo que
                el pipeline no dice. */}
            <div
              className="detalles-del-hilo"
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 7,
                padding: "9px 14px",
                borderBottom: `1px solid ${T.border}`,
                background: T.surface,
              }}
            >
              {soloHilo ? null : suOportunidad ? (
                <EstadoDelLead
                  oportunidad={suOportunidad}
                  accent={accent}
                  onCambio={onRefrescar}
                  onVerFicha={() => onVerFicha(suOportunidad.id)}
                />
              ) : (
                <span style={{ fontSize: 11.5, color: T.faint, lineHeight: 1.45 }}>
                  {t("Todavía no tiene una oportunidad abierta, así que no hay etapa ni estado que mostrar. Con «Abrir lead», acá arriba, entra al Pipeline y al tablero.")}
                </span>
              )}

              <EtiquetasConversacion
                conversacionId={actual.id}
                puestas={actual.etiquetaIds}
                etiquetas={etiquetas}
                accent={accent}
                onCambio={onRefrescar}
                // «Necesita atención» desbloquea un chat del agente: sólo dirección.
                noSePuedenPoner={!esAdmin && idAtencion != null ? [idAtencion] : []}
              />

              {/*
                En qué anda el permiso para llamar.

                Va escrito y no sólo en el «title» del botón porque los tres
                estados sin botón —ya se le pidió, dijo que no, hace más de 24 h
                que no escribe— no tienen dónde mostrarse: sin esta línea, el
                botón simplemente no estaría y nadie sabría por qué.

                Cuando ya se puede llamar también se dice, porque el permiso se
                vence: quien ve «Llamar» tiene que poder saber que eso no dura
                para siempre.
              */}
              {onLlamar && canal.clave === "whatsapp" && !bloqueadoPorAgente && (
                <span style={{ fontSize: 11.5, color: T.faint, lineHeight: 1.45 }}>
                  📞 {comoSeExplica(conElTelefono, permiso)}
                </span>
              )}
            </div>

            {/* `data-hilo` marca sólo las burbujas, aparte del resumen que la
                lista de la izquierda muestra del mismo mensaje. Sin eso, una
                prueba que busque el texto en la pantalla entera pasa en verde
                leyendo el resumen aunque la burbuja no esté —que es justo el
                error que la escuela reportó—. */}
            <div
              data-hilo={actual.id}
              style={{ flex: 1, overflowY: "auto", padding: "14px 16px", background: T.paper }}
            >
              {delHilo.map((m, i) => {
                const mio = m.direccion === "saliente";
                /* Letra blanca sólo sobre la burbuja de color: en la nota interna (amarilla) no se lee. */
                const sobreColor = mio && !m.privado;
                // El día cambió respecto del mensaje anterior: va un separador.
                const nuevoDia = i === 0 || claveDeDia(delHilo[i - 1].creadoEn) !== claveDeDia(m.creadoEn);
                // Sólo los propios llevan acuse: de un mensaje que mandó el
                // cliente no hay nada que informar sobre su entrega.
                const acuse = mio ? acuseDe(m.estado) : null;
                return (
                  <Fragment key={m.id}>
                    {nuevoDia && <SeparadorDeDia iso={m.creadoEn} enHilo />}
                  <div
                    
                    style={{
                      display: "flex",
                      justifyContent: mio ? "flex-end" : "flex-start",
                      marginBottom: 8,
                    }}
                  >
                    {/*
                      Una columna: la burbuja arriba y sus reacciones debajo.

                      El tope de ancho pasó de la burbuja a esta columna, y por
                      eso hace falta `alignItems`: sin él, la burbuja —que es un
                      bloque— se estiraría al 74% completo aunque el mensaje
                      diga «ok», y el hilo entero quedaría de cajas del mismo
                      tamaño. Alineada al mismo borde que el mensaje, la fila de
                      reacciones cae justo debajo de la burbuja.
                    */}
                    <div
                      style={{
                        maxWidth: "74%",
                        display: "flex",
                        flexDirection: "column",
                        alignItems: mio ? "flex-end" : "flex-start",
                      }}
                    >
                    <div
                      style={{
                        maxWidth: "100%",
                        padding: "8px 11px",
                        borderRadius: 10,
                        /*
                          Los de la persona destacada de la marca (Alexandra
                          en LAC, Raquel en HC) van en verde azulado, con su
                          nombre arriba (17/12/2026): se distinguen de un
                          vistazo de los del agente y del resto del equipo.
                        */
                        background: m.privado ? "#FFF6D6" : m.autorDestacado ? COLOR_DESTACADA : mio ? accent : T.surface,
                        color: m.privado ? "#8A5200" : mio ? "#fff" : T.ink,
                        border: m.privado
                          ? "1px dashed #C79A2E"
                          : mio
                          ? "none"
                          : `1px solid ${T.border}`,
                        fontSize: 13,
                        lineHeight: 1.5,
                        whiteSpace: "pre-wrap",
                        wordBreak: "break-word",
                      }}
                    >
                      {m.privado && (
                        <span style={{ display: "block", fontSize: 10, fontWeight: 600, marginBottom: 3 }}>
                          {t("NOTA INTERNA")}
                        </span>
                      )}
                      {m.autorDestacado && !m.privado && (
                        <span
                          data-autor-destacado={m.autorDestacado}
                          style={{
                            display: "block",
                            fontSize: 9.5,
                            fontWeight: 700,
                            letterSpacing: "0.05em",
                            textTransform: "uppercase",
                            marginBottom: 4,
                            color: "rgba(255,255,255,0.9)",
                          }}
                        >
                          {t("Respondió")} {m.autorDestacado}
                        </span>
                      )}
                      {/*
                        De qué anuncio vino, arriba del mensaje y no adentro:
                        lo que la persona escribió es una cosa y de dónde venía
                        es otra. WhatsApp lo dibuja igual, por lo mismo.
                      */}
                      {m.origen && <DeDondeVino origen={m.origen} mio={sobreColor} />}
                      {/*
                        El texto, dibujado como lo dibuja el teléfono.

                        Sin esto la asesora pulsa «negrita», manda, y en su
                        propia burbuja relee `*Hola*` con los asteriscos a la
                        vista: el mensaje salió bien pero parece que el botón
                        falló. `conMarcas` sale de la ficha del canal, así que
                        en Instagram y Messenger —donde el cliente recibe los
                        asteriscos— se muestra crudo, que es la verdad.
                      */}
                      {/*
                        En una plantilla, la imagen va ARRIBA.
                        --------------------------------------------------------
                        Porque eso es un encabezado: Meta lo dibuja sobre el
                        texto y así le llega al cliente. Con la imagen abajo, la
                        burbuja del CRM no se parece a la que la persona tiene en
                        el teléfono, y comparar las dos es justamente lo que hace
                        una asesora cuando quiere saber qué se mandó.

                        En un mensaje suelto se queda abajo: ahí el texto es el
                        pie de la foto, no su encabezado.
                      */}
                      {m.tipo === "template" && (
                        <MediaMensaje
                          mensaje={m}
                          url={m.mediaRuta ? (urls[m.mediaRuta] ?? null) : null}
                          mio={mio}
                          oportunidadId={suOportunidad?.id ?? null}
                          onGuardado={onRefrescar}
                        />
                      )}
                      {/*
                        Con la tarjeta del contacto puesta, el texto sobra: el
                        mensaje dice «Contacto: Mami❤️» y la tarjeta ya lo
                        encabeza con ese mismo nombre. Repetido se lee como si
                        fueran dos cosas distintas.
                      */}
                      {/*
                        Una cita va como tarjeta y no como texto: es la única
                        línea del hilo que obliga a estar en un lugar a una
                        hora, y en el gris de todo lo demás se pierde.
                      */}
                      {m.tipo === "cita" ? (
                        <CitaMensaje texto={m.texto} mio={sobreColor} />
                      ) : (
                        !contactos[m.id] && (
                          <TextoConFormato
                            texto={contenido(m)}
                            conMarcas={canal.puede.formato === "si"}
                          />
                        )
                      )}
                      {m.tipo !== "template" && (
                        <MediaMensaje
                          mensaje={m}
                          url={m.mediaRuta ? (urls[m.mediaRuta] ?? null) : null}
                          mio={mio}
                          oportunidadId={suOportunidad?.id ?? null}
                          onGuardado={onRefrescar}
                        />
                      )}

                      {/*
                        El contacto compartido, con su número.
                        ------------------------------------------------------
                        Acá se leía sólo el nombre —«Contacto: Mami❤️»— y el
                        número, que Meta manda en el mismo mensaje, no aparecía
                        por ningún lado: había que abrir WhatsApp en el teléfono
                        para copiarlo.
                      */}
                      {contactos[m.id] && (
                        <ContactoDelMensaje
                          contactos={contactos[m.id]}
                          mio={sobreColor}
                          onAbierto={onRefrescar}
                        />
                      )}
                      {/*
                        El número que el cliente ESCRIBIÓ (25/11/2026): la misma
                        tarjeta que la de un contacto compartido, para copiarlo
                        o guardarlo en su ficha. Sólo en lo que escribe el
                        cliente, y sin el número desde el que ya está escribiendo.
                      */}
                      {!mio && !m.privado && !contactos[m.id] && m.texto && (
                        <TelefonosDelMensaje
                          telefonos={telefonosEnTexto(m.texto).filter(
                            (x) => x.paraMarcar !== (actual.telefono ?? "").replace(/\D/g, ""),
                          )}
                          conversacionId={actual.id}
                          onGuardado={() => onRefrescar(actual.id)}
                        />
                      )}
                      <span
                        className="mono"
                        style={{
                          display: "block",
                          marginTop: 4,
                          fontSize: 10,
                          opacity: 0.7,
                          textAlign: "right",
                        }}
                      >
                        {/* La fecha junto a la hora (18/12/2026): en un chat de
                            varios días, la hora sola no dice de cuándo es. */}
                        {dia(m.creadoEn)} · {hora(m.creadoEn)}
                        {/*
                          La palabra sigue estando, y en castellano: el estado
                          se guarda como lo manda Meta —«delivered», «read»— y
                          leer inglés en medio de una pantalla en español hace
                          dudar de si dice lo que uno cree. Si el valor no se
                          reconoce se muestra crudo, que es mejor que callarlo.
                        */}
                        {mio && m.estado ? ` · ${acuse ? t(COMO_SE_DICE[acuse]) : m.estado}` : ""}
                        {acuse && (
                          <AcuseDeMensaje
                            acuse={acuse}
                            color={m.privado ? "#8A5200" : mio ? "#fff" : T.ink}
                          />
                        )}
                      </span>
                      {/*
                        El motivo, en castellano.
                        ------------------------------------------------------
                        Acá salía lo que manda Meta y nada más, o sea «Media
                        upload error» en medio de una pantalla en español. Es de
                        los errores que no dicen nada hasta que se sabe qué
                        significan —Meta no pudo bajar la imagen del encabezado—
                        y que se arreglan solos una vez dicho.
                      */}
                      {m.error && (
                        <span style={{ display: "block", marginTop: 3, fontSize: 10.5, color: "#FFD9D4" }}>
                          {porQueNoLlego(m.error)}
                        </span>
                      )}
                      </div>

                      {/*
                        «Enseñar a Mathieu» (27/11/2026): debajo de lo que
                        escribió el agente, para quien puede entrenarlo. Abre
                        el entrenamiento con este chat y este mensaje ya
                        marcados: no hay que copiar ni hacer captura.
                      */}
                      {resumenEnt?.puede && mio && !m.privado && m.origen && "agente_ia" in (m.origen as object) && (
                        <button
                          type="button"
                          data-ensenar-mathieu={m.id}
                          onClick={() => setEntrenando({ conversacionId: actual.id, mensajeId: m.id })}
                          style={{
                            alignSelf: "flex-end",
                            marginTop: 3,
                            height: 24,
                            padding: "0 9px",
                            borderRadius: 12,
                            fontSize: 11,
                            fontWeight: 600,
                            border: `1px solid ${MORADO.borde}`,
                            background: MORADO.fondo,
                            color: MORADO.texto,
                            cursor: "pointer",
                          }}
                        >
                          🤖 {t("Enseñar a Mathieu")}
                        </button>
                      )}

                      {/* Las reacciones van FUERA de la burbuja.
                          Adentro heredarían su fondo —el azul de los nuestros—
                          y un emoji sobre azul se lee como parte del mensaje.
                          Afuera se leen como lo que son: algo puesto encima. */}
                      {canal.puede.reaccionar === "si" && (
                        <ReaccionesDelMensaje
                          mensaje={m}
                          mio={mio}
                          accent={accent}
                          ventanaAbierta={!ventanaCerrada}
                          onCambio={() => onRefrescar(actual.id)}
                        />
                      )}
                    </div>
                  </div>
                  </Fragment>
                );
              })}
              <div ref={finRef} />
            </div>

            {/*
              El agente IA está contestando (26/11/2026).

              Justo arriba de donde se escribe, que es donde hace falta
              saberlo: si la asesora contesta a mano, el agente se hace a un
              lado solo. Se apaga en vivo cuando el agente suelta el hilo.
            */}
            {/*
              SOLICITUD DE MENSAJE (14/12/2026): como en Meta, se acepta para
              pasarla a la bandeja. Contestarle también la acepta.
            */}
            {actual.solicitud && (
              <div
                data-aviso-solicitud
                role="status"
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: 10,
                  margin: "0 0 8px",
                  padding: "8px 12px",
                  borderRadius: 8,
                  background: "#FFF1E6",
                  border: "1px solid #F5C9A6",
                  color: "#7A3A07",
                  fontSize: 12.5,
                }}
              >
                <span style={{ flex: 1, minWidth: 200 }}>
                  {actual.solicitudOculta ? (
                    <>
                      🙈 <b>{t("Solicitud oculta")}</b>:{" "}
                      {t("Instagram filtró este chat como posible spam. Revísalo y acéptalo si es un cliente; contestarle también lo acepta.")}
                    </>
                  ) : (
                    <>
                      📩 <b>{t("Solicitud de mensaje")}</b>:{" "}
                      {t("es la primera vez que esta persona escribe y no viene de un anuncio. Acéptala para pasarla a la bandeja; contestarle también la acepta.")}
                    </>
                  )}
                </span>
                <button
                  type="button"
                  data-aceptar-solicitud
                  onClick={() => {
                    const id = actual.id;
                    void aceptarSolicitud(id).then((r) => {
                      if (r.ok) onRefrescar(id);
                    });
                  }}
                  style={{
                    height: 30,
                    padding: "0 14px",
                    borderRadius: 7,
                    border: "none",
                    background: "#E8590C",
                    color: "#fff",
                    fontSize: 12.5,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  {t("Aceptar")}
                </button>
              </div>
            )}

            {/* Quién contesta este chat, como en Meta (10/12/2026). Sólo
                donde hay agente: Mathieu en LAC y, desde el 17/12/2026,
                Miranda en HC. */}
            {actual.conAgente && marcaDelChat.tieneAgenteIa && !bloqueadoPorAgente && (
              <ModoDelAgente
                key={actual.id}
                conversacionId={actual.id}
                agenteActivo={actual.agenteActivo === true}
                agenteModo={actual.agenteModo ?? null}
                accent={accent}
                onCambio={() => onRefrescar(actual.id)}
                onUsar={(sugerido) => {
                  setTexto(sugerido);
                  window.setTimeout(() => cajaTexto.current?.focus(), 0);
                }}
              />
            )}

            {actual.agenteActivo && (
              <p
                role="status"
                data-agente-contestando
                style={{
                  margin: 0,
                  padding: "9px 14px",
                  fontSize: 12.5,
                  lineHeight: 1.5,
                  background: AGENTE_VERDE.fondo,
                  color: AGENTE_VERDE.texto,
                  borderTop: `1px solid ${AGENTE_VERDE.raya}`,
                  borderLeft: `4px solid ${AGENTE_VERDE.raya}`,
                }}
              >
                <b>🤖 {t("El agente IA está contestando este chat")}</b>
                {actual.agenteDesde ? ` (${t("desde")} ${horaCorta(actual.agenteDesde)})` : ""}
                <br />
                {bloqueadoPorAgente ? (
                  <span data-chat-bloqueado>
                    🔒 {t("Chat bloqueado mientras el agente vende: se desbloquea cuando el agente marca «Necesita atención». Puedes dejar una nota interna para el equipo.")}
                  </span>
                ) : esAdmin && idAtencion != null && !actual.etiquetaIds.includes(idAtencion) ? (
                  <>
                    {t("Lleva el seguimiento de este lead. Para las asesoras está bloqueado; tú puedes escribir (dirección o «Desbloquear agente» en tu rol), y si escribes el agente se hace a un lado.")}{" "}
                    {/*
                      DESBLOQUEAR (17/12/2026): sólo dirección. Pone la misma
                      viñeta con que el agente pide ayuda, así la asesora entra
                      y todo lo demás funciona igual: al contestar ella, la
                      viñeta se va sola y el agente se hace a un lado.
                    */}
                    <button
                      type="button"
                      data-desbloquear-agente
                      onClick={() => {
                        const id = actual.id;
                        void marcarConversacion(id, idAtencion, true).then((r) => {
                          if (r.ok) onRefrescar(id);
                          else setAviso(r.error);
                        });
                      }}
                      style={{
                        marginLeft: 4,
                        height: 26,
                        padding: "0 10px",
                        borderRadius: 6,
                        border: `1px solid ${AGENTE_VERDE.raya}`,
                        background: "#fff",
                        color: AGENTE_VERDE.texto,
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      🔓 {t("Desbloquear para el equipo")}
                    </button>
                  </>
                ) : esAdmin && idAtencion != null && actual.etiquetaIds.includes(idAtencion) ? (
                  <>
                    {t("Desbloqueado: el equipo puede contestar. Al contestar, el agente se hace a un lado.")}{" "}
                    <button
                      type="button"
                      data-bloquear-agente
                      onClick={() => {
                        const id = actual.id;
                        void marcarConversacion(id, idAtencion, false).then((r) => {
                          if (r.ok) onRefrescar(id);
                          else setAviso(r.error);
                        });
                      }}
                      style={{
                        marginLeft: 4,
                        height: 26,
                        padding: "0 10px",
                        borderRadius: 6,
                        border: `1px solid ${AGENTE_VERDE.raya}`,
                        background: "#fff",
                        color: AGENTE_VERDE.texto,
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      🔒 {t("Volver a bloquear")}
                    </button>
                  </>
                ) : (
                  t("Lleva el seguimiento de este lead. Si escribes tú, el agente se hace a un lado.")
                )}
              </p>
            )}

            {aviso && (
              <p
                role="alert"
                style={{
                  margin: 0,
                  padding: "9px 14px",
                  fontSize: 12,
                  lineHeight: 1.5,
                  background: "#FAE8E6",
                  color: "#9E2F29",
                  borderTop: `1px solid ${T.border}`,
                }}
              >
                {t(aviso)}
              </p>
            )}

            {ventanaCerrada && !soloNotasAqui && (
              /*
               * Un `div`, no un `p`.
               *
               * Acá había un `<p>` con el aviso y, adentro, el selector de
               * plantillas —que es un `<div>` con un `<select>` y un botón—.
               * Eso es HTML inválido: el navegador cierra el párrafo antes del
               * div, así que el árbol que arma no es el que React dibujó.
               *
               * La consecuencia no es visual sino peor: React no puede
               * enganchar sus manejadores sobre un árbol que no reconoce, y el
               * botón «Mandar» queda dibujado pero muerto. Se hace clic y no
               * pasa nada, sin ningún error a la vista.
               */
              <div
                style={{
                  padding: "9px 14px",
                  background: "#FFF6D6",
                  color: "#8A5200",
                  borderTop: `1px solid ${T.border}`,
                }}
              >
                {/*
                  El aviso se arma con lo que dice el canal, no con «24 horas»
                  escrito acá. En Instagram y Messenger la ventana dura siete
                  días, y un aviso que dijera 24 horas haría dejar de contestar
                  conversaciones que todavía se pueden contestar.
                */}
                <p style={{ margin: 0, fontSize: 12, lineHeight: 1.5 }}>
                  {nuncaEscribio ? (
                    /*
                     * Nunca escribió: no hay ventana que se haya pasado.
                     *
                     * Se dice aparte y no con la explicación de la ventana,
                     * que habla del «último mensaje de la persona»: no hay
                     * ninguno. Sonaría a que se dejó pasar un plazo cuando en
                     * realidad nunca empezó a correr.
                     */
                    <>
                      {t("Esta persona todavía no le escribió al")} {canal.nombre} {t("del instituto.")}{" "}
                      {canal.puede.plantillas === "si"
                        ? t("Hasta que lo haga, sólo deja llegarle con una plantilla aprobada.")
                        : `Hasta que lo haga no hay forma de escribirle: ${canal.nombre} no deja escribir primero.`}
                    </>
                  ) : (
                    <>
                      {t("Se pasó la ventana para contestarle por")} {canal.nombre}. {t(canal.laVentana)}
                    </>
                  )}
                </p>

                {/*
                  Las plantillas son de WhatsApp y de nadie más.
                  Instagram y Messenger no tienen nada equivalente: pasada la
                  ventana no hay forma de escribir primero, hay que esperar.
                  Ofrecer el selector ahí sería ofrecer algo que no existe.
                */}
                {canal.puede.plantillas === "si" && (
                  <MandarPlantilla
                    conversacionId={actual.id}
                    plantillas={plantillas}
                    accent={accent}
                    onEnviado={() => onRefrescar(actual.id)}
                  />
                )}
              </div>
            )}

            {/*
              Y con la ventana ABIERTA, detrás de un botón.
              ------------------------------------------------------------------
              Misma herramienta, otro momento: acá escribir libre funciona, así
              que la plantilla es una opción más y no la única salida. Por eso va
              plegada —desplegada empujaría la caja de texto hacia abajo en todos
              los chats, para algo que se usa de vez en cuando— y por eso el
              cuadro de escribir sigue estando arriba de todo.
            */}
            {!ventanaCerrada && !soloNotasAqui && canal.puede.plantillas === "si" && (
              <div style={{ padding: "8px 12px 0" }}>
                {plantillaAMano ? (
                  <div
                    style={{
                      padding: "9px 11px",
                      background: T.surface,
                      border: `1px solid ${T.border}`,
                      borderRadius: 8,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        marginBottom: 6,
                      }}
                    >
                      <strong style={{ fontSize: 11.5, color: T.muted }}>
                        {t("Usar una plantilla")}
                      </strong>
                      <button
                        type="button"
                        onClick={() => setPlantillaAMano(false)}
                        style={{
                          padding: 0,
                          fontSize: 11,
                          color: T.faint,
                          background: "none",
                          border: "none",
                          textDecoration: "underline",
                          cursor: "pointer",
                        }}
                      >
                        {t("Cerrar")}
                      </button>
                    </div>
                    <MandarPlantilla
                      conversacionId={actual.id}
                      plantillas={plantillas}
                      accent={accent}
                      onEnviado={() => {
                        setPlantillaAMano(false);
                        onRefrescar(actual.id);
                      }}
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setPlantillaAMano(true)}
                    style={{
                      height: 26,
                      padding: "0 10px",
                      fontSize: 11.5,
                      fontWeight: 600,
                      color: T.muted,
                      background: T.surface,
                      border: `1px solid ${T.border}`,
                      borderRadius: 6,
                      cursor: "pointer",
                    }}
                  >
                    {/*
                      «Usar», no «Mandar».
                      ------------------------------------------------------
                      Este botón no manda nada: abre el selector. El que manda
                      es el «Mandar» de adentro, una vez elegida la plantilla y
                      llenados sus datos.

                      Y además quedaban dos botones con la misma palabra a un
                      centímetro de distancia —éste y el «Enviar» del cuadro de
                      texto, que en modo nota dice «Guardar nota»—. La prueba de
                      la nota interna lo agarró apretando el que no era; una
                      persona apurada haría lo mismo.
                    */}
                    {t("Usar una plantilla")}
                  </button>
                )}
              </div>
            )}

            {soloNotas && (
              <p
                data-solo-notas
                style={{ margin: "8px 12px 0", padding: "7px 10px", borderRadius: 7, background: "#FFF4E0", color: "#7A4B00", fontSize: 12, lineHeight: 1.45 }}
              >
                {t("Tu rol no contesta chats: los atienden las asesoras de ventas. Puedes dejar una nota interna para el equipo.")}
              </p>
            )}
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 7,
                padding: "8px 12px 0",
                fontSize: 12,
                color: nota ? "#8A5200" : T.muted,
                cursor: "pointer",
              }}
            >
              <input type="checkbox" checked={nota} disabled={soloNotasAqui} onChange={(e) => setNota(e.target.checked)} />
              {t("Nota interna — la ve el equipo, no el cliente")}
            </label>

            {/*
              La barra de formato.

              Sólo donde la red de verdad dibuja las marcas —hoy WhatsApp—. En
              Instagram y Messenger los asteriscos le llegan al cliente como
              asteriscos, así que ofrecerla ahí sería ofrecer un botón que
              ensucia el mensaje. Quién puede sale de la ficha del canal, igual
              que las plantillas y la nota de voz.

              Mientras se graba no va: la fila entera es del grabador y una
              nota de voz no lleva texto.
            */}
            {/* En el teléfono no va: el teclado del celular ya ofrece el
                formato, y la barra le quita lugar a la conversación. */}
            {canal.puede.formato === "si" && !grabando && (
              <div className="solo-escritorio">
                <BarraDeFormato
                  onMarca={ponerFormato}
                  disabled={!nota && !puedeResponder}
                />
              </div>
            )}

            <div className="fila-de-escribir" style={{ display: "flex", gap: 8, padding: 12, borderTop: "none" }}>
              {/* El clip: fotos y documentos —PDF, Word, Excel, PowerPoint—,
                  que es lo que Meta deja mandar. La lista sale de la misma
                  constante que comprueba el servidor, así que el selector no
                  puede ofrecer algo que después se rechace. */}
              <input
                ref={fotoRef}
                type="file"
                accept={ACEPTA_ADJUNTOS}
                style={{ display: "none" }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  // Se limpia siempre: si no, elegir el mismo archivo dos veces
                  // seguidas no dispara nada y parece que el botón se rompió.
                  e.target.value = "";
                  // `createObjectURL` lo muestra desde el disco, sin subirlo:
                  // si la persona cancela, el archivo no salió a ningún lado.
                  if (!f) return;
                  // Un video que no sirve se dice al elegirlo, no después de
                  // abrir la vista previa y apretar Enviar.
                  const malo = revisarVideo(f);
                  if (malo) {
                    setAviso(malo);
                    return;
                  }
                  setPorEnviar({ archivo: f, url: URL.createObjectURL(f) });
                }}
              />
              {/* Mientras se graba, la fila es del grabador y nada más: el
                  clip, los emojis y el cuadro de texto se van. Una nota de voz
                  no lleva pie —Meta no lo acepta en un audio— así que dejarlos
                  a la vista invitaría a escribir algo que no va a salir. */}
              {!grabando && (
              <button
                type="button"
                onClick={() => fotoRef.current?.click()}
                disabled={!puedeResponder || nota || mandandoFoto || ventanaCerrada}
                title={
                  nota
                    ? t("Una nota interna no lleva archivos")
                    : ventanaCerrada
                      ? t("Pasadas las 24 horas sólo se puede mandar una plantilla")
                      : t("Adjuntar una foto, un video (MP4) o un documento")
                }
                style={{
                  alignSelf: "flex-end",
                  width: 40,
                  height: 40,
                  borderRadius: 8,
                  border: `1px solid ${T.border}`,
                  background: T.surface,
                  color:
                    puedeResponder && !nota && !ventanaCerrada ? T.ink : T.faint,
                  fontSize: 17,
                  cursor:
                    mandandoFoto
                      ? "wait"
                      : puedeResponder && !nota && !ventanaCerrada
                        ? "pointer"
                        : "not-allowed",
                }}
              >
                {mandandoFoto ? "…" : "📎"}
              </button>
              )}

              {/* Los emojis funcionan también en una nota interna y con la
                  ventana de 24 horas cerrada: no salen a WhatsApp por sí
                  mismos, son texto. Se apaga sólo cuando no hay dónde
                  escribir. */}
              {!grabando && (
                <SelectorEmoji
                  accent={accent}
                  disabled={!nota && !puedeResponder}
                  onElegir={ponerEmoji}
                />
              )}

              {/* El micrófono. Mientras se graba o se escucha, ocupa la fila
                  entera: el cuadro de texto se esconde a propósito, porque una
                  nota de voz no lleva pie —Meta no lo acepta en un audio— y
                  dejarlo a la vista invitaría a escribir algo que no va a
                  salir. */}
              {/* Sólo en las redes que aceptan audio. Hoy es WhatsApp; el día
                  que se conecte Instagram, su ficha dice si acepta y esto se
                  enciende solo. */}
              {canal.puede.notaDeVoz === "si" && (
                <GrabadorDeVoz
                  // Cambiar de conversación desmonta el grabador, y eso suelta
                  // el micrófono. Sin esto se seguiría grabando sobre un hilo
                  // que ya no está a la vista, y la nota saldría al cliente
                  // equivocado.
                  key={actual.id}
                  conversacionId={actual.id}
                  accent={accent}
                  disabled={!puedeResponder || nota || ventanaCerrada}
                  motivo={
                    nota
                      ? t("Una nota interna no lleva audio")
                      : ventanaCerrada
                        ? t("Pasaron 24 horas desde el último mensaje del cliente: hasta que vuelva a escribir, WhatsApp sólo deja mandar una plantilla")
                        : !puedeResponder
                          ? t("WhatsApp no está conectado")
                          : null
                  }
                  onEnviado={() => onRefrescar(actual.id)}
                  onOcupado={setGrabando}
                />
              )}

              {!grabando && (
              <textarea
                ref={cajaTexto}
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void enviar();
                  }
                  // Ctrl+B y Ctrl+I, que es lo que la mano ya sabe. Sólo donde
                  // la marca se dibuja de verdad: en Instagram el atajo
                  // escribiría asteriscos que le llegan al cliente.
                  if ((e.ctrlKey || e.metaKey) && canal.puede.formato === "si") {
                    const b = BOTONES.find((x) => x.atajo === e.key.toLowerCase());
                    if (b) {
                      e.preventDefault();
                      ponerFormato(b.marca);
                    }
                  }
                }}
                /*
                 * El nombre del canal sale de la ficha, no escrito a mano.
                 *
                 * Decía «WhatsApp» siempre. En un hilo de Instagram sin token
                 * eso mandaba a revisar la integración equivocada: el asesor
                 * leía «WhatsApp no está configurado» en una conversación de
                 * Instagram, con WhatsApp andando perfecto al lado.
                 */
                placeholder={
                  nota
                    ? `Una nota para el equipo. No sale a ${canal.nombre}.`
                    : puedeResponder
                      ? t("Escribí tu respuesta… (Enter envía)")
                      : `${canal.nombre} no está configurado en el servidor.`
                }
                /*
                 * Una nota interna se puede escribir siempre.
                 *
                 * Acá se pedía `puedeResponder`, que es tener token de
                 * WhatsApp. Para una respuesta está bien; para una nota del
                 * equipo no: no sale a ningún lado, es un dato del CRM. Con el
                 * token caído —o pasadas las 24 horas— el asesor se quedaba
                 * sin poder anotar lo que acababa de hablar por teléfono, que
                 * es justo cuando más falta hace.
                 */
                disabled={!nota && !puedeResponder}
                style={{
                  flex: 1,
                  minHeight: 40,
                  maxHeight: 120,
                  padding: "10px 12px",
                  font: "inherit",
                  fontSize: 13,
                  border: `1px solid ${T.border}`,
                  borderRadius: 8,
                  background: nota || puedeResponder ? T.paper : T.border,
                  resize: "vertical",
                }}
              />
              )}

              {!grabando && (
              <button
                type="button"
                onClick={enviar}
                /*
                 * Ya no se deshabilita mientras hay un envío en camino.
                 *
                 * Antes sí, y tenía sentido: el texto seguía en el recuadro y un
                 * segundo clic era un duplicado. Ahora el recuadro se vacía al
                 * apretar, y quien ya mandó puede escribir el siguiente sin
                 * esperar. Si el botón siguiera apagado, lo único que lograba era
                 * que Enter anduviera y el clic no.
                 */
                disabled={(!nota && !puedeResponder) || !texto.trim()}
                style={{
                  ...botonLleno(accent),
                  height: 40,
                  padding: "0 18px",
                  opacity: (!nota && !puedeResponder) || !texto.trim() ? 0.5 : 1,
                }}
              >
                {nota ? t("Guardar nota") : t("Enviar")}
              </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

const pestana = (activa: boolean, accent: string): CSSProperties => ({
  // En una línea. Sin esto, «Sin asignar 2» se parte en dos renglones apenas
  // aparece el número y esa pastilla queda el doble de alta que las otras
  // tres, con la fila entera descolocada.
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  whiteSpace: "nowrap",
  // Alto fijo y borde siempre presente —transparente en la activa— para que
  // las cuatro midan exactamente igual. Sin esto la activa queda 2px más baja
  // que las otras, porque no tiene borde, y la de «Sin asignar» 1px más alta
  // por el número de adentro: tres alturas distintas en una misma fila.
  height: 26,
  boxSizing: "border-box",
  padding: "0 10px",
  fontSize: 12,
  borderRadius: 20,
  background: activa ? accent : "transparent",
  color: activa ? "#fff" : T.muted,
  border: `1px solid ${activa ? "transparent" : T.border}`,
});

const chip = (color: string, fondo: string): CSSProperties => ({
  fontSize: 10.5,
  fontWeight: 600,
  padding: "1px 7px",
  borderRadius: 20,
  background: fondo,
  color,
});

const boton = (color: string): CSSProperties => ({
  fontSize: 12,
  height: 30,
  padding: "0 11px",
  borderRadius: 6,
  border: `1px solid ${T.border}`,
  color,
  background: T.surface,
});

const botonLleno = (accent: string): CSSProperties => ({
  fontSize: 12.5,
  fontWeight: 600,
  height: 30,
  padding: "0 13px",
  borderRadius: 6,
  background: accent,
  color: "#fff",
});
