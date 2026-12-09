import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';

vi.mock('server-only', () => {
  if (typeof window !== 'undefined') {
    throw new Error(
      'This module cannot be imported from a Client Component module. It should only be used from a Server Component.',
    );
  }
  return {};
});

if (typeof window !== 'undefined' && typeof window.ResizeObserver === 'undefined') {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  window.ResizeObserver = ResizeObserverStub;
}
