import { describe, expect, it } from 'vitest';
import { GET } from '@/app/api/languages/route';
import { LanguagesResponseDataSchema, createSuccessEnvelopeSchema } from '@/lib/validation';

const LanguagesEnvelopeSchema = createSuccessEnvelopeSchema(LanguagesResponseDataSchema);

describe('GET /api/languages', () => {
  it('returns the full Capability Registry matching the shared Zod schema', async () => {
    const res = await GET();
    expect(res.status).toBe(200);

    const json = LanguagesEnvelopeSchema.parse(await res.json());
    const byId = new Map(json.data.languages.map((l) => [l.languageId, l]));

    expect(byId.get('typescript')?.tier).toBe('deep_ast');
    expect(byId.get('typescript')?.callRelationshipAnalysis).toBe('ast_call_graph');
    expect(byId.get('javascript')?.tier).toBe('deep_ast');
    expect(byId.get('python')?.tier).toBe('partial_structural');
    expect(byId.get('unknown')?.tier).toBe('unsupported');
  });
});
