// ============================================================================
//  «Mensajes» — sección de la ficha de la reserva (17/12/2026)
// ----------------------------------------------------------------------------
//  Pedido del dueño: los clientes responden a los correos de reserva, la respuesta
//  llega aquí y el personal la lee y contesta sin salir del panel.
//
//  · Conversación por orden: correos automáticos enviados (envios_email_reserva),
//    respuestas del cliente (en un iframe aislado, ver MensajeRecibido) y
//    nuestras contestaciones. La lista hace scroll por dentro (alto acotado): la
//    ficha no crece sin fin.
//  · Caja para escribir + «Enviar»: si el cliente ha escrito, se le contesta a su
//    último mensaje (mismo hilo en su correo); si no, sale un correo nuevo con asunto.
//  · Con respuestas sin leer, la sección se abre sola y al abrirla se marcan leídas.
// ============================================================================
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Loader2, Mail, Send } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useConversacionReserva, useEnviarMensaje, useMarcarLeidos } from "@/hooks/useMensajesReserva";
import {
  LIMITE_ASUNTO,
  LIMITE_TEXTO,
  asuntoNuevo,
  asuntoRespuesta,
  fechaCorta,
  nombreTipoEmail,
  saludo,
  sinLeer,
  ultimoEntrante,
  unirConversacion,
} from "@/lib/reservas/mensajesReserva";
import { MensajeRecibido } from "./MensajeRecibido";

export interface ReservaParaMensajes {
  id: string;
  nombre?: string | null;
  email?: string | null;
  fecha?: string | null;
}

const ESTADO_ENVIO: Record<string, string> = {
  enviado: "enviado",
  fallido: "no salió",
  pendiente: "pendiente",
  fallido_definitivo: "no salió",
};

