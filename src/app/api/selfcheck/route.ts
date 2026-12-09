import { NextResponse } from 'next/server';
import { buildSelfCheckReportAsync } from '@/engines/selfcheck';
import { createRequestId, okEnvelope, toSafeErrorPayload } from '@/lib/validation';

export async function GET(request: Request): Promise<NextResponse> {
  const requestId = createRequestId();
  const startedAt = Date.now();

  try {
    const parsedUrl = new URL(request.url);
    const verifyParam = parsedUrl.searchParams.get('verify');
    const verifyLive = verifyParam === 'live';
    const verifyE2E = verifyParam === 'e2e';

    const report = await buildSelfCheckReportAsync({ verifyLive, verifyE2E });
    return NextResponse.json(okEnvelope(report, requestId, Date.now() - startedAt), {
      status: 200,
    });
  } catch (error) {
    const safe = toSafeErrorPayload(error, requestId);
    return NextResponse.json(safe.body, { status: safe.status });
  }
}
