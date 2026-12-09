import { NextResponse } from 'next/server';
import { LANGUAGE_CAPABILITY_REGISTRY } from '@/engines/language-detection/registry';
import {
  createRequestId,
  LanguagesResponseDataSchema,
  okEnvelope,
  toSafeErrorPayload,
} from '@/lib/validation';

export async function GET(): Promise<NextResponse> {
  const requestId = createRequestId();
  const startedAt = Date.now();

  try {
    const payload = LanguagesResponseDataSchema.parse({
      languages: LANGUAGE_CAPABILITY_REGISTRY,
    });
    return NextResponse.json(okEnvelope(payload, requestId, Date.now() - startedAt), {
      status: 200,
    });
  } catch (error) {
    const safe = toSafeErrorPayload(error, requestId);
    return NextResponse.json(safe.body, { status: safe.status });
  }
}