export function ConversacionReserva({ reserva }: { reserva: ReservaParaMensajes }) {
  const consulta = useConversacionReserva(reserva.id);
  const marcar = useMarcarLeidos();
  const enviar = useEnviarMensaje();
  const [abierta, setAbierta] = useState(false);
  const [texto, setTexto] = useState(() => saludo(reserva.nombre));
  const [asunto, setAsunto] = useState(() => asuntoNuevo(reserva.fecha));
  const finRef = useRef<HTMLLIElement | null>(null);

  const mensajes = useMemo(() => consulta.data?.mensajes ?? [], [consulta.data]);
  const elementos = useMemo(() => unirConversacion(consulta.data?.envios ?? [], mensajes), [consulta.data, mensajes]);
  const pendientes = sinLeer(mensajes);
  const ultimo = ultimoEntrante(mensajes);
  const idsPendientes = pendientes.map((m) => m.id).join(",");

  useEffect(() => {
    if (pendientes.length > 0) setAbierta(true);
  }, [pendientes.length]);

  useEffect(() => {
    if (!abierta || !idsPendientes) return;
    marcar.mutate(idsPendientes.split(","));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta, idsPendientes]);

  useEffect(() => {
    if (abierta) finRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [abierta, elementos.length]);

  const soloSaludo = texto.trim() === saludo(reserva.nombre).trim() || !texto.trim();
  const sinEmail = !reserva.email && !ultimo?.de;

  const mandar = () => {
    if (enviar.isPending || soloSaludo) return;
    enviar.mutate(
      { reservaId: reserva.id, texto, responderA: ultimo?.id ?? null, asunto },
      {
        onSuccess: () => {
          toast.success(`Enviado a ${ultimo?.de ?? reserva.email}.`);
          setTexto(saludo(reserva.nombre));
        },
        onError: (e) => toast.error(e instanceof Error ? e.message : "No se ha podido enviar.", { duration: 10_000 }),
      },
    );
  };

  return (
    <section aria-labelledby={`mensajes-${reserva.id}`} className="mb-4 rounded-md border">
      <button
        type="button"
        id={`mensajes-${reserva.id}`}
        aria-expanded={abierta}
        onClick={() => setAbierta((a) => !a)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium hover:bg-muted/50"
      >
        <ChevronRight className={`h-4 w-4 transition-transform ${abierta ? "rotate-90" : ""}`} aria-hidden />
        <Mail className="h-4 w-4" aria-hidden />
        Mensajes
        {mensajes.length > 0 && <span className="font-normal text-muted-foreground">({mensajes.length})</span>}
        {pendientes.length > 0 && (
          <Badge className="ml-auto">{pendientes.length === 1 ? "1 sin leer" : `${pendientes.length} sin leer`}</Badge>
        )}
      </button>

      {abierta && (
        <div className="space-y-3 border-t px-3 py-3 text-sm">
          {consulta.isLoading ? (
            <p className="text-muted-foreground">Cargando…</p>
          ) : consulta.isError ? (
            <p className="text-muted-foreground">No se pueden leer los mensajes ahora mismo.</p>
          ) : elementos.length === 0 ? (
            <p className="text-muted-foreground">Aún no hay correos con este cliente.</p>
          ) : (
            <ol className="max-h-[45vh] space-y-2 overflow-y-auto overscroll-contain pr-1" aria-label="Conversación con el cliente">
              {elementos.map((el) =>
                el.tipo === "automatico" ? (
                  <li key={el.id} className="flex flex-wrap items-center gap-x-2 rounded border border-dashed px-2 py-1 text-xs text-muted-foreground">
                    <span className="font-medium">Correo automático:</span>
                    <span>{nombreTipoEmail(el.envio.tipo_email)}</span>
                    <span className="tabular-nums">{fechaCorta(el.fecha)}</span>
                    {el.envio.resultado && el.envio.resultado !== "enviado" ? <span>· {ESTADO_ENVIO[el.envio.resultado] ?? el.envio.resultado}</span> : null}
                    {el.envio.estado_entrega ? <span>· {el.envio.estado_entrega}</span> : null}
                  </li>
                ) : (
                  <li
                    key={el.id}
                    className={cn(
                      "rounded-md border p-2",
                      el.mensaje.direccion === "entrante" ? "mr-6 border-primary/40 bg-primary/5" : "ml-6 bg-muted/30",
                      el.mensaje.estado === "fallido" && "border-destructive/50 bg-destructive/5",
                    )}
                  >
                    <div className="mb-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">
                        {el.mensaje.direccion === "entrante" ? el.mensaje.de ?? "Cliente" : `Nosotros${el.mensaje.enviado_por_email ? ` (${el.mensaje.enviado_por_email})` : ""}`}
                      </span>
                      <span className="tabular-nums">{fechaCorta(el.fecha)}</span>
                      {el.mensaje.estado === "fallido" && <Badge variant="destructive">No salió</Badge>}
                    </div>
                    <p className="mb-1 font-medium">{el.mensaje.asunto || "(sin asunto)"}</p>
                    {el.mensaje.direccion === "entrante" ? (
                      <MensajeRecibido mensaje={el.mensaje} />
                    ) : (
                      <p className="whitespace-pre-wrap text-muted-foreground">{el.mensaje.texto}</p>
                    )}
                  </li>
                ),
              )}
              <li ref={finRef} aria-hidden className="h-0" />
            </ol>
          )}

          {sinEmail ? (
            <p className="rounded-md border p-3 text-muted-foreground">Esta reserva no tiene email: llama al cliente.</p>
          ) : (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                mandar();
              }}
            >
              <p className="text-xs text-muted-foreground">
                {ultimo ? (
                  <>
                    Contestas a <span className="font-medium text-foreground">{ultimo.de}</span> · «{asuntoRespuesta(ultimo.asunto)}» (en el mismo hilo de su correo)
                  </>
                ) : (
                  <>
                    Correo nuevo a <span className="font-medium text-foreground">{reserva.email}</span>. Si contesta, lo verás aquí.
                  </>
                )}
              </p>
              {!ultimo && (
                <Input aria-label="Asunto" value={asunto} maxLength={LIMITE_ASUNTO} onChange={(e) => setAsunto(e.target.value)} />
              )}
              <Textarea
                aria-label="Mensaje"
                value={texto}
                maxLength={LIMITE_TEXTO}
                rows={4}
                onChange={(e) => setTexto(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    mandar();
                  }
                }}
              />
              <div className="flex justify-end">
                <Button type="submit" disabled={enviar.isPending || soloSaludo || (!ultimo && !asunto.trim())}>
                  {enviar.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
                  Enviar
                </Button>
              </div>
            </form>
          )}
        </div>
      )}
    </section>
  );
}
