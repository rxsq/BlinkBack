const folderInput = document.querySelector('#folder');
const scanButton = document.querySelector('#scan');
const findDriveButton = document.querySelector('#findDrive');
const driveStatus = document.querySelector('#driveStatus');
const status = document.querySelector('#status');
const library = document.querySelector('#library');
const cameraSelect = document.querySelector('#camera');
const dateSelect = document.querySelector('#date');
const player = document.querySelector('#player');
const playerPlaceholder = document.querySelector('#playerPlaceholder');
const eventList = document.querySelector('#eventList');
const resultCount = document.querySelector('#resultCount');
const selectedDateLabel = document.querySelector('#selectedDateLabel');
const selectedCameraLabel = document.querySelector('#selectedCameraLabel');
const selectedTime = document.querySelector('#selectedTime');
const selectedCamera = document.querySelector('#selectedCamera');
const eventPosition = document.querySelector('#eventPosition');
const eventListRange = document.querySelector('#eventListRange');
const listPageLabel = document.querySelector('#listPageLabel');
const timelineCount = document.querySelector('#timelineCount');
const timelineCanvas = document.querySelector('#timelineCanvas');
const timelineHours = document.querySelector('#timelineHours');
const zoomLabel = document.querySelector('#zoomLabel');
const timeFrom = document.querySelector('#timeFrom');
const timeTo = document.querySelector('#timeTo');
let dayEvents = [];
let timelineEvents = [];
let viewStart = 0;
let viewEnd = 1440;
let dragAnchor = null;
let dragCurrent = null;
let ignoreTimelineClick = false;
let selectedEventIndex = -1;
let listPage = 1;
const eventListPageSize = 14;

const thumbnailObserver = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    const image = entry.target;
    thumbnailObserver.unobserve(image);
    createThumbnail(image, image.dataset.clipUrl);
  }
}, { rootMargin: '120px 0px' });

scanButton.addEventListener('click', scan);
findDriveButton.addEventListener('click', findDrive);
folderInput.addEventListener('keydown', event => { if (event.key === 'Enter') scan(); });
cameraSelect.addEventListener('change', () => loadTimeline());
dateSelect.addEventListener('change', () => loadTimeline());
timeFrom.addEventListener('change', () => applyTimeRange(true));
timeTo.addEventListener('change', () => applyTimeRange(true));
document.querySelector('#clearTime').addEventListener('click', clearTimeRange);
document.querySelector('#zoomIn').addEventListener('click', () => zoomTimeline(0.5));
document.querySelector('#zoomOut').addEventListener('click', () => zoomTimeline(2));
document.querySelector('#resetZoom').addEventListener('click', resetZoom);
document.querySelector('#panEarlier').addEventListener('click', () => panTimeline(-1));
document.querySelector('#panLater').addEventListener('click', () => panTimeline(1));
document.querySelector('#previousEvent').addEventListener('click', () => selectEvent(selectedEventIndex + 1, true));
document.querySelector('#nextEvent').addEventListener('click', () => selectEvent(selectedEventIndex - 1, true));
document.querySelector('#previousList').addEventListener('click', () => changeListPage(-1));
document.querySelector('#nextList').addEventListener('click', () => changeListPage(1));
document.querySelector('#earlierDay').addEventListener('click', () => changeDay(1));
document.querySelector('#laterDay').addEventListener('click', () => changeDay(-1));
timelineCanvas.addEventListener('pointerdown', beginTimelineDrag);
timelineCanvas.addEventListener('pointermove', moveTimelineDrag);
timelineCanvas.addEventListener('pointerup', endTimelineDrag);
timelineCanvas.addEventListener('pointercancel', cancelTimelineDrag);
timelineCanvas.addEventListener('click', jumpFromTimeline);
window.addEventListener('resize', drawTimeline);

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
    if (data.dates.length) {
      dateSelect.value = data.dates[0];
      await loadTimeline();
    } else {
      clearTimeline('No motion events found.');
    }
  } catch (error) {
    library.hidden = true;
    status.textContent = error.message;
    setDriveStatus('No drive indexed', false);
  } finally {
    scanButton.disabled = false;
  }
}

