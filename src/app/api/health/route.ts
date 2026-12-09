import { NextResponse } from 'next/server';
import { getEnvPresence } from '@/lib/env';
import {
  createRequestId,
  HealthResponseDataSchema,
  okEnvelope,
  toSafeErrorPayload,
} from '@/lib/validation';

export async function GET(): Promise<NextResponse> {
  const requestId = createRequestId();
  const startedAt = Date.now();

  try {
    const capabilities = getEnvPresence();
    const payload = HealthResponseDataSchema.parse({
      status: 'healthy',
      version: '0.1.0',
      timestamp: new Date().toISOString(),
      capabilities,
    });

    return NextResponse.json(okEnvelope(payload, requestId, Date.now() - startedAt), {
      status: 200,
    });
  } catch (error) {
    const safe = toSafeErrorPayload(error, requestId);
    return NextResponse.json(safe.body, { status: safe.status });
  }
}
