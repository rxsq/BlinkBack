const folderInput = document.querySelector('#folder');
const scanButton = document.querySelector('#scan');
const findDriveButton = document.querySelector('#findDrive');
const driveStatus = document.querySelector('#driveStatus');
const status = document.querySelector('#status');
const library = document.querySelector('#library');
const cameraSelect = document.querySelector('#camera');
const dateSelect = document.querySelector('#date');
const feed = document.querySelector('#feed');
const resultCount = document.querySelector('#resultCount');
const pageLabel = document.querySelector('#pageLabel');
const previousButton = document.querySelector('#previous');
const nextButton = document.querySelector('#next');
let currentPage = 1;
let totalPages = 1;

scanButton.addEventListener('click', scan);
findDriveButton.addEventListener('click', findDrive);
folderInput.addEventListener('keydown', event => { if (event.key === 'Enter') scan(); });
cameraSelect.addEventListener('change', () => loadPage(1));
dateSelect.addEventListener('change', () => loadPage(1));
previousButton.addEventListener('click', () => loadPage(currentPage - 1));
nextButton.addEventListener('click', () => loadPage(currentPage + 1));

async function findDrive() {
  findDriveButton.disabled = true;
  setDriveStatus('Checking connected drives…', false);
  try {
    const response = await fetch('/api/discover');
    const data = await response.json();
    if (!response.ok) throw new Error('Could not check connected drives.');
    if (!data.folder) {
      setDriveStatus('No Blink USB found', false);
      status.textContent = 'Connect the Blink USB, then choose Find USB drive again.';
      return;
    }
    folderInput.value = data.folder;
    setDriveStatus('Blink USB found', true);
    await scan();
  } catch (error) {
    setDriveStatus('Drive check failed', false);
    status.textContent = error.message;
  } finally {
    findDriveButton.disabled = false;
  }
}

async function scan() {
  scanButton.disabled = true;
  status.textContent = 'Indexing clips…';
  feed.replaceChildren();
  try {
    const response = await fetch('/api/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folder: folderInput.value })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not scan this folder.');
    folderInput.value = data.folder;
    setDriveStatus('Blink USB connected', true);
    setFilterOptions(data);
    library.hidden = false;
    status.textContent = 'Indexed ' + data.totalCount.toLocaleString() + ' clips in ' + data.folder;
    renderPage(data);
  } catch (error) {
    library.hidden = true;
    status.textContent = error.message;
    setDriveStatus('No drive indexed', false);
  } finally {
    scanButton.disabled = false;
  }
}

async function loadPage(page) {
  const parameters = new URLSearchParams({ page: String(page) });
  if (cameraSelect.value) parameters.set('camera', cameraSelect.value);
  if (dateSelect.value) parameters.set('date', dateSelect.value);
  feed.setAttribute('aria-busy', 'true');
  try {
    const response = await fetch('/api/clips?' + parameters.toString());
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not load this page.');
    renderPage(data);
  } catch (error) {
    status.textContent = error.message;
  } finally {
    feed.removeAttribute('aria-busy');
  }
}

function setFilterOptions(data) {
  cameraSelect.replaceChildren(new Option('All cameras', ''));
  for (const camera of data.cameras) cameraSelect.add(new Option(camera, camera));

  dateSelect.replaceChildren(new Option('All dates', ''));
  for (const date of data.dates) {
    const [year, month, day] = date.split('-').map(Number);
    const label = new Date(year, month - 1, day).toLocaleDateString(undefined, {
      weekday: 'short', month: 'short', day: 'numeric', year: 'numeric'
    });
    dateSelect.add(new Option(label, date));
  }
}

function renderPage(data) {
  currentPage = data.page;
  totalPages = data.totalPages;
  resultCount.textContent = data.totalCount.toLocaleString() + ' clip' + (data.totalCount === 1 ? '' : 's');
  pageLabel.textContent = 'Page ' + currentPage + ' of ' + totalPages;
  previousButton.disabled = currentPage <= 1;
  nextButton.disabled = currentPage >= totalPages;
  feed.replaceChildren();

  if (!data.clips.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'No clips match these filters.';
    feed.append(empty);
    return;
  }

  for (const clip of data.clips) {
    const card = document.createElement('article');
    card.className = 'clip-card';

    const video = document.createElement('video');
    video.controls = true;
    video.preload = 'none';
    video.playsInline = true;
    video.src = '/api/clip/' + clip.id;

    const info = document.createElement('div');
    info.className = 'clip-info';
    const camera = document.createElement('div');
    camera.className = 'clip-camera';
    camera.textContent = clip.camera;
    const time = document.createElement('div');
    time.className = 'clip-time';
    time.textContent = new Date(clip.recordedAtUtc).toLocaleString();
    info.append(camera, time);
    card.append(video, info);
    feed.append(card);
  }
}

function setDriveStatus(message, connected) {
  driveStatus.replaceChildren();
  const dot = document.createElement('span');
  dot.className = connected ? 'status-dot connected' : 'status-dot';
  const label = document.createElement('span');
  label.textContent = message;
  driveStatus.append(dot, label);
}

// Detect the mounted Sync Module drive and load only the first page.
findDrive();