function setFilterOptions(data) {
  cameraSelect.replaceChildren(new Option('All cameras', ''));
  for (const camera of data.cameras) cameraSelect.add(new Option(camera, camera));

  dateSelect.replaceChildren();
  for (const date of data.dates) {
    const parts = date.split('-').map(Number);
    dateSelect.add(new Option(formatDate(new Date(parts[0], parts[1] - 1, parts[2])), date));
  }
}

async function loadTimeline() {
  const date = dateSelect.value;
  if (!date) {
    clearTimeline('Choose a date to review events.');
    return;
  }

  selectedDateLabel.textContent = formatDate(parseDate(date));
  eventList.setAttribute('aria-busy', 'true');
  try {
    const parameters = new URLSearchParams({ date });
    if (cameraSelect.value) parameters.set('camera', cameraSelect.value);
    const response = await fetch('/api/timeline?' + parameters.toString());
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not load this date.');
    dayEvents = data.events;
    resetZoom();
    applyTimeRange(true);
  } catch (error) {
    status.textContent = error.message;
  } finally {
    eventList.removeAttribute('aria-busy');
  }
}

function applyTimeRange(selectFirst) {
  const start = parseTime(timeFrom.value);
  const end = parseTime(timeTo.value);
  if (start === null || end === null || end < start) {
    status.textContent = 'Choose an end time that is not earlier than the start time.';
    return;
  }

  const selectedId = selectedEventIndex >= 0 && timelineEvents[selectedEventIndex]
    ? timelineEvents[selectedEventIndex].id
    : null;
  timelineEvents = dayEvents.filter(event => {
    const minute = minuteOfDay(new Date(event.recordedAtUtc));
    return minute >= start && minute <= end;
  });
  resultCount.textContent = timelineEvents.length.toLocaleString() + ' event' + (timelineEvents.length === 1 ? '' : 's');
  timelineCount.textContent = timelineEvents.length.toLocaleString() + ' events in selected time range';
  listPage = 1;

  if (!timelineEvents.length) {
    clearTimeline('No events in this time range for the selected camera.');
    resultCount.textContent = '0 events';
    timelineCount.textContent = '0 events in selected time range';
    return;
  }

  const preservedIndex = selectFirst ? -1 : timelineEvents.findIndex(event => event.id === selectedId);
  const index = preservedIndex >= 0 ? preservedIndex : 0;
  renderEventList();
  selectEvent(index, false);
}

function clearTimeRange() {
  timeFrom.value = '00:00';
  timeTo.value = '23:59';
  resetZoom();
  applyTimeRange(true);
}

function clearTimeline(message) {
  timelineEvents = [];
  selectedEventIndex = -1;
  eventList.replaceChildren();
  const empty = document.createElement('div');
  empty.className = 'event-list-empty';
  empty.textContent = message;
  eventList.append(empty);
  selectedCameraLabel.textContent = 'No event selected';
  selectedCamera.textContent = 'No event selected';
  selectedTime.textContent = '';
  eventPosition.textContent = '— / —';
  eventListRange.textContent = '0 events';
  listPageLabel.textContent = 'Page 1 of 1';
  timelineCount.textContent = 'No events loaded';
  player.pause();
  player.removeAttribute('src');
  player.load();
  player.hidden = true;
  playerPlaceholder.hidden = false;
  drawTimeline();
}

