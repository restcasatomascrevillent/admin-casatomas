// ============================================================================
//  Reservas › Mensajes — las respuestas de los clientes (17/12/2026)
// ----------------------------------------------------------------------------
//  Todas las respuestas a los correos de reserva, la más nueva arriba:
//    · «Sin leer» (por defecto), «Sin asignar» y «Todos».
//    · Una de una reserva abre su ficha (sección «Mensajes»: leer y contestar).
//    · Una «sin asignar» (no se reconoció la reserva) se lee aquí y se asigna a
//      una reserva buscándola por nombre, email o teléfono; las reservas con su
//      mismo email salen primero como sugerencia.
//  Regla del panel: la página no hace scroll; solo la lista (useAlturaDisponible).
// ============================================================================
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link2, Loader2, Mail, Search } from "lucide-react";
import { toast } from "sonner";
import { format } from "date-fns";
import { es } from "date-fns/locale";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useAlturaDisponible } from "@/hooks/useAlturaDisponible";
import { useEdicionReserva } from "@/hooks/useEdicionReserva";
import { useCanAccessSection } from "@/hooks/useUserRole";
import {
  buscarReservas,
  useAsignarMensaje,
  useBandejaMensajes,
  useMarcarLeidos,
  type FiltroBandeja,
  type MensajeBandeja,
} from "@/hooks/useMensajesReserva";
import { extracto, fechaCorta } from "@/lib/reservas/mensajesReserva";
import { MensajeRecibido } from "./MensajeRecibido";

const FILTROS: { valor: FiltroBandeja; etiqueta: string }[] = [
  { valor: "sin_leer", etiqueta: "Sin leer" },
  { valor: "sin_asignar", etiqueta: "Sin asignar" },
  { valor: "todos", etiqueta: "Todos" },
];

const diaReserva = (fecha: string | null, hora: string | null): string => {
  if (!fecha) return "";
  const d = new Date(`${fecha.slice(0, 10)}T12:00:00`);
  return `${Number.isNaN(d.getTime()) ? fecha : format(d, "EEE d MMM", { locale: es })}${hora ? ` · ${hora.slice(0, 5)}` : ""}`;
};

