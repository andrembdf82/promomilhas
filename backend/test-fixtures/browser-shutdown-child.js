import puppeteer from 'puppeteer';
import { browserLifecycleOptions } from '../browser-lifecycle.js';
let browser;
process.on('SIGTERM', async () => {
  await browser.close();
  process.exit(0);
});
browser = await puppeteer.launch({
  ...browserLifecycleOptions,
  headless: true,
  userDataDir: process.argv[2],
  args: ['--no-sandbox', '--disable-setuid-sandbox']
});
await browser.newPage();
process.send('ready');
