"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { FilterMenu } from "@/components/ui/FilterMenu";
import { useCatalogo } from "@/lib/catalog";
import {
  comoSeLee,
  cuantosPuestos,
  definirFiltros,
  marcados,
  pasa,
  type Elegidos,
} from "@/lib/filtros";
import { leadCount, money } from "@/lib/format";
import { mesesComoOpciones } from "@/lib/periodoDelTablero";
import { etapaTone } from "@/lib/selectors";
import { T, soft } from "@/lib/theme";
import { ROTULO_VENTA_CERRADA } from "@/lib/montosDelLead";
import { SIN_DUENO, activos } from "@/lib/types";
import type { Importacion, Oportunidad, OportunidadPatch } from "@/lib/types";

interface Props {
  oportunidades: Oportunidad[];
  /** Las bases subidas, para poder filtrar por la tanda que entró junta. */
  importaciones: Importacion[];
  accent: string;
  drag: number | null;
  over: number | null;
  onSetDrag: (id: number | null) => void;
  onSetOver: (etapaId: number | null) => void;
  onEditar: (
    id: number,
    patch: OportunidadPatch,
    display: Partial<Oportunidad>,
  ) => void;
  onOpen: (id: number) => void;

  /**
   * Quién ve las oportunidades de todo el equipo: dirección, o un rol con el
   * alcance puesto. Sólo a esa gente se le ofrece elegir de quién es el
   * tablero; para un asesor el selector sería una trampa, porque elegir a un
   * compañero le mostraría un tablero vacío.
   */
  puedeElegirAsesor: boolean;
  /** De quién es el tablero. Null = todo el equipo junto. */
  vendedorId: number | null;
  onVendedor: (id: number | null) => void;

  /** Los filtros de la barra, propios del tablero. */
  filtros: Elegidos;
  onFiltro: (key: string, value: number | null) => void;
  onLimpiar: () => void;
  menu: string | null;
  onToggleMenu: (key: string) => void;
}

