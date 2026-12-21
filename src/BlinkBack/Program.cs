using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json;

var builder = WebApplication.CreateBuilder(args);
builder.WebHost.UseUrls("http://127.0.0.1:5080");

var app = builder.Build();
var clips = new ConcurrentDictionary<Guid, string>();

app.MapGet("/", () => Results.Content(GetPage(), "text/html; charset=utf-8"));

app.MapPost("/api/scan", async (HttpRequest request) =>
{
    ScanRequest? input;
    try
    {
        input = await JsonSerializer.DeserializeAsync<ScanRequest>(request.Body,
            new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
    }
    catch (JsonException)
    {
        return Results.BadRequest(new { error = "Send a valid JSON object with a folder path." });
    }

    var folder = input?.Folder?.Trim().Trim('"');
    if (string.IsNullOrWhiteSpace(folder))
        return Results.BadRequest(new { error = "Enter the path to the Blink folder, such as E:\\blink." });

    string fullFolder;
    try
    {
        fullFolder = Path.GetFullPath(folder);
    }
    catch (Exception ex) when (ex is ArgumentException or NotSupportedException or PathTooLongException)
    {
        return Results.BadRequest(new { error = "That folder path is not valid." });
    }

    if (!Directory.Exists(fullFolder))
        return Results.NotFound(new { error = "Folder not found. Check the drive letter and folder path." });

    var found = new List<Clip>();
    try
    {
        foreach (var file in Directory.EnumerateFiles(fullFolder, "*.mp4", SearchOption.AllDirectories))
        {
            var clip = TryReadClip(file);
            if (clip is null) continue;

            var id = Guid.NewGuid();
            clips[id] = file;
            found.Add(clip with { Id = id });
        }
    }
    catch (UnauthorizedAccessException)
    {
        return Results.Problem("BlinkBack could not read that folder. Check that the USB drive is connected and accessible.");
    }
    catch (IOException)
    {
        return Results.Problem("The folder could not be scanned. The USB drive may have been removed or disconnected.");
    }

    var result = found.OrderByDescending(c => c.RecordedAtUtc).ToList();
    return Results.Ok(new
    {
        folder = fullFolder,
        count = result.Count,
        cameras = result.Select(c => c.Camera).Distinct(StringComparer.OrdinalIgnoreCase).Order(StringComparer.OrdinalIgnoreCase),
        clips = result
    });
});

app.MapGet("/api/clip/{id:guid}", (Guid id) =>
{
    if (!clips.TryGetValue(id, out var file) || !System.IO.File.Exists(file))
        return Results.NotFound();

    return Results.File(file, "video/mp4", enableRangeProcessing: true);
});

app.Run();

static Clip? TryReadClip(string path)
{
    var name = Path.GetFileNameWithoutExtension(path);
    var firstUnderscore = name.IndexOf('_');
    var lastUnderscore = name.LastIndexOf('_');
    if (firstUnderscore < 0 || lastUnderscore <= firstUnderscore) return null;

    var timePart = name[..firstUnderscore];
    var camera = name[(firstUnderscore + 1)..lastUnderscore];
    if (string.IsNullOrWhiteSpace(camera)) return null;

    // Current Blink local storage uses blink/YY-MM/YY-MM-DD/HH-mm-ss_Camera_Id.mp4.
    // Keep support for the earlier YY-MM/DD-HH-mm-ss_Camera_Id.mp4 layout too.
    var dateFolder = Directory.GetParent(path)?.Name ?? "";
    var dateParts = dateFolder.Split('-');
    var timeParts = timePart.Split('-');
    int year, month, day, hour, minute, second;

    if (dateParts.Length == 3 &&
        dateParts[0].Length == 2 &&
        int.TryParse(dateParts[0], out year) &&
        int.TryParse(dateParts[1], out month) &&
        int.TryParse(dateParts[2], out day) &&
        timeParts.Length == 3 &&
        int.TryParse(timeParts[0], out hour) &&
        int.TryParse(timeParts[1], out minute) &&
        int.TryParse(timeParts[2], out second))
    {
        // Parsed current date-folder layout.
    }
    else if (dateParts.Length == 2 &&
             dateParts[0].Length == 2 &&
             int.TryParse(dateParts[0], out year) &&
             int.TryParse(dateParts[1], out month) &&
             timeParts.Length == 4 &&
             int.TryParse(timeParts[0], out day) &&
             int.TryParse(timeParts[1], out hour) &&
             int.TryParse(timeParts[2], out minute) &&
             int.TryParse(timeParts[3], out second))
    {
        // Parsed earlier month-folder layout.
    }
    else
    {
        return null;
    }

    year += year >= 70 ? 1900 : 2000;
    if (!DateTime.TryParseExact(
            $"{year:D4}-{month:D2}-{day:D2} {hour:D2}:{minute:D2}:{second:D2}",
            "yyyy-MM-dd HH:mm:ss",
            CultureInfo.InvariantCulture,
            DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal,
            out var recordedAtUtc))
        return null;

    return new Clip(Guid.Empty, camera, recordedAtUtc, Path.GetFileName(path));
}
static string GetPage() => """
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>BlinkBack — clip browser</title>
  <style>
    :root { color-scheme: dark; font-family: Inter, Segoe UI, sans-serif; background: #101317; color: #eef1f5; }
    * { box-sizing: border-box; }
    body { margin: 0; }
    header { padding: 28px clamp(18px, 5vw, 64px); border-bottom: 1px solid #292f38; background: #15191f; }
    h1 { margin: 0; font-size: 1.8rem; letter-spacing: -.04em; }
    header p { margin: 7px 0 0; color: #a7b0bc; }
    main { max-width: 1180px; margin: 0 auto; padding: 26px clamp(16px, 4vw, 44px) 60px; }
    .panel { padding: 18px; border: 1px solid #303742; border-radius: 14px; background: #181d24; }
    .path-row, .filters { display: flex; gap: 10px; align-items: end; flex-wrap: wrap; }
    label { display: grid; gap: 7px; color: #b9c2cd; font-size: .84rem; }
    input, select, button { min-height: 42px; border: 1px solid #3a424e; border-radius: 9px; padding: 0 12px; background: #101419; color: #eef1f5; font: inherit; }
    #folder { flex: 1 1 360px; }
    button { border-color: #83aaff; background: #3465bd; cursor: pointer; font-weight: 650; }
    button:hover { background: #4175d1; }
    .hint, #status { color: #a7b0bc; font-size: .9rem; }
    .hint { margin: 10px 0 0; }
    #status { min-height: 1.4em; margin: 16px 2px; }
    .filters { margin: 20px 0 16px; }
    .filters label { min-width: 165px; }
    .filters select, .filters input { min-width: 165px; }
    #count { margin-left: auto; padding-bottom: 10px; color: #a7b0bc; }
    .feed { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 15px; }
    article { overflow: hidden; border: 1px solid #303742; border-radius: 12px; background: #181d24; }
    video { display: block; width: 100%; aspect-ratio: 16 / 9; background: #080a0c; }
    .meta { padding: 12px 14px 14px; }
    .camera { font-weight: 700; }
    .date { margin-top: 5px; color: #a7b0bc; font-size: .88rem; }
    .empty { padding: 28px; border: 1px dashed #39414c; border-radius: 12px; color: #a7b0bc; text-align: center; }
    @media (max-width: 560px) { #count { width: 100%; margin-left: 0; } }
  </style>
</head>
<body>
  <header>
    <h1>BlinkBack</h1>
    <p>A local browser for your Blink USB clips</p>
  </header>
  <main>
    <section class="panel" aria-label="Scan Blink clips">
      <div class="path-row">
        <label for="folder">Blink folder path
          <input id="folder" type="text" placeholder="E:\blink" autocomplete="off">
        </label>
        <button id="scan" type="button">Scan clips</button>
      </div>
      <p class="hint">Choose the <code>blink</code> folder on the USB drive. BlinkBack only reads and plays clips.</p>
    </section>
    <div id="status" role="status"></div>
    <section id="filters" class="filters" hidden>
      <label for="camera">Camera
        <select id="camera"><option value="">All cameras</option></select>
      </label>
      <label for="date">Date
        <input id="date" type="date">
      </label>
      <span id="count"></span>
    </section>
    <section id="feed" class="feed" aria-live="polite"></section>
  </main>
  <script>
    const folderInput = document.querySelector('#folder');
    const scanButton = document.querySelector('#scan');
    const status = document.querySelector('#status');
    const filters = document.querySelector('#filters');
    const cameraSelect = document.querySelector('#camera');
    const dateInput = document.querySelector('#date');
    const feed = document.querySelector('#feed');
    const count = document.querySelector('#count');
    let allClips = [];

    scanButton.addEventListener('click', scan);
    folderInput.addEventListener('keydown', event => { if (event.key === 'Enter') scan(); });
    cameraSelect.addEventListener('change', render);
    dateInput.addEventListener('input', render);

    async function scan() {
      scanButton.disabled = true;
      status.textContent = 'Scanning clips…';
      feed.replaceChildren();
      try {
        const response = await fetch('/api/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ folder: folderInput.value })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Could not scan this folder.');
        allClips = data.clips;
        cameraSelect.replaceChildren(new Option('All cameras', ''));
        for (const camera of data.cameras) cameraSelect.add(new Option(camera, camera));
        filters.hidden = false;
        status.textContent = 'Scanned ' + data.count + ' clip' + (data.count === 1 ? '' : 's') + ' in ' + data.folder;
        render();
      } catch (error) {
        allClips = [];
        filters.hidden = true;
        status.textContent = error.message;
        render();
      } finally {
        scanButton.disabled = false;
      }
    }

    function render() {
      const selectedCamera = cameraSelect.value;
      const selectedDate = dateInput.value;
      const visible = allClips.filter(clip => {
        const localDate = new Date(clip.recordedAtUtc).toLocaleDateString('en-CA');
        return (!selectedCamera || clip.camera === selectedCamera) &&
               (!selectedDate || localDate === selectedDate);
      });
      count.textContent = visible.length + ' clip' + (visible.length === 1 ? '' : 's');
      feed.replaceChildren();
      if (!visible.length) {
        const empty = document.createElement('div');
        empty.className = 'empty';
        empty.textContent = allClips.length ? 'No clips match these filters.' : 'Scan a Blink folder to load clips.';
        feed.append(empty);
        return;
      }
      for (const clip of visible) {
        const card = document.createElement('article');
        const video = document.createElement('video');
        video.controls = true;
        video.preload = 'metadata';
        video.src = '/api/clip/' + clip.id;
        const meta = document.createElement('div');
        meta.className = 'meta';
        const camera = document.createElement('div');
        camera.className = 'camera';
        camera.textContent = clip.camera;
        const date = document.createElement('div');
        date.className = 'date';
        date.textContent = new Date(clip.recordedAtUtc).toLocaleString();
        meta.append(camera, date);
        card.append(video, meta);
        feed.append(card);
      }
    }
  </script>
</body>
</html>
""";

record ScanRequest(string? Folder);
record Clip(Guid Id, string Camera, DateTime RecordedAtUtc, string FileName);
