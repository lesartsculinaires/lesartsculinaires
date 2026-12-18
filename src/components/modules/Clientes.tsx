"use client";

import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from "react";

import { completarFichasDePauta } from "@/app/formularios-viejos-actions";
import { ImportarClientes } from "@/components/modules/ImportarClientes";
import { NuevoClienteForm } from "@/components/modules/NuevoClienteForm";
import { Buscador } from "@/components/ui/Buscador";
import { FilterMenu } from "@/components/ui/FilterMenu";
import { useCatalogo } from "@/lib/catalog";
import { fechaCorta, money } from "@/lib/format";
import { estadoTone, totalCerrado, valorPipeline } from "@/lib/selectors";
import { cuantosPorCliente, posicionEntreLosSuyos } from "@/lib/otrosLeads";
import { T, softer } from "@/lib/theme";
import {
  CORTO_VALOR_OPORTUNIDAD,
  CORTO_VENTA_CERRADA,
  ROTULO_VENTA_CERRADA,
} from "@/lib/montosDelLead";
import { actualizarVarias, borrarLeads } from "@/app/actions";
import { AccionesEnLote } from "@/components/modules/AccionesEnLote";
import { DuplicadosSugeridos } from "@/components/modules/DuplicadosSugeridos";
import { EnvioMasivo } from "@/components/modules/EnvioMasivo";
import { NuevaBase } from "@/components/modules/NuevaBase";
import { ConfirmarBorrado } from "@/components/modules/ConfirmarBorrado";
import { CeldaEnLote } from "@/components/modules/CeldaEnLote";
import { ordenar, siguienteOrden, type Columna, type Orden } from "@/lib/orden";
import { mesesComoOpciones } from "@/lib/periodoDelTablero";
import {
  comoSeLee,
  cuantosPuestos,
  definirFiltros,
  marcados,
  pasa,
  type Elegidos,
} from "@/lib/filtros";
import { SIN_ASIGNAR, SIN_DUENO, activos as soloActivos, programasElegibles } from "@/lib/types";
import type { Etiqueta, Importacion, Oportunidad, Plantilla } from "@/lib/types";
import type { Area } from "@/lib/areas";

/**
 * Cuántas filas se dibujan de entrada, y cuántas más al acercarse al final.
 *
 * Medido en el banco el 27/10/2026 con 3.000 leads: dibujar la tabla entera
 * dejaba el navegador trabado casi cuatro segundos al entrar a Clientes, y otra
 * vez con cada tecla del buscador. Nadie lee tres mil filas de una: se filtra,
 * se busca, o se baja con la rueda. Las que siguen se agregan solas un poco
 * antes de llegar al final, así que bajar se ve igual que antes.
 *
 * Lo que NO cambia: los números de arriba, el «Mostrando N de M» y la casilla
 * de marcar todas cuentan la lista entera, dibujada o no. Filtrar por una base
 * y marcar todas para un masivo sigue alcanzando a toda la base.
 */
const TANDA_DE_FILAS = 200;

interface Props {
  oportunidades: Oportunidad[];
  /** Si quien está mirando puede borrar leads. Sólo dirección. */
  esAdmin: boolean;
  /**
   * Casilla «editar» del rol en Clientes.
   *
   * Decide si se ofrece completar en lote las fichas de pauta. Es la misma
   * casilla que permite corregir una ficha a mano, y esto hace lo mismo con
   * muchas de una vez.
   */
  puedeCompletarPauta: boolean;
  /**
   * Sube el botón de subir base. Casilla «crear» del rol en Bases.
   *
   * El mismo botón está en el módulo de Bases y los dos respetan esta
   * decisión. La política de `importaciones` lo hace cumplir aparte; esto sólo
   * evita ofrecer algo que iba a fallar.
   */
  puedeSubirBases: boolean;
  /** Las bases subidas, para poder filtrar por la tanda que entró junta. */
  importaciones: Importacion[];
  /**
   * Las etiquetas del catálogo, para poder filtrar por ellas.
   *
   * Es lo que convierte a las etiquetas en algo útil para un envío: se ponen
   * en la ficha y se cosechan acá, que es de donde sale la lista de a quién
   * escribirle.
   */
  etiquetas: readonly Etiqueta[];
  accent: string;
  query: string;
  filtros: Elegidos;
  selected: number | null;
  menu: string | null;
  onQuery: (q: string) => void;
  onFiltro: (key: string, value: number | null) => void;
  onToggleMenu: (key: string) => void;
  onSelect: (id: number) => void;
  onLimpiar: () => void;
  /** Recarga los datos del servidor tras dar de alta un cliente. */
  onRefresh: () => void;
  /**
   * Las plantillas de WhatsApp, para poder escribirle a los marcados.
   *
   * El envío masivo se arma desde acá y no desde su propio módulo a propósito:
   * elegir a quién escribirle es un trabajo de filtrar —por programa, por
   * etapa, por vendedor— y esos filtros ya están en esta pantalla. Repetirlos
   * en otra sería mantener dos buscadores que se van a ir pareciendo cada vez
   * menos.
   */
  plantillas: Plantilla[];
  /** El área de quien mira: en académico, el masivo sale con «Las atiendo yo». */
  area?: Area | null;
}