export function Pipeline({
  oportunidades,
  importaciones,
  accent,
  drag,
  over,
  onSetDrag,
  onSetOver,
  onEditar,
  onOpen,
  puedeElegirAsesor,
  vendedorId,
  onVendedor,
  filtros,
  onFiltro,
  onLimpiar,
  menu,
  onToggleMenu,
}: Props) {
  const cat = useCatalogo();
  const { etapas, vendedores } = cat;

  /**
   * Si la lista de personas está desplegada.
   *
   * Es estado de esta pantalla y no del CRM: al volver a Pipeline se quiere el
   * tablero, no la lista abierta esperando que la cierren. De quién es el
   * tablero sí se recuerda, que es lo que importa conservar.
   */
  const [abierto, setAbierto] = useState(false);

  /**
   * La barra de filtros, sin dos de los siete que tiene Clientes.
   *
   * **Etapa** no está porque las columnas del tablero YA son las etapas.
   * Filtrar por una dejaría una columna con fichas y las otras cinco vacías:
   * la misma información que ver esa columna, pero con el embudo roto.
   *
   * **Vendedor** tampoco, porque es el plegable de acá arriba, que además dice
   * cuántas tiene cada quien. Dos controles para lo mismo terminan
   * contradiciéndose y hay que adivinar cuál manda.
   *
   * Los otros cinco sí: son maneras de mirar el mismo embudo —el de un
   * programa, el de una feria, el de un territorio— y ésa es justo la pregunta
   * que el tablero contesta bien y una tabla no.
   */
  /*
   * El mes, como un filtro más y NO como el modo por omisión del tablero.
   *
   * A propósito: el Pipeline es trabajo pendiente, no una medición. Un lead
   * que entró en mayo y sigue en Negociación hay que trabajarlo hoy, y un
   * tablero que arrancara mostrando sólo el mes en curso lo escondería. Quien
   * quiera ver el embudo de una camada —«¿en qué quedaron los de la feria de
   * agosto?»— lo pone acá y lo saca cuando termina.
   *
   * La medición mes a mes es el Dashboard, que sí abre en el mes en curso.
   */
  const meses = useMemo(() => mesesComoOpciones(oportunidades), [oportunidades]);
  const defs = useMemo(
    () => definirFiltros(cat, importaciones, ["etapa", "vendedor"], meses),
    [cat, importaciones, meses],
  );
  const puestos = cuantosPuestos(defs, filtros);

  const filtradas = useMemo(
    () => (puestos === 0 ? oportunidades : oportunidades.filter((o) => pasa(o, defs, filtros))),
    [oportunidades, defs, filtros, puestos],
  );

  /**
   * El tablero de una sola persona.
   *
   * `SIN_DUENO` pide lo contrario que un id: las que no son de nadie. Están
   * ahí a propósito —el reparto se hace desde este tablero— y sin poder
   * aislarlas habría que buscarlas de a una entre las de todos.
   */
  const enTablero = useMemo(
    () =>
      !puedeElegirAsesor || vendedorId == null
        ? filtradas
        : filtradas.filter((o) =>
            vendedorId === SIN_DUENO ? o.vendedorId == null : o.vendedorId === vendedorId,
          ),
    [filtradas, puedeElegirAsesor, vendedorId],
  );

  /*
   * Las fichas de cada columna, repartidas de una pasada.
   *
   * Se calcula una vez por cambio de datos y no en cada dibujado: arrastrar una
   * tarjeta redibuja el tablero varias veces —al levantarla, al pasar por cada
   * columna, al soltarla— y con tres mil fichas repartirlas de nuevo cada vez
   * era parte de lo que hacía que el arrastre se sintiera pesado.
   */
  const porEtapa = useMemo(() => {
    const m = new Map<number | null, Oportunidad[]>();
    for (const o of enTablero) {
      const lista = m.get(o.etapaId);
      if (lista) lista.push(o);
      else m.set(o.etapaId, [o]);
    }
    return m;
  }, [enTablero]);

  /*
   * Lo que las tarjetas llaman, siempre con la misma identidad.
   *
   * Las tarjetas están memorizadas (ver `TarjetaDelTablero`): si el manejador
   * cambiara en cada dibujado, se volverían a dibujar las tres mil igual.
   */
  const llamadas = useRef({ onOpen, onSetDrag, onSetOver });
  llamadas.current = { onOpen, onSetDrag, onSetOver };
  const abrirTarjeta = useCallback((id: number) => llamadas.current.onOpen(id), []);
  const levantarTarjeta = useCallback((id: number) => llamadas.current.onSetDrag(id), []);
  const soltarTarjeta = useCallback(() => {
    llamadas.current.onSetDrag(null);
    llamadas.current.onSetOver(null);
  }, []);

  /**
   * Cuántas tiene cada quien, contadas sobre lo filtrado.
   *
   * A propósito: con «Programa: Cocina Profesional» puesto, los números de la
   * lista contestan quién tiene cuántas de ese programa, que es lo que se está
   * mirando. Contarlas sobre todo daría un número que no se corresponde con
   * ninguna pantalla.
   */
  const porVendedor = useMemo(() => {
    const m = new Map<number, number>();
    for (const o of filtradas) {
      const k = o.vendedorId ?? SIN_DUENO;
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  }, [filtradas]);
  const cuantas = (id: number | null) =>
    id == null ? filtradas.length : (porVendedor.get(id) ?? 0);

  /**
   * Un botón por persona, en fila.
   *
   * Sale del catálogo de vendedores, que es la lista de a quién se le pueden
   * asignar oportunidades: si un gerente o un jefe atiende clientes, tiene su
   * ficha ahí y aparece con los demás. No hay una lista aparte de «asesores»
   * porque llevar dos listas de la misma gente termina con una de las dos
   * desactualizada.
   *
   * Los dados de baja quedan afuera: sus fichas ya no le tocan a nadie, y
   * mirar su tablero no lleva a ninguna decisión.
   *
   * «Sin asignar» sólo aparece cuando hay alguna. Un botón que lleva a un
   * tablero vacío es una promesa que no se cumple.
   */
  const botones: { id: number | null; nombre: string }[] = [
    { id: null, nombre: "Todo el equipo" },
    ...activos(vendedores).map((v) => ({ id: v.id, nombre: v.nombre })),
    ...(cuantas(SIN_DUENO) > 0 ? [{ id: SIN_DUENO, nombre: "Sin asignar" }] : []),
  ];

  const elegido = botones.find((b) => b.id === vendedorId) ?? botones[0];

  return (
    <>
      <div style={{ marginBottom: 16 }}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          {/*
            Plegado, el elegir persona es una sola línea que dice de quién es
            el tablero.

            Con cuatro o cinco asesores la fila entera cabía, pero crece con el
            equipo y empuja el embudo hacia abajo: en una laptop, las columnas
            arrancaban ya cortadas. Y se usa de a ratos —se elige a alguien y
            después se trabaja un rato ahí— así que estar abierta todo el
            tiempo cuesta espacio casi siempre para servir casi nunca.
          */}
          {puedeElegirAsesor && (
            <button
              type="button"
              onClick={() => setAbierto((v) => !v)}
              aria-expanded={abierto}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 7,
                height: 32,
                padding: "0 11px",
                fontSize: 12.5,
                border: `1px solid ${abierto ? accent : T.border}`,
                borderRadius: 7,
                background: T.surface,
                color: T.ink,
                cursor: "pointer",
              }}
            >
              <span style={{ color: T.faint }}>Tablero de</span>
              <strong style={{ fontWeight: 600 }}>{elegido.nombre}</strong>
              <span className="mono" style={{ fontSize: 11, color: T.muted }}>
                {cuantas(vendedorId)}
              </span>
              <span style={{ color: T.faint, marginLeft: 1 }}>{abierto ? "▴" : "▾"}</span>
            </button>
          )}

          {/*
            Los mismos filtros que Clientes, con el mismo componente y la misma
            definición. Clasificar acá no es una función nueva: es la de
            siempre, disponible donde también hace falta.
          */}
          {defs.map((f) => {
            const clave = `pf:${f.key}`;
            return (
              <FilterMenu
                key={clave}
                menuKey={clave}
                label={f.label}
                options={[
                  { label: "Todos", value: null },
                  ...f.items.map((i) => ({ label: i.nombre, value: i.id })),
                ]}
                // Selección múltiple, igual que en Clientes: es la misma barra.
                multi={{
                  selected: marcados(filtros, f.key),
                  summary: comoSeLee(
                    marcados(filtros, f.key),
                    (id) => f.items.find((i) => i.id === id)?.nombre,
                  ),
                }}
                open={menu === clave}
                accent={accent}
                onToggle={() => onToggleMenu(clave)}
                onPick={(v) => onFiltro(f.key, v as number | null)}
              />
            );
          })}

          {/*
            El botón de limpiar y la cuenta aparecen sólo cuando hay algo
            puesto. Un «Limpiar» permanente sobre una lista sin filtrar es un
            botón que no hace nada, y la cuenta «639 de 639» tampoco dice nada.
          */}
          {(puestos > 0 || vendedorId != null) && (
            <>
              <button
                type="button"
                onClick={onLimpiar}
                style={{
                  height: 32,
                  padding: "0 11px",
                  fontSize: 12.5,
                  border: `1px solid ${T.border}`,
                  borderRadius: 7,
                  background: T.surface,
                  color: T.muted,
                  cursor: "pointer",
                }}
              >
                Limpiar
              </button>
              <span className="mono" style={{ fontSize: 11.5, color: T.faint }}>
                {leadCount(enTablero.length)} de {oportunidades.length}
              </span>
            </>
          )}
        </div>

          {abierto && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 7, marginTop: 9 }}>
              {botones.map((b) => {
                const puesto = vendedorId === b.id;
                const n = cuantas(b.id);
                return (
                  <button
                    key={b.id ?? "todos"}
                    type="button"
                    onClick={() => {
                      onVendedor(b.id);
                      // Se pliega sola al elegir: lo que se venía a hacer ya
                      // está hecho, y dejarla abierta tapando el embudo obliga a
                      // un segundo clic que nadie pidió.
                      setAbierto(false);
                    }}
                    aria-pressed={puesto}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 7,
                      height: 32,
                      padding: "0 12px",
                      fontSize: 12.5,
                      fontWeight: puesto ? 600 : 400,
                      border: `1px solid ${puesto ? accent : T.border}`,
                      borderRadius: 16,
                      // El elegido va pintado entero y no con un tinte suave.
                      // Son seis botones parejos y uno es «acá estoy»: con un
                      // fondo al ocho por ciento hay que buscar cuál está
                      // puesto, y entonces el botón deja de contestar la
                      // pregunta que vino a contestar.
                      background: puesto ? accent : T.surface,
                      color: puesto ? "#fff" : T.ink,
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {b.nombre}
                    {/*
                      El número al lado del nombre.

                      Es la mitad de para qué se abre esta fila: quién tiene
                      mucho y quién no tiene nada se ve sin apretar cada botón
                      uno por uno. Sigue a los filtros de la barra pero no a la
                      persona elegida, así que se puede comparar carteras sin
                      que los números se muevan bajo el dedo.
                    */}
                    <span
                      className="mono"
                      style={{
                        fontSize: 11,
                        // En el elegido hereda el color en vez de traer el
                        // suyo: así el amarillo del hover, que se fuerza sobre
                        // el botón, también le llega al número. Con un color
                        // propio quedaría blanco sobre amarillo.
                        color: puesto ? "inherit" : n === 0 ? T.faint : T.muted,
                        opacity: puesto ? 0.75 : 1,
                      }}
                    >
                      {n}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
      </div>
      <div
        style={{
          display: "grid",
          gridAutoFlow: "column",
          // El mínimo baja de 200 a 164 desde que el embudo tiene seis etapas:
          // con 200 el tablero se pasaba del ancho de una laptop de 1366 y
          // había que desplazarlo de costado para ver el cierre, que es justo
          // la columna que más se mira. Sigue pudiendo desplazarse, pero ahora
          // sólo en pantallas de verdad chicas.
          gridAutoColumns: "minmax(164px, 1fr)",
          gap: 10,
          alignItems: "start",
          overflowX: "auto",
          paddingBottom: 6,
        }}
      >
      {etapas.map((etapa) => {
        const enEtapa = porEtapa.get(etapa.id) ?? SIN_FICHAS;
        const isOver = over === etapa.id;
        /*
         * El color de la columna.
         *
         * Acá se pintaba de verde la última etapa por `orden`, y alcanzaba
         * mientras la última fuera la única especial. Ahora hay dos puntas que
         * se leen distinto —«Ganado» en verde y «Perdido» en rojo— y la
         * posición ya no las distingue: «Perdido» está en el medio del embudo,
         * donde antes estaba «Cierre».
         *
         * `etapaTone` decide por nombre, y es la misma que usa el resto del
         * CRM, así que la columna y la pastilla de la ficha no pueden
         * discrepar.
         */
        const tone = etapaTone(etapa.nombre, accent);
        /* La columna de lo ganado suma otra cosa: ver el comentario de abajo. */
        const columnaDeGanado = etapa.nombre.trim().toLowerCase() === "ganado";

        return (
          <div key={etapa.id} data-etapa={etapa.nombre}>
            <div style={{ marginBottom: 10, paddingBottom: 8, borderBottom: `2px solid ${tone}` }}>
              <span style={{ display: "block", fontSize: 13, fontWeight: 500, lineHeight: 1.2 }}>
                {etapa.nombre}
              </span>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "baseline",
                  gap: 8,
                  marginTop: 4,
                }}
              >
                <span className="mono" style={{ fontSize: 11, color: T.muted }}>
                  {leadCount(enEtapa.length)}
                </span>
                {/*
                  La plata de la columna, y cuál es depende de la columna.

                  En las etapas abiertas es el VALOR de las oportunidades: lo
                  que hay en juego si se cierran. En «Ganado» es la VENTA
                  CERRADA: lo que se cobró de verdad.

                  No es un adorno. Antes esta columna sumaba el valor de LISTA
                  de lo ganado, así que decía una cifra más alta que la venta
                  cerrada del Dashboard por los mismos leads: la diferencia era
                  todo lo que se había descontado al cerrar, y no había nada en
                  pantalla que lo explicara. Ahora las dos hablan de la misma
                  plata: la cobrada.

                  Pueden seguir sin coincidir, y eso es otra cosa: el Dashboard
                  suma la venta cerrada de TODOS los leads del período, y acá
                  sólo están los que además quedaron en esta columna. Un lead
                  con plata anotada que nadie movió a «Ganado» entra en uno y
                  no en el otro. Eso no es un error de la pantalla: es un lead
                  que hay que acomodar.

                  «Perdido» se queda en el valor a propósito: es lo que se dejó
                  de ganar, y ahí no hay venta cerrada que sumar.
                */}
                <span
                  className="mono"
                  style={{
                    fontSize: 13,
                    fontWeight: 500,
                    color: enEtapa.length ? T.ink : T.faint,
                  }}
                  title={
                    columnaDeGanado
                      ? `${ROTULO_VENTA_CERRADA}: lo que se cobró por estos leads, no su valor de lista`
                      : "Valor de las oportunidades de esta etapa"
                  }
                >
                  {money(
                    enEtapa.reduce(
                      (a, o) => a + (columnaDeGanado ? (o.cerrada ?? o.valor ?? 0) : (o.valor ?? 0)),
                      0,
                    ) || null,
                  )}
                </span>
              </div>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                if (over !== etapa.id) onSetOver(etapa.id);
              }}
              onDragLeave={() => {
                if (over === etapa.id) onSetOver(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                const raw = drag ?? Number(e.dataTransfer.getData("text/plain"));
                if (raw) {
                  onEditar(
                    raw,
                    { etapa_id: etapa.id },
                    { etapa: etapa.nombre, etapaId: etapa.id, etapaOrden: etapa.orden },
                  );
                }
                onSetDrag(null);
                onSetOver(null);
              }}
              style={{
                minHeight: 120,
                maxHeight: "calc(62 * var(--vh, 1vh))",
                overflowY: "auto",
                borderRadius: 9,
                padding: 5,
                margin: -5,
                background: isOver ? soft(accent) : "transparent",
                outline: isOver ? `1px dashed ${accent}` : "1px dashed transparent",
              }}
            >
              <TarjetasDeLaEtapa
                leads={enEtapa}
                arrastrada={drag}
                onAbrir={abrirTarjeta}
                onLevantar={levantarTarjeta}
                onSoltar={soltarTarjeta}
              />

              {enEtapa.length === 0 && (
                <p
                  style={{
                    margin: 0,
                    padding: "26px 8px",
                    textAlign: "center",
                    fontSize: 12,
                    color: isOver ? accent : T.faint,
                  }}
                >
                  Soltá una tarjeta acá
                </p>
              )}
            </div>
          </div>
        );
      })}
      </div>
    </>
  );
}

