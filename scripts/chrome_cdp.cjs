#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');

const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

function isExecutable(file) {
  if (!file) return false;
  try {
    fs.accessSync(file, process.platform === 'win32' ? fs.constants.F_OK : fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function fromPath(names) {
  const directories = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const extensions = process.platform === 'win32'
    ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';')
    : [''];
  for (const directory of directories) {
    for (const name of names) {
      for (const extension of extensions) {
        const candidate = path.join(directory, name + extension.toLowerCase());
        if (isExecutable(candidate)) return candidate;
        if (process.platform === 'win32') {
          const upper = path.join(directory, name + extension.toUpperCase());
          if (isExecutable(upper)) return upper;
        }
      }
    }
  }
  return null;
}

function findBrowser(explicitPath) {
  const requested = explicitPath || process.env.CHROME_PATH;
  if (requested) {
    const resolved = path.resolve(requested);
    if (isExecutable(resolved)) return resolved;
    const onPath = fromPath([requested]);
    if (onPath) return onPath;
    throw new Error(`Chrome/Chromium not found or not executable: ${requested}. Pass --browser or set CHROME_PATH.`);
  }
  const names = process.platform === 'win32'
    ? ['chrome', 'msedge', 'chromium']
    : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome', 'microsoft-edge'];
  const onPath = fromPath(names);
  if (onPath) return onPath;
  const candidates = process.platform === 'darwin' ? [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    path.join(os.homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
    path.join(os.homedir(), 'Applications/Chromium.app/Contents/MacOS/Chromium'),
  ] : process.platform === 'win32' ? [
    path.join(process.env.PROGRAMFILES || '', 'Google/Chrome/Application/chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || '', 'Google/Chrome/Application/chrome.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Google/Chrome/Application/chrome.exe'),
    path.join(process.env.PROGRAMFILES || '', 'Chromium/Application/chrome.exe'),
    path.join(process.env.PROGRAMFILES || '', 'Microsoft/Edge/Application/msedge.exe'),
  ] : [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
  ];
  const installed = candidates.find(isExecutable);
  if (installed) return installed;
  throw new Error('Chrome/Chromium not found. Install a Chromium browser, pass --browser, or set CHROME_PATH.');
}

class CdpConnection {
  constructor(url) {
    this.url = url;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.socket = null;
  }

  async open() {
    if (typeof WebSocket !== 'function') {
      throw new Error('Node.js 22+ is required for the built-in WebSocket CDP client.');
    }
    this.socket = new WebSocket(this.url);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out connecting to Chrome DevTools.')), 15000);
      this.socket.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      }, {once: true});
      this.socket.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error(`Cannot connect to Chrome DevTools at ${this.url}.`));
      }, {once: true});
    });
    this.socket.addEventListener('message', event => this.receive(event.data));
    this.socket.addEventListener('close', () => this.rejectPending(new Error('Chrome DevTools connection closed.')));
    this.socket.addEventListener('error', () => this.rejectPending(new Error('Chrome DevTools connection failed.')));
    return this;
  }

  receive(data) {
    const message = JSON.parse(typeof data === 'string' ? data : data.toString());
    if (message.id) {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) {
        pending.reject(new Error(`${pending.method}: ${message.error.message}`));
      } else {
        pending.resolve(message.result || {});
      }
      return;
    }
    for (const listener of this.listeners.get(message.method) || []) listener(message);
  }

  send(method, params = {}, sessionId) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`Chrome DevTools is not connected: ${method}`));
    }
    const id = this.nextId++;
    const message = {id, method, params};
    if (sessionId) message.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timed out waiting for ${method}.`));
      }, 120000);
      this.pending.set(id, {method, resolve, reject, timer});
      this.socket.send(JSON.stringify(message));
    });
  }

  on(method, listener) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(listener);
  }

  rejectPending(error) {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }

  close() {
    if (this.socket && this.socket.readyState < WebSocket.CLOSING) this.socket.close();
  }
}

async function waitForDevTools(profile, child, stderr) {
  const file = path.join(profile, 'DevToolsActivePort');
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Chrome exited before CDP started (code ${child.exitCode}). ${stderr()}`);
    }
    try {
      const [port, endpoint] = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/);
      if (port && endpoint) return `ws://127.0.0.1:${port}${endpoint}`;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await delay(50);
  }
  throw new Error(`Timed out waiting for Chrome DevTools. ${stderr()}`);
}

function browserException(details) {
  const exception = details && details.exception;
  const message = exception && (exception.description || exception.value) || details && details.text || 'Browser evaluation failed.';
  return new Error(String(message));
}

class ChromeSession {
  constructor(connection, sessionId, targetId, child, profile) {
    this.connection = connection;
    this.sessionId = sessionId;
    this.targetId = targetId;
    this.child = child;
    this.profile = profile;
    this.closed = false;
    this.eventListeners = {pageError: new Set(), request: new Set()};
    connection.on('Runtime.exceptionThrown', message => {
      if (message.sessionId !== this.sessionId) return;
      const error = browserException(message.params.exceptionDetails);
      for (const listener of this.eventListeners.pageError) listener(error);
    });
    connection.on('Network.requestWillBeSent', message => {
      if (message.sessionId !== this.sessionId) return;
      for (const listener of this.eventListeners.request) listener(message.params.request.url);
    });
  }

  send(method, params = {}) {
    return this.connection.send(method, params, this.sessionId);
  }

  on(event, listener) {
    if (!this.eventListeners[event]) throw new Error(`Unsupported Chrome event: ${event}`);
    this.eventListeners[event].add(listener);
  }

