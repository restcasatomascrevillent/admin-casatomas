import { useState } from "react";
import { DetalleEntrada } from "../TablaEntradasAuditoria";
import { FotosControl } from "./FotosControl";
import { textoEstadoFactura, type EventoControl } from "@/lib/control/calendario";

const HORA = new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit" });

const CAMPOS_LECTURA: [string, string][] = [
  ["nombre", "Vino"],
  ["bodega", "Bodega"],
  ["anada", "Añada"],
  ["categoria", "Tipo"],
  ["denominacion_origen", "Denominación de origen"],
  ["ubicacion_region", "Región"],
  ["ubicacion_pais", "País"],
  ["precio_sugerido", "Precio sugerido"],
];

/** Lo que se ve al abrir un evento del control: fotos, lo leído, la conversación o el cambio. */
export function DetalleEventoControl({ evento }: { evento: EventoControl }) {
  const d = evento.datos;
  switch (d.tipo) {
    case "factura":
      return (
        <div className="space-y-1 text-sm">
          <p>
            Archivo: <span className="font-medium break-all">{d.archivo}</span>
            {d.paginas ? ` · ${d.paginas} página${d.paginas === 1 ? "" : "s"}` : ""}
          </p>
          <p>
            Resultado: <span className="font-medium">{textoEstadoFactura(d.estado)}</span>
            {d.facturaId ? ` · factura nº ${d.facturaId} en el sistema` : ""}
          </p>
          {d.error && <p className="rounded-md bg-destructive/10 p-2 text-destructive">Motivo del fallo: {d.error}</p>}
        </div>
      );
    case "aviso_factura":
      return d.mensaje ? <p className="whitespace-pre-wrap text-sm">{d.mensaje}</p> : null;
    case "lector": {
      const leidos = d.datos ? CAMPOS_LECTURA.filter(([k]) => d.datos?.[k] != null && d.datos?.[k] !== "") : [];
      if (!d.miniatura && !d.datos && !d.foto && !d.error)
        return <p className="text-sm text-muted-foreground">De esta lectura solo consta que se hizo y cómo acabó: no hay copia de la foto ni de los datos leídos.</p>;
      return (
        <div className="space-y-3">
          <FotosControl foto={d.foto} subida={d.miniatura} etiquetaSubida="Foto que leyó la IA" />
          {d.lecturaId && !d.foto && (
            <p className="break-all text-xs text-muted-foreground">
              Identificador de la lectura: {d.lecturaId}. Aún no se ha guardado ningún vino con esta lectura.
            </p>
          )}
          {d.error && <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">Motivo del fallo: {d.error}</p>}
          {d.aviso && <p className="rounded-md bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">{d.aviso}</p>}
          {leidos.length > 0 && (
            <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
              {leidos.map(([k, etiqueta]) => (
                <div key={k} className="flex gap-1.5">
                  <dt className="text-muted-foreground">{etiqueta}:</dt>
                  <dd className="min-w-0 break-words font-medium">
                    {k === "precio_sugerido" ? `${Number(d.datos?.[k]).toLocaleString("es-ES")} €` : String(d.datos?.[k])}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      );
    }
    case "foto":
      return <FotosControl foto={d.foto} />;
    case "conversacion":
      return <ConversacionIa mensajes={d.mensajes} />;
    case "cambio":
      return <DetalleEntrada entrada={d.entrada} />;
    case "tarea": {
      const t = d.tarea;
      const hora = (iso: string | null) => (iso ? HORA.format(new Date(iso)) : "—");
      const dia = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("es-ES", { day: "numeric", month: "long" });
      return (
        <div className="space-y-2 text-sm">
          <p>
            <span className="text-muted-foreground">Qué hace:</span> {d.queHace}.
            {d.cada ? ` Se lanza ${d.cada}.` : ""}
          </p>
          <p>
            <span className="text-muted-foreground">Este día:</span> {t.ejecuciones.toLocaleString("es-ES")}{" "}
            {t.ejecuciones === 1 ? "ejecución" : "ejecuciones"}
            {t.ejecuciones > 1 ? `, de las ${hora(t.primera)} a las ${hora(t.ultima)}` : `, a las ${hora(t.ultima)}`}
            {t.segundos_media != null ? ` · ${Number(t.segundos_media).toLocaleString("es-ES", { maximumFractionDigits: 1 })} s de media` : ""}.
          </p>
          <p>
            <span className="text-muted-foreground">Cómo terminó:</span>{" "}
            {t.fallos === 0
              ? "todas las ejecuciones terminaron bien."
              : `${t.fallos.toLocaleString("es-ES")} de ${t.ejecuciones.toLocaleString("es-ES")} fallaron; la última ${t.ultimo_estado === "failed" ? "falló" : "terminó bien"}.`}
          </p>
          {d.revisionIa.map((r) => (
            <p key={r.dia_revisado}>
              <span className="text-muted-foreground">Qué hizo:</span> {r.terminado ? "revisó" : "lleva revisadas"} {r.revisadas} de {r.total} respuestas del{" "}
              {dia(r.dia_revisado)}
              {r.terminado ? "" : " (sin terminar)"}.{r.error ? ` Último error: ${r.error}` : ""}
            </p>
          ))}
          {t.ultimo_fallo && (
            <p className="rounded-md bg-destructive/10 p-2 text-destructive [overflow-wrap:anywhere]">
              Último fallo ({hora(t.ultimo_fallo_en)}): {t.ultimo_fallo}
            </p>
          )}
          <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
            {d.zona ? `${d.zona} · ` : ""}Nombre técnico: {t.tarea}
            {t.horario ? ` · horario ${t.horario}` : ""}
            {t.fallos === 0 && t.ultimo_mensaje ? ` · respuesta de la última: ${t.ultimo_mensaje}` : ""}
          </p>
        </div>
      );
    }
  }
}

/** La conversación completa del día, pregunta y respuesta, en orden. */
function ConversacionIa({ mensajes }: { mensajes: Extract<EventoControl["datos"], { tipo: "conversacion" }>["mensajes"] }) {
  const [todo, setTodo] = useState(mensajes.length <= 4);
  const visibles = todo ? mensajes : mensajes.slice(0, 3);
  return (
    <ol className="space-y-3">
      {visibles.map((m, i) => (
        <li key={`${m.hora}-${i}`} className="space-y-1.5">
          <div className="ml-auto max-w-[90%] rounded-lg bg-primary/10 p-2.5 text-sm">
            <p className="mb-0.5 text-xs text-muted-foreground">
              {HORA.format(new Date(m.hora))} · {m.regenerada ? "Pidió otra respuesta" : "Pregunta"}
            </p>
            <p className="whitespace-pre-wrap break-words">{m.pregunta || "Sin pregunta registrada"}</p>
          </div>
          <div className="max-w-[90%] rounded-lg border bg-background p-2.5 text-sm">
            <p className="mb-0.5 text-xs text-muted-foreground">Respuesta de la IA</p>
            <p className="whitespace-pre-wrap break-words">{m.respuesta || "Sin respuesta registrada"}</p>
          </div>
        </li>
      ))}
      {!todo && (
        <li>
          <button type="button" className="text-sm font-medium text-primary underline-offset-2 hover:underline" onClick={() => setTodo(true)}>
            Ver los {mensajes.length - 3} mensajes restantes
          </button>
        </li>
      )}
    </ol>
  );
}