function renderEventList() {
  eventList.replaceChildren();
  const pageCount = Math.max(1, Math.ceil(timelineEvents.length / eventListPageSize));
  listPage = Math.max(1, Math.min(listPage, pageCount));
  const start = (listPage - 1) * eventListPageSize;
  const pageEvents = timelineEvents.slice(start, start + eventListPageSize);
  eventListRange.textContent = timelineEvents.length.toLocaleString() + ' events';
  listPageLabel.textContent = 'Page ' + listPage + ' of ' + pageCount;
  document.querySelector('#previousList').disabled = listPage <= 1;
  document.querySelector('#nextList').disabled = listPage >= pageCount;

  for (let offset = 0; offset < pageEvents.length; offset++) {
    const index = start + offset;
    const clip = pageEvents[offset];
    const moment = new Date(clip.recordedAtUtc);
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'event-list-item' + (index === selectedEventIndex ? ' active' : '');
    item.setAttribute('aria-current', index === selectedEventIndex ? 'true' : 'false');
    item.addEventListener('click', () => selectEvent(index, true));

    const thumbnail = document.createElement('span');
    thumbnail.className = 'event-thumb';
    const image = document.createElement('img');
    image.alt = '';
    image.dataset.clipUrl = '/api/clip/' + clip.id;
    image.dataset.state = 'waiting';
    const skeleton = document.createElement('span');
    skeleton.className = 'thumb-skeleton';
    skeleton.textContent = 'Preview';
    thumbnail.append(image, skeleton);

    const copy = document.createElement('span');
    copy.className = 'event-list-copy';
    const time = document.createElement('span');
    time.className = 'event-list-time';
    time.textContent = moment.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' });
    const camera = document.createElement('span');
    camera.className = 'event-list-camera';
    camera.textContent = clip.camera + ' · Motion';
    copy.append(time, camera);
    item.append(thumbnail, copy);
    eventList.append(item);
  }
  for (const image of eventList.querySelectorAll('img[data-state="waiting"]'))
    thumbnailObserver.observe(image);
}

function selectEvent(index, play) {
  if (index < 0 || index >= timelineEvents.length) return;
  selectedEventIndex = index;
  listPage = Math.floor(index / eventListPageSize) + 1;
  const clip = timelineEvents[index];
  const moment = new Date(clip.recordedAtUtc);
  selectedDateLabel.textContent = formatDate(moment);
  selectedCameraLabel.textContent = clip.camera;
  selectedCamera.textContent = clip.camera;
  selectedTime.textContent = moment.toLocaleString();
  eventPosition.textContent = (index + 1).toLocaleString() + ' / ' + timelineEvents.length.toLocaleString();

  player.pause();
  player.src = '/api/clip/' + clip.id;
  player.hidden = false;
  playerPlaceholder.hidden = true;
  player.load();
  if (play) player.play().catch(() => {});

  renderEventList();
  drawTimeline();
}

function changeListPage(direction) {
  const pageCount = Math.max(1, Math.ceil(timelineEvents.length / eventListPageSize));
  listPage = Math.max(1, Math.min(pageCount, listPage + direction));
  renderEventList();
}

function changeDay(direction) {
  const options = Array.from(dateSelect.options);
  const current = options.findIndex(option => option.value === dateSelect.value);
  const target = current + direction;
  if (target < 0 || target >= options.length) return;
  dateSelect.value = options[target].value;
  loadTimeline();
}

