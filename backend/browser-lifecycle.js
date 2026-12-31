// Node's exitHandler awaits client.destroy(). Puppeteer's own signal handlers
// would race it and force-kill Chromium before the profile has been flushed.
export const browserLifecycleOptions = Object.freeze({
  handleSIGINT: false,
  handleSIGTERM: false,
  handleSIGHUP: false
});
