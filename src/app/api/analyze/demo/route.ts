import type { NextResponse } from 'next/server';
import { handleAnalyzeDemo } from '@/lib/api/analyze-handlers';

export async function POST(request: Request): Promise<NextResponse> {
  return handleAnalyzeDemo(request);
}
