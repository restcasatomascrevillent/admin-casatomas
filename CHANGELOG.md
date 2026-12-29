# Changelog

Publicaciones en producción de admin-casatomas. Cada entrada la escribe `scripts/release.mjs` al preparar la release y recoge solo los cambios incluidos en ella. La numeración 1.x empieza en 1.0.0; las versiones 0.N anteriores están en las Releases de GitHub.

## [1.71.0] - 2026-12-29

Objetivo: Revisión de avisos de facturas cada madrugada

### Añadido
- Facturas: revisión de avisos cada madrugada con Claude ([f15e25f](https://github.com/restcasatomascrevillent/admin-casatomas/commit/f15e25f0e5d509f73c2d8d22834d97e2100953f4))

## [1.70.1] - 2026-12-29

Objetivo: Lectura de facturas de madrugada, avisos de facturas más exactos y cuentas de cheques con la comisión real

### Añadido
- Facturas: lectura de facturas de madrugada (03:00), con reintentos y revisión de Claude ([078c12d](https://github.com/restcasatomascrevillent/admin-casatomas/commit/078c12d37abbd64a475c51a20adf16a39bba203e))
- Facturas: sin avisos de albaranes sin factura ([3167c12](https://github.com/restcasatomascrevillent/admin-casatomas/commit/3167c12d0821c9dae17dc25508f96fe660a277ef))

### Cambiado
- Auditoria: en Control solo salen las tareas programadas de Tickets ([#439](https://github.com/restcasatomascrevillent/admin-casatomas/pull/439))
- Avisos: subidas de precio exactas y siempre visibles en el panel ([bea6fdb](https://github.com/restcasatomascrevillent/admin-casatomas/commit/bea6fdbf6c5f56ce75299dc68bdffb756a0bdffb))
- Facturas: «documentos con avisos sin revisar» solo cuenta lo que pide revisión ([cb3dd50](https://github.com/restcasatomascrevillent/admin-casatomas/commit/cb3dd506b47824860f315d566f267492190a99c0))
- Facturas: el aviso de documentos por revisar tampoco cuenta suministros ni albaranes sin total ([20e0725](https://github.com/restcasatomascrevillent/admin-casatomas/commit/20e072567b0746b6a77e9cc22a37a76aeea46120))
- Cheques: recuperar de Stripe las comisiones reales que quedaron sin guardar ([b4ea7ac](https://github.com/restcasatomascrevillent/admin-casatomas/commit/b4ea7acb44baaac5338963f9503ca99faa97c863))

### Otros
- Reservas: la prueba del arrastre espera a que dnd-kit retire su bloqueo de clics ([e7d1c17](https://github.com/restcasatomascrevillent/admin-casatomas/commit/e7d1c17f9174060443cc5668507bde65eb898c6c))

## [1.68.0] - 2026-12-21

Objetivo: Tareas programadas en el Control de Auditoría

### Añadido
- Auditoria: tareas programadas en Control e identificador lectura-subida de vinos ([#437](https://github.com/restcasatomascrevillent/admin-casatomas/pull/437))

## [1.67.0] - 2026-12-21

Objetivo: Arreglos del móvil y de los logs en Drive, mensajes de reserva en vivo, Control con historial y nueva pantalla de Logs en Drive

### Añadido
- Reservas: los mensajes de clientes llegan en vivo y con aviso grande ([8f5f1aa](https://github.com/restcasatomascrevillent/admin-casatomas/commit/8f5f1aa3f9119741dbd81f8e7ce82ff9c6ba3880))
- Auditoria: Logs en Drive explica qué se ha guardado y deja leer la auditoría por días [deploy] ([c749d0f](https://github.com/restcasatomascrevillent/admin-casatomas/commit/c749d0f2c47861ac6da56d2a3bc3e17576c57b9e))

### Cambiado
- Auditoria: el cron de los logs en Drive ya no se queda en 401 ([743d6b9](https://github.com/restcasatomascrevillent/admin-casatomas/commit/743d6b96deb9714256e015702337a7cbeb2483c5))
- Movil: la página no se queda subida en iPhone y los vinos se pintan por tramos ([798e816](https://github.com/restcasatomascrevillent/admin-casatomas/commit/798e8168fff8835b403bf102146e5702c30111df))
- Auditoria: Control enseña las fotos de platos y las lecturas de vinos del historial ([a991ceb](https://github.com/restcasatomascrevillent/admin-casatomas/commit/a991ceb2d7a68cafc2aee88b910e442db7873a6e))
- Auditoria: Logs en Drive cabe en el móvil sin scroll largo ([74b5dec](https://github.com/restcasatomascrevillent/admin-casatomas/commit/74b5dec50dd393e0e3db115e11b1a3fe543e17af))

## [1.66.0] - 2026-12-19

Objetivo: Publicar las 9 tareas probadas en la demo (Atrás de Android, buscador de carta, Control de auditoría, conocimiento de tarifas, márgenes con la carta, lupa de reservas, revisión del chat IA, carta de vinos, correos al cliente), el filtro de correos de la demo y Tareas programadas en Tickets

### Añadido
- Carta: buscador arriba que busca en toda la carta ([#420](https://github.com/restcasatomascrevillent/admin-casatomas/pull/420))
- Auditoria: pestaña «Control» con calendario mensual ([#419](https://github.com/restcasatomascrevillent/admin-casatomas/pull/419))
- Facturas: base de conocimiento de tarifas ([#422](https://github.com/restcasatomascrevillent/admin-casatomas/pull/422))
- Reservas: la lupa de Hoy salta al día de la reserva buscada ([#423](https://github.com/restcasatomascrevillent/admin-casatomas/pull/423))
- Tickets: subpestaña Tareas programadas [deploy] ([#429](https://github.com/restcasatomascrevillent/admin-casatomas/pull/429))

### Cambiado
- Movil: «Atrás» de Android vuelve a la pantalla anterior ([#421](https://github.com/restcasatomascrevillent/admin-casatomas/pull/421))
- Margenes: comparar con la carta, sin la tienda ([#424](https://github.com/restcasatomascrevillent/admin-casatomas/pull/424))
- Correos: en la demo solo salen correos a las direcciones de prueba ([#428](https://github.com/restcasatomascrevillent/admin-casatomas/pull/428))

### Otros
- Staging: integrar revisión chat IA, carta de vinos y correos al cliente ([#426](https://github.com/restcasatomascrevillent/admin-casatomas/pull/426))

## [1.65.0] - 2026-12-18

Objetivo: La IA del panel pasa de OpenAI a Claude: OCR, chats, vinos, Instagram y textos

### Añadido
- Ia: fase 2, 16 funciones de OpenAI a Claude ([#415](https://github.com/restcasatomascrevillent/admin-casatomas/pull/415))

## [1.64.0] - 2026-12-16

Objetivo: Release conjunta: logs en Drive, módulos por rol, vinos en crema, platos sin cortes y Tráfico web sin scroll

### Añadido
- Carta: fondo Blanco por defecto en fotos de platos, Azul como opción ([#402](https://github.com/restcasatomascrevillent/admin-casatomas/pull/402))
- Auditoria: logs semanales en Google Drive desde Auditoría ([#411](https://github.com/restcasatomascrevillent/admin-casatomas/pull/411))
- Control-panel: elegir qué módulos ve el equipo y cuáles ves tú en cada menú ([#412](https://github.com/restcasatomascrevillent/admin-casatomas/pull/412))
- Carta: fondo «Crema» por defecto en las fotos de vinos y bebidas ([#413](https://github.com/restcasatomascrevillent/admin-casatomas/pull/413))

### Cambiado
- Trafico-web: sin scroll vertical ni lateral (pestañas y tablas paginadas) ([#383](https://github.com/restcasatomascrevillent/admin-casatomas/pull/383))

## [1.63.1] - 2026-12-16

Objetivo: Arreglar el flujo «Desplegar Edge Functions» (--yes, versión fija de la CLI, token limpio) para subir a producción las funciones de la 1.63.0

### Cambiado
- Ci: desplegar-funciones confirma con --yes ([#409](https://github.com/restcasatomascrevillent/admin-casatomas/pull/409))

## [1.63.0] - 2026-12-14

Objetivo: Claude en 5 funciones de IA (con vuelta a OpenAI), avisos de facturas solo reales y flujo para desplegar Edge Functions desde GitHub; incluye la 1.62.0 de Pablo (rappels)

### Añadido
- Ia: Claude (Haiku 5.5) en 5 funciones ligeras, con interruptor y vuelta a OpenAI ([#406](https://github.com/restcasatomascrevillent/admin-casatomas/pull/406))

### Cambiado
- Avisos-facturas: solo saltan los avisos reales ([#385](https://github.com/restcasatomascrevillent/admin-casatomas/pull/385))

## [1.62.0] - 2026-12-12

Objetivo: Rappels por proveedor y precio con rappel en el chat de Facturas; cuatro arreglos del chat

### Añadido
- Facturas: rappels por proveedor y precio con rappel en el chat [deploy] ([#404](https://github.com/restcasatomascrevillent/admin-casatomas/pull/404))

## [1.61.0] - 2026-12-12

Objetivo: Interruptor «Foto en la web» en cada plato y vino

### Añadido
- Carta: interruptor «Foto en la web» en cada plato y vino ([#396](https://github.com/restcasatomascrevillent/admin-casatomas/pull/396))

## [1.60.0] - 2026-12-11

Objetivo: Botón «Ver cartel» con foto en las novedades

### Añadido
- Gestor-web: botón «Ver cartel» con foto propia en las novedades ([#394](https://github.com/restcasatomascrevillent/admin-casatomas/pull/394))

## [1.59.0] - 2026-12-11

Objetivo: Etiqueta «Activa en web» sobre la foto de platos y vinos

### Añadido
- Carta: etiqueta «Activa en web» sobre la foto de platos y vinos ([#392](https://github.com/restcasatomascrevillent/admin-casatomas/pull/392))

## [1.58.0] - 2026-12-11

Objetivo: Interruptor de fotos de platos visible en Gestor web › Carta › Platos

### Añadido
- Carta: interruptor «Fotos de platos» en Gestor web › Carta › Platos ([#390](https://github.com/restcasatomascrevillent/admin-casatomas/pull/390))

## [1.57.0] - 2026-12-11

Objetivo: Reservas: los botones Cerrar comida/cena reflejan los cierres del Calendario y se ve si el cliente eligió menú del día o carta

### Añadido
- Reservas: mostrar si eligió menú del día o carta ([#387](https://github.com/restcasatomascrevillent/admin-casatomas/pull/387))

### Cambiado
- Reservas: «Cerrar comida/cena» refleja los cierres del Calendario ([#386](https://github.com/restcasatomascrevillent/admin-casatomas/pull/386))

## [1.56.0] - 2026-12-10

Objetivo: Gestor Gasto: subconceptos en los recibos y desglose de la IA en el pago mensual

### Añadido
- Gestor-gasto: el recibo mensual desglosa la IA por lo que se ha hecho en el panel ([#368](https://github.com/restcasatomascrevillent/admin-casatomas/pull/368))
- Gestor-gasto: subconceptos en cada concepto del recibo ([#381](https://github.com/restcasatomascrevillent/admin-casatomas/pull/381))

### Cambiado
- Gestor-gasto: el recibo mensual ya no cobra Stripe ([#363](https://github.com/restcasatomascrevillent/admin-casatomas/pull/363))
- Gestor-gasto: «Probar modelos de IA» no se cobra en el recibo mensual ([#371](https://github.com/restcasatomascrevillent/admin-casatomas/pull/371))

## [1.55.0] - 2026-11-29

Objetivo: Precio de compra con IVA en vinos, ficha de informes-mensuales en logs, gráfica de precios y aviso de Telegram sin carga histórica

### Añadido
- Carta: precio de compra con IVA en las tarjetas de vino ([#367](https://github.com/restcasatomascrevillent/admin-casatomas/pull/367))

### Cambiado
- Facturas: gráfica de precio con el último precio y aviso de documentos sin la carga histórica ([#361](https://github.com/restcasatomascrevillent/admin-casatomas/pull/361))
- Logs-web: ficha de informes-mensuales en el catálogo de funciones ([#369](https://github.com/restcasatomascrevillent/admin-casatomas/pull/369))

## [1.54.0] - 2026-11-29

Objetivo: Informes del último jueves, Telegram por factura y cierre del día, «Persona» y «Ración» en el desplegable, aviso de reserva menú/carta

### Añadido
- Carta: opción «Ración» en la unidad del precio de los platos ([#362](https://github.com/restcasatomascrevillent/admin-casatomas/pull/362))
- Informes: tarea programada del último jueves con los informes en PDF y el recibo mensual ([#364](https://github.com/restcasatomascrevillent/admin-casatomas/pull/364))
- Telegram: un mensaje por factura con Drive, precio con el mismo margen y cierre del día ([#366](https://github.com/restcasatomascrevillent/admin-casatomas/pull/366))
- Carta: unidad «Persona» siempre en el desplegable de los platos ([#370](https://github.com/restcasatomascrevillent/admin-casatomas/pull/370))
- Avisos: la reserva nueva dice si es de menú o de carta ([#375](https://github.com/restcasatomascrevillent/admin-casatomas/pull/375))

## [1.53.6] - 2026-11-24

Objetivo: Revisión diaria de Linear 24/11: CAS-33 y CAS-34

### Cambiado
- Logs: un script que el navegador mete en la página ya no abre ticket aunque no esté en la línea 1 (CAS-33, CAS-34) ([#358](https://github.com/restcasatomascrevillent/admin-casatomas/pull/358))

## [1.53.5] - 2026-11-24

Objetivo: Fallos de la web y del admin a Linear a las 7:00 desde la tanda anterior (sin Facturas ni externos) y tickets a Done al publicarse el arreglo

### Otros
- Todo lo de Incidencias a Linear a las 7:00 y tickets a Done al publicarse el arreglo ([#354](https://github.com/restcasatomascrevillent/admin-casatomas/pull/354))
- Los fallos de servicios externos no pasan solos a Linear ([#356](https://github.com/restcasatomascrevillent/admin-casatomas/pull/356))

## [1.53.3] - 2026-11-24

Objetivo: Ver una reserva nueva desde Avisos o la campana ya no quita su aviso mientras siga pendiente

### Cambiado
- Avisos: ver una «Reserva nueva» ya no la da por revisada ([#352](https://github.com/restcasatomascrevillent/admin-casatomas/pull/352))

## [1.53.2] - 2026-11-23

Objetivo: CI en verde: la migración de la búsqueda del copiloto deja de repetir versión (sin cambios de comportamiento)

### Cambiado
- Migraciones: la migración de la búsqueda del copiloto deja de repetir versión ([#349](https://github.com/restcasatomascrevillent/admin-casatomas/pull/349))

## [1.53.1] - 2026-11-23

Objetivo: El copiloto de Facturas encuentra los productos y proveedores que sí están (búsqueda por partes) y responde más rápido

### Cambiado
- Chat-facturas: la búsqueda de productos y proveedores encuentra lo que sí está ([#347](https://github.com/restcasatomascrevillent/admin-casatomas/pull/347))

## [1.53.0] - 2026-11-23

Objetivo: Fallos a Linear en una tanda diaria a las 7:00 (sin los de Facturas) y avisos de reserva por WhatsApp, apagados en producción

### Añadido
- feature/whatsapp-reservas ([#335](https://github.com/restcasatomascrevillent/admin-casatomas/pull/335))
- Whatsapp-reservas: mandar el aviso sin plantilla si Meta no deja usarla ([#336](https://github.com/restcasatomascrevillent/admin-casatomas/pull/336))

### Cambiado
- Reservas: el aviso del panel dice WhatsApp si el cliente lo eligió ([#337](https://github.com/restcasatomascrevillent/admin-casatomas/pull/337))
- Reservas-web: pedir el aviso de reserva recibida a quien eligió WhatsApp ([#339](https://github.com/restcasatomascrevillent/admin-casatomas/pull/339))

### Otros
- Chat-facturas: referencia del caso r050 (queso trufado) ([#334](https://github.com/restcasatomascrevillent/admin-casatomas/pull/334))
- Los fallos pasan a Linear en una tanda diaria a las 7:00, sin los de Facturas ([#345](https://github.com/restcasatomascrevillent/admin-casatomas/pull/345))

## [1.52.1] - 2026-11-23

Objetivo: Telegram: reservas con su estado y resúmenes claros; Dashboard sin avisos revisados; Logs sin scroll lateral

### Cambiado
- Dashboard: en Avisos no salen los ya revisados ([#341](https://github.com/restcasatomascrevillent/admin-casatomas/pull/341))
- Telegram: reservas con su estado y resúmenes más claros ([#342](https://github.com/restcasatomascrevillent/admin-casatomas/pull/342))
- Logs: las tablas de Logs caben en la pantalla, sin scroll lateral ([#343](https://github.com/restcasatomascrevillent/admin-casatomas/pull/343))

## [1.52.0] - 2026-11-23

Objetivo: Telegram en cuatro chats (uno por canal) y avisos de una línea

### Añadido
- Telegram: un chat por canal y avisos de una línea ([#338](https://github.com/restcasatomascrevillent/admin-casatomas/pull/338))

## [1.51.0] - 2026-11-21

Objetivo: Las comidas de los jueves se pueden reservar por la web (las cenas, igual)

### Añadido
- Reservas: las comidas de los jueves se pueden reservar por la web (las cenas, igual) ([#332](https://github.com/restcasatomascrevillent/admin-casatomas/pull/332))

## [1.50.1] - 2026-11-21

Objetivo: Menos falsos errores en Logs (traductor, conexión del visitante, scripts del navegador) sin reabrir tickets arreglados, y avisos de Reservas solo de lo que hay que mirar

### Cambiado
- Reservas: en los avisos de Reservas ya no llegan las confirmadas por el cliente, solo las de verificar y las canceladas (CAS-24) ([#330](https://github.com/restcasatomascrevillent/admin-casatomas/pull/330))
- Logs: la página traducida, la conexión del visitante y los scripts del navegador ya no cuentan como fallo de la web ni reabren tickets arreglados (CAS-17..23, CAS-26..29) ([#329](https://github.com/restcasatomascrevillent/admin-casatomas/pull/329))

### Otros
- Logs: `sin_version_nueva` llega solo si la página falla también tras el reintento de la web ([#234](https://github.com/restcasatomascrevillent/admin-casatomas/pull/234))

## [1.50.0] - 2026-11-20

Objetivo: Facturas: el mismo coste real (neto de descuentos) en Productos, Análisis y el chat, y subidas sin cortes por tiempo (el guardado reintenta y se reanuda solo, recálculo de alertas acotado y tareas escalonadas)

### Cambiado
- Chat-facturas: batería, formato de la pregunta, presupuesto con medida y banco en vivo ([#295](https://github.com/restcasatomascrevillent/admin-casatomas/pull/295))
- Tipos: typecheck del panel a 0 errores y CI que lo exige ([#318](https://github.com/restcasatomascrevillent/admin-casatomas/pull/318))
- Facturas: precios en neto en todo el panel y desglose impreso / descuento / neto ([#300](https://github.com/restcasatomascrevillent/admin-casatomas/pull/300))
- Facturas: reservas de la revisión del #300 (precio impreso en el chat, media sin regalos, descuentos fuera de Productos, desglose móvil) ([#322](https://github.com/restcasatomascrevillent/admin-casatomas/pull/322))
- Facturas: revisión del PR #322 — descuento solo si descuenta, unidades sin cargo aparte, prompt ([#324](https://github.com/restcasatomascrevillent/admin-casatomas/pull/324))
- Facturas: el guardado reintenta los cortes por tiempo y los trabajos fallidos por tiempo se reanudan solos ([#326](https://github.com/restcasatomascrevillent/admin-casatomas/pull/326))
- Facturas: acotar el recálculo de alertas del minuto ([#327](https://github.com/restcasatomascrevillent/admin-casatomas/pull/327))

### Otros
- Chat-facturas: referencias de la bateria que caducaban (r015, r022, r026, r112) ([#323](https://github.com/restcasatomascrevillent/admin-casatomas/pull/323))

## [1.49.0] - 2026-11-19

Objetivo: IA de Facturas: dictado por voz, espera más clara y tarifas de proveedor que contestan lo que se pregunta (precio por botella con y sin IVA)

### Añadido
- Facturas: dictado por voz en el chat de Facturas ([#265](https://github.com/restcasatomascrevillent/admin-casatomas/pull/265))
- Facturas: calidad percibida del chat (espera, errores, pistas, copiar) ([#296](https://github.com/restcasatomascrevillent/admin-casatomas/pull/296))
- Chat-facturas: investigación de adjuntos — los seguimientos de una tarifa contestan lo que se pregunta y «Parar» en el botón de enviar ([#317](https://github.com/restcasatomascrevillent/admin-casatomas/pull/317))

### Cambiado
- Presupuestos: revisión en producción (envases, precio de referencia, IA, velocidad, tabla corta) ([#297](https://github.com/restcasatomascrevillent/admin-casatomas/pull/297))
- Chat-facturas: decisiones del dueño (r109, r114, n25, n55) y tickets automáticos de documentos ([#298](https://github.com/restcasatomascrevillent/admin-casatomas/pull/298))
- Chat-facturas: hallazgos F1-F7 de la revisión independiente + trampa de --simular ([#299](https://github.com/restcasatomascrevillent/admin-casatomas/pull/299))
- Chat-facturas: las preguntas sobre una tarifa reutilizan la comparación ya hecha ([#319](https://github.com/restcasatomascrevillent/admin-casatomas/pull/319))

## [1.48.0] - 2026-11-19

Objetivo: Reservas web sin duplicados por reintento (CAS-13) y cancelar sin enviar correo al cliente

### Añadido
- Reservas: cancelar una reserva sin enviar el correo al cliente ([#315](https://github.com/restcasatomascrevillent/admin-casatomas/pull/315))

### Cambiado
- Reservas: una solicitud web repetida devuelve la reserva que ya existe (CAS-13) ([#314](https://github.com/restcasatomascrevillent/admin-casatomas/pull/314))

## [1.47.0] - 2026-11-18

Objetivo: Informes con mes único y auditoría persona a persona, Auditoría más clara y rápida, descuentos y regalos en Facturas, cada aviso solo para quien ve su sección, guardado de facturas sin cortes por tiempo y monitor de fallos de web y admin

### Añadido
- Facturas: cada descuento se asocia al producto que descuenta ([#288](https://github.com/restcasatomascrevillent/admin-casatomas/pull/288))
- Facturas: precios, costes y márgenes con los descuentos asociados ([#289](https://github.com/restcasatomascrevillent/admin-casatomas/pull/289))
- Auditoria: pantalla más clara e intuitiva, también en móvil y tablet ([#291](https://github.com/restcasatomascrevillent/admin-casatomas/pull/291))
- Facturas: los regalos quedan marcados y los descuentos en positivo se asocian ([#292](https://github.com/restcasatomascrevillent/admin-casatomas/pull/292))
- Informes: mes único para todos los informes y auditoría persona a persona ([#303](https://github.com/restcasatomascrevillent/admin-casatomas/pull/303))
- Logs-web: «Fallo de la web» y «Fallo del admin», y cada incidencia explicada en llano ([#304](https://github.com/restcasatomascrevillent/admin-casatomas/pull/304))
- Facturas: la cola de subida guarda de 2 en 2 y lee 6 piezas a la vez ([#302](https://github.com/restcasatomascrevillent/admin-casatomas/pull/302))
- Reservas: avisos por verificar (azul), confirmadas por el cliente (verde) y canceladas (rojo) ([#306](https://github.com/restcasatomascrevillent/admin-casatomas/pull/306))

### Cambiado
- Facturas: la IA de clasificación ya no mete líneas ajenas en el producto 11 ([#287](https://github.com/restcasatomascrevillent/admin-casatomas/pull/287))
- Avisos: cada aviso solo para quien ve su sección ([#293](https://github.com/restcasatomascrevillent/admin-casatomas/pull/293))
- Facturas: clasificar-productos y embeddings-nombres ya no van justas de tiempo (CAS-7) ([#301](https://github.com/restcasatomascrevillent/admin-casatomas/pull/301))
- Auditoria: la lista y el buscador ya no dan «statement timeout» ([#305](https://github.com/restcasatomascrevillent/admin-casatomas/pull/305))
- Facturas: el guardado ya no calcula los vectores de los nombres ([#307](https://github.com/restcasatomascrevillent/admin-casatomas/pull/307))
- Facturas: el guardado escribe alertas, original y coste en un solo UPDATE ([#308](https://github.com/restcasatomascrevillent/admin-casatomas/pull/308))
- Facturas: guardar una factura ya no espera a Google Drive ([#310](https://github.com/restcasatomascrevillent/admin-casatomas/pull/310))

### Otros
- Facturas: informe de la revisión de descuentos, promociones y regalos ([#290](https://github.com/restcasatomascrevillent/admin-casatomas/pull/290))

## [1.44.2] - 2026-11-18

Objetivo: Chat de facturas más preciso: vinos con botellas sin cargo, sin variaciones absurdas, búsqueda exacta y erratas, y batería de 212 preguntas

### Cambiado
- Chat-facturas: arregla fallos de la batería (94 % de aciertos) ([#277](https://github.com/restcasatomascrevillent/admin-casatomas/pull/277))
- Chat-facturas: reservas de la revisión del #277 ([#278](https://github.com/restcasatomascrevillent/admin-casatomas/pull/278))

### Otros
- Chat-facturas: batería de 212 casos con valores verificados, histórico y workflow manual ([#269](https://github.com/restcasatomascrevillent/admin-casatomas/pull/269))

## [1.44.1] - 2026-11-17

Objetivo: Informe de vinos: sin compras de otro formato (magnum), cajas por botella y sin textos cortados

### Cambiado
- Informes: «Vinos: facturas y carta» sin compras de otro formato, cajas por botella y sin textos cortados ([#282](https://github.com/restcasatomascrevillent/admin-casatomas/pull/282))

## [1.44.0] - 2026-11-17

Objetivo: Avisos de reservas: Verificar y Revisado en un solo botón, filas por tipo y sin «Pendientes» (CAS-9)

### Añadido
- Reservas: avisos con Verificar y Revisado en un solo botón, sin «Pendientes» (CAS-9) ([#283](https://github.com/restcasatomascrevillent/admin-casatomas/pull/283))

## [1.43.2] - 2026-11-17

Objetivo: Estado de Servicios cabe en una pantalla sin scroll y abrir un servicio ya no descoloca la página

### Cambiado
- Servicios: Estado cabe en una pantalla sin scroll y abrir un servicio ya no descoloca la página ([#280](https://github.com/restcasatomascrevillent/admin-casatomas/pull/280))

## [1.43.0] - 2026-11-17

Objetivo: Informe de subidas y proveedor más barato, diccionario de abreviaturas por proveedor y avisos de Telegram útiles

### Añadido
- Facturas: informe fijo «Subidas y proveedor» en Análisis ([#244](https://github.com/restcasatomascrevillent/admin-casatomas/pull/244))
- Facturas: abreviaturas por proveedor que se aprenden solas y marca completa en el nombre ([#260](https://github.com/restcasatomascrevillent/admin-casatomas/pull/260))

### Cambiado
- Facturas: informe «Subidas y proveedor»: alto útil, errores y cálculos de envases y tallas ([#257](https://github.com/restcasatomascrevillent/admin-casatomas/pull/257))
- Avisos: Telegram útil y sin ruido (resumen, reservas sin nombres, fallos graves, semanal, topes) ([#262](https://github.com/restcasatomascrevillent/admin-casatomas/pull/262))
- Abreviaturas (B1-B3) y informe Subidas (A1-A2) ([#263](https://github.com/restcasatomascrevillent/admin-casatomas/pull/263))
- Telegram: reservas de la revisión del #262 ([#267](https://github.com/restcasatomascrevillent/admin-casatomas/pull/267))

## [1.42.0] - 2026-11-17

Objetivo: Gestor Gasto: descuentos en los gastos de Servicios y vista previa del PDF

### Añadido
- Gestor-gasto: gastos de Servicios editables con descuentos y vista previa del PDF ([#273](https://github.com/restcasatomascrevillent/admin-casatomas/pull/273))

## [1.41.3] - 2026-11-17

Objetivo: Estado de Servicios sin avisos falsos ni repetidos y con las fichas llenando cada fila

### Cambiado
- Servicios: Estado sin avisos repetidos ni falsos y fichas que llenan cada fila ([#272](https://github.com/restcasatomascrevillent/admin-casatomas/pull/272))

## [1.41.2] - 2026-11-17

Objetivo: Test de Instagram (SelectorPlatos) estable: deja de tumbar a ratos el check de las releases

### Otros
- Instagram: SelectorPlatos espera lo suficiente al error del árbol de platos ([#270](https://github.com/restcasatomascrevillent/admin-casatomas/pull/270))

## [1.41.1] - 2026-11-17

Objetivo: El uso de Vercel coincide con su factura, Tráfico web sin el cupo de Hobby y menos compilaciones de la demo

### Cambiado
- Servicios: el uso de Vercel cuenta el día en curso, tráfico web sin el cupo de Hobby y menos compilaciones de la demo ([#264](https://github.com/restcasatomascrevillent/admin-casatomas/pull/264))

## [1.41.0] - 2026-11-17

Objetivo: Gestor Gasto con recibos sin datos fiscales, pago mensual con gastos de Servicios y Control Excel

### Añadido
- Gestor-gasto: recibos sin datos fiscales, pago mensual con gastos de Servicios y Control Excel ([#261](https://github.com/restcasatomascrevillent/admin-casatomas/pull/261))

## [1.40.1] - 2026-11-17

Objetivo: Chat de facturas fiable: búsqueda con abreviaturas sin mezclar productos, proveedor parecido preguntando, totales completos, vinos por botella y fallos registrados

### Cambiado
- Chat-facturas: fallos de la evaluación de 123 preguntas reales ([#255](https://github.com/restcasatomascrevillent/admin-casatomas/pull/255))
- Chat-facturas: abreviaturas aparte, proveedor solo por errata real y chat_error agrupado ([#258](https://github.com/restcasatomascrevillent/admin-casatomas/pull/258))

## [1.40.0] - 2026-11-17

Objetivo: Márgenes: coste efectivo de los vinos (vista nueva y pestaña Vinos), control de ingredientes de escandallo y lectura de packs y cajas en las líneas de factura

### Añadido
- Facturas: coste de la carta de vinos con botellas sin cargo ([#245](https://github.com/restcasatomascrevillent/admin-casatomas/pull/245))

### Cambiado
- Escandallos: control del enlace ingrediente-producto ([#243](https://github.com/restcasatomascrevillent/admin-casatomas/pull/243))
- Facturas: el contenido de las líneas entiende packs y cajas ([#246](https://github.com/restcasatomascrevillent/admin-casatomas/pull/246))
- Margenes: un solo coste por vino (efectivo) en la pestaña Vinos y en los avisos ([#247](https://github.com/restcasatomascrevillent/admin-casatomas/pull/247))

## [1.39.0] - 2026-11-17

Objetivo: Cerrar el control de gastos de los servicios (Vercel Pro, Hostinger, Loading, Mapbox) y ver el gasto de IA por acción

### Añadido
- Servicios: cierre de los gastos mensuales y gasto de IA por acción ([#253](https://github.com/restcasatomascrevillent/admin-casatomas/pull/253))

## [1.38.4] - 2026-11-17

Objetivo: Chat de facturas sin sensación de fallo e informe de vinos con la compra de cada añada

### Cambiado
- Chat de facturas sin sensación de fallo e informe de vinos con la compra de cada añada ([#251](https://github.com/restcasatomascrevillent/admin-casatomas/pull/251))

## [1.38.3] - 2026-11-17

Objetivo: Reservas en el móvil con flechas de día y «Nueva reserva», y la fila de avisos de Facturas más compacta

### Cambiado
- Movil: día y «Nueva» en Reservas, pax con aire y avisos de Facturas en una fila ([#249](https://github.com/restcasatomascrevillent/admin-casatomas/pull/249))

## [1.38.2] - 2026-11-17

Objetivo: clasificar-productos ya no se corta por tiempo ni pierde lo que hizo la IA (CAS-7)

### Cambiado
- Facturas: clasificar-productos ya no se corta por tiempo ni pierde lo que hizo la IA ([#233](https://github.com/restcasatomascrevillent/admin-casatomas/pull/233))

## [1.38.1] - 2026-11-16

Objetivo: Presupuestos auditados: tabla completa desde el servidor, reglas de formato y tamaño, referencias y ahorro corregidos

### Cambiado
- Chat-facturas: presupuestos auditados — tabla completa desde el servidor, reglas de formato y referencias corregidas ([#241](https://github.com/restcasatomascrevillent/admin-casatomas/pull/241))

## [1.38.0] - 2026-11-16

Objetivo: Presupuestos en el chat: tarifas de cualquier tamaño, columnas automáticas y emparejado por texto + IA que mira formato y tamaño

### Añadido
- Chat-facturas: tarifas Excel/CSV de cualquier tamaño en el presupuesto ([#239](https://github.com/restcasatomascrevillent/admin-casatomas/pull/239))

## [1.37.0] - 2026-11-16

Objetivo: Unifica 1.35 y 1.36: quién canceló cada reserva, buscador de platos y botón de novedades, informe de auditoría sin cortes y fotos de la carta en Drive

### Añadido
- Carta: fotos de la carta en el árbol de Drive Platos/Vinos ([e9c3240](https://github.com/restcasatomascrevillent/admin-casatomas/commit/e9c3240b346a39d8f7fe2fe697a241d984339b9d))
- Reservas: quién canceló cada reserva y canceladas a la vista en la Lista ([#228](https://github.com/restcasatomascrevillent/admin-casatomas/pull/228))

### Cambiado
- Novedades: el buscador de platos encuentra lo que se busca y enlazar un plato pone el botón ([#229](https://github.com/restcasatomascrevillent/admin-casatomas/pull/229))
- Informes: el informe mensual de auditoría ya no se corta por tiempo ([#230](https://github.com/restcasatomascrevillent/admin-casatomas/pull/230))

## [1.34.0] - 2026-11-16

Objetivo: Facturas: OCR con reglas de la carga, embeddings por nombre, Drive, presupuestos y vinos por D.O. en el chat, gráfica de precios; fallos internos al Telegram

### Añadido
- Facturas: gráfica de precio con eje y detalle; «Comparar facturas» abre en la hoja del producto ([#213](https://github.com/restcasatomascrevillent/admin-casatomas/pull/213))
- Chat-facturas: vinos por denominación de origen (Rioja, Ribera, gallegos…) ([#214](https://github.com/restcasatomascrevillent/admin-casatomas/pull/214))
- Facturas: el OCR diario aplica las reglas de la carga histórica ([#216](https://github.com/restcasatomascrevillent/admin-casatomas/pull/216))
- Facturas: un embedding por nombre de producto en halfvec (BD -40 % en demo) ([#217](https://github.com/restcasatomascrevillent/admin-casatomas/pull/217))
- Facturas: subir-original-drive, subida del histórico 2025 a Drive sin tocar la BD ([#218](https://github.com/restcasatomascrevillent/admin-casatomas/pull/218))
- Avisos: fallos internos al Telegram de desarrolladores ([#177](https://github.com/restcasatomascrevillent/admin-casatomas/pull/177))
- Facturas: el chat compara un presupuesto de proveedor ([#219](https://github.com/restcasatomascrevillent/admin-casatomas/pull/219))
- Facturas: el cron de embeddings rellena también facturas.embedding ([#224](https://github.com/restcasatomascrevillent/admin-casatomas/pull/224))

### Cambiado
- Facturas: la importación no da por duplicadas dos facturas con números distintos ([#215](https://github.com/restcasatomascrevillent/admin-casatomas/pull/215))
- Migraciones: versión repetida 20261127100000 (fallos internos Telegram) ([#220](https://github.com/restcasatomascrevillent/admin-casatomas/pull/220))

## [1.33.1] - 2026-11-16

Objetivo: El check «Candidata en preview» de las releases encuentra la preview de Vercel

### Cambiado
- Release: la candidata encuentra la preview aunque Vercel no cree deployments en GitHub ([#226](https://github.com/restcasatomascrevillent/admin-casatomas/pull/226))

## [1.33.0] - 2026-11-16

Objetivo: Informes de Facturas: fuera tres informes y Cervezas y Vinos como subfilas de Bebidas en «Gasto por familia»

### Añadido
- Informes: menos informes de Facturas y Cervezas y Vinos como subfilas de Bebidas ([#223](https://github.com/restcasatomascrevillent/admin-casatomas/pull/223))

## [1.32.1] - 2026-11-16

Objetivo: Una foto nueva en un plato con vídeo quita el vídeo anterior: en la web se ve la foto

### Cambiado
- Carta: una foto nueva quita el vídeo anterior del plato ([#221](https://github.com/restcasatomascrevillent/admin-casatomas/pull/221))

## [1.32.0] - 2026-11-14

Objetivo: Fases 1-6 y cierre del 14/11: fotos y recorte en el móvil, PDF de facturas, Qué decidir y márgenes con la última factura, informes, peticiones, Linear, logs, costes, Control del Panel e Instagram

### Añadido
- Instagram: plantillas de story del jueves de tapas (la de siempre y mejorada) ([4b88261](https://github.com/restcasatomascrevillent/admin-casatomas/commit/4b882619b8fa9099a3d7ea7d20d90378955265ad))
- Instagram: «Lo que publicáis ahora» con la acción referencias de instagram-estado ([c60ce9e](https://github.com/restcasatomascrevillent/admin-casatomas/commit/c60ce9e7bbe942bcc9497b46a5447cf0880e8eda))
- Instagram: story automática del jueves de tapas ([aeb6a36](https://github.com/restcasatomascrevillent/admin-casatomas/commit/aeb6a3682516d02bb3124c85a96d7bdfe6fc31aa))
- Instagram: «Solo foto» como estilo por defecto del feed ([a6eeb33](https://github.com/restcasatomascrevillent/admin-casatomas/commit/a6eeb33327e91f37528ccd75781724c6c5c6acec))
- Instagram: «Solo foto» siempre a sangre con encuadre arrastrable ([6d9d082](https://github.com/restcasatomascrevillent/admin-casatomas/commit/6d9d08223eb8ca1896f6ffd9a0eec31a3eaca138))
- Instagram: estilos de las stories de Casa Tomás como plantillas (ct-estilos) ([25f060b](https://github.com/restcasatomascrevillent/admin-casatomas/commit/25f060bcb1270914faa62563e2ced7fc6343f1c3))
- Instagram: manuscrita Great Vibes y condensada Oswald en los estilos de Casa Tomás ([70b2c6f](https://github.com/restcasatomascrevillent/admin-casatomas/commit/70b2c6f99de9961a26cc15a6a3f07eab91838263))
- Instagram: estilos de Casa Tomás calcados de las stories originales ([b7f8d5b](https://github.com/restcasatomascrevillent/admin-casatomas/commit/b7f8d5b0df0defd1ee7a01f1e80c1dd5baf8aed0))
- Carta: la IA escribe la descripción de un plato nuevo que se crea sin ella ([#194](https://github.com/restcasatomascrevillent/admin-casatomas/pull/194))
- Cheques regalo: botón «Reenviar correo al cliente» en la información de la compra ([#196](https://github.com/restcasatomascrevillent/admin-casatomas/pull/196))
- Carta: si la página se recarga, «Añadir vino» recupera la foto y lo que leyó la IA ([#197](https://github.com/restcasatomascrevillent/admin-casatomas/pull/197))
- Margenes: el coste sale de la última factura y los textos se explican en sencillo ([#198](https://github.com/restcasatomascrevillent/admin-casatomas/pull/198))
- Chat-facturas: el precio de referencia es el de la última factura ([#199](https://github.com/restcasatomascrevillent/admin-casatomas/pull/199))
- Logs: Linear listo para activar, con «Probar conexión» y tickets que se entienden ([#200](https://github.com/restcasatomascrevillent/admin-casatomas/pull/200))
- Logs: explicación «para tontos» en incidencias y sesiones, y errores esperados tras publicar ([#202](https://github.com/restcasatomascrevillent/admin-casatomas/pull/202))
- Servicios: el precio de todos los servicios y de las IAs en Costes ([#204](https://github.com/restcasatomascrevillent/admin-casatomas/pull/204))
- Peticiones: «Nueva petición» para todos y «Tickets» con análisis de IA en Super Admin ([#203](https://github.com/restcasatomascrevillent/admin-casatomas/pull/203))
- Logs: errores por origen en colores (fallo de la web / externo / no depende de la web) y Configuración en subpestañas ([#208](https://github.com/restcasatomascrevillent/admin-casatomas/pull/208))
- Tickets: «Enviar a Linear» crea la tarea en Linear desde Super Admin › Tickets ([#209](https://github.com/restcasatomascrevillent/admin-casatomas/pull/209))
- Detalles para cerrar (14/11): Qué decidir, márgenes, facturas, carta, Telegram e informes ([#210](https://github.com/restcasatomascrevillent/admin-casatomas/pull/210))

### Cambiado
- Instagram: el montaje automático no usa los estilos calcados ([c9a9d7c](https://github.com/restcasatomascrevillent/admin-casatomas/commit/c9a9d7c43f5f870c1e61589cbae5a975147d5493))
- Facturas: sin el aviso «Leyendo documentos» al subir varias a la vez ([#191](https://github.com/restcasatomascrevillent/admin-casatomas/pull/191))
- Facturas: el PDF del original se ve en el panel, hoja a hoja ([#192](https://github.com/restcasatomascrevillent/admin-casatomas/pull/192))
- Sesion: con poca cobertura, el panel reintenta antes de mandarte a entrar ([#195](https://github.com/restcasatomascrevillent/admin-casatomas/pull/195))
- Carta: en el móvil el fondo se quita en el servidor y nunca se sube una foto sin recortar ([#193](https://github.com/restcasatomascrevillent/admin-casatomas/pull/193))
- Ia: las llamadas de un modelo sin tarifa ya no se quedan sin coste ([#201](https://github.com/restcasatomascrevillent/admin-casatomas/pull/201))
- Migraciones: la de tarifas de IA pasa a 20261129143100 (versión repetida) ([#205](https://github.com/restcasatomascrevillent/admin-casatomas/pull/205))
- Logs: «Probar conexión con Linear» ya no choca con el límite de complejidad de Linear ([#206](https://github.com/restcasatomascrevillent/admin-casatomas/pull/206))
- Logs: «Guardar configuración» ya no falla con «permission denied for table web_logs_config» ([#207](https://github.com/restcasatomascrevillent/admin-casatomas/pull/207))
- Control-panel: todos los módulos del panel con su interruptor, y apagarlos bloquea también su ruta ([#211](https://github.com/restcasatomascrevillent/admin-casatomas/pull/211))

## [1.31.0] - 2026-11-13

Objetivo: Las reservas anuladas siguen en la lista del día con la etiqueta «Anulada» y el botón pasa a «Anular reserva»

### Añadido
- Reservas: las anuladas siguen en la lista con «Anulada»; botón «Anular reserva» ([#189](https://github.com/restcasatomascrevillent/admin-casatomas/pull/189))

## [1.30.0] - 2026-11-13

Objetivo: «Anular mesa» en la ficha de la reserva (cancela, tenga mesa o no; arriba, bajo Confirmar), casillas de mesa con nombre largo sin salirse y la primera tarjeta de Facturas con el gasto del mes y las facturas subidas

### Añadido
- Reservas: «Anular mesa» en la ficha de la reserva ([#184](https://github.com/restcasatomascrevillent/admin-casatomas/pull/184))
- Facturas: la primera tarjeta de Análisis, gasto del mes en curso y facturas subidas ([#185](https://github.com/restcasatomascrevillent/admin-casatomas/pull/185))

### Cambiado
- Reservas: «Anular mesa» cancela la reserva y sale tenga mesa o no ([#186](https://github.com/restcasatomascrevillent/admin-casatomas/pull/186))
- Reservas: «Anular mesa» arriba, bajo Confirmar; mesas de nombre largo sin salirse ([#187](https://github.com/restcasatomascrevillent/admin-casatomas/pull/187))

## [1.29.0] - 2026-11-12

Objetivo: Reservas (Pendientes en la lista del día, confirmación al cerrar turno, ficha con estado y hora de creación, retraso solo hoy), móvil sin cortes, RRSS en el móvil, Facturas legible en el móvil y original de Drive sin sesión de Google

### Añadido
- Pendientes en naranja con «Verificar» en la lista del día · Avisos en «Sin revisar» por defecto ([#173](https://github.com/restcasatomascrevillent/admin-casatomas/pull/173))
- Rrss: vista móvil de RRSS con redes abajo, selector de secciones y controles de 48 px ([e74a4ff](https://github.com/restcasatomascrevillent/admin-casatomas/commit/e74a4ffa1ae24eec8002b385940151ac6e6e5b81))
- Reservas: confirmación al cerrar la comida o la cena ([#174](https://github.com/restcasatomascrevillent/admin-casatomas/pull/174))
- Ficha con estado y hora de creación, «Cancelar» discreto · estado de la reserva en los avisos ([#176](https://github.com/restcasatomascrevillent/admin-casatomas/pull/176))

### Cambiado
- Facturas: Análisis y Márgenes legibles en el móvil ([#175](https://github.com/restcasatomascrevillent/admin-casatomas/pull/175))
- Movil: pestañas, barras y diálogos que se cortaban en el móvil; sin «Tarde» ([#178](https://github.com/restcasatomascrevillent/admin-casatomas/pull/178))
- Reservas: el retraso («+X min», «Tarde») solo cuenta hoy ([#179](https://github.com/restcasatomascrevillent/admin-casatomas/pull/179))
- Facturas: el original de Drive se ve sin sesión de Google ([6d0a66f](https://github.com/restcasatomascrevillent/admin-casatomas/commit/6d0a66fac197adcff4797a4c36224edc813a282e))

## [1.28.0] - 2026-11-12

Objetivo: Fase 3 (pestañas y contadores unificados), «Pendientes» con Verificar, informes con margen, Dashboard más limpio y el chat de Facturas enlazando a Drive cada factura

### Añadido
- Fase 3: auditoría visual — pestañas y contadores unificados, responsive 320–1920 y contraste ([#168](https://github.com/restcasatomascrevillent/admin-casatomas/pull/168))
- «Pendientes» en la pestaña Reservas · Dashboard sin campana ni bocadillo · Tienda sin «212 vinos» ([#169](https://github.com/restcasatomascrevillent/admin-casatomas/pull/169))
- Informes: margen de beneficio en vinos y «Falta el escandallo» en platos ([#170](https://github.com/restcasatomascrevillent/admin-casatomas/pull/170))
- «Pendientes» en el móvil, en amarillo y con «Verificar» en cada fila ([#171](https://github.com/restcasatomascrevillent/admin-casatomas/pull/171))
- Facturas: el chat enlaza a Drive cada factura que nombra ([#180](https://github.com/restcasatomascrevillent/admin-casatomas/pull/180))

## [1.26.0] - 2026-11-11

Objetivo: Producción igualada con staging: Fase 2 de reservas, Fases 4 y 5 (vinos, márgenes sin IVA, tienda), dashboard, revisión móvil y avisos por Telegram

### Añadido
- Reservas: «Hoy» pasa a «Reservas» con días y turno automático, vista de tablet, Lista única con buscador en todo el histórico y «Pendientes», Verificar/Confirmar/Cancelar en la ficha, mesas estiradas en el plano y botón azul de «Nueva Reserva» ([#134](https://github.com/restcasatomascrevillent/admin-casatomas/pull/134), [#136](https://github.com/restcasatomascrevillent/admin-casatomas/pull/136), [#137](https://github.com/restcasatomascrevillent/admin-casatomas/pull/137), [#140](https://github.com/restcasatomascrevillent/admin-casatomas/pull/140), [#146](https://github.com/restcasatomascrevillent/admin-casatomas/pull/146), [#149](https://github.com/restcasatomascrevillent/admin-casatomas/pull/149), [#150](https://github.com/restcasatomascrevillent/admin-casatomas/pull/150), [#151](https://github.com/restcasatomascrevillent/admin-casatomas/pull/151), [#152](https://github.com/restcasatomascrevillent/admin-casatomas/pull/152), [#153](https://github.com/restcasatomascrevillent/admin-casatomas/pull/153), [#154](https://github.com/restcasatomascrevillent/admin-casatomas/pull/154), [#155](https://github.com/restcasatomascrevillent/admin-casatomas/pull/155), [#163](https://github.com/restcasatomascrevillent/admin-casatomas/pull/163))
- Informes: «Vinos: facturas y carta» y «Platos: facturas y carta» en PDF ([#138](https://github.com/restcasatomascrevillent/admin-casatomas/pull/138))
- Usuarios: sección que se abre al iniciar sesión, por usuario ([#142](https://github.com/restcasatomascrevillent/admin-casatomas/pull/142))
- Márgenes: siempre sin IVA, margen de la tienda (21 % con el descuento), interruptor «Con IVA», coste del magnum según la carta y aviso «Margen bajo»; ficha de compra con base, IVA y total explicados ([#145](https://github.com/restcasatomascrevillent/admin-casatomas/pull/145))
- Avisos por Telegram: al momento y en un resumen diario, configurables en Super Admin › Servicios ([#157](https://github.com/restcasatomascrevillent/admin-casatomas/pull/157))
- Dashboard con más información y cifras que se pueden pulsar; «Ver» en un aviso abre la ficha de la reserva ([#158](https://github.com/restcasatomascrevillent/admin-casatomas/pull/158))

### Cambiado
- Chatbot de facturas: el precio como se compra (botella de 75 cl, magnum, bolsa de 500 g) salvo que se pida €/l o €/kg ([#143](https://github.com/restcasatomascrevillent/admin-casatomas/pull/143))
- Carta: aviso de vino ya en la carta solo con la misma añada; al clasificar facturas, otra añada del mismo vino es otro producto ([#139](https://github.com/restcasatomascrevillent/admin-casatomas/pull/139), [#147](https://github.com/restcasatomascrevillent/admin-casatomas/pull/147), [#148](https://github.com/restcasatomascrevillent/admin-casatomas/pull/148))
- Móvil y tablet: Facturas, Análisis, Márgenes, Compras y el resto del panel sin cortes; sin «ampliar» en el copiloto del móvil ([#159](https://github.com/restcasatomascrevillent/admin-casatomas/pull/159), [#160](https://github.com/restcasatomascrevillent/admin-casatomas/pull/160), [#161](https://github.com/restcasatomascrevillent/admin-casatomas/pull/161), [#162](https://github.com/restcasatomascrevillent/admin-casatomas/pull/162), [#165](https://github.com/restcasatomascrevillent/admin-casatomas/pull/165))
- Documentación: evaluación de modelos del 11/11 ([#132](https://github.com/restcasatomascrevillent/admin-casatomas/pull/132))

### Arreglado
- Los desplegables dentro de ventanas (p. ej. «Añadir vino») vuelven a responder: una sola copia de las capas de Radix ([#156](https://github.com/restcasatomascrevillent/admin-casatomas/pull/156))
- Prueba del diálogo de reserva con el color actual ([#166](https://github.com/restcasatomascrevillent/admin-casatomas/pull/166))

Producción igualada con staging (como la 1.16.0): `release.mjs preparar` se bloqueaba por cambios ya publicados como copia (d1081d6, 682fc4d, 75d937a). Antes se comprobó que la versión de main de cada fichero distinto está en la historia de staging.

## [1.25.0] - 2026-11-11

Objetivo: Fase 1: avisos de reservas que se pueden revisar, filtro de visibilidad del Gestor web, menú lateral cerrado en tablets e interruptor de la carta de Bebidas

### Añadido
- Carta: interruptor «Carta de bebidas en la web», apagado por defecto ([#133](https://github.com/restcasatomascrevillent/admin-casatomas/pull/133))

### Cambiado
- Avisos: «Revisado» funciona y fuera el aviso «sin mesa» ([#129](https://github.com/restcasatomascrevillent/admin-casatomas/pull/129))
- Gestor-web: el filtro de visibilidad funciona y «Todos» va al final ([#130](https://github.com/restcasatomascrevillent/admin-casatomas/pull/130))
- Panel: menú lateral cerrado al entrar en móviles y tablets ([#131](https://github.com/restcasatomascrevillent/admin-casatomas/pull/131))

## [1.24.0] - 2026-11-11

Objetivo: Chatbot de facturas: hilo de conversación, 👍/👎, fallos de búsqueda y litros de cerveza

### Añadido
- Chatbot de facturas: hilo, 👍/👎, fallos de búsqueda y litros de cerveza ([#127](https://github.com/restcasatomascrevillent/admin-casatomas/pull/127))

## [1.23.0] - 2026-11-10

Objetivo: Arreglar el scroll horizontal de la Lista como libro

### Arreglado
- Reservas: la hoja del libro ya no se sale ni hace scroll horizontal cuando una reserva tiene una nota larga ([#125](https://github.com/restcasatomascrevillent/admin-casatomas/pull/125))

Nota: montada igualando producción con staging; entrada escrita a mano. Sin migraciones.

## [1.22.0] - 2026-11-10

Objetivo: Reservas más claras en todas las pestañas: tabla con botones a la vista y «Verificar», añadir reserva desde la hoja, pasar hojas arrastrando, Nueva reserva en dos columnas, Calendario/Próximas/Blacklist/Configuración legibles y Hoy en el móvil sin solapes

### Añadido
- Reservas: «+ Añadir reserva a este día» desde la hoja del libro, pasar hojas arrastrando y Nueva reserva en dos columnas en horizontal ([#118](https://github.com/restcasatomascrevillent/admin-casatomas/pull/118))
- Reservas: Nueva reserva solo para apuntar desde la hoja, pie que no tapa y lienzo a toda la altura ([#122](https://github.com/restcasatomascrevillent/admin-casatomas/pull/122))

### Cambiado
- Reservas: en la Tabla, botones a la vista con texto en vez de «Más»; «Aceptar» pasa a «Verificar» ([#120](https://github.com/restcasatomascrevillent/admin-casatomas/pull/120))
- Reservas: Calendario, Próximas reservas, Blacklist y Configuración más legibles; enlaces ?tab= abren su pestaña ([#119](https://github.com/restcasatomascrevillent/admin-casatomas/pull/119))
- Reservas: Hoy en el móvil sin solapes y con más sitio ([#121](https://github.com/restcasatomascrevillent/admin-casatomas/pull/121))
- Reservas: en el móvil «Comida cerrada» y «Noche cerrada» caben enteros ([#123](https://github.com/restcasatomascrevillent/admin-casatomas/pull/123))

Nota: montada igualando producción con staging; entradas escritas a mano, no por scripts/release.mjs. Sin migraciones. Revisado en la demo a 1366×1024 y 375×812.

## [1.21.0] - 2026-11-10

Objetivo: Aceptar, confirmar y verificar viendo el día y los datos; tabla más grande y con aire; libro de una sola hoja con nombres enteros

### Añadido
- Reservas: aceptar, confirmar y verificar abren una ventana con los datos completos y el día (aforo, cierres, reservas del día) ([#113](https://github.com/restcasatomascrevillent/admin-casatomas/pull/113))

### Cambiado
- Reservas: tabla más grande (filas de 76 px, texto 18 px, botones 52 px) y sin la columna Canal ([#113](https://github.com/restcasatomascrevillent/admin-casatomas/pull/113))
- Reservas: la Lista como libro con una sola hoja y el nombre entero, notas debajo ([#116](https://github.com/restcasatomascrevillent/admin-casatomas/pull/116))

Nota: montada igualando producción con staging; entradas escritas a mano, no por scripts/release.mjs. Sin migraciones.

## [1.20.0] - 2026-11-10

Objetivo: Todo lo de Reservas y Carta pendiente: lista como libro, tabla clara, Hoy con nombres visibles, menú cerrado y menú del día o carta, dentro o fuera, jueves de tapas en dos turnos, formulario y Carta con letra grande, gasto de leer reservas escritas a mano (incluye lo de la 1.19.0, que no llegó a publicarse)

### Añadido
- Reservas: gasto de leer las reservas escritas a mano (Super Admin › Costes y libro) ([#104](https://github.com/restcasatomascrevillent/admin-casatomas/pull/104))
- Reservas: la Lista como un libro de hojas por día («Libro | Tabla») ([#106](https://github.com/restcasatomascrevillent/admin-casatomas/pull/106))
- Reservas: menú cerrado sí/no con precio; menú del día o carta de martes a jueves y su sala; formulario más grande ([#109](https://github.com/restcasatomascrevillent/admin-casatomas/pull/109))
- Reservas: «Dentro | Fuera» antes de la sala; dentro, Comedor o Salón ([#111](https://github.com/restcasatomascrevillent/admin-casatomas/pull/111))
- Reservas: jueves de tapas por la noche en dos turnos fijos (20:30 y 22:00), configurable en Turnos ([#112](https://github.com/restcasatomascrevillent/admin-casatomas/pull/112))

### Cambiado
- Reservas: tabla con una acción clara por reserva, botones más grandes y comida de martes a jueves por menú/carta ([#107](https://github.com/restcasatomascrevillent/admin-casatomas/pull/107))
- Reservas: Hoy con mesas más pequeñas y nombres visibles; comida de martes a jueves por menú/carta ([#108](https://github.com/restcasatomascrevillent/admin-casatomas/pull/108))
- Carta: letra más grande y más contraste en la Carta del panel ([#110](https://github.com/restcasatomascrevillent/admin-casatomas/pull/110))
- Reservas: «Nueva reserva» con la lista del día arriba y lápiz o formulario debajo; «Elegir mesa» con el código de colores común (otras sesiones)

Nota: montada igualando producción con staging; entradas escritas a mano, no por scripts/release.mjs. Migraciones para producción: 20261122190000_reservas_menu_cerrado, 20261122200000_reservas_zona_preferida, 20261122200100_turnos_horas_fijas_jueves_tapas.

## [1.18.0] - 2026-11-10

Objetivo: Un solo «Nueva Reserva» con formulario o libro, más contraste en Reservas, libro proporcionado en el ordenador y «Sentar sin reserva» eligiendo entre todas las mesas

### Añadido
- Reservas: un solo «Nueva Reserva» con «Formulario» o «Libro (lápiz)» dentro, recordando la elección ([#100](https://github.com/restcasatomascrevillent/admin-casatomas/pull/100))
- Reservas: «Sentar sin reserva» eligiendo entre todas las mesas, como al sentar una reserva sin mesa ([#102](https://github.com/restcasatomascrevillent/admin-casatomas/pull/102))

### Cambiado
- Reservas: más contraste en botones, campos, textos secundarios y pestaña activa ([#100](https://github.com/restcasatomascrevillent/admin-casatomas/pull/100))
- Reservas: el renglón del libro se ajusta al alto de la pantalla y la lista del día no queda aplastada ([#100](https://github.com/restcasatomascrevillent/admin-casatomas/pull/100))

Nota: montada igualando producción con staging (como la 1.16.0 y la 1.17.0); entradas escritas a mano, no por scripts/release.mjs.

## [1.17.0] - 2026-11-10

Objetivo: Libro de reservas con letra legible y «Guardar sin interpretar»; formularios de reserva sin textos de ejemplo, personas escritas a mano y resumen antes de guardar

### Añadido
- Reservas: libro — guardar lo escrito sin interpretar y pasarlo a limpio luego ([#96](https://github.com/restcasatomascrevillent/admin-casatomas/pull/96))
- Reservas: resumen de la reserva antes de guardarla en el alta ([#98](https://github.com/restcasatomascrevillent/admin-casatomas/pull/98))
- Vinos: migraciones de vinos nuevos, precios y origen ([5232711](https://github.com/restcasatomascrevillent/admin-casatomas/commit/52327112))

### Cambiado
- Reservas: libro con letra normal y más grande ([#95](https://github.com/restcasatomascrevillent/admin-casatomas/pull/95))
- Reservas: formularios sin textos de ejemplo y número de personas escrito a mano en alta/edición, Hoy y «Sentar sin reserva» ([#97](https://github.com/restcasatomascrevillent/admin-casatomas/pull/97))

### Arreglado
- RRSS: el script de copias de contratos reconoce el import con .js ([fad7f6f](https://github.com/restcasatomascrevillent/admin-casatomas/commit/fad7f6f7))

Nota: montada igualando producción con staging (como la 1.16.0); entradas escritas a mano, no por scripts/release.mjs.

## [1.16.0] - 2026-11-10

Objetivo: Publicar todo lo que quedaba en staging (lo que chocaba con producción en la 1.15.0), alineando producción con la demo

### Añadido
- Super Admin: módulo «Informes» con todos los informes del panel ([#78](https://github.com/restcasatomascrevillent/admin-casatomas/pull/78))
- Informes: el módulo reúne también Servicios y Cheques regalo ([#80](https://github.com/restcasatomascrevillent/admin-casatomas/pull/80))
- Logs: agrupación de errores repetidos, causas conocidas y tickets con contexto ([#71](https://github.com/restcasatomascrevillent/admin-casatomas/pull/71))
- Vinos: añadas y puntuación Parker ([#75](https://github.com/restcasatomascrevillent/admin-casatomas/pull/75))
- Reservas: «Sentar fuera» en Hoy (Touza, Terraza Touza u otro) sin contar en las salas ([#90](https://github.com/restcasatomascrevillent/admin-casatomas/pull/90))
- Reservas: botones Cerrar comida / Cerrar noche con confirmación ([c989662](https://github.com/restcasatomascrevillent/admin-casatomas/commit/c989662))
- RRSS: motor real de edición de fotos (sharp) y vídeos (ffmpeg) en Vercel ([5493010](https://github.com/restcasatomascrevillent/admin-casatomas/commit/5493010))

### Cambiado
- Tienda: repaso de estética del panel y sin botón de abrir la web ([#66](https://github.com/restcasatomascrevillent/admin-casatomas/pull/66))
- Carta PDF: interlineado a elegir y sin aviso de «varias páginas» ([#67](https://github.com/restcasatomascrevillent/admin-casatomas/pull/67))
- Permisos: Stripe de Cheques y «PDF Carta» solo con «Editar» ([#83](https://github.com/restcasatomascrevillent/admin-casatomas/pull/83))
- Facturas: la migración de «Comparar facturas» pasa a la versión 20261122100100 ([#91](https://github.com/restcasatomascrevillent/admin-casatomas/pull/91))

### Arreglado
- Vercel: errores de tipos de api/ en el build ([#84](https://github.com/restcasatomascrevillent/admin-casatomas/pull/84))
- Release: la rama capturas-release lleva siempre su vercel.json sin despliegue ([#77](https://github.com/restcasatomascrevillent/admin-casatomas/pull/77))
- CI: tests solo de lo cambiado en staging; suite completa solo en release ([71a18f0](https://github.com/restcasatomascrevillent/admin-casatomas/commit/71a18f0))

Nota: esta release se montó igualando producción con staging (los cambios chocaban al copiarlos uno a uno); entradas escritas a mano, no por scripts/release.mjs.

## [1.15.0] - 2026-11-10

Objetivo: Libro de reservas con lápiz, avisos de reservas nuevas y canceladas, facturas (comparar y gráficas), newsletter, cheques, reseñas, servicios, usuarios y más

### Añadido
- Reservas: la Lista se pone al día sola con los cambios de otros dispositivos ([#65](https://github.com/restcasatomascrevillent/admin-casatomas/pull/65))
- Rama feature/gestor-web-dietas ([#68](https://github.com/restcasatomascrevillent/admin-casatomas/pull/68))
- Dashboard: módulos «Márgenes de precio» y «Avisos»; «Análisis general» pasa a Facturas › Márgenes ([#70](https://github.com/restcasatomascrevillent/admin-casatomas/pull/70))
- Rama feature/servicios-costes ([#72](https://github.com/restcasatomascrevillent/admin-casatomas/pull/72))
- Resenas: contestador con IA y reseñas de Google que se traen solas ([#73](https://github.com/restcasatomascrevillent/admin-casatomas/pull/73))
- Rama feature/usuarios-reservas-albaranes ([#74](https://github.com/restcasatomascrevillent/admin-casatomas/pull/74))
- Newsletter: plantillas con la estética de Casa Tomás, plantillas nuevas y «Crear con IA» ([#76](https://github.com/restcasatomascrevillent/admin-casatomas/pull/76))
- Cheques: pestaña Stripe revisada e informe de cheques regalo en diapositivas y PDF ([#79](https://github.com/restcasatomascrevillent/admin-casatomas/pull/79))
- Reservas: libro de reservas para escribir la reserva a mano con el lápiz ([#81](https://github.com/restcasatomascrevillent/admin-casatomas/pull/81))
- Reservas: Avisos solo con reservas nuevas y canceladas ([#87](https://github.com/restcasatomascrevillent/admin-casatomas/pull/87))
- Facturas: «Comparar facturas» en los avisos de precio que sube o baja ([#86](https://github.com/restcasatomascrevillent/admin-casatomas/pull/86))
- Facturas: gráficas de precio sin ejes vacíos y selector de unidad ([#88](https://github.com/restcasatomascrevillent/admin-casatomas/pull/88))

### Cambiado
- Instagram: en Crear, los vinos de la carta salen en su filtro y con su miniatura ([04f2fb8](https://github.com/restcasatomascrevillent/admin-casatomas/commit/04f2fb880c3a32bd028215616751087283563e5b))
- Reservas: libro — el calendario cambia de fecha y renglón más alto ([#85](https://github.com/restcasatomascrevillent/admin-casatomas/pull/85))

## [1.14.0] - 2026-11-10

Objetivo: Reservas: bloqueo de servicio, menú del día, reservas del mismo día, campana y avisos, Hoy mejorado (sentar al tocar mesa, colores, personas, tamaños), estrella importante, registro de origen y jueves de tapas

### Añadido
- Reservas: bloquear servicio a la web, hoy a mediodía solo por teléfono y menú del día ([ddab644](https://github.com/restcasatomascrevillent/admin-casatomas/commit/ddab644c967735ad320be815ad52c731dfefe081))
- Reservas: teléfono opcional, bloqueo de comida/cena online desde Hoy y menú del día ([0b6c72b](https://github.com/restcasatomascrevillent/admin-casatomas/commit/0b6c72bdddf813922a518bcd3efd00ce2a900cfa))
- Reservas: la campana muestra las reservas y solicitudes por gestionar ([355f9b2](https://github.com/restcasatomascrevillent/admin-casatomas/commit/355f9b23317d590f9671f368011cb1126354d559))
- Reservas-web: se puede reservar para hoy desde la web ([af8693d](https://github.com/restcasatomascrevillent/admin-casatomas/commit/af8693d7258dbc8fa1ba18d947b3cd5d83aa8160))
- Reservas: en turno, tocar una mesa libre o prevista es para sentar ([d759c1a](https://github.com/restcasatomascrevillent/admin-casatomas/commit/d759c1a252c4869ee749c44ee4e571b8556362fe))
- Reservas: cambiar el número de personas desde Hoy con un toque ([d9f05d2](https://github.com/restcasatomascrevillent/admin-casatomas/commit/d9f05d2b93c062702630a1b7a40978b2802ab7f1))
- Reservas: Hoy en escritorio con lista mas grande y mesas mas pequenas ([5735a8a](https://github.com/restcasatomascrevillent/admin-casatomas/commit/5735a8aa02bdd2dfbb5f8085c4e569faf39ccb6c))
- Reservas: avisos en vivo más visibles y canal «En local» para sin reserva ([df57b1f](https://github.com/restcasatomascrevillent/admin-casatomas/commit/df57b1fc74d4fa8815827820037c45846af5a598))
- Reservas: lista de reservas del día en Nueva reserva en lugar de la disponibilidad ([5b52066](https://github.com/restcasatomascrevillent/admin-casatomas/commit/5b5206686f31b8a4e60b4bb7ef4d67f45e48c6d3))
- Reservas: «Cómo se hizo la reserva» — columna origen, reservas-web y ficha ([ae0ab0b](https://github.com/restcasatomascrevillent/admin-casatomas/commit/ae0ab0bf70ae1db1ee2733bd75266fe842431b7f))
- Reservas: marcar como importante (reserva del jefe) en Nueva reserva ([f91910c](https://github.com/restcasatomascrevillent/admin-casatomas/commit/f91910cb4891949681ef9cc7b36eb815b99b6ced))

### Cambiado
- Movil: decidir teléfono también por pantalla y puntero táctil ([90344ac](https://github.com/restcasatomascrevillent/admin-casatomas/commit/90344ac0438cfd6f4ecb81bc03127300d97e54b1))
- Rama fix/calendario-jueves ([#69](https://github.com/restcasatomascrevillent/admin-casatomas/pull/69))
- Reservas: mismos colores de mesa en móvil y escritorio ([4e593ef](https://github.com/restcasatomascrevillent/admin-casatomas/commit/4e593efbc641452bbe67f57afdd8e17e074d5bfc))
- Reservas: una mesa liberada se puede volver a dar enseguida ([322d7df](https://github.com/restcasatomascrevillent/admin-casatomas/commit/322d7dfb2c6684167ee37cd1adcbd04fcac6fe57))

### Otros
- Reservas: el teléfono vacío ya vale al editar ([843954b](https://github.com/restcasatomascrevillent/admin-casatomas/commit/843954bf0a4e4f77d3ca83d31babbd094c64fd0d))

## [1.13.0] - 2026-11-10

Objetivo: Instagram: plantillas por papel (portada, plato, cierre, frase) que no parecen de IA

### Añadido
- Instagram: plantillas v2 por papel (portada, plato, cierre, frase) ([49f19cc](https://github.com/restcasatomascrevillent/admin-casatomas/commit/49f19cc20e805700ca1aa2b6fb6d30c484596d41))

### Otros
- Instagram: plantillas v2 por papel y papeles en montar_pieza ([26dec24](https://github.com/restcasatomascrevillent/admin-casatomas/commit/26dec24cf11088a1ad2fbf1f844029c0cc5f9a37))

## [1.12.0] - 2026-11-10

Objetivo: Carta impresa: un plato por línea, cada sección en sus páginas y alineación a elegir

### Añadido
- Carta impresa: un plato por línea, secciones en varias páginas y alineación a elegir ([#58](https://github.com/restcasatomascrevillent/admin-casatomas/pull/58))

## [1.11.0] - 2026-11-10

Objetivo: Panel sin el aviso flotante «Instalar app» en el móvil

### Añadido
- Panel: quita el aviso flotante «Instalar app» del móvil ([#57](https://github.com/restcasatomascrevillent/admin-casatomas/pull/57))

## [1.10.0] - 2026-11-10

Objetivo: El interruptor de la tienda en la web pasa a Panel › Tienda

### Añadido
- Tienda: el interruptor de la tienda en la web va en Panel › Tienda ([#59](https://github.com/restcasatomascrevillent/admin-casatomas/pull/59))

## [1.9.0] - 2026-11-10

Objetivo: Gestor Web › Tienda con su interruptor y menú del panel sin «Instalar app»

### Añadido
- Panel: quita el botón «Instalar app» del menú lateral ([#54](https://github.com/restcasatomascrevillent/admin-casatomas/pull/54))
- Gestor-web: pestaña «Tienda» con el interruptor de la tienda en la web ([#55](https://github.com/restcasatomascrevillent/admin-casatomas/pull/55))

## [1.8.0] - 2026-11-10

Objetivo: Reservas web más resistente (límite en disponibilidad y sin arranque en frío) y retoques de Facturas

### Añadido
- Reservas-web: rate-limit de /disponibilidad y keep-warm (anti cold-start) ([#52](https://github.com/restcasatomascrevillent/admin-casatomas/pull/52))

### Cambiado
- Facturas: la barra de Análisis va en su propia fila bajo las pestañas ([#45](https://github.com/restcasatomascrevillent/admin-casatomas/pull/45))
- Facturas: «proveedor nuevo» ya no suena en la campana ([#49](https://github.com/restcasatomascrevillent/admin-casatomas/pull/49))

## [1.7.0] - 2026-11-10

Objetivo: Tráfico web más limpio, Servicios con más datos, «Hoy» de Reservas al momento con mala cobertura

### Añadido
- Trafico-web: estética más limpia de la página de Tráfico web ([#41](https://github.com/restcasatomascrevillent/admin-casatomas/pull/41))
- Servicios: varios anillos por servicio, más datos de Supabase y Vercel, y GitHub sin falsa alarma ([#42](https://github.com/restcasatomascrevillent/admin-casatomas/pull/42))

### Cambiado
- Reservas: «Hoy» se pinta al momento con mala cobertura ([5da46ab](https://github.com/restcasatomascrevillent/admin-casatomas/commit/5da46ab3911abaf8eb89852068ef32e5f7f5ea11))
- Instagram: el test de render de «Foto enmarcada» ya no falla con la foto sintética ([#46](https://github.com/restcasatomascrevillent/admin-casatomas/pull/46))

## [1.6.0] - 2026-11-09

Objetivo: RRSS: un solo panel de métricas para todas las redes, con informe mensual en diapositivas y PDF

### Añadido
- Rrss: panel de métricas global con informe mensual (diapositivas y PDF) ([#43](https://github.com/restcasatomascrevillent/admin-casatomas/pull/43))

## [1.5.0] - 2026-11-09

Objetivo: Premio y último día del sorteo «Vota tu vino favorito» desde el panel (bases legales)

### Añadido
- Carta: premio y último día del sorteo «Vota tu vino favorito» desde el panel ([fc3d515](https://github.com/restcasatomascrevillent/admin-casatomas/commit/fc3d51596e0af88ce0a44e97ca236e6c341a7fe1))

### Cambiado
- Carta: la migración del premio cierra una votación abierta sin premio ni fecha ([bd169eb](https://github.com/restcasatomascrevillent/admin-casatomas/commit/bd169eb6d2ba01f29123e96b2547dae0fa9cde82))

## [1.4.0] - 2026-11-09

Objetivo: Reservas (mesas al final, eventos con la sala entera, móvil), Facturas «Proveedores», originales de la carta en Drive e Instagram «Foto enmarcada»

### Añadido
- Facturas: el original se ve al lado de los datos en la ficha del documento ([98e5553](https://github.com/restcasatomascrevillent/admin-casatomas/commit/98e555340942dbc4c58decda2d9b3f02b414261d))
- Facturas: vista «Proveedores» para decidir (lista comparada + ficha) ([d419bd1](https://github.com/restcasatomascrevillent/admin-casatomas/commit/d419bd19226d97fcc0fff5dc9a9c526d82e364c2))
- Reservas: hoja de mesa libre del móvil grande y ordenada ([a13211d](https://github.com/restcasatomascrevillent/admin-casatomas/commit/a13211d6144bb1f0bd7e05b1c87cbdcadf04e7e6))
- Reservas: mesas que se usan al final (para dejar paso) ([0430083](https://github.com/restcasatomascrevillent/admin-casatomas/commit/0430083dc44e12624d005acf42ec8581bb8e3290))
- Instagram-drive: originales de las fotos de la carta en Drive ([04e5daa](https://github.com/restcasatomascrevillent/admin-casatomas/commit/04e5daa3776aaac798ae1f8f594b78041ceb3c7c))
- Carta: guardar el original de la foto en Drive e Instagram lo usa ([617fd4a](https://github.com/restcasatomascrevillent/admin-casatomas/commit/617fd4a7ea75a4934f553989f39bfe4d57f4510e))
- Instagram: plantillas «Foto enmarcada» para usar las fotos de la carta ([8be60f6](https://github.com/restcasatomascrevillent/admin-casatomas/commit/8be60f6d1799b1c9d9936bb07ad518dfa35f232c))
- Instagram-ia: elegir «Foto enmarcada» cuando la foto no cubre ([eb69e05](https://github.com/restcasatomascrevillent/admin-casatomas/commit/eb69e0513e77e4ac3fa74834158e43ec8f81742e))
- Instagram-drive: descargar_original y subir_original_video para originales de la carta solo en Drive ([811b3db](https://github.com/restcasatomascrevillent/admin-casatomas/commit/811b3db510546a03982ee9fac3da4fdeae96664e))
- Carta: en Supabase solo el sticker; los originales de platos y vinos van solo a Drive ([d67cc4a](https://github.com/restcasatomascrevillent/admin-casatomas/commit/d67cc4a93aa2021941dd9369dc4db6ef60cf2642))
- Scripts: mover-originales-a-drive (simula por defecto) y docs de «solo el sticker» ([0a13786](https://github.com/restcasatomascrevillent/admin-casatomas/commit/0a13786b81ef379412f43518314a55b32c86a8be))
- Reservas: leyenda de colores en la vista Mesas del móvil ([4961e55](https://github.com/restcasatomascrevillent/admin-casatomas/commit/4961e550f3a8510f05182943b1670acca8642d11))
- Reservas: evento con la sala entera ([d5f8950](https://github.com/restcasatomascrevillent/admin-casatomas/commit/d5f895010840fa8b316c841d2dcedb699260fd5d))

### Cambiado
- Supabase: categoría «Conservas y salazones» que faltaba en producción ([a31fdf8](https://github.com/restcasatomascrevillent/admin-casatomas/commit/a31fdf8d7497394887606bca49f247aba49c311f))
- Panel: menú lateral sin la barra de scroll blanca con flechas ([940e8b5](https://github.com/restcasatomascrevillent/admin-casatomas/commit/940e8b568ff7c9c63abfaa8021fcc890b50f318a))
- Reservas: Hoy de escritorio solo con mesas ordenadas, sin «Plano» ([6bab00e](https://github.com/restcasatomascrevillent/admin-casatomas/commit/6bab00ee090ccbeee3ed0e456bef742881a69f2a))
- Instagram: en el móvil «Programar» ya no se queda sin hora ([07dc455](https://github.com/restcasatomascrevillent/admin-casatomas/commit/07dc4555c6fed1201b2840f09ff76334af471b0b))
- Scripts: quitar el shebang de importar-originales para que vitest lo cargue ([a8897a4](https://github.com/restcasatomascrevillent/admin-casatomas/commit/a8897a45967cc72d1b862ac52c4764845b336e1d))

### Otros
- Proceso: nunca desplegar ni promocionar en Vercel a mano ([#29](https://github.com/restcasatomascrevillent/admin-casatomas/pull/29))

## [1.3.0] - 2026-11-09

Objetivo: RRSS: Instagram, Facebook y editor IA de fotos y vídeos; CI otra vez en marcha

### Cambiado
- CI otra vez en marcha (lockfile) y migraciones con versión propia ([#31](https://github.com/restcasatomascrevillent/admin-casatomas/pull/31))

### Otros
- Instagram, Facebook y editor IA de fotos y vídeos ([#27](https://github.com/restcasatomascrevillent/admin-casatomas/pull/27))

## [1.2.0] - 2026-11-09

Objetivo: Puntuaciones Parker con fuente por añada y búsqueda desde la foto de la etiqueta

### Cambiado
- Parker: migración Parker con versión propia (20261118103000) ([#32](https://github.com/restcasatomascrevillent/admin-casatomas/pull/32))

### Otros
- Puntuaciones con fuente por añada, revisión de la carta y búsqueda desde la foto de la etiqueta ([#26](https://github.com/restcasatomascrevillent/admin-casatomas/pull/26))

## [1.1.0] - 2026-11-09

Objetivo: Super Admin › Logs: actividad de la web, incidencias en Linear y estadísticas de comportamiento

### Añadido
- Super Admin › Logs: actividad de la web, incidencias en Linear y estadísticas de comportamiento ([#28](https://github.com/restcasatomascrevillent/admin-casatomas/pull/28))

## [1.0.0] - 2026-11-09

Objetivo: Primera release 1.x: proceso de releases y carta impresa con una sección por cara

Primera versión de la serie 1.x. Producción estaba en v0.403.

### Añadido
- Releases: publicar solo los cambios elegidos, con versiones 1.x ([#24](https://github.com/restcasatomascrevillent/admin-casatomas/pull/24))
- Carta impresa: una sección por cara en A4 y A5 (platos y vinos) ([#25](https://github.com/restcasatomascrevillent/admin-casatomas/pull/25))