export function Clientes({
  oportunidades,
  esAdmin,
  puedeCompletarPauta,
  puedeSubirBases,
  importaciones,
  etiquetas,
  accent,
  query,
  filtros,
  selected,
  menu,
  onQuery,
  onFiltro,
  onToggleMenu,
  onSelect,
  onLimpiar,
  onRefresh,
  plantillas,
  area = null,
}: Props) {
  const cat = useCatalogo();
  const [alta, setAlta] = useState(false);
  const [importando, setImportando] = useState(false);
  /**
   * La cola de duplicados, en lugar de la lista.
   *
   * Ocupa la pantalla entera y no una ventana flotante a propósito: revisar
   * duplicados es una tarea de un rato —se miran diez o veinte pares seguidos—,
   * y un diálogo modal con veinte tarjetas adentro se vuelve incómodo a la
   * tercera. Se vuelve a Clientes con un enlace, no cerrando algo.
   */
  const [verDuplicados, setVerDuplicados] = useState(false);
  const [creado, setCreado] = useState<string | null>(null);
  /**
   * Las fichas marcadas para cambiarles algo a todas juntas.
   *
   * Se guardan por id y no por posición porque la lista cambia sola: al
   * filtrar, al buscar, o cuando llega un lead nuevo. Con posiciones, cambiar
   * el filtro movería la selección a otras fichas sin que nadie lo pida.
   */
  const [marcadas, setMarcadas] = useState<number[]>([]);
  /** Está abierta la ventana de armar una base con las marcadas. */
  const [armandoBase, setArmandoBase] = useState(false);
  /** Está abierta la ventana de escribirle a los marcados. */
  const [enviando, setEnviando] = useState(false);

  /**
   * Selección con teclado.
   *
   * `foco` es la fila donde está parado el cursor —la que se mueve con las
   * flechas— y `ancla` es desde dónde se mide un rango con Shift. Son dos cosas
   * distintas: al extender con Shift el cursor avanza pero el ancla se queda
   * quieta, que es lo que hace que volver hacia atrás achique la selección en
   * vez de agrandarla del otro lado.
   *
   * Se guardan como posición y no como id porque son posiciones de verdad: lo
   * que significan es «la fila de arriba» y «la de abajo», y eso depende de
   * cómo esté ordenada la lista en este momento.
   */
  /** Por qué columna está ordenada la tabla. Null = como viene del servidor. */
  const [orden, setOrden] = useState<Orden | null>(null);
  const [foco, setFoco] = useState<number | null>(null);
  const [ancla, setAncla] = useState<number | null>(null);
  const soft = softer(accent);
  /*
   * La búsqueda se aplica «cuando se pueda», no en cada tecla.
   *
   * El cuadro muestra lo escrito al instante; la lista se filtra un momento
   * después, sin frenar el teclado. Con tres mil leads, filtrar y redibujar en
   * cada letra era lo que hacía que escribir un nombre se sintiera trabado.
   */
  const q = useDeferredValue(query).trim().toLowerCase();

  /*
   * Los meses salen de las oportunidades que se están listando, no de un
   * catálogo: así la lista ofrece los meses que de verdad existen, y no
   * doce opciones de las que ocho no tienen ni un lead.
   */
  const meses = useMemo(() => mesesComoOpciones(oportunidades), [oportunidades]);
  // Sólo las que siguen en uso: filtrar por una etiqueta dada de baja
  // devolvería lo que quedó con ella puesto de antes, que no es lo que
  // alguien está buscando cuando la elige de una lista.
  const etiquetasEnUso = useMemo(
    () => etiquetas.filter((e) => e.activa).map((e) => ({ id: e.id, nombre: e.nombre })),
    [etiquetas],
  );
  const filtros_def = useMemo(
    () => definirFiltros(cat, importaciones, [], meses, etiquetasEnUso),
    [cat, importaciones, meses, etiquetasEnUso],
  );

  const filtradas = useMemo(
    () =>
      oportunidades.filter(
        (o) =>
          pasa(o, filtros_def, filtros) &&
          (!q ||
            // El correlativo de la escuela entra en la búsqueda igual que el
            // código del CRM: es el número con el que académica archiva, así
            // que «buscá el 2026-114» tiene que encontrar la ficha. La empresa
            // también: los cursos que se venden a empresas se revisan por
            // empresa, no por alumno.
            [
              o.cliente,
              o.codigo,
              o.correlativo ?? "",
              o.telefono ?? "",
              o.correo ?? "",
              o.empresa ?? "",
            ]
              .join(" ")
              .toLowerCase()
              .includes(q)),
      ),
    [oportunidades, filtros_def, filtros, q],
  );


  /**
   * Se ordena después de filtrar, no antes.
   *
   * Ordenar la lista entera y filtrar encima daría lo mismo, pero cuesta más:
   * con seiscientas fichas y un filtro que deja cinco, ordenar primero es
   * ordenar quinientas noventa y cinco que nadie va a ver.
   */
  const list = useMemo(() => ordenar(filtradas, orden), [filtradas, orden]);

  /*
   * Cuántos leads tiene cada persona, y qué número es cada uno.
   *
   * Sobre `oportunidades` y NO sobre `list`: si se contara sobre lo filtrado,
   * buscar «Barismo» dejaría a alguien con dos leads mostrando «1 de 1», que es
   * exactamente la afirmación falsa que esto viene a arreglar. El marcador
   * habla de la persona, no de lo que se está mirando.
   */
  const leadsPorCliente = useMemo(() => cuantosPorCliente(oportunidades), [oportunidades]);
  const posicionDelLead = useMemo(() => posicionEntreLosSuyos(oportunidades), [oportunidades]);

  /*
   * Las marcadas como conjunto, para preguntar «¿está?» sin recorrer la lista.
   *
   * Con `marcadas.includes` en cada celda, marcar todas las de una base de dos
   * mil eran millones de comparaciones por dibujado: la pantalla se congelaba
   * justo al ir a mandar el masivo.
   */
  const marcadasSet = useMemo(() => new Set(marcadas), [marcadas]);

  /*
   * Hasta qué fila se dibuja. Ver `TANDA_DE_FILAS`.
   *
   * Vuelve a la primera tanda sólo cuando cambia QUÉ se mira —un filtro, la
   * búsqueda, el orden—. No cuando llega un lead nuevo de otra persona: eso
   * dejaría a quien estaba en la fila seiscientos sin filas debajo del cursor.
   */
  const [cuantasFilas, setCuantasFilas] = useState(TANDA_DE_FILAS);
  useEffect(() => setCuantasFilas(TANDA_DE_FILAS), [filtros, q, orden]);
  const hayMasFilas = cuantasFilas < list.length;
  const finDeLaTabla = useRef<HTMLTableRowElement | null>(null);
  useEffect(() => {
    const fin = finDeLaTabla.current;
    if (!fin || !hayMasFilas) return;
    // Un buen trecho antes del final, para que al bajar con la rueda las filas
    // ya estén cuando se llega.
    const vigia = new IntersectionObserver(
      (vistos) => {
        if (vistos.some((v) => v.isIntersecting)) setCuantasFilas((n) => n + TANDA_DE_FILAS);
      },
      { rootMargin: "1200px 0px" },
    );
    vigia.observe(fin);
    return () => vigia.disconnect();
  }, [hayMasFilas, cuantasFilas]);

  const programasDelLote = useMemo(() => programasElegibles(cat.productos), [cat.productos]);
  const vendedoresDelLote = useMemo(() => soloActivos(cat.vendedores), [cat.vendedores]);

  const cambiarOrden = (columna: Columna) => {
    setOrden((antes) => siguienteOrden(antes, columna));
    // El cursor del teclado apunta a una posición, y al reordenar esa posición
    // pasa a ser otra ficha. Se suelta en vez de dejarlo señalando a alguien
    // que nadie eligió. Las marcas se quedan: van por id, no por lugar.
    setFoco(null);
    setAncla(null);
  };

  const activos = cuantosPuestos(filtros_def, filtros);

  // «Todas» quiere decir todas las que se están viendo, no todas las que hay:
  // marcar una casilla no puede alcanzar fichas que quien la marca no vio.
  /** Los ids de un tramo de la lista, de una punta a la otra. */
  const tramo = (a: number, b: number): number[] =>
    list.slice(Math.min(a, b), Math.max(a, b) + 1).map((o) => o.id);

  /**
   * El teclado sobre la tabla.
   *
   *   ↑ ↓            mueven el cursor y dejan marcada sólo esa fila
   *   Shift + ↑ ↓    extienden desde donde se empezó
   *   Espacio        marca o desmarca la del cursor, sin perder el resto
   *   Escape         suelta todo
   *
   * Es lo que hace cualquier lista de archivos, y por eso no hace falta
   * explicarlo. Lo único que se agrega es que las flechas también sirven para
   * mirar: mover el cursor no abre ninguna ficha.
   */
  const teclas = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (list.length === 0) return;

    const abajo = e.key === "ArrowDown";
    const arriba = e.key === "ArrowUp";

    if (abajo || arriba) {
      e.preventDefault();
      const desde = foco ?? (abajo ? -1 : list.length);
      const nuevo = Math.max(0, Math.min(list.length - 1, desde + (abajo ? 1 : -1)));
      setFoco(nuevo);
      // Bajando con la flecha más allá de lo dibujado, se dibuja la tanda que
      // sigue: el cursor nunca queda en una fila que no está.
      if (nuevo >= cuantasFilas - 1) setCuantasFilas(nuevo + TANDA_DE_FILAS);

      if (e.shiftKey) {
        const base = ancla ?? desde;
        setAncla(base);
        setMarcadas(tramo(base, nuevo));
      } else {
        setAncla(nuevo);
        setMarcadas([list[nuevo].id]);
      }
      return;
    }

    if (e.key === " " && foco != null) {
      e.preventDefault();
      const id = list[foco].id;
      setMarcadas((antes) =>
        antes.includes(id) ? antes.filter((x) => x !== id) : [...antes, id],
      );
      return;
    }

    if (e.key === "Escape") {
      setMarcadas([]);
      setFoco(null);
      setAncla(null);
    }
  };

  /**
   * El cambio en masa, en un solo lugar.
   *
   * Lo llaman la barra de arriba y las celdas de cada fila marcada. Tiene que
   * ser el mismo camino: dos copias de esto terminarían discrepando el día que
   * a una se le agregue una comprobación y a la otra no.
   */
  const [cambiando, setCambiando] = useState<string | null>(null);
  const [avisoLote, setAvisoLote] = useState<{ texto: string; malo: boolean } | null>(null);

  /**
   * Los leads que se van a borrar, esperando confirmación.
   *
   * Null mientras no haya nada pendiente. Se guardan las fichas enteras y no
   * los ids: la ventana muestra código, nombre y etapa, y si sólo tuviera los
   * ids tendría que volver a buscarlos justo cuando la lista puede estar
   * cambiando debajo.
   */
  const [porBorrar, setPorBorrar] = useState<Oportunidad[] | null>(null);
  const [borrando, setBorrando] = useState(false);

  const confirmarBorrado = async () => {
    if (!porBorrar) return;
    setBorrando(true);
    setAvisoLote(null);

    const r = await borrarLeads(porBorrar.map((o) => o.id));

    setBorrando(false);
    setPorBorrar(null);

    if (r.ok) {
      setMarcadas([]);
      setAvisoLote({
        texto: `${r.cuantos} ${r.cuantos === 1 ? "lead borrado" : "leads borrados"}.`,
        malo: false,
      });
      onRefresh();
    } else {
      setAvisoLote({ texto: r.error ?? "No se pudo borrar.", malo: true });
    }
  };

  const aplicarALasMarcadas = async (
    campo: "vendedor_id" | "etapa_id" | "producto_id" | "estado_id",
    valorId: number,
    etiqueta: string,
    nombre: string,
  ) => {
    setCambiando(campo);
    setAvisoLote(null);

    const r = await actualizarVarias(marcadas, { [campo]: valorId });
    setCambiando(null);

    if (!r.ok || r.error) {
      setAvisoLote({ texto: r.error ?? "No se pudo cambiar.", malo: true });
      if (!r.ok) return;
    } else {
      setAvisoLote({
        texto: `${etiqueta}: ${r.cuantas} ${r.cuantas === 1 ? "ficha" : "fichas"} a «${nombre}».`,
        malo: false,
      });
    }
    onRefresh();
  };

  const algunaMarcada = marcadas.length > 0 && list.some((o) => marcadasSet.has(o.id));
  const todasMarcadas = list.length > 0 && list.every((o) => marcadasSet.has(o.id));

  const resumen = useMemo(
    () => [
      { label: "Oportunidades", value: String(list.length) },
      { label: "Valor en pipeline", value: money(valorPipeline(list) || null) },
      { label: ROTULO_VENTA_CERRADA, value: money(totalCerrado(list) || null) },
      {
        label: "Ticket promedio",
        value: (() => {
          const conValor = list.filter((o) => o.valor != null);
          return conValor.length
            ? money(
                Math.round(
                  conValor.reduce((a, o) => a + (o.valor ?? 0), 0) / conValor.length,
                ),
              )
            : "—";
        })(),
      },
    ],
    [list],
  );

  const th: CSSProperties = {
    textAlign: "left",
    padding: "9px 14px",
    fontWeight: 500,
    fontSize: 11.5,
    color: T.muted,
    whiteSpace: "nowrap",
    borderBottom: `1px solid ${T.border}`,
  };

  /*
   * Lo que las filas necesitan saber del momento, sin que cambie su identidad.
   *
   * Las filas están memorizadas: una que no cambió no se vuelve a dibujar. Para
   * eso los manejadores de clic tienen que ser siempre los mismos, y leen el
   * ancla, la lista y lo demás de acá en el momento del clic.
   */
  const alMomento = useRef({ ancla, list, onSelect, aplicarALasMarcadas });
  alMomento.current = { ancla, list, onSelect, aplicarALasMarcadas };

  const alClicDeFila = useCallback((e: MouseEvent, i: number, id: number) => {
    const { ancla: desde, list: lista, onSelect: abrir } = alMomento.current;
    // Shift+clic marca un tramo, como en cualquier lista. No abre la ficha:
    // quien lo hace está eligiendo, no yendo a mirar a alguien.
    if (e.shiftKey && desde != null) {
      e.preventDefault();
      setFoco(i);
      setMarcadas(lista.slice(Math.min(desde, i), Math.max(desde, i) + 1).map((o) => o.id));
      return;
    }
    setFoco(i);
    setAncla(i);
    abrir(id);
  }, []);

  const alClicDeCasilla = useCallback((e: MouseEvent, i: number, id: number) => {
    const { ancla: desde, list: lista } = alMomento.current;
    setFoco(i);

    // Shift marca desde la última casilla tocada hasta ésta. Va acá y no en la
    // fila porque el clic en la fila abre la ficha: para elegir un tramo con el
    // mouse habría que abrirla primero.
    if (e.shiftKey && desde != null) {
      setMarcadas(lista.slice(Math.min(desde, i), Math.max(desde, i) + 1).map((o) => o.id));
      return;
    }

    setAncla(i);
    setMarcadas((antes) =>
      antes.includes(id) ? antes.filter((x) => x !== id) : [...antes, id],
    );
  }, []);

  const alElegirEnLote = useCallback<AplicarEnLote>(
    (campo, valorId, etiqueta, nombre) =>
      void alMomento.current.aplicarALasMarcadas(campo, valorId, etiqueta, nombre),
    [],
  );

  if (verDuplicados) {
    return (
      <DuplicadosSugeridos
        accent={accent}
        onCerrar={() => setVerDuplicados(false)}
        // Al unificar, la lista de Clientes quedó vieja: una de las dos fichas
        // ya no existe y seguiría apareciendo hasta recargar a mano.
        onCambio={onRefresh}
      />
    );
  }

  return (
    <div>
      {/* La barra aparece sólo cuando hay algo marcado: una fila de controles
          siempre presente para una acción que casi nunca se usa es ruido. */}
      {/*
        Pegada arriba, y esto no es cosmético.
        
        Con seiscientas fichas se marca a mitad de la lista. Una barra en el
        principio del módulo queda fuera de pantalla justo cuando hace falta:
        se elige un vendedor, no se ve ninguna confirmación, y la conclusión
        razonable es que la función no anda.
      */}
      {porBorrar && porBorrar.length > 0 && (
        <ConfirmarBorrado
          leads={porBorrar}
          borrando={borrando}
          onCancelar={() => setPorBorrar(null)}
          onConfirmar={confirmarBorrado}
        />
      )}

      {/*
        El resultado, cuando ya no hay nada seleccionado.

        El aviso vive dentro de la barra de acciones, y esa barra sólo existe
        mientras haya filas marcadas. Al borrar se limpia la selección —que es
        lo correcto: esas filas ya no están— y con ella desaparecía el
        «1 lead borrado» en el mismo instante en que se escribía. Se borraba y
        no había forma de saber si había pasado algo.
      */}
      {marcadas.length === 0 && avisoLote && (
        <p
          style={{
            margin: "0 0 12px",
            padding: "9px 13px",
            borderRadius: 9,
            fontSize: 12.5,
            lineHeight: 1.45,
            background: avisoLote.malo ? "#FDF1EF" : "#EEF6F1",
            color: avisoLote.malo ? "#B85042" : "#2F6B4F",
            fontWeight: avisoLote.malo ? 600 : 400,
          }}
        >
          {avisoLote.malo ? "⚠ " : "✓ "}
          {avisoLote.texto}
        </p>
      )}

      {armandoBase && (
        <NuevaBase
          ids={marcadas}
          oportunidades={oportunidades}
          accent={accent}
          onCerrar={() => setArmandoBase(false)}
          onListo={(resumen) => {
            setArmandoBase(false);
            // Se suelta la selección: lo que había que hacer con ella ya se
            // hizo, y dejarla marcada invita a armar la misma base dos veces.
            setMarcadas([]);
            setAvisoLote({ texto: resumen, malo: false });
            onRefresh();
          }}
        />
      )}

      {enviando && (
        <EnvioMasivo
          oportunidadIds={marcadas}
          plantillas={plantillas}
          atiendoPorOmision={area === "academico" ? "yo" : "asesora"}
          accent={accent}
          onCerrar={() => setEnviando(false)}
          onListo={(resumen) => {
            setEnviando(false);
            setMarcadas([]);
            setAvisoLote({ texto: resumen, malo: false });
            onRefresh();
          }}
        />
      )}

      {marcadas.length > 0 && (
        <div style={{ position: "sticky", top: 0, zIndex: 20 }}>
          <AccionesEnLote
            ids={marcadas}
            accent={accent}
            cambiando={cambiando}
            aviso={avisoLote}
            esAdmin={esAdmin}
            onWhatsapp={() => setEnviando(true)}
            /* La misma casilla que habilita subir una planilla: las dos crean
               una base, y que una pidiera permiso y la otra no sería la misma
               regla contestada de dos maneras. */
            onNuevaBase={puedeSubirBases ? () => setArmandoBase(true) : null}
            onAplicar={aplicarALasMarcadas}
            onBorrar={() =>
              setPorBorrar(oportunidades.filter((o) => marcadasSet.has(o.id)))
            }
            onLimpiar={() => {
              setMarcadas([]);
              setAvisoLote(null);
            }}
          />
        </div>
      )}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
          gap: 10,
          marginBottom: 14,
        }}
      >
        {resumen.map((s) => (
          <div
            key={s.label}
            style={{
              background: T.surface,
              border: `1px solid ${T.border}`,
              borderRadius: 8,
              padding: "12px 15px",
            }}
          >
            <p style={{ margin: "0 0 5px", fontSize: 11, color: T.muted }}>{s.label}</p>
            <p className="mono dsp" style={{ margin: 0, fontSize: 21, fontWeight: 500 }}>
              {s.value}
            </p>
          </div>
        ))}
      </div>

      <div style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 10 }}>
        <div
          style={{
            display: "flex",
            gap: 8,
            alignItems: "center",
            flexWrap: "wrap",
            padding: 14,
            borderBottom: `1px solid ${T.border}`,
          }}
        >
          <Buscador
            valor={query}
            onCambio={onQuery}
            placeholder="Buscar nombre, código, teléfono o correo"
            style={{ flex: 1, minWidth: 220 }}
          />

          {filtros_def.map((f) => {
            const key = `f:${f.key}`;
            return (
              <FilterMenu
                key={key}
                menuKey={key}
                label={f.label}
                options={[
                  { label: "Todos", value: null },
                  // Sólo para vendedor: es el único campo donde estar vacío es
                  // un problema que alguien tiene que ir a resolver.
                  ...(f.key === "vendedor"
                    ? [{ label: SIN_ASIGNAR, value: SIN_DUENO }]
                    : []),
                  ...f.items.map((i) => ({ label: i.nombre, value: i.id })),
                ]}
                /*
                  Selección múltiple: se pueden marcar varios del mismo menú.
                  «Julio y agosto» suman entre ellos y restan contra los demás
                  filtros, que es lo que uno espera al marcar dos.
                */
                multi={{
                  selected: marcados(filtros, f.key),
                  summary: comoSeLee(marcados(filtros, f.key), (id) =>
                    id === SIN_DUENO
                      ? SIN_ASIGNAR
                      : f.items.find((i) => i.id === id)?.nombre,
                  ),
                }}
                open={menu === key}
                accent={accent}
                onToggle={() => onToggleMenu(key)}
                onPick={(v) => onFiltro(f.key, v as number | null)}
              />
            );
          })}

          {(activos > 0 || query.trim()) && (
            <button
              type="button"
              onClick={onLimpiar}
              style={{ fontSize: 12.5, color: accent, padding: "0 6px" }}
            >
              Limpiar
            </button>
          )}

          {/*
            La entrada a la cola de duplicados.
            ------------------------------------------------------------------
            Va acá y no en la barra lateral como módulo propio porque es una
            tarea de Clientes: la hace quien administra los contactos, sobre los
            contactos, y termina volviendo a esta misma lista. Un módulo aparte
            además necesitaría su fila de permisos, y el permiso que de verdad
            importa —fusionar— ya lo pide la base.
          */}
          <button
            type="button"
            data-ver-duplicados
            onClick={() => setVerDuplicados(true)}
            title="Fichas que podrían ser la misma persona, sobre todo cuando alguien escribe por dos canales distintos"
            style={{
              height: 32,
              padding: "0 14px",
              fontSize: 12.5,
              borderRadius: 6,
              border: `1px solid ${T.border}`,
              background: T.surface,
              color: T.ink,
              whiteSpace: "nowrap",
            }}
          >
            Duplicados sugeridos
          </button>

          {/*
            Completar las fichas de pauta que entraron antes del arreglo.
            ------------------------------------------------------------------
            Va acá por el mismo motivo que «Duplicados sugeridos»: es una tarea
            de Clientes, la hace quien administra los contactos, sobre los
            contactos, y termina volviendo a esta misma lista.

            Lo ve quien puede EDITAR clientes, no sólo dirección. Es la misma
            casilla que ya decide si alguien puede corregir una ficha a mano, y
            esto hace lo mismo con muchas de una vez: atarlo al rol en vez de al
            permiso volvería a dejar «Jefe de Ventas» con las casillas marcadas
            y sin botón, que es el problema que se está arreglando.

            No es destructivo: sólo rellena huecos y nunca pisa un dato escrito
            a mano.
          */}
          {puedeCompletarPauta && <CompletarDePauta />}

          <button
            type="button"
            onClick={() => {
              setCreado(null);
              setAlta(true);
            }}
            style={{
              height: 32,
              padding: "0 14px",
              fontSize: 12.5,
              borderRadius: 6,
              background: accent,
              color: "#fff",
              whiteSpace: "nowrap",
            }}
          >
            + Nuevo cliente
          </button>

          {puedeSubirBases && (
            <button
              type="button"
              onClick={() => {
                setCreado(null);
                setImportando(true);
              }}
              style={{
                height: 32,
                padding: "0 14px",
                fontSize: 12.5,
                borderRadius: 6,
                border: `1px solid ${accent}`,
                color: accent,
                background: "transparent",
                whiteSpace: "nowrap",
              }}
            >
              ↑ Subir base de datos
            </button>
          )}
        </div>

        {creado && (
          <p
            style={{
              margin: 0,
              padding: "10px 16px",
              fontSize: 12.5,
              borderBottom: `1px solid ${T.border}`,
              background: "#E6F0E9",
              color: "#2F6B4F",
            }}
          >
            {creado}
          </p>
        )}

        {/* El contenedor recibe el foco para poder escuchar el teclado. Sin
            `tabIndex` no hay flechas: los eventos de teclado van al elemento
            enfocado, y una tabla no lo es por sí sola. */}
        <div
          tabIndex={0}
          onKeyDown={teclas}
          style={{ overflowX: "auto", outline: "none" }}
        >
          <table className="tabla-clientes" style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ background: T.paper }}>
                <th style={{ ...th, width: 30, paddingRight: 0 }}>
                  <input
                    type="checkbox"
                    aria-label="Marcar todas las de esta lista"
                    checked={todasMarcadas}
                    ref={(el) => {
                      // El estado intermedio importa: con 3 de 40 marcadas, una
                      // casilla vacía haría creer que no hay nada elegido.
                      if (el) el.indeterminate = algunaMarcada && !todasMarcadas;
                    }}
                    onChange={(e) => {
                      // Toda la lista filtrada, dibujada o no: es la que dicen
                      // los números de arriba.
                      const visibles = list.map((o) => o.id);
                      const deLaLista = new Set(visibles);
                      setMarcadas((antes) =>
                        e.target.checked
                          ? [...new Set([...antes, ...visibles])]
                          : antes.filter((id) => !deLaLista.has(id)),
                      );
                    }}
                    onClick={(e) => e.stopPropagation()}
                  />
                </th>
                <Encabezado columna="codigo" orden={orden} onOrdenar={cambiarOrden}>Código</Encabezado>
                <Encabezado columna="fechaRegistro" orden={orden} onOrdenar={cambiarOrden}>Fecha</Encabezado>
                <Encabezado columna="cliente" orden={orden} onOrdenar={cambiarOrden}>Cliente</Encabezado>
                <Encabezado columna="producto" orden={orden} onOrdenar={cambiarOrden}>Programa</Encabezado>
                <Encabezado columna="vendedor" orden={orden} onOrdenar={cambiarOrden}>Vendedor</Encabezado>
                <Encabezado columna="etapa" orden={orden} onOrdenar={cambiarOrden}>Etapa</Encabezado>
                <Encabezado columna="estado" orden={orden} onOrdenar={cambiarOrden}>Estado</Encabezado>
                <Encabezado columna="valor" orden={orden} onOrdenar={cambiarOrden} derecha>{CORTO_VALOR_OPORTUNIDAD}</Encabezado>
                <Encabezado columna="cerrada" orden={orden} onOrdenar={cambiarOrden} derecha>{CORTO_VENTA_CERRADA}</Encabezado>
                <th style={{ width: 34, borderBottom: `1px solid ${T.border}` }} />
              </tr>
            </thead>
            <tbody>
              {list.slice(0, cuantasFilas).map((o, i) => {
                const marcada = marcadasSet.has(o.id);
                return (
                  <FilaCliente
                    key={o.id}
                    o={o}
                    i={i}
                    accent={accent}
                    soft={soft}
                    marcada={marcada}
                    seleccionada={selected === o.id}
                    enFoco={foco === i}
                    cuantosLeads={leadsPorCliente.get(o.clienteId) ?? 1}
                    posicion={posicionDelLead.get(o.id) ?? 1}
                    // Sólo las marcadas muestran los menús del lote, y sólo a
                    // ellas les importa cuántas hay: las demás no se redibujan
                    // al marcar otra.
                    cuantasMarcadas={marcada ? marcadas.length : 0}
                    cambiando={marcada ? cambiando : null}
                    programas={programasDelLote}
                    vendedores={vendedoresDelLote}
                    etapas={cat.etapas}
                    estados={cat.estados}
                    onClicFila={alClicDeFila}
                    onClicCasilla={alClicDeCasilla}
                    onElegirEnLote={alElegirEnLote}
                  />
                );
              })}
              {hayMasFilas && (
                <tr ref={finDeLaTabla} aria-hidden>
                  <td colSpan={11} style={{ padding: "14px", textAlign: "center", fontSize: 12, color: T.faint }}>
                    Cargando más fichas…
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div
          style={{
            padding: "11px 16px",
            borderTop: `1px solid ${T.border}`,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            fontSize: 12,
            color: T.muted,
          }}
        >
          <span>
            Mostrando {list.length} de {oportunidades.length} oportunidades
          </span>
          {/* La ayuda del teclado va acá y no en un cartel: se descubre al
              mirar la tabla, que es cuando hace falta. */}
          <span>
            Clic para ver la ficha · ↑↓ para moverse · Shift+↑↓ o Shift+clic para
            elegir varias · Espacio marca
          </span>
        </div>
      </div>

      {alta && (
        <NuevoClienteForm
          accent={accent}
          oportunidades={oportunidades}
          onCerrar={() => setAlta(false)}
          onCreado={(mensaje) => {
            setAlta(false);
            setCreado(mensaje);
            onRefresh();
          }}
        />
      )}

      {importando && (
        <ImportarClientes
          accent={accent}
          oportunidades={oportunidades}
          onCerrar={() => setImportando(false)}
          onImportado={(resumen) => {
            setImportando(false);
            setCreado(resumen);
            onRefresh();
          }}
        />
      )}
    </div>
  );
}

