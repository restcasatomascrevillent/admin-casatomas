# Rappels por proveedor

Un **rappel** es la bonificación que da un proveedor cuando se llega a un volumen de compras
acordado en un periodo: «3 % si paso de 20.000 € este año», «500 € al llegar a 5.000 litros de
cerveza». No rebaja la factura: se cobra al cerrar el periodo (normalmente como abono).

Desde el 12/12/2026 (migración `20261230100000_proveedores_rappels`) se configuran en el panel y el
chat de Facturas los usa.

## Dónde se configuran

Facturas › Proveedores (o la ficha de un proveedor en Compras) › editar el proveedor › **Rappels**.
Hace falta permiso de edición en Facturas; con solo lectura no se ve el editor del proveedor.

| Campo | Qué es |
|---|---|
| Nombre | Cómo lo llama el chat («Rappel 2026») |
| Desde / Hasta | El periodo (como mucho 3 años). Por defecto, el año natural |
| Se mide por | Importe comprado (€ sin IVA), litros o kilos |
| Cuenta | Todo lo que se le compra, o solo una familia del catálogo (Bebidas, Cervezas…) |
| El premio es | Un porcentaje de lo comprado o un importe fijo |
| Objetivos | De 1 a 6 tramos: «al llegar a X, premio Y». Cada tramo más alto da más premio |
| Activo | Pausado no se borra, pero el chat deja de usarlo |

Debajo de cada rappel se ve cómo va: lo acumulado, el tramo ya alcanzado, lo que falta para el
siguiente y, si lleva al menos 14 días, dónde se acabaría al ritmo actual.

## Qué cuenta como «comprado»

- **Importe, todo el proveedor:** la base sin IVA de sus facturas y de sus albaranes sin factura del
  periodo (un albarán facturado ya va en su factura).
- **Litros, kilos o una familia:** las líneas de la vista `volumen_lineas` (ver [VOLUMENES.md](VOLUMENES.md)): no
  cuentan servicios, limpieza ni menaje, y las líneas que no se pueden pasar a litros o kilos se
  avisan (`lineas_sin_convertir`).
- **Proyección:** el ritmo se mide hasta la última compra registrada, porque los documentos se suben
  con retraso.

## Qué dice el chat

- **Precio de un producto** (`compras_producto`, `historial_precios`): primero el precio de
  factura, como siempre, y debajo una línea por rappel vigente del proveedor:
  «Si se cumple el rappel «Rappel 2026» (3 % al llegar a 20.000 € antes del 31/12/2026; llevas
  18.500 €, faltan 1.500 €): te saldría a 11,64 € en vez de 12,00 €». Si el tramo ya está
  alcanzado dice «te sale a…», y si hay otro por encima, a cuánto subiría.
- **«¿Cómo voy con el rappel de X?»** (herramienta `rappels`): objetivo, acumulado, lo que falta y
  la proyección.

Las cifras las calcula el programa (`supabase/functions/chat-facturas/rappel.ts`), no el modelo:
el resultado de la consulta lleva un bloque `rappel` con las frases ya hechas.

Un rappel limitado a una familia solo sale en los productos de esa familia. Con premio fijo
(«500 €») se usa el porcentaje que supone sobre lo comprado.

## Piezas

| Pieza | Dónde |
|---|---|
| Tabla, cálculo y RPC | `supabase/migrations/20261230100000_proveedores_rappels.sql` (vuelta atrás en `supabase/rollbacks/`) |
| Pruebas de base de datos | `npm run test:proveedores-rappels:db` (PGlite) |
| Chat | `supabase/functions/chat-facturas/rappel.ts`, `bucle.ts` (`rappelDeResultado`), herramienta `rappels` en `herramientas.ts` |
| Panel | `src/components/facturas/productos/RappelsProveedor.tsx`, `src/lib/facturas/rappels.ts`, `src/hooks/useProveedores.ts` |

Al fusionar dos proveedores, los rappels del que desaparece pasan al que queda.
