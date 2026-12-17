// ============================================================================
//  «Correo al cliente» — sección plegable de la ficha de la reserva
// ----------------------------------------------------------------------------
//  Pedido del dueño (17/12/2026): desde una reserva, escribir al cliente para
//  avisarle de algo y ver lo que conteste (en un iframe).
//
//  · Enviar: función `correo-cliente-reserva` (permiso de edición en Reservas).
//    El correo sale con el marco de los correos de reserva y el «Responder a»
//    de esta reserva, así que su respuesta vuelve aquí.
//  · Conversación: `mensajes_cliente_reserva`, de más antigua a más nueva. Las
//    respuestas se pintan en un iframe aislado (sin scripts; los enlaces se
//    abren en otra pestaña). Al abrir la sección se marcan como leídas.
//  · Con respuestas sin leer, la sección se abre sola y lleva un contador.
// ============================================================================
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Loader2, Mail, Send } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import {
  COLUMNAS_MENSAJES,
  LIMITE_ASUNTO,
  LIMITE_MENSAJE,
  asuntoPorDefecto,
  fechaCorta,
  htmlParaIframe,
  mensajePorDefecto,
  sinLeer,
  textoErrorEnvio,
  type MensajeClienteReserva,
} from "@/lib/reservas/mensajesCliente";

export const CLAVE_MENSAJES_CLIENTE = "mensajes-cliente-reserva";

// La tabla es nueva: los tipos generados aún no la conocen.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const tabla = () => (supabase as any).from("mensajes_cliente_reserva");

async function cargarMensajes(reservaId: string): Promise<MensajeClienteReserva[] | "no_disponible"> {
  const { data, error } = await tabla().select(COLUMNAS_MENSAJES).eq("reserva_id", reservaId).order("creado_at", { ascending: true });
  if (error) {
    // Sin la migración aplicada (o sin permiso de lectura): se puede escribir igual.
    console.error("[CorreoCliente] No se pudo leer la conversación:", error.message);
    return "no_disponible";
  }
  return (data ?? []) as MensajeClienteReserva[];
}

async function codigoError(error: unknown): Promise<string | null> {
  const ctx = (error as { context?: Response } | null)?.context;
  if (ctx && typeof ctx.json === "function") {
    try {
      const cuerpo = (await ctx.clone().json()) as { error?: string };
      if (cuerpo?.error) return cuerpo.error;
    } catch {
      /* cuerpo no JSON */
    }
  }
  return null;
}

export interface ReservaParaCorreo {
  id: string;
  nombre?: string | null;
  email?: string | null;
  fecha?: string | null;
}

function Respuesta({ m }: { m: MensajeClienteReserva }) {
  const [comoTexto, setComoTexto] = useState(false);
  return (
    <div className="space-y-1">
      <iframe
        title={`Respuesta de ${m.remitente ?? "el cliente"}`}
        srcDoc={htmlParaIframe(comoTexto ? null : m.html, m.texto)}
        // Sin allow-scripts: nada del correo se ejecuta. allow-same-origin hace falta para que pinte
        // (ver VistaPreviaEmail.tsx); allow-popups para abrir sus enlaces en otra pestaña.
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        className="h-72 w-full resize-y rounded border bg-white"
      />
      {m.html && m.texto ? (
        <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setComoTexto((v) => !v)}>
          {comoTexto ? "Ver con formato" : "Ver solo el texto"}
        </button>
      ) : null}
    </div>
  );
}