function AsignarMensaje({ mensaje, onAsignado }: { mensaje: MensajeBandeja; onAsignado: () => void }) {
  const [texto, setTexto] = useState(mensaje.de ?? "");
  const [buscar, setBuscar] = useState(mensaje.de ?? "");
  const asignar = useAsignarMensaje();
  const resultados = useQuery({ queryKey: ["mensajes-reserva", "buscar", buscar], queryFn: () => buscarReservas(buscar), enabled: buscar.trim().length >= 2 });
  return (
    <div className="space-y-2 rounded-md border p-2">
      <p className="text-xs text-muted-foreground">No se sabe de qué reserva es. Búscala por nombre, email o teléfono y asígnalo:</p>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setBuscar(texto);
        }}
      >
        <Input aria-label="Buscar reserva" value={texto} onChange={(e) => setTexto(e.target.value)} className="h-9" />
        <Button type="submit" variant="outline" size="sm" className="h-9">
          <Search className="h-4 w-4" aria-hidden />
          Buscar
        </Button>
      </form>
      {resultados.isFetching ? (
        <p className="text-xs text-muted-foreground">Buscando…</p>
      ) : (resultados.data ?? []).length === 0 && buscar.trim().length >= 2 ? (
        <p className="text-xs text-muted-foreground">No hay reservas con «{buscar}».</p>
      ) : (
        <ul className="space-y-1">
          {(resultados.data ?? []).map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded border px-2 py-1 text-xs">
              <span>
                <span className="font-medium">{r.nombre || "Sin nombre"}</span> · {diaReserva(r.fecha, r.hora)}
                {r.email ? ` · ${r.email}` : ""}
              </span>
              <Button
                size="sm"
                variant="secondary"
                className="h-7"
                disabled={asignar.isPending}
                onClick={() =>
                  asignar.mutate(
                    { mensajeId: mensaje.id, reservaId: r.id },
                    {
                      onSuccess: () => {
                        toast.success(`Asignado a la reserva de ${r.nombre || "este cliente"}.`);
                        onAsignado();
                      },
                      onError: (e) => toast.error(e instanceof Error ? e.message : "No se ha podido asignar."),
                    },
                  )
                }
              >
                <Link2 className="h-3.5 w-3.5" aria-hidden />
                Asignar
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function BandejaMensajes({ filtroInicial = "sin_leer" }: { filtroInicial?: FiltroBandeja }) {
  const [filtro, setFiltro] = useState<FiltroBandeja>(filtroInicial);
  const [abierto, setAbierto] = useState<string | null>(null);
  const [nodo, setNodo] = useState<HTMLDivElement | null>(null);
  const alto = useAlturaDisponible(nodo, 280);
  const bandeja = useBandejaMensajes(filtro);
  const marcar = useMarcarLeidos();
  const { canAccess: puedeEditar } = useCanAccessSection("reservas", "edit");
  const { editarReserva, dialogoEdicion } = useEdicionReserva();

  useEffect(() => setFiltro(filtroInicial), [filtroInicial]);

  const abrir = (m: MensajeBandeja) => {
    if (m.reserva_id && puedeEditar) {
      editarReserva(m.reserva_id);
      return;
    }
    setAbierto((a) => (a === m.id ? null : m.id));
    if (!m.leido && puedeEditar) marcar.mutate([m.id]);
  };

  const lista = bandeja.data ?? [];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Qué mensajes ver">
        {FILTROS.map((f) => (
          <Button
            key={f.valor}
            type="button"
            size="sm"
            variant={filtro === f.valor ? "default" : "outline"}
            aria-pressed={filtro === f.valor}
            onClick={() => {
              setFiltro(f.valor);
              setAbierto(null);
            }}
          >
            {f.etiqueta}
          </Button>
        ))}
        <span className="text-xs text-muted-foreground">Respuestas de los clientes a los correos de reserva.</span>
      </div>

      <div
        ref={setNodo}
        className={alto ? "relative overflow-y-auto overscroll-contain" : undefined}
        style={alto ? { height: alto } : undefined}
      >
        {bandeja.isLoading ? (
          <p className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Cargando…
          </p>
        ) : bandeja.isError ? (
          <p className="p-4 text-sm text-muted-foreground">No se pueden leer los mensajes ahora mismo.</p>
        ) : lista.length === 0 ? (
          <p className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
            <Mail className="h-4 w-4" aria-hidden />
            {filtro === "sin_leer" ? "No hay respuestas sin leer." : filtro === "sin_asignar" ? "No hay mensajes sin asignar." : "Aún no ha respondido ningún cliente."}
          </p>
        ) : (
          <ul className="space-y-2" aria-label="Mensajes de clientes">
            {lista.map((m) => (
              <li key={m.id} className={cn("rounded-md border", !m.leido && "border-primary/50 bg-primary/5")}>
                <button type="button" onClick={() => abrir(m)} className="flex w-full flex-col gap-0.5 px-3 py-2 text-left text-sm hover:bg-muted/40">
                  <span className="flex flex-wrap items-center gap-2">
                    {!m.leido && <span className="h-2 w-2 shrink-0 rounded-full bg-primary" aria-label="Sin leer" />}
                    <span className="font-medium">{m.de ?? "Remitente desconocido"}</span>
                    {m.reserva ? (
                      <span className="text-xs text-muted-foreground">
                        Reserva de {m.reserva.nombre || "sin nombre"} · {diaReserva(m.reserva.fecha, m.reserva.hora)}
                      </span>
                    ) : (
                      <Badge variant="outline" className="border-amber-500 text-amber-700 dark:text-amber-300">
                        Sin asignar
                      </Badge>
                    )}
                    <span className="ml-auto text-xs tabular-nums text-muted-foreground">{fechaCorta(m.created_at)}</span>
                  </span>
                  <span className="truncate">{m.asunto || "(sin asunto)"}</span>
                  <span className="truncate text-xs text-muted-foreground">{extracto(m.texto) || "(sin texto)"}</span>
                </button>
                {abierto === m.id && (
                  <div className="space-y-2 border-t px-3 py-2">
                    <MensajeRecibido mensaje={m} />
                    {!m.reserva_id && puedeEditar ? <AsignarMensaje mensaje={m} onAsignado={() => setAbierto(null)} /> : null}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      {dialogoEdicion}
    </div>
  );
}
