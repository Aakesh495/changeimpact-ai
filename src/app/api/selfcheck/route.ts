import { NextResponse } from 'next/server';
import { buildSelfCheckReport } from '@/engines/selfcheck';
import { createRequestId, okEnvelope, toSafeErrorPayload } from '@/lib/validation';

export async function GET(): Promise<NextResponse> {
  const requestId = createRequestId();
  const startedAt = Date.now();

  try {
    const report = buildSelfCheckReport();
    return NextResponse.json(okEnvelope(report, requestId, Date.now() - startedAt), {
      status: 200,
    });
  } catch (error) {
    const safe = toSafeErrorPayload(error, requestId);
    return NextResponse.json(safe.body, { status: safe.status });
  }
}