export function CorreoCliente({ reserva }: { reserva: ReservaParaCorreo }) {
  const queryClient = useQueryClient();
  const clave = [CLAVE_MENSAJES_CLIENTE, reserva.id];
  const [abierta, setAbierta] = useState(false);
  const [asunto, setAsunto] = useState(() => asuntoPorDefecto(reserva.fecha));
  const [mensaje, setMensaje] = useState(() => mensajePorDefecto(reserva.nombre));

  const consulta = useQuery({ queryKey: clave, queryFn: () => cargarMensajes(reserva.id), staleTime: 30_000 });
  const mensajes = Array.isArray(consulta.data) ? consulta.data : [];
  const pendientes = sinLeer(mensajes);

  // Con respuestas sin leer, se abre sola (p. ej. al llegar desde el aviso de la campana).
  useEffect(() => {
    if (pendientes.length > 0) setAbierta(true);
  }, [pendientes.length]);

  // Abierta = leída.
  useEffect(() => {
    if (!abierta || pendientes.length === 0) return;
    const ids = pendientes.map((m) => m.id);
    void tabla()
      .update({ leido_at: new Date().toISOString() })
      .in("id", ids)
      .then(({ error }: { error: { message: string } | null }) => {
        if (error) console.error("[CorreoCliente] No se pudo marcar como leída:", error.message);
        else void queryClient.invalidateQueries({ queryKey: clave });
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta, pendientes.map((m) => m.id).join(",")]);

  const enviar = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.functions.invoke("correo-cliente-reserva", {
        body: { reserva_id: reserva.id, asunto, mensaje },
      });
      if (error) throw new Error(textoErrorEnvio(await codigoError(error)));
      const r = data as { ok?: boolean; error?: string; respuestas_en_panel?: boolean } | null;
      if (!r?.ok) throw new Error(textoErrorEnvio(r?.error));
      return r;
    },
    onSuccess: (r) => {
      toast.success(
        r.respuestas_en_panel
          ? `Correo enviado a ${reserva.email}. Si contesta, lo verás aquí y en la campana.`
          : `Correo enviado a ${reserva.email}.`,
      );
      setMensaje(mensajePorDefecto(reserva.nombre));
      void queryClient.invalidateQueries({ queryKey: clave });
    },
    onError: (e) => {
      toast.error(e instanceof Error ? e.message : textoErrorEnvio(null), { duration: 10_000 });
      void queryClient.invalidateQueries({ queryKey: clave });
    },
  });

  const sinEmail = !reserva.email;
  const mensajeVacio = mensaje.trim() === mensajePorDefecto(reserva.nombre).trim() || !mensaje.trim();

  return (
    <section aria-labelledby={`correo-${reserva.id}`} className="mb-4 rounded-md border">
      <button
        type="button"
        id={`correo-${reserva.id}`}
        aria-expanded={abierta}
        onClick={() => setAbierta((a) => !a)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium hover:bg-muted/50"
      >
        <ChevronRight className={`h-4 w-4 transition-transform ${abierta ? "rotate-90" : ""}`} aria-hidden />
        <Mail className="h-4 w-4" aria-hidden />
        Correo al cliente
        {mensajes.length > 0 && <span className="font-normal text-muted-foreground">({mensajes.length})</span>}
        {pendientes.length > 0 && (
          <Badge className="ml-auto bg-primary">
            {pendientes.length === 1 ? "1 respuesta nueva" : `${pendientes.length} respuestas nuevas`}
          </Badge>
        )}
      </button>

      {abierta && (
        <div className="space-y-4 border-t px-3 py-3 text-sm">
          {consulta.isLoading ? (
            <p className="text-muted-foreground">Cargando…</p>
          ) : consulta.data === "no_disponible" ? (
            <p className="text-muted-foreground">No se puede leer la conversación ahora mismo.</p>
          ) : mensajes.length === 0 ? (
            <p className="text-muted-foreground">Aún no se le ha escrito desde aquí.</p>
          ) : (
            <ol className="space-y-3" aria-label="Conversación con el cliente">
              {mensajes.map((m) => (
                <li
                  key={m.id}
                  className={cn(
                    "rounded-md border p-3",
                    m.direccion === "entrante" ? "border-primary/40 bg-primary/5" : "bg-muted/30",
                    m.estado === "fallido" && "border-destructive/50 bg-destructive/5",
                  )}
                >
                  <div className="mb-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">
                      {m.direccion === "entrante" ? `Respuesta de ${m.remitente ?? "el cliente"}` : "Enviado"}
                    </span>
                    {m.direccion === "saliente" && m.enviado_por_email ? <span>por {m.enviado_por_email}</span> : null}
                    <span className="tabular-nums">{fechaCorta(m.creado_at)}</span>
                    {m.estado === "fallido" && <Badge variant="destructive">No salió{m.error ? `: ${m.error}` : ""}</Badge>}
                  </div>
                  <p className="font-medium">{m.asunto || "(sin asunto)"}</p>
                  {m.direccion === "entrante" ? (
                    <Respuesta m={m} />
                  ) : (
                    <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{m.texto}</p>
                  )}
                </li>
              ))}
            </ol>
          )}

          {sinEmail ? (
            <p className="rounded-md border p-3 text-muted-foreground">Esta reserva no tiene email: llama al cliente.</p>
          ) : (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!enviar.isPending) enviar.mutate();
              }}
            >
              <p className="text-xs text-muted-foreground">
                Para <span className="font-medium text-foreground">{reserva.email}</span>. Sale con el formato de los correos de reserva y los datos de la reserva debajo.
              </p>
              <Input
                aria-label="Asunto"
                value={asunto}
                maxLength={LIMITE_ASUNTO}
                onChange={(e) => setAsunto(e.target.value)}
              />
              <Textarea
                aria-label="Mensaje"
                value={mensaje}
                maxLength={LIMITE_MENSAJE}
                rows={6}
                onChange={(e) => setMensaje(e.target.value)}
              />
              <div className="flex justify-end">
                <Button type="submit" disabled={enviar.isPending || mensajeVacio || !asunto.trim()}>
                  {enviar.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
                  Enviar correo
                </Button>
              </div>
            </form>
          )}
        </div>
      )}
    </section>
  );
}
