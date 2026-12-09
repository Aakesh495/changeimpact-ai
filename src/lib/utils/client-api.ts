export interface ClientApiEnvelope<TData, TMeta = Record<string, unknown>> {
  ok: boolean;
  data?: TData;
  error?: {
    code?: string;
    message?: string;
    retryable?: boolean;
  };
  meta?: TMeta;
}

export interface ClientApiResult<TData, TMeta = Record<string, unknown>> {
  ok: boolean;
  status: number;
  data?: TData;
  errorCode?: string;
  errorMessage?: string;
  meta?: TMeta;
}

/**
 * Safe client fetch helper that parses JSON envelopes and degrades cleanly when
 * upstream proxies or servers return non-JSON bodies.
 */
export async function fetchApiEnvelope<TData, TMeta = Record<string, unknown>>(
  url: string,
  init?: RequestInit,
  fallbackError = 'Request failed.',
): Promise<ClientApiResult<TData, TMeta>> {
  const response = await fetch(url, init);
  let parsed: ClientApiEnvelope<TData, TMeta> | null = null;

  try {
    parsed = (await response.json()) as ClientApiEnvelope<TData, TMeta>;
  } catch {
    parsed = null;
  }

  if (!response.ok || !parsed?.ok || parsed.data === undefined) {
    return {
      ok: false,
      status: response.status,
      errorCode: parsed?.error?.code,
      errorMessage: parsed?.error?.message ?? `${fallbackError} (HTTP ${response.status})`,
      meta: parsed?.meta,
    };
  }

  return {
    ok: true,
    status: response.status,
    data: parsed.data,
    meta: parsed.meta,
  };
}