function beginTimelineDrag(event) {
  if (!timelineEvents.length) return;
  timelineCanvas.setPointerCapture(event.pointerId);
  dragAnchor = minuteAtPointer(event);
  dragCurrent = dragAnchor;
}
function moveTimelineDrag(event) {
  if (dragAnchor === null) return;
  dragCurrent = minuteAtPointer(event);
  drawTimeline();
}
function endTimelineDrag(event) {
  if (dragAnchor === null) return;
  const start = Math.min(dragAnchor, minuteAtPointer(event));
  const end = Math.max(dragAnchor, minuteAtPointer(event));
  dragAnchor = null;
  dragCurrent = null;
  if (end - start >= 5) {
    ignoreTimelineClick = true;
    timeFrom.value = formatTimeInput(start);
    timeTo.value = formatTimeInput(Math.min(1439, end));
    viewStart = start;
    viewEnd = Math.max(start + 5, end);
    applyTimeRange(true);
  } else {
    drawTimeline();
  }
}
function cancelTimelineDrag() {
  dragAnchor = null;
  dragCurrent = null;
  drawTimeline();
}
function jumpFromTimeline(event) {
  if (ignoreTimelineClick) {
    ignoreTimelineClick = false;
    return;
  }
  if (!timelineEvents.length) return;
  const clickedMinute = minuteAtPointer(event);
  let nearestIndex = -1;
  let nearestDistance = Infinity;
  for (let index = 0; index < timelineEvents.length; index++) {
    const minute = minuteOfDay(new Date(timelineEvents[index].recordedAtUtc));
    if (minute < viewStart || minute > viewEnd) continue;
    const distance = Math.abs(minute - clickedMinute);
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearestIndex = index;
    }
  }
  if (nearestIndex >= 0) selectEvent(nearestIndex, true);
}
function minuteAtPointer(event) {
  const bounds = timelineCanvas.getBoundingClientRect();
  const fraction = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
  return Math.round(viewStart + fraction * (viewEnd - viewStart));
}
function zoomTimeline(factor) {
  const oldRange = viewEnd - viewStart;
  const newRange = Math.max(10, Math.min(1440, oldRange * factor));
  const selected = selectedEventIndex >= 0 && timelineEvents[selectedEventIndex]
    ? minuteOfDay(new Date(timelineEvents[selectedEventIndex].recordedAtUtc))
    : (viewStart + viewEnd) / 2;
  const anchor = Math.max(viewStart, Math.min(viewEnd, selected));
  const startRatio = (anchor - viewStart) / oldRange;
  let start = anchor - newRange * startRatio;
  let end = start + newRange;
  if (start < 0) { end -= start; start = 0; }
  if (end > 1440) { start -= end - 1440; end = 1440; }
  viewStart = Math.max(0, start);
  viewEnd = Math.min(1440, end);
  drawTimeline();
}
function resetZoom() {
  viewStart = 0;
  viewEnd = 1440;
  drawTimeline();
}
function panTimeline(direction) {
  const range = viewEnd - viewStart;
  if (range >= 1440) return;
  let start = viewStart + direction * range * 0.5;
  let end = viewEnd + direction * range * 0.5;
  if (start < 0) { end -= start; start = 0; }
  if (end > 1440) { start -= end - 1440; end = 1440; }
  viewStart = Math.max(0, start);
  viewEnd = Math.min(1440, end);
  drawTimeline();
}
function parseTime(value) {
  if (!value) return null;
  const parts = value.split(':').map(Number);
  if (parts.length !== 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) return null;
  return parts[0] * 60 + parts[1];
}
function minuteOfDay(date) {
  return date.getHours() * 60 + date.getMinutes();
}
function formatTimeInput(minute) {
  const safeMinute = Math.max(0, Math.min(1439, Math.round(minute)));
  return String(Math.floor(safeMinute / 60)).padStart(2, '0') + ':' + String(safeMinute % 60).padStart(2, '0');
}
function formatClock(minute) {
  const safeMinute = Math.max(0, Math.min(1440, minute));
  const hours = Math.floor(safeMinute / 60) % 24;
  const minutes = safeMinute % 60;
  const displayHour = hours % 12 || 12;
  return displayHour + (minutes ? ':' + String(minutes).padStart(2, '0') : '') + (hours < 12 ? ' AM' : ' PM');
}

function createThumbnail(image, url) {
  image.dataset.state = 'loading';
  const shell = image.parentElement;
  const source = document.createElement('video');
  source.muted = true;
  source.playsInline = true;
  source.preload = 'auto';
  source.style.position = 'fixed';
  source.style.left = '-10000px';
  source.style.top = '0';
  source.style.width = '2px';
  source.style.height = '2px';
  source.style.opacity = '0';
  source.setAttribute('aria-hidden', 'true');
  document.body.append(source);

  let finished = false;
  let targetTime = 0;
  const timeout = window.setTimeout(fail, 15000);

  function cleanup() {
    window.clearTimeout(timeout);
    source.pause();
    source.removeAttribute('src');
    source.load();
    source.remove();
  }
  function fail() {
    if (finished) return;
    finished = true;
    image.dataset.state = 'error';
    const placeholder = shell.querySelector('.thumb-skeleton');
    if (placeholder) placeholder.textContent = 'Preview unavailable';
    cleanup();
  }
  function capture() {
    if (finished || source.readyState < 2 || !source.videoWidth || !source.videoHeight) return;
    if (targetTime > 0 && source.currentTime + 0.1 < targetTime) return;
    try {
      const scale = Math.min(1, 720 / source.videoWidth);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(source.videoWidth * scale);
      canvas.height = Math.round(source.videoHeight * scale);
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Canvas is unavailable.');
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      image.src = canvas.toDataURL('image/jpeg', 0.74);
      image.dataset.state = 'ready';
      shell.classList.add('is-ready');
      finished = true;
    } catch {
      fail();
    } finally {
      if (finished) cleanup();
    }
  }

  source.addEventListener('loadedmetadata', () => {
    if (Number.isFinite(source.duration) && source.duration > 0.25) {
      targetTime = Math.min(0.8, source.duration * 0.12);
      try { source.currentTime = targetTime; } catch { targetTime = 0; }
    }
    capture();
  });
  source.addEventListener('loadeddata', capture);
  source.addEventListener('seeked', capture);
  source.addEventListener('error', fail);
  source.src = url;
  source.load();
}

