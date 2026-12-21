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
const feedViewButton = document.querySelector('#feedView');
const gridViewButton = document.querySelector('#gridView');
let currentPage = 1;
let totalPages = 1;

const thumbnailObserver = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    const image = entry.target;
    thumbnailObserver.unobserve(image);
    createThumbnail(image, image.dataset.clipUrl);
  }
}, { rootMargin: '320px 0px' });

scanButton.addEventListener('click', scan);
findDriveButton.addEventListener('click', findDrive);
folderInput.addEventListener('keydown', event => { if (event.key === 'Enter') scan(); });
cameraSelect.addEventListener('change', () => loadPage(1));
dateSelect.addEventListener('change', () => loadPage(1));
previousButton.addEventListener('click', () => loadPage(currentPage - 1));
nextButton.addEventListener('click', () => loadPage(currentPage + 1));
feedViewButton.addEventListener('click', () => setView('feed'));
gridViewButton.addEventListener('click', () => setView('grid'));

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
    status.textContent = 'Indexed ' + data.totalCount.toLocaleString() + ' motion events in ' + data.folder;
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
    const parts = date.split('-').map(Number);
    const label = new Date(parts[0], parts[1] - 1, parts[2]).toLocaleDateString(undefined, {
      weekday: 'short', month: 'short', day: 'numeric', year: 'numeric'
    });
    dateSelect.add(new Option(label, date));
  }
}

function renderPage(data) {
  currentPage = data.page;
  totalPages = data.totalPages;
  resultCount.textContent = data.totalCount.toLocaleString() + ' event' + (data.totalCount === 1 ? '' : 's');
  pageLabel.textContent = 'Page ' + currentPage + ' of ' + totalPages;
  previousButton.disabled = currentPage <= 1;
  nextButton.disabled = currentPage >= totalPages;
  feed.replaceChildren();

  if (!data.clips.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'No events match these filters.';
    feed.append(empty);
    return;
  }

  let currentDate = '';
  for (const clip of data.clips) {
    const moment = new Date(clip.recordedAtUtc);
    const dayKey = localDateKey(moment);
    if (dayKey !== currentDate) {
      currentDate = dayKey;
      const heading = document.createElement('h2');
      heading.className = 'day-heading';
      const date = document.createElement('span');
      date.textContent = friendlyDate(moment);
      heading.append(date);
      feed.append(heading);
    }
    feed.append(createEventCard(clip, moment));
  }
  observeThumbnails();
}

function createEventCard(clip, moment) {
  const card = document.createElement('article');
  card.className = 'clip-card';

  const row = document.createElement('div');
  row.className = 'event-row';

  const preview = document.createElement('div');
  preview.className = 'preview-shell';

  const image = document.createElement('img');
  image.className = 'clip-thumb';
  image.alt = 'Thumbnail of motion event from ' + clip.camera;
  image.dataset.clipUrl = '/api/clip/' + clip.id;
  image.dataset.state = 'waiting';

  const skeleton = document.createElement('div');
  skeleton.className = 'thumb-skeleton';
  skeleton.textContent = 'Loading preview…';

  const playButton = document.createElement('button');
  playButton.className = 'play-preview';
  playButton.type = 'button';
  playButton.setAttribute('aria-label', 'Play event from ' + clip.camera);
  playButton.textContent = '▶';

  const video = document.createElement('video');
  video.className = 'event-video';
  video.controls = true;
  video.playsInline = true;
  video.preload = 'none';
  video.hidden = true;

  image.addEventListener('error', () => {
    preview.classList.add('is-error');
    skeleton.textContent = 'Preview unavailable';
  });

  playButton.addEventListener('click', () => {
    image.hidden = true;
    playButton.hidden = true;
    skeleton.hidden = true;
    video.hidden = false;
    video.preload = 'metadata';
    video.src = image.dataset.clipUrl;
    video.play().catch(() => {});
  });

  preview.append(image, skeleton, playButton, video);

  const details = document.createElement('div');
  details.className = 'event-details';

  const meta = document.createElement('div');
  meta.className = 'event-meta';
  const time = document.createElement('time');
  time.dateTime = moment.toISOString();
  time.textContent = moment.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const badge = document.createElement('span');
  badge.className = 'event-badge';
  badge.textContent = 'Motion event';
  meta.append(time, badge);

  const camera = document.createElement('h3');
  camera.textContent = clip.camera;
  const description = document.createElement('p');
  description.textContent = 'Recorded by ' + clip.camera;

  details.append(meta, camera, description);
  row.append(preview, details);
  card.append(row);
  return card;
}

function observeThumbnails() {
  for (const image of feed.querySelectorAll('.clip-thumb[data-state="waiting"]')) {
    thumbnailObserver.observe(image);
  }
}

function createThumbnail(image, url) {
  image.dataset.state = 'loading';
  const shell = image.parentElement;
  const source = document.createElement('video');
  source.muted = true;
  source.playsInline = true;
  source.preload = 'metadata';

  let finished = false;
  const cleanup = () => {
    source.pause();
    source.removeAttribute('src');
    source.load();
  };
  const fail = () => {
    if (finished) return;
    finished = true;
    image.dataset.state = 'error';
    shell.classList.add('is-error');
    shell.querySelector('.thumb-skeleton').textContent = 'Preview unavailable';
    cleanup();
  };
  const capture = () => {
    if (finished || source.readyState < 2 || !source.videoWidth || !source.videoHeight) return;
    try {
      const scale = Math.min(1, 720 / source.videoWidth);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(source.videoWidth * scale);
      canvas.height = Math.round(source.videoHeight * scale);
      canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
      image.src = canvas.toDataURL('image/jpeg', 0.76);
      image.dataset.state = 'ready';
      shell.classList.add('is-ready');
      finished = true;
    } catch {
      fail();
    } finally {
      cleanup();
    }
  };

  source.addEventListener('loadedmetadata', () => {
    if (source.duration > 0.15) {
      source.currentTime = Math.min(0.8, source.duration * 0.12);
    } else {
      capture();
    }
  }, { once: true });
  source.addEventListener('seeked', capture, { once: true });
  source.addEventListener('error', fail, { once: true });
  source.src = url;
  source.load();
}

function localDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return year + '-' + month + '-' + day;
}

function friendlyDate(date) {
  const today = new Date();
  if (localDateKey(date) === localDateKey(today)) return 'Today';
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (localDateKey(date) === localDateKey(yesterday)) return 'Yesterday';
  return date.toLocaleDateString(undefined, {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'
  });
}

function setView(view) {
  const isFeed = view === 'feed';
  feed.classList.toggle('feed-mode', isFeed);
  feed.classList.toggle('grid-mode', !isFeed);
  feedViewButton.classList.toggle('active', isFeed);
  gridViewButton.classList.toggle('active', !isFeed);
  feedViewButton.setAttribute('aria-pressed', String(isFeed));
  gridViewButton.setAttribute('aria-pressed', String(!isFeed));
}

function setDriveStatus(message, connected) {
  driveStatus.replaceChildren();
  const dot = document.createElement('span');
  dot.className = connected ? 'status-dot connected' : 'status-dot';
  const label = document.createElement('span');
  label.textContent = message;
  driveStatus.append(dot, label);
}

setView('feed');
findDrive();
