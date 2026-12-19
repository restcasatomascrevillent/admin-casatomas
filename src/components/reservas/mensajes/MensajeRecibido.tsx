// Un correo del cliente, pintado en un iframe AISLADO (17/12/2026).
//   · sandbox sin allow-scripts: nada del correo se ejecuta. allow-same-origin hace falta para que
//     Chromium pinte un srcdoc (ver VistaPreviaEmail.tsx); sin scripts no se puede aprovechar.
//   · allow-popups(+escape): sus enlaces se abren en otra pestaña (<base target="_blank">), nunca en el panel.
//   · El HTML ya llega saneado del servidor (resend-webhook) y además lleva una CSP sin scripts.
import { useState } from "react";
import { htmlParaIframe, type MensajeReserva } from "@/lib/reservas/mensajesReserva";

export function MensajeRecibido({ mensaje, alto = "h-56" }: { mensaje: Pick<MensajeReserva, "de" | "html_saneado" | "texto" | "texto_citado">; alto?: string }) {
  const [comoTexto, setComoTexto] = useState(false);
  const [verCita, setVerCita] = useState(false);
  const html = comoTexto ? null : mensaje.html_saneado;
  return (
    <div className="space-y-1">
      <iframe
        title={`Mensaje de ${mensaje.de ?? "el cliente"}`}
        srcDoc={htmlParaIframe(html, mensaje.texto || "(sin texto)")}
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        className={`${alto} w-full resize-y rounded border bg-white`}
      />
      <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
        {mensaje.html_saneado && mensaje.texto ? (
          <button type="button" className="underline" onClick={() => setComoTexto((v) => !v)}>
            {comoTexto ? "Ver con formato" : "Ver solo el texto"}
          </button>
        ) : null}
        {mensaje.texto_citado ? (
          <button type="button" className="underline" aria-expanded={verCita} onClick={() => setVerCita((v) => !v)}>
            {verCita ? "Ocultar el correo citado" : "Ver el correo citado"}
          </button>
        ) : null}
      </div>
      {verCita && mensaje.texto_citado ? (
        <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-muted/40 p-2 text-xs text-muted-foreground">{mensaje.texto_citado}</pre>
      ) : null}
    </div>
  );
}
