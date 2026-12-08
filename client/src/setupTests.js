import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// Vitest globals are off, so Testing Library's automatic cleanup is not registered.
afterEach(cleanup);
// jsdom does not implement object URLs, which the photo preview uses.
URL.createObjectURL ??= () => 'blob:preview';
URL.revokeObjectURL ??= () => {};
