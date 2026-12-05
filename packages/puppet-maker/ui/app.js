import { initTester, setTesterScope, selectTesterPuppet } from './tester.js';
import { initImporter, showImporter, importFile } from './importer.js';

const MODE_KEY = 'puppetMaker.mode';

export function setMode(mode) {
  const importer = mode === 'importer';
  document.getElementById('tester').hidden = importer;
  document.getElementById('importer').hidden = !importer;
  document.getElementById('scopeTabs').hidden = importer;
  document.getElementById('modeTester').classList.toggle('active', !importer);
  document.getElementById('modeImporter').classList.toggle('active', importer);
  sessionStorage.setItem(MODE_KEY, mode);
  if (importer) showImporter();
}

for (const btn of document.querySelectorAll('.mode')) {
  btn.addEventListener('click', () => setMode(btn.dataset.mode));
}
for (const btn of document.querySelectorAll('#scopeTabs .tab')) {
  btn.addEventListener('click', () => setTesterScope(btn.dataset.scope));
}

initImporter({
  onSaved: (puppetId) => {
    // Saving writes into data/, which triggers a hot reload; remember what to show.
    sessionStorage.setItem('puppetMaker.selectPuppet', puppetId);
    sessionStorage.setItem(MODE_KEY, 'tester');
    selectTesterPuppet(puppetId);
    setMode('tester');
  },
});
initTester({
  onImportFile: (file) => {
    setMode('importer');
    importFile(file);
  },
});

const pending = sessionStorage.getItem('puppetMaker.selectPuppet');
if (pending) {
  sessionStorage.removeItem('puppetMaker.selectPuppet');
  selectTesterPuppet(pending);
}
const wantsImporter = new URLSearchParams(location.search).has('import');
setMode(wantsImporter || sessionStorage.getItem(MODE_KEY) === 'importer' ? 'importer' : 'tester');