function parseDate(value) {
  const parts = value.split('-').map(Number);
  return new Date(parts[0], parts[1] - 1, parts[2]);
}

function formatDate(date) {
  return date.toLocaleDateString(undefined, {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'
  });
}

function setDriveStatus(message, connected) {
  driveStatus.replaceChildren();
  const dot = document.createElement('span');
  dot.className = connected ? 'status-dot connected' : 'status-dot';
  const label = document.createElement('span');
  label.textContent = message;
  driveStatus.append(dot, label);
}

function drawTimeline() {
  const bounds = timelineCanvas.getBoundingClientRect();
  if (!bounds.width) return;
  const ratio = window.devicePixelRatio || 1;
  timelineCanvas.width = Math.round(bounds.width * ratio);
  timelineCanvas.height = Math.round(74 * ratio);
  const context = timelineCanvas.getContext('2d');
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  const width = bounds.width;
  const range = Math.max(1, viewEnd - viewStart);
  context.clearRect(0, 0, width, 74);
  context.fillStyle = '#11161d';
  context.fillRect(0, 8, width, 48);

  const step = range <= 90 ? 15 : range <= 180 ? 30 : range <= 360 ? 60 : range <= 720 ? 120 : 180;
  const labels = [];
  for (let minute = Math.ceil(viewStart / step) * step; minute <= viewEnd; minute += step) {
    const x = width * (minute - viewStart) / range;
    context.strokeStyle = '#303a47';
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(x, 8);
    context.lineTo(x, 56);
    context.stroke();
    labels.push({ minute, position: Math.max(0, Math.min(100, (minute - viewStart) / range * 100)) });
  }
  renderTimelineLabels(labels);

  const byMinute = new Map();
  for (const event of timelineEvents) {
    const minute = minuteOfDay(new Date(event.recordedAtUtc));
    if (minute < viewStart || minute > viewEnd) continue;
    byMinute.set(minute, (byMinute.get(minute) || 0) + 1);
  }
  for (const [minute, count] of byMinute) {
    const x = width * (minute - viewStart) / range;
    const barHeight = Math.min(38, 9 + Math.log2(count + 1) * 8);
    context.fillStyle = '#8eaff7';
    context.fillRect(x, 54 - barHeight, Math.max(2, width / range * 2.4), barHeight);
  }

  if (dragAnchor !== null && dragCurrent !== null) {
    const left = Math.min(dragAnchor, dragCurrent);
    const right = Math.max(dragAnchor, dragCurrent);
    context.fillStyle = '#d9e5ff45';
    context.fillRect(width * (left - viewStart) / range, 8,
      Math.max(1, width * (right - left) / range), 48);
  }

  if (selectedEventIndex >= 0 && timelineEvents[selectedEventIndex]) {
    const minute = minuteOfDay(new Date(timelineEvents[selectedEventIndex].recordedAtUtc));
    if (minute >= viewStart && minute <= viewEnd) {
      const x = width * (minute - viewStart) / range;
      context.strokeStyle = '#f4f7fb';
      context.lineWidth = 2;
      context.beginPath();
      context.moveTo(x, 4);
      context.lineTo(x, 60);
      context.stroke();
    }
  }

  zoomLabel.textContent = range >= 1440 ? '24 hours' : range >= 60
    ? (range / 60).toFixed(range % 60 ? 1 : 0) + ' hours'
    : Math.round(range) + ' min';
}

function renderTimelineLabels(labels) {
  timelineHours.replaceChildren();
  for (const tick of labels) {
    const label = document.createElement('span');
    label.style.left = tick.position + '%';
    label.textContent = formatClock(tick.minute);
    timelineHours.append(label);
  }
}

