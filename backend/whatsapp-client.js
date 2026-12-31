import { createRequire } from 'node:module';
import { mkdir, mkdtemp, rename, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createExposeFunctionIfAbsent } from './page-bindings.js';
import { retryAfterNavigation } from './navigation-retry.js';

const require = createRequire(import.meta.url);
// Install before Client.js captures the helper. Keep this compatibility fix
// in project code so npm install does not erase it.
const puppeteerHelpers = require('whatsapp-web.js/src/util/Puppeteer.js');
puppeteerHelpers.exposeFunctionIfAbsent = createExposeFunctionIfAbsent();

const whatsapp = require('whatsapp-web.js');

class SinglePageLocalAuth extends whatsapp.LocalAuth {
  // Called only after Chrome closes. Keep a private recovery copy instead of
  // restoring credentials that WhatsApp already rejected on every restart.
  async archiveRejectedSession() {
    if (!this.userDataDir) return;
    const root = join(this.dataPath, 'rejected');
    await mkdir(root, { recursive: true, mode: 0o700 });
    const archive = await mkdtemp(join(root, 'session-'));
    try {
      await rename(this.userDataDir, join(archive, 'profile'));
    } catch (error) {
      await rmdir(archive);
      if (error.code !== 'ENOENT') throw error;
    }
  }

  async afterBrowserInitialized() {
    await super.afterBrowserInitialized();
    // Chrome can restore tabs from the persistent profile. A second WhatsApp
    // tab takes over the session and leaves the bot's page on "Use here".
    // This hook runs after Client selects pupPage, before it navigates to WA.
    const { pupBrowser, pupPage } = this.client;
    for (const page of await pupBrowser.pages()) {
      if (page === pupPage || page.isClosed()) continue;
      let origin;
      try {
        origin = new URL(page.url()).origin;
      } catch {
        continue;
      }
      if (origin === 'https://web.whatsapp.com') {
        await page.close();
        console.warn('Aba duplicada do WhatsApp fechada antes da inicialização.');
      }
    }
  }
}

class NavigationResilientClient extends whatsapp.Client {
  closing = false;

  async destroy() {
    this.closing = true;
    return super.destroy();
  }

  // The service restarts on disconnect. Do not let the library's navigation
  // callback delete/reinitialize authentication while destroy closes Chrome.
  _registerFramenavigatedHandler() {
    if (this._framenavigatedRegistered) return;
    this._framenavigatedRegistered = true;
    const page = this.pupPage;
    page.on('framenavigated', frame => {
      void this.handleNavigation(page, frame).catch(error => {
        if (!this.closing) this.emit('error', error);
      });
    });
  }

  async handleNavigation(page, frame) {
    if (this.closing || page !== this.pupPage || frame.parentFrame() !== null) return;
    const isLogout = frame.url().includes('post_logout=1') || this.lastLoggedOut;
    if (isLogout) {
      this.emit('disconnected', 'LOGOUT');
      if (this.closing) return;
      await this.authStrategy.logout();
      if (this.closing || page !== this.pupPage) return;
      await this.authStrategy.beforeBrowserInitialized();
      await this.authStrategy.afterBrowserInitialized();
      this.lastLoggedOut = false;
    }
    if (this.closing || page !== this.pupPage) return;
    const available = await page.evaluate(() => typeof window.WWebJS !== 'undefined');
    if (this.closing || page !== this.pupPage || (!isLogout && available)) return;
    await this.inject();
  }

  async inject() {
    if (this.closing) return;
    return retryAfterNavigation(() => super.inject(), {
      onRetry: attempt => console.warn(`WhatsApp Web navegou durante inicialização; nova tentativa ${attempt}.`)
    });
  }
}

export default { ...whatsapp, Client: NavigationResilientClient, LocalAuth: SinglePageLocalAuth };