type CampoEnLote = "vendedor_id" | "etapa_id" | "producto_id" | "estado_id";
type AplicarEnLote = (campo: CampoEnLote, valorId: number, etiqueta: string, nombre: string) => void;
type Elegible = readonly { id: number; nombre: string }[];

const TD: CSSProperties = {
  padding: "11px 14px",
  whiteSpace: "nowrap",
  color: T.muted,
};

/**
 * Una fila de la tabla. Memorizada: sólo se vuelve a dibujar si cambió algo
 * suyo —la ficha, la marca, el cursor—. Antes, marcar una casilla redibujaba
 * las tres mil.
 */
const FilaCliente = memo(function FilaCliente({
  o,
  i,
  accent,
  soft,
  marcada,
  seleccionada,
  enFoco,
  cuantosLeads,
  posicion,
  cuantasMarcadas,
  cambiando,
  programas,
  vendedores,
  etapas,
  estados,
  onClicFila,
  onClicCasilla,
  onElegirEnLote,
}: {
  o: Oportunidad;
  i: number;
  accent: string;
  soft: string;
  marcada: boolean;
  seleccionada: boolean;
  enFoco: boolean;
  cuantosLeads: number;
  posicion: number;
  cuantasMarcadas: number;
  cambiando: string | null;
  programas: Elegible;
  vendedores: Elegible;
  etapas: Elegible;
  estados: Elegible;
  onClicFila: (e: MouseEvent, i: number, id: number) => void;
  onClicCasilla: (e: MouseEvent, i: number, id: number) => void;
  onElegirEnLote: AplicarEnLote;
}) {
  const td = TD;
  const [fg, bg] = estadoTone(o.estado, accent);
  return (
    <tr
      className="row"
      onClick={(e) => onClicFila(e, i, o.id)}
      style={{
        borderTop: `1px solid ${T.border}`,
        cursor: "pointer",
        background: marcada ? soft : seleccionada ? T.paper : "transparent",
        // El cursor se ve: sin esto, mover con las flechas no muestra dónde se
        // está parado y Shift+↓ es a ciegas.
        boxShadow: enFoco ? `inset 3px 0 0 ${accent}` : "none",
      }}
    >
      <td
        style={{ ...td, width: 30, paddingRight: 0 }}
        // El clic en la casilla no tiene que abrir la ficha: son dos
        // intenciones distintas sobre la misma fila.
        onClick={(e) => e.stopPropagation()}
      >
        <input
          type="checkbox"
          aria-label={`Marcar ${o.cliente}`}
          checked={marcada}
          /*
           * Todo se resuelve en el clic, y `onChange` queda vacío a propósito.
           *
           * React emula el `change` de una casilla a partir del mismo clic, así
           * que teniendo los dos manejadores se ejecutaban ambos: el clic
           * marcaba el tramo y el cambio le sacaba enseguida el último, porque
           * su `checked` todavía decía que no. Con un solo lugar no hay dos
           * versiones de la misma decisión.
           */
          onChange={() => {}}
          onClick={(e) => onClicCasilla(e, i, o.id)}
        />
      </td>
      <td className="mono" style={td}>
        {o.codigo}
        {/*
          «1 de 2» debajo del código.

          Esta tabla lista leads, no personas, así que alguien que preguntó por
          dos programas ocupa dos filas y se lee como un repetido. Casi nunca lo
          es —son dos tratos, con dos montos— pero no había nada en la pantalla
          que lo dijera.

          Con la posición, las dos filas se leen como una persona con dos
          consultas. Sólo con «2 leads» en las dos se seguiría leyendo como un
          duplicado.
        */}
        {cuantosLeads >= 2 && (
          <span
            title={`${o.cliente} tiene ${cuantosLeads} leads: son programas distintos, no un duplicado.`}
            style={{
              display: "block",
              marginTop: 2,
              fontSize: 10,
              fontWeight: 700,
              color: T.faint,
            }}
          >
            {posicion} de {cuantosLeads}
          </span>
        )}
      </td>
      <td className="mono" style={td}>{fechaCorta(o.fechaRegistro)}</td>
      <td style={{ ...td, padding: "9px 14px", color: T.ink }}>
        <span style={{ display: "block", fontSize: 13 }}>{o.cliente}</span>
        <span style={{ display: "block", marginTop: 2, fontSize: 11, color: T.faint }}>
          {o.correo ?? o.telefono ?? "—"}
        </span>
      </td>
      <td style={td}>
        {marcada ? (
          <CeldaEnLote
            valorActual={o.producto}
            items={programas}
            cuantas={cuantasMarcadas}
            campo="el programa"
            ocupado={cambiando === "producto_id"}
            onElegir={(id) =>
              onElegirEnLote(
                "producto_id",
                id,
                "Cambiar programa",
                programas.find((x) => x.id === id)?.nombre ?? "",
              )
            }
          />
        ) : (
          /* Un programa de nombre largo ensanchaba la tabla entera y en una
             laptop se cortaba a la derecha: se recorta con «…» y el nombre
             completo sale al pasar el mouse (18/12/2026). */
          <span
            title={o.producto}
            style={{ display: "inline-block", maxWidth: 200, overflow: "hidden", textOverflow: "ellipsis", verticalAlign: "bottom" }}
          >
            {o.producto}
          </span>
        )}
      </td>
      <td style={td}>
        {marcada ? (
          <CeldaEnLote
            valorActual={o.vendedor}
            items={vendedores}
            cuantas={cuantasMarcadas}
            campo="el vendedor"
            ocupado={cambiando === "vendedor_id"}
            onElegir={(id) =>
              onElegirEnLote(
                "vendedor_id",
                id,
                "Asignar vendedor",
                vendedores.find((x) => x.id === id)?.nombre ?? "",
              )
            }
          />
        ) : (
          o.vendedor
        )}
      </td>
      <td style={{ ...td, padding: "9px 14px" }}>
        {marcada ? (
          <CeldaEnLote
            valorActual={o.etapa}
            items={etapas}
            cuantas={cuantasMarcadas}
            campo="la etapa"
            ocupado={cambiando === "etapa_id"}
            onElegir={(id) =>
              onElegirEnLote(
                "etapa_id",
                id,
                "Cambiar etapa",
                etapas.find((x) => x.id === id)?.nombre ?? "",
              )
            }
          />
        ) : (
          <span className="pill"
            style={{
              display: "inline-block",
              fontSize: 12,
              padding: "3px 10px",
              borderRadius: 20,
              background: soft,
              color: accent,
            }}
          >
            {o.etapa}
          </span>
        )}
      </td>
      <td style={{ ...td, padding: "9px 14px" }}>
        {marcada ? (
          <CeldaEnLote
            valorActual={o.estado}
            items={estados}
            cuantas={cuantasMarcadas}
            campo="el estado"
            ocupado={cambiando === "estado_id"}
            onElegir={(id) =>
              onElegirEnLote(
                "estado_id",
                id,
                "Cambiar estado",
                estados.find((x) => x.id === id)?.nombre ?? "",
              )
            }
          />
        ) : (
          <span className="pill"
            style={{
              display: "inline-block",
              fontSize: 12,
              padding: "3px 10px",
              borderRadius: 20,
              background: bg,
              color: fg,
            }}
          >
            {o.estado}
          </span>
        )}
      </td>
      <td className="mono" style={{ ...td, textAlign: "right" }}>
        {money(o.valor)}
      </td>
      <td className="mono" style={{ ...td, textAlign: "right" }}>
        {money(o.cerrada)}
      </td>
      <td style={{ padding: "10px 14px 10px 0", textAlign: "right", color: T.borderStrong }}>
        ›
      </td>
    </tr>
  );
});