const SIN_FICHAS: Oportunidad[] = [];

/**
 * Cuántas tarjetas se dibujan de entrada en cada columna, y cuántas más al
 * bajar.
 *
 * Una columna como «Nuevo» llega a tener miles de fichas, y se ven unas diez a
 * la vez: el resto queda dentro de la columna, más abajo. Dibujarlas todas era
 * lo que trababa el tablero al entrar. Las que siguen aparecen solas al bajar
 * por la columna, antes de llegar al final. El número y la plata de arriba de
 * la columna cuentan todas, dibujadas o no, y soltar una tarjeta en la columna
 * funciona igual.
 */
const TANDA_DE_TARJETAS = 60;

function TarjetasDeLaEtapa({
  leads,
  arrastrada,
  onAbrir,
  onLevantar,
  onSoltar,
}: {
  leads: Oportunidad[];
  arrastrada: number | null;
  onAbrir: (id: number) => void;
  onLevantar: (id: number) => void;
  onSoltar: () => void;
}) {
  const [cuantas, setCuantas] = useState(TANDA_DE_TARJETAS);
  const hayMas = cuantas < leads.length;
  const fin = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = fin.current;
    if (!el || !hayMas) return;
    // La columna tiene su propio desplazamiento: se mira contra ella y no
    // contra la ventana, con un margen para que las tarjetas ya estén al
    // llegar.
    const vigia = new IntersectionObserver(
      (vistos) => {
        if (vistos.some((v) => v.isIntersecting)) setCuantas((n) => n + TANDA_DE_TARJETAS);
      },
      { root: el.parentElement, rootMargin: "0px 0px 600px 0px" },
    );
    vigia.observe(el);
    return () => vigia.disconnect();
  }, [hayMas, cuantas]);

  return (
    <>
      {leads.slice(0, cuantas).map((o) => (
        <TarjetaDelTablero
          key={o.id}
          o={o}
          levantada={arrastrada === o.id}
          onAbrir={onAbrir}
          onLevantar={onLevantar}
          onSoltar={onSoltar}
        />
      ))}
      {hayMas && (
        <div
          ref={fin}
          aria-hidden
          style={{ padding: "10px 8px", textAlign: "center", fontSize: 11.5, color: T.faint }}
        >
          {leads.length - cuantas} más…
        </div>
      )}
    </>
  );
}

