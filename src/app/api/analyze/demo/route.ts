import { NextResponse } from 'next/server';
import { analyzeCodeSnapshotPair } from '@/engines/pipeline';
import { getDemoScenario } from '@/lib/fixtures/demo-scenario';
import { analyzeRateLimiter, getClientKeyFromHeaders } from '@/lib/limits/rate-limit';
import {
  AnalyzeDemoRequestSchema,
  AppError,
  createRequestId,
  okEnvelope,
  toSafeErrorPayload,
} from '@/lib/validation';

export async function POST(request: Request): Promise<NextResponse> {
  const requestId = createRequestId();
  const startedAt = Date.now();

  try {
    analyzeRateLimiter.check(getClientKeyFromHeaders(request.headers));

    let raw: unknown = {};
    const text = await request.text();
    if (text.trim().length > 0) {
      try {
        raw = JSON.parse(text);
      } catch {
        throw new AppError('VALIDATION_ERROR', 'Invalid JSON request body.', 400);
      }
    }

    const parsed = AnalyzeDemoRequestSchema.parse(raw);
    const snapshot = getDemoScenario(parsed.scenarioId ?? 'polyglot-auth-billing-change');
    const report = await analyzeCodeSnapshotPair(snapshot, {
      includeAiExplanation: parsed.includeAiExplanation ?? true,
    });

    return NextResponse.json(okEnvelope(report, requestId, Date.now() - startedAt), {
      status: 200,
    });
  } catch (error) {
    const safe = toSafeErrorPayload(error, requestId);
    return NextResponse.json(safe.body, { status: safe.status });
  }
}
