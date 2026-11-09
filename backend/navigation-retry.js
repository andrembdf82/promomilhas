import { setTimeout } from 'node:timers/promises';

// WhatsApp can navigate while the client is injecting its page bindings.
export async function retryAfterNavigation(action, { attempts = 4, wait = setTimeout, onRetry = () => {} } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await action();
    } catch (error) {
      if (attempt >= attempts || !String(error?.message).includes('Execution context was destroyed')) {
        throw error;
      }
      onRetry(attempt);
      await wait(1500);
    }
  }
}
