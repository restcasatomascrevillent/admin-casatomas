// Sustituto de `npm:@anthropic-ai/sdk@…` para vitest (alias en vitest.config.ts).
// Vite no resuelve especificadores `npm:` de Deno; los tests de vitest cargan
// las Edge Functions con el interruptor en OpenAI (por defecto), así que nunca
// llegan a crear el cliente de Anthropic. La ruta de Claude se prueba con el
// SDK real en Deno: supabase/functions/_shared/ia/__tests__/cliente_test.ts.
class APIError extends Error {
  status: number | undefined;
  constructor(status?: number, message = "APIError") {
    super(message);
    this.status = status;
  }
}

export default class Anthropic {
  static APIError = APIError;
  constructor() {
    throw new Error("El SDK de Anthropic no está disponible en vitest (usa los tests de Deno)");
  }
}
