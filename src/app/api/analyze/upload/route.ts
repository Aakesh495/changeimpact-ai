import type { NextResponse } from 'next/server';
import { handleAnalyzeUpload } from '@/lib/api/analyze-handlers';

export async function POST(request: Request): Promise<NextResponse> {
  return handleAnalyzeUpload(request);
}