  async setDeviceMetrics(width, height) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile: false, screenWidth: width, screenHeight: height,
    });
  }

  async setReducedMotion() {
    await this.send('Emulation.setEmulatedMedia', {
      features: [{name: 'prefers-reduced-motion', value: 'reduce'}],
    });
  }

  async evaluate(functionOrExpression, args) {
    const expression = typeof functionOrExpression === 'function'
      ? `(${functionOrExpression})(${args === undefined ? '' : JSON.stringify(args)})`
      : functionOrExpression;
    const response = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (response.exceptionDetails) throw browserException(response.exceptionDetails);
    return response.result ? response.result.value : undefined;
  }

  async waitFor(functionOrExpression, args, options = {}) {
    const timeout = options.timeout === undefined ? 30000 : options.timeout;
    const deadline = Date.now() + timeout;
    let lastValue;
    while (Date.now() < deadline) {
      lastValue = await this.evaluate(functionOrExpression, args);
      if (lastValue) return lastValue;
      await delay(50);
    }
    throw new Error(`Timed out waiting in Chrome; last value: ${JSON.stringify(lastValue)}`);
  }

  async waitForDocument(previousTimeOrigin) {
    const deadline = Date.now() + 30000;
    let lastError = null;
    while (Date.now() < deadline) {
      try {
        const loaded = await this.evaluate(previous => performance.timeOrigin !== previous
          && document.readyState === 'complete', previousTimeOrigin);
        if (loaded) return;
      } catch (error) {
        lastError = error;
      }
      await delay(50);
    }
    throw new Error(`Timed out waiting for a new Chrome document.${lastError ? ` ${lastError.message}` : ''}`);
  }

  async navigate(url) {
    const previousTimeOrigin = await this.evaluate(() => performance.timeOrigin);
    const response = await this.send('Page.navigate', {url});
    if (response.errorText) throw new Error(`Cannot open ${url}: ${response.errorText}`);
    await this.waitForDocument(previousTimeOrigin);
  }

  async reload() {
    const previousTimeOrigin = await this.evaluate(() => performance.timeOrigin);
    await this.send('Page.reload', {ignoreCache: true});
    await this.waitForDocument(previousTimeOrigin);
  }

  async click(selector) {
    const point = await this.evaluate(selectorValue => {
      const element = document.querySelector(selectorValue);
      if (!element) throw new Error(`Element not found: ${selectorValue}`);
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height) throw new Error(`Element is not visible: ${selectorValue}`);
      return {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2};
    }, selector);
    await this.send('Input.dispatchMouseEvent', {
      type: 'mousePressed', ...point, button: 'left', clickCount: 1,
    });
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased', ...point, button: 'left', clickCount: 1,
    });
  }

  async screenshot(selector, output) {
    const clip = await this.evaluate(selectorValue => {
      const element = document.querySelector(selectorValue);
      if (!element) throw new Error(`Screenshot element not found: ${selectorValue}`);
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height) throw new Error(`Screenshot element is empty: ${selectorValue}`);
      return {
        x: rect.left + window.scrollX,
        y: rect.top + window.scrollY,
        width: rect.width,
        height: rect.height,
        scale: 1,
      };
    }, selector);
    const result = await this.send('Page.captureScreenshot', {
      format: 'png', fromSurface: true, captureBeyondViewport: false, clip,
    });
    fs.mkdirSync(path.dirname(output), {recursive: true});
    fs.writeFileSync(output, Buffer.from(result.data, 'base64'));
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    try {
      await Promise.race([this.connection.send('Browser.close'), delay(3000)]);
    } catch {
    }
    this.connection.close();
    if (this.child.exitCode === null) {
      const exited = await Promise.race([
        new Promise(resolve => this.child.once('exit', () => resolve(true))),
        delay(3000).then(() => false),
      ]);
      if (!exited && this.child.exitCode === null) this.child.kill('SIGTERM');
    }
    fs.rmSync(this.profile, {recursive: true, force: true});
  }
}

async function launchBrowser({browser, headless = true} = {}) {
  const executable = findBrowser(browser);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'premiere-chrome-profile-'));
  const args = [
    '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-default-apps',
    '--disable-extensions',
    '--disable-features=Translate,MediaRouter',
    '--disable-dev-shm-usage',
    '--allow-file-access-from-files',
    '--window-size=1440,1000',
  ];
  if (headless) args.push('--headless=new');
  args.push('about:blank');
  const child = spawn(executable, args, {stdio: ['ignore', 'ignore', 'pipe']});
  let errors = '';
  child.stderr.on('data', chunk => {
    errors = (errors + chunk.toString()).slice(-8000);
  });
  let spawnError = null;
  child.once('error', error => {
    spawnError = error;
  });
  try {
    const endpoint = await waitForDevTools(profile, child, () => spawnError ? spawnError.message : errors);
    const connection = await new CdpConnection(endpoint).open();
    const {targetId} = await connection.send('Target.createTarget', {url: 'about:blank'});
    const {sessionId} = await connection.send('Target.attachToTarget', {targetId, flatten: true});
    const session = new ChromeSession(connection, sessionId, targetId, child, profile);
    await session.send('Page.enable');
    await session.send('Runtime.enable');
    await session.send('Network.enable');
    await session.setDeviceMetrics(1440, 1000);
    return session;
  } catch (error) {
    if (child.exitCode === null) child.kill('SIGTERM');
    fs.rmSync(profile, {recursive: true, force: true});
    throw error;
  }
}

module.exports = {findBrowser, launchBrowser};
