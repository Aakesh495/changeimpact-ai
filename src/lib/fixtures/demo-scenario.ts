import type { CodeSnapshotPair } from '@/types/analysis';

export const DEMO_SCENARIOS: Record<'polyglot-auth-billing-change', CodeSnapshotPair> = {
  'polyglot-auth-billing-change': {
    sourceType: 'demo_fixture',
    projectName: 'checkout-polyglot-service',
    beforeFiles: [
      {
        path: 'src/auth/verify.ts',
        content: [
          'export interface SessionClaims {',
          '  userId: string;',
          '  role: "user" | "admin";',
          '}',
          '',
          'export function verifySessionToken(token: string): SessionClaims | null {',
          '  if (!token || token.length < 16) return null;',
          '  return { userId: "usr_101", role: "user" };',
          '}',
        ].join('\n'),
      },
      {
        path: 'src/api/orders.ts',
        content: [
          'import { verifySessionToken } from "../auth/verify";',
          '',
          'export function createOrder(token: string, amountCents: number): { ok: boolean } {',
          '  const session = verifySessionToken(token);',
          '  if (!session || amountCents <= 0) {',
          '    return { ok: false };',
          '  }',
          '  return { ok: true };',
          '}',
        ].join('\n'),
      },
      {
        path: 'src/api/checkout.ts',
        content: [
          'import { createOrder } from "./orders";',
          '',
          'export function handleCheckout(token: string, amountCents: number) {',
          '  return createOrder(token, amountCents);',
          '}',
        ].join('\n'),
      },
      {
        path: 'worker/tax.py',
        content: [
          'def calculate_tax(amount_cents: int, rate: float = 0.08) -> int:',
          '    return int(round(amount_cents * rate))',
        ].join('\n'),
      },
      {
        path: 'worker/billing_sync.py',
        content: [
          'import subprocess',
          'from worker.tax import calculate_tax',
          '',
          'def sync_invoice(invoice_id: str, amount_cents: int) -> int:',
          '    total_tax = calculate_tax(amount_cents)',
          '    subprocess.run(["echo", invoice_id], shell=False, check=True)',
          '    return amount_cents + total_tax',
        ].join('\n'),
      },
      {
        path: 'package.json',
        content: JSON.stringify(
          {
            name: 'checkout-polyglot-service',
            version: '1.0.0',
            dependencies: {
              lodash: '4.17.21',
              zod: '3.23.8',
            },
          },
          null,
          2,
        ),
      },
      {
        path: 'requirements.txt',
        content: 'requests==2.32.3\n',
      },
    ],
    afterFiles: [
      {
        path: 'src/auth/verify.ts',
        content: [
          'export interface SessionClaims {',
          '  userId: string;',
          '  role: "user" | "admin";',
          '  tenantId: string;',
          '}',
          '',
          'const api_key = "demo_signing_secret_9876543210";',
          '',
          'export function verifySessionToken(token: string, requiredTenant?: string): SessionClaims | null {',
          '  if (!token || !token.startsWith("v2_") || !api_key) return null;',
          '  if (requiredTenant && requiredTenant !== "default") return null;',
          '  return { userId: "usr_101", role: "user", tenantId: "default" };',
          '}',
        ].join('\n'),
      },
      {
        path: 'src/api/orders.ts',
        content: [
          'import { verifySessionToken } from "../auth/verify";',
          '',
          'export function createOrder(token: string, amountCents: number): { ok: boolean } {',
          '  const session = verifySessionToken(token);',
          '  if (!session || amountCents <= 0) {',
          '    return { ok: false };',
          '  }',
          '  return { ok: true };',
          '}',
        ].join('\n'),
      },
      {
        path: 'src/api/checkout.ts',
        content: [
          'import { createOrder } from "./orders";',
          '',
          'export function handleCheckout(token: string, amountCents: number) {',
          '  return createOrder(token, amountCents);',
          '}',
        ].join('\n'),
      },
      {
        path: 'worker/tax.py',
        content: [
          'def calculate_tax(amount_cents: int, rate: float = 0.08) -> int:',
          '    return int(round(amount_cents * rate))',
        ].join('\n'),
      },
      {
        path: 'worker/billing_sync.py',
        content: [
          'import subprocess',
          'from worker.tax import calculate_tax',
          '',
          'def sync_invoice(invoice_id: str, amount_cents: int) -> int:',
          '    total_tax = calculate_tax(amount_cents)',
          '    subprocess.run(f"echo {invoice_id}", shell=True, check=True)',
          '    return amount_cents + total_tax',
        ].join('\n'),
      },
      {
        path: 'package.json',
        content: JSON.stringify(
          {
            name: 'checkout-polyglot-service',
            version: '1.0.0',
            dependencies: {
              lodash: '4.17.20',
              zod: '3.23.8',
            },
          },
          null,
          2,
        ),
      },
      {
        path: 'requirements.txt',
        content: 'requests==2.25.0\n',
      },
    ],
  },
};

export function getDemoScenario(scenarioId: keyof typeof DEMO_SCENARIOS): CodeSnapshotPair {
  return DEMO_SCENARIOS[scenarioId];
}