/** Una tarjeta. Memorizada: arrastrar otra no la vuelve a dibujar. */
const TarjetaDelTablero = memo(function TarjetaDelTablero({
  o,
  levantada,
  onAbrir,
  onLevantar,
  onSoltar,
}: {
  o: Oportunidad;
  levantada: boolean;
  onAbrir: (id: number) => void;
  onLevantar: (id: number) => void;
  onSoltar: () => void;
}) {
  return (
    <div
      className="card"
      data-ficha={o.codigo}
      draggable
      onClick={() => onAbrir(o.id)}
      onDragStart={(e) => {
        // `dataTransfer` está siempre en un arrastre de verdad, pero no en un
        // `dragstart` disparado por código —una extensión, una prueba—, y ahí
        // esto tiraba una excepción que se llevaba puesta la pantalla entera.
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = "move";
          try {
            e.dataTransfer.setData("text/plain", String(o.id));
          } catch {
            // Algunos navegadores no dejan `setData` fuera de un gesto del
            // usuario; el id que queda en el estado cubre ese caso.
          }
        }
        onLevantar(o.id);
      }}
      onDragEnd={onSoltar}
      style={{
        background: T.surface,
        border: `1px solid ${T.border}`,
        borderRadius: 8,
        padding: 11,
        marginBottom: 8,
        cursor: "grab",
        opacity: levantada ? 0.4 : 1,
      }}
    >
      <p style={{ margin: "0 0 3px", fontSize: 12.5 }}>{o.cliente}</p>
      <p style={{ margin: 0, fontSize: 11.5, color: T.muted }}>{o.producto}</p>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "baseline",
          gap: 8,
          marginTop: 6,
        }}
      >
        <span className="mono" style={{ fontSize: 10.5, color: T.faint }}>
          {o.vendedor}
        </span>
        <span className="mono" style={{ fontSize: 12 }}>{money(o.valor)}</span>
      </div>
    </div>
  );
});
