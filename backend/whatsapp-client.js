import { createRequire } from 'node:module';
import { createExposeFunctionIfAbsent } from './page-bindings.js';
import { retryAfterNavigation } from './navigation-retry.js';

const require = createRequire(import.meta.url);
// Install before Client.js captures the helper. Keep this compatibility fix
// in project code so npm install does not erase it.
const puppeteerHelpers = require('whatsapp-web.js/src/util/Puppeteer.js');
puppeteerHelpers.exposeFunctionIfAbsent = createExposeFunctionIfAbsent();

const whatsapp = require('whatsapp-web.js');
class NavigationResilientClient extends whatsapp.Client {
  async inject() {
    return retryAfterNavigation(() => super.inject(), {
      onRetry: attempt => console.warn(`WhatsApp Web navegou durante inicialização; nova tentativa ${attempt}.`)
    });
  }
}

export default { ...whatsapp, Client: NavigationResilientClient };