function beginTimelineDrag(event) {
  if (!timelineEvents.length) return;
  timelineCanvas.setPointerCapture(event.pointerId);
  dragAnchor = minuteAtPointer(event);
  dragCurrent = dragAnchor;
}
function moveTimelineDrag(event) {
  if (dragAnchor === null) return;
  dragCurrent = minuteAtPointer(event);
  drawTimeline();
}
function endTimelineDrag(event) {
  if (dragAnchor === null) return;
  const start = Math.min(dragAnchor, minuteAtPointer(event));
  const end = Math.max(dragAnchor, minuteAtPointer(event));
  dragAnchor = null;
  dragCurrent = null;
  if (end - start >= 5) {
    ignoreTimelineClick = true;
    timeFrom.value = formatTimeInput(start);
    timeTo.value = formatTimeInput(Math.min(1439, end));
    viewStart = start;
    viewEnd = Math.max(start + 5, end);
    applyTimeRange(true);
  } else {
    drawTimeline();
  }
}
function cancelTimelineDrag() {
  dragAnchor = null;
  dragCurrent = null;
  drawTimeline();
}
function jumpFromTimeline(event) {
  if (ignoreTimelineClick) {
    ignoreTimelineClick = false;
    return;
  }
  if (!timelineEvents.length) return;
  const clickedMinute = minuteAtPointer(event);
  let nearestIndex = -1;
  let nearestDistance = Infinity;
  for (let index = 0; index < timelineEvents.length; index++) {
    const minute = minuteOfDay(new Date(timelineEvents[index].recordedAtUtc));
    if (minute < viewStart || minute > viewEnd) continue;
    const distance = Math.abs(minute - clickedMinute);
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearestIndex = index;
    }
  }
  if (nearestIndex >= 0) selectEvent(nearestIndex, true);
}
function minuteAtPointer(event) {
  const bounds = timelineCanvas.getBoundingClientRect();
  const fraction = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
  return Math.round(viewStart + fraction * (viewEnd - viewStart));
}
function zoomTimeline(factor) {
  const oldRange = viewEnd - viewStart;
  const newRange = Math.max(10, Math.min(1440, oldRange * factor));
  const selected = selectedEventIndex >= 0 && timelineEvents[selectedEventIndex]
    ? minuteOfDay(new Date(timelineEvents[selectedEventIndex].recordedAtUtc))
    : (viewStart + viewEnd) / 2;
  const anchor = Math.max(viewStart, Math.min(viewEnd, selected));
  const ratio = (anchor - viewStart) / oldRange;
  let start = anchor - newRange * ratio;
  let end = start + newRange;
  if (start < 0) { end -= start; start = 0; }
  if (end > 1440) { start -= end - 1440; end = 1440; }
  viewStart = Math.max(0, start);
  viewEnd = Math.min(1440, end);
  drawTimeline();
}
function resetZoom() {
  viewStart = 0;
  viewEnd = 1440;
  drawTimeline();
}
function panTimeline(direction) {
  const range = viewEnd - viewStart;
  if (range >= 1440) return;
  let start = viewStart + direction * range * 0.5;
  let end = viewEnd + direction * range * 0.5;
  if (start < 0) { end -= start; start = 0; }
  if (end > 1440) { start -= end - 1440; end = 1440; }
  viewStart = Math.max(0, start);
  viewEnd = Math.min(1440, end);
  drawTimeline();
}
function parseTime(value) {
  if (!value) return null;
  const parts = value.split(':').map(Number);
  if (parts.length !== 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) return null;
  return parts[0] * 60 + parts[1];
}
function minuteOfDay(date) {
  return date.getHours() * 60 + date.getMinutes();
}
function formatTimeInput(minute) {
  const safeMinute = Math.max(0, Math.min(1439, Math.round(minute)));
  return String(Math.floor(safeMinute / 60)).padStart(2, '0') + ':' + String(safeMinute % 60).padStart(2, '0');
}
function formatClock(minute) {
  const safeMinute = Math.max(0, Math.min(1440, minute));
  const hours = Math.floor(safeMinute / 60) % 24;
  const minutes = safeMinute % 60;
  const displayHour = hours % 12 || 12;
  return displayHour + (minutes ? ':' + String(minutes).padStart(2, '0') : '') + (hours < 12 ? ' AM' : ' PM');
}
findDrive();