/**
 * Un encabezado por el que se puede ordenar.
 *
 * La flecha se muestra sólo en la columna activa. Ponerla en las nueve
 * llenaría la fila de símbolos y ninguno diría nada; en la que está ordenando
 * dice además hacia dónde. Las demás se descubren al pasar el mouse, que es
 * cuando importa saber que se puede.
 */
function Encabezado({
  columna,
  orden,
  onOrdenar,
  derecha,
  children,
}: {
  columna: Columna;
  orden: Orden | null;
  onOrdenar: (c: Columna) => void;
  derecha?: boolean;
  children: React.ReactNode;
}) {
  const activa = orden?.columna === columna;

  return (
    <th
      style={{
        textAlign: derecha ? "right" : "left",
        padding: 0,
        fontWeight: 500,
        fontSize: 11.5,
        color: T.muted,
        borderBottom: `1px solid ${T.border}`,
        whiteSpace: "nowrap",
      }}
    >
      <button
        type="button"
        onClick={() => onOrdenar(columna)}
        title="Ordenar por esta columna"
        style={{
          display: "flex",
          alignItems: "center",
          gap: 4,
          justifyContent: derecha ? "flex-end" : "flex-start",
          width: "100%",
          padding: "9px 14px",
          fontSize: 11.5,
          fontWeight: activa ? 700 : 500,
          color: activa ? T.ink : T.muted,
        }}
      >
        {children}
        <span aria-hidden style={{ fontSize: 9, opacity: activa ? 1 : 0.3 }}>
          {activa ? (orden.asc ? "▲" : "▼") : "▲"}
        </span>
      </button>
    </th>
  );
}

