const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const net = require('node:net');
const root = process.env.DEVFORGE_VSCODE_DEV_ROOT;
if (!root) throw new Error('Set DEVFORGE_VSCODE_DEV_ROOT to the built, patched Code - OSS checkout');
const { chromium } = require(path.join(root, 'node_modules/playwright'));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const availablePort = requested => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once('error', reject);
  server.listen(requested || 0, '127.0.0.1', () => {
    const port = server.address().port;
    server.close(error => error ? reject(error) : resolve(port));
  });
});
(async () => {
  fs.mkdirSync('work', { recursive: true });
  const testRoot = fs.mkdtempSync(path.resolve('work/native-review-visual-'));
  const workspace = path.join(testRoot, 'project');
  const packaged = process.env.DEVFORGE_TEST_PACKAGED === '1';
  const portable = path.join(testRoot, 'portable');
  const profile = packaged ? path.join(portable, 'user-data') : path.join(testRoot, 'profile');
  fs.mkdirSync(workspace);
  const archive = path.join(testRoot, 'project.tar');
  execFileSync('git', ['archive', 'HEAD', '-o', archive]);
  execFileSync('tar', ['-xf', archive, '-C', workspace]);
  fs.mkdirSync(path.join(profile, 'User'), { recursive: true });
  fs.writeFileSync(path.join(profile, 'User/settings.json'), JSON.stringify({ 'window.dialogStyle': 'custom', ...(process.env.DEVFORGE_TEST_THEME ? { 'workbench.colorTheme': process.env.DEVFORGE_TEST_THEME } : {}) }));
  const readmePath = path.join(workspace, 'README.md');
  const beforeReadme = fs.readFileSync(readmePath, 'utf8');
  const port = await availablePort(process.env.DEVFORGE_UI_TEST_PORT ? Number(process.env.DEVFORGE_UI_TEST_PORT) : 0);
  const executable = process.env.DEVFORGE_VSCODE_EXECUTABLE || path.join(root, '.build/electron/Code - OSS.exe');
  const env = { ...process.env };
  if (packaged) { delete env.VSCODE_DEV; delete env.NODE_ENV; env.VSCODE_PORTABLE = portable; }
  else { env.VSCODE_DEV = '1'; env.NODE_ENV = 'development'; }
  const editorLog = fs.openSync(path.join(testRoot, 'editor.log'), 'w');
  const proc = spawn(executable, [...(packaged ? [] : [root]), workspace, '--new-window', '--skip-welcome', '--skip-release-notes', '--disable-workspace-trust', `--remote-debugging-port=${port}`, '--user-data-dir=' + profile, '--extensions-dir=' + path.join(testRoot, 'extensions'), ...(packaged ? [] : ['--extensionDevelopmentPath=' + path.resolve('apps/vscode-extension')])], { env, stdio: ['ignore', editorLog, editorLog], windowsHide: true });
  let exited;
  proc.on('exit', (code, signal) => { exited = { code, signal }; });
  let browser;
  try {
    for (let i = 0; i < 100 && !browser && !exited; i++) { try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); } catch { await wait(500); } }
    if (!browser) throw new Error(`Editor did not start (${JSON.stringify(exited)}); see ${path.join(testRoot, 'editor.log')}`);
    await wait(15000);
    const pages = browser.contexts().flatMap(context => context.pages());
    const page = pages.find(item => item.url().includes(packaged ? 'workbench.html' : 'workbench-dev.html'));
    if (!page) throw new Error('Editor workbench did not appear');
    await page.keyboard.press('Control+Shift+H'); await wait(1500);
    await page.getByPlaceholder('Search', { exact: true }).fill('DevForge');
    await page.getByPlaceholder('Replace', { exact: true }).fill('DevForge_Review_Test');
    await page.getByPlaceholder('Search', { exact: true }).press('Enter');
    await wait(5000);
    await page.keyboard.press('Control+Shift+P'); await wait(500);
    await page.keyboard.type('DevForge: Review Current VS Code Search'); await wait(1000); await page.keyboard.press('Enter');
    let reviewPage, reviewFrame;
    for (let attempt = 0; attempt < 120 && !reviewFrame; attempt++) {
      reviewPage = browser.contexts().flatMap(context => context.pages()).find(item => item.url() === 'about:blank');
      reviewFrame = reviewPage?.frames().find(frame => frame.url().includes('fake.html'));
      if (!reviewFrame) await wait(500);
    }
    if (!reviewPage || !reviewFrame) throw new Error('Review content did not open in a separate window');
    await reviewFrame.getByRole('heading', { name: 'Review your changes' }).waitFor({ timeout: 60000 });
    const allMode = process.env.DEVFORGE_CHECK_ALL === '1';
    const names = await reviewFrame.locator('nav.files button').allTextContents();
    if (!names.length) throw new Error('No native search results were presented');
    const contents = new Map(names.map(name => { const nameOnly = name.replace(/ · \d+$/, ''); return [nameOnly, fs.readFileSync(path.join(workspace, nameOnly), 'utf8')]; }));
    await reviewPage.screenshot({ path: path.join(testRoot, 'preview.png') });
    if (allMode) await reviewFrame.getByRole('button', { name: 'Replace all reviewed files…' }).click();
    else { await reviewFrame.getByRole('button', { name: /^README\.md ·/ }).click(); await reviewFrame.getByRole('button', { name: 'Replace in this file…' }).click(); }
    await wait(2000);
    if (fs.readFileSync(readmePath, 'utf8') !== beforeReadme) throw new Error('File changed before confirmation');
    let confirmation;
    for (let attempt = 0; attempt < 120 && !confirmation; attempt++) {
      for (const item of browser.contexts().flatMap(context => context.pages())) {
        const candidate = item.locator('.monaco-dialog-box').getByRole('button', { name: process.env.DEVFORGE_CHECK_CANCEL === '1' ? /cancel/i : /replace/i });
        if (await candidate.count().catch(() => 0)) { confirmation = candidate.first(); break; }
      }
      if (!confirmation) await wait(500);
    }
    if (!confirmation) throw new Error('VS Code confirmation was not visible');
    await confirmation.click();
    if (process.env.DEVFORGE_CHECK_CANCEL === '1') {
      await reviewFrame.getByRole('button', { name: 'Replace all reviewed files…' }).waitFor({ state: 'visible', timeout: 30000 });
      for (const [name, content] of contents) if (fs.readFileSync(path.join(workspace, name), 'utf8') !== content) throw new Error(`Cancellation changed ${name}`);
      console.log('PASS normal-editor cancellation left all reviewed files unchanged');
      return;
    }
    try { await reviewFrame.getByText('VS Code completed the replacement. Check the editor for save state.').waitFor({ timeout: 90000 }); }
    catch { throw new Error(`Replacement did not complete: ${(await reviewFrame.locator('body').innerText()).slice(-1000)}`); }
    const afterReadme = fs.readFileSync(readmePath, 'utf8');
    if (afterReadme === beforeReadme || !afterReadme.includes('DevForge_Review_Test')) throw new Error('Approved file did not contain the expected replacement');
    if (allMode) for (const [name, content] of contents) {
      const actual = fs.readFileSync(path.join(workspace, name), 'utf8');
      if (actual !== content.replace(/DevForge/gi, 'DevForge_Review_Test')) throw new Error(`Unexpected replacement result: ${name}`);
    }
    if (!allMode) for (const [name, content] of contents) {
      const actual = fs.readFileSync(path.join(workspace, name), 'utf8');
      const expected = name === 'README.md' ? content.replace(/DevForge/gi, 'DevForge_Review_Test') : content;
      if (actual !== expected) throw new Error(`Unexpected selected-file result: ${name}`);
    }
    console.log(`PASS normal-editor confirmation and ${allMode ? `all ${contents.size} reviewed files` : 'selected-file'} replacement`);
    await reviewPage.screenshot({ path: path.join(testRoot, 'review.png') }).catch(() => {});
  } finally { await browser?.close(); proc.kill(); fs.closeSync(editorLog); }
})().catch(error => { console.error(error); process.exitCode = 1; });
