import type { NextResponse } from 'next/server';
import { handleAnalyzeGithub } from '@/lib/api/analyze-handlers';

export async function POST(request: Request): Promise<NextResponse> {
  return handleAnalyzeGithub(request);
}