/**
 * «Las fichas de los leads que entraron por pauta, ¿se pueden llenar?»
 *
 * ============================================================================
 * QUÉ HACE Y POR QUÉ NO SE HACE SOLO
 * ============================================================================
 *
 * Desde el arreglo, un lead que completa el formulario de un anuncio llena su
 * ficha al entrar. Los que llegaron antes quedaron con el mensaje en el hilo y
 * la ficha vacía, y nadie va a volver a mandar ese formulario.
 *
 * Esto los recorre. Llama a la MISMA función que corre cuando entra un mensaje
 * nuevo, así que no hay una segunda versión de las reglas que se pueda
 * desincronizar: sólo rellena huecos, nunca pisa un dato escrito a mano, y un
 * programa ambiguo lo deja para la asesora.
 *
 * ============================================================================
 * POR QUÉ SE APRIETA VARIAS VECES
 * ============================================================================
 *
 * Cada ficha son tres o cuatro consultas y esto corre dentro de una petición
 * web con diez segundos para contestar. Con toda la historia de una vez no
 * terminaría ninguna. Se hace una tanda, dice cuántas quedan, y se vuelve a
 * apretar. Es el mismo trato que el botón de los nombres de Meta.
 */
function CompletarDePauta() {
  const [andando, setAndando] = useState(false);
  const [dicho, setDicho] = useState<string | null>(null);

  const pedir = async () => {
    setAndando(true);
    setDicho(null);
    try {
      const r = await completarFichasDePauta();

      if (!r.ok) {
        setDicho(r.error ?? "No se pudo.");
      } else if (r.revisadas === 0) {
        setDicho("No hay formularios de pauta sin procesar.");
      } else if (r.completadas === 0) {
        /*
         * Revisadas pero sin cambios: ya estaban al día. Hay que decirlo así y
         * no como un fallo —«0 completadas» a secas se lee como que no
         * funcionó— y sobre todo hay que decir que apretar de nuevo no las va
         * a cambiar.
         */
        setDicho(
          `Se revisaron ${r.revisadas} y ya estaban completas.` +
            (r.quedan > 0 ? ` Quedan ${r.quedan}: apretá de nuevo.` : ""),
        );
      } else {
        setDicho(
          `Se completaron ${r.completadas} de ${r.revisadas}.` +
            (r.quedan > 0 ? ` Quedan ${r.quedan}: apretá de nuevo.` : " No queda ninguna."),
        );
      }
    } catch (e) {
      setDicho(e instanceof Error ? e.message : String(e));
    } finally {
      setAndando(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
      <button
        type="button"
        data-completar-pauta
        onClick={() => void pedir()}
        disabled={andando}
        title="Los leads que entraron por un anuncio traen su nombre, correo y curso en el primer mensaje. Esto los copia a la ficha."
        style={{
          height: 32,
          padding: "0 14px",
          fontSize: 12.5,
          borderRadius: 6,
          border: `1px solid ${T.border}`,
          background: T.surface,
          color: andando ? T.faint : T.ink,
          whiteSpace: "nowrap",
          cursor: andando ? "default" : "pointer",
        }}
      >
        {andando ? "Completando…" : "Completar fichas de pauta"}
      </button>

      {dicho && (
        <span style={{ fontSize: 10.5, lineHeight: 1.4, color: T.faint, maxWidth: 260 }}>
          {dicho}
        </span>
      )}
    </div>
  );
}
