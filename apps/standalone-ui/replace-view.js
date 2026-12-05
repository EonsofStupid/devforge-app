/* Local presentation only: all edits and decisions are enforced by the host. */
globalThis.DevForgeReplaceView = {
  create(request) {
    const el = id => document.getElementById(`replace-${id}`);
    const dialog = el('dialog');
    let active, fileIndex = 0, shownPreview, busy = false, dirty = false;
    const post = (path, body) => request(`/replace/${path}`, { method: 'POST', body: JSON.stringify(body) });
    function message(value) { el('status').textContent = value; }
    function updateButtons() {
      const preview = active?.preview;
      el('preview').disabled = busy;
      el('apply').disabled = busy || dirty || !preview || preview.incomplete || preview.skipped > 0 || !preview.files.length;
      el('confirm-apply').disabled = busy || dirty;
      for (const name of ['query', 'value', 'scope']) el(name).disabled = busy;
    }
    async function showFile(index) {
      if (!active?.preview || index < 0 || index >= active.preview.files.length) return;
      fileIndex = index; const requestId = active.requestId, previewId = active.preview.id;
      try {
        const { file } = await post('file', { requestId, index });
        if (!active || active.requestId !== requestId || active.preview?.id !== previewId || index !== fileIndex) return;
        el('path').textContent = file.path; el('position').textContent = `File ${index + 1} of ${active.preview.files.length}`;
        el('before').textContent = file.before; el('after').textContent = file.after;
        el('prev').disabled = index === 0; el('next').disabled = index + 1 >= active.preview.files.length;
        [...el('files').children].forEach((node, i) => node.setAttribute('aria-current', i === index ? 'true' : 'false'));
      } catch (error) { message(error.message); }
    }
    function present(next) {
      if (!next) { active = undefined; shownPreview = undefined; if (dialog.open && !busy) dialog.close(); return; }
      if (!active || active.requestId !== next.requestId) {
        dirty = false; shownPreview = undefined;
        el('query').value = next.terms.query; el('value').value = next.terms.replacement; el('scope').value = next.terms.scope;
        el('results').hidden = true; el('confirm').hidden = true; message('Previewing scans this project. Nothing changes until you approve.');
      }
      active = next;
      el('project').textContent = next.project || 'Open project';
      if (!dialog.open) dialog.showModal();
      const preview = next.preview;
      if (preview && preview.id !== shownPreview) {
        shownPreview = preview.id; dirty = false; el('results').hidden = false; el('confirm').hidden = true;
        const warning = preview.incomplete || preview.skipped ? ' The scan is incomplete; narrow the scope before applying.' : '';
        el('summary').textContent = `${preview.matches} matches in ${preview.files.length} files. ${preview.excluded} binary, unsupported or private files excluded.${warning}`;
        el('files').replaceChildren();
        preview.files.forEach((file, index) => { const button = document.createElement('button'); button.type = 'button'; button.textContent = `${file.path} · ${file.count}`; button.addEventListener('click', () => void showFile(index)); el('files').append(button); });
        if (preview.files.length) void showFile(0); else { el('path').textContent = 'No matches'; el('before').textContent = ''; el('after').textContent = ''; }
        message('Preview ready. Review each file, or change the terms and preview again.');
      }
      updateButtons();
    }
    async function preview() {
      if (!active || busy) return;
      busy = true; updateButtons(); message('Scanning the project…');
      try { const result = await post('preview', { requestId: active.requestId, terms: { query: el('query').value, replacement: el('value').value, scope: el('scope').value } }); present(result.active); }
      catch (error) { message(error.message); }
      finally { busy = false; updateButtons(); }
    }
    async function cancel() {
      if (!active || busy) return;
      busy = true; updateButtons();
      try { await post('cancel', { requestId: active.requestId }); active = undefined; dialog.close(); }
      catch (error) { message(error.message); }
      finally { busy = false; updateButtons(); }
    }
    for (const name of ['query', 'value', 'scope']) el(name).addEventListener('input', () => { dirty = true; el('confirm').hidden = true; message('Terms changed. Refresh the preview before applying.'); updateButtons(); });
    el('preview').addEventListener('click', () => void preview());
    el('prev').addEventListener('click', () => void showFile(fileIndex - 1));
    el('next').addEventListener('click', () => void showFile(fileIndex + 1));
    el('apply').addEventListener('click', () => { if (!active?.preview || dirty) return; el('confirm-text').textContent = `Apply ${active.preview.matches} replacements in ${active.preview.files.length} files?`; el('confirm').hidden = false; });
    el('keep').addEventListener('click', () => { el('confirm').hidden = true; });
    el('confirm-apply').addEventListener('click', async () => {
      if (!active || busy || dirty) return; busy = true; updateButtons(); message('Checking and applying…');
      try { const result = await post('apply', { requestId: active.requestId }); active = undefined; dialog.close(); document.getElementById('home-status').textContent = result.status === 'applied' ? `Applied ${result.matches} replacements in ${result.files} files. Save in VS Code when ready.` : 'The editor could not verify all changes. Inspect the files.'; }
      catch (error) { message(error.message); el('confirm').hidden = true; dirty = true; }
      finally { busy = false; updateButtons(); }
    });
    el('close').addEventListener('click', () => void cancel()); el('cancel').addEventListener('click', () => void cancel());
    dialog.addEventListener('cancel', event => { event.preventDefault(); void cancel(); });
    return { present };
  }
};
