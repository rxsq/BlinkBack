namespace BlinkBack;

using System.Globalization;

sealed class BlinkClipIndex
{
    private const int PageSize = 48;
    private readonly object _gate = new();
    private List<ClipItem> _clips = [];
    private Dictionary<Guid, string> _filePaths = [];

    public string? FindBlinkFolder()
    {
        try
        {
            return DriveInfo.GetDrives()
                .Where(drive => drive.IsReady)
                .OrderBy(drive => drive.DriveType == DriveType.Removable ? 0 : 1)
                .Select(drive => Path.Combine(drive.RootDirectory.FullName, "blink"))
                .FirstOrDefault(Directory.Exists);
        }
        catch (IOException)
        {
            return null;
        }
        catch (UnauthorizedAccessException)
        {
            return null;
        }
    }

    public ScanResult Scan(string folder)
    {
        string fullFolder;
        try
        {
            fullFolder = Path.GetFullPath(folder);
        }
        catch (Exception exception) when (exception is ArgumentException or NotSupportedException or PathTooLongException)
        {
            return ScanResult.Failed("That folder path is not valid.");
        }

        if (!Directory.Exists(fullFolder))
            return ScanResult.Failed("Folder not found. Check the drive letter and folder path.");

        var found = new List<ClipItem>();
        var paths = new Dictionary<Guid, string>();
        try
        {
            foreach (var file in Directory.EnumerateFiles(fullFolder, "*.mp4", SearchOption.AllDirectories))
            {
                var clip = TryReadClip(file);
                if (clip is null) continue;

                var id = Guid.NewGuid();
                found.Add(clip with { Id = id });
                paths[id] = file;
            }
        }
        catch (UnauthorizedAccessException)
        {
            return ScanResult.Failed("BlinkBack could not read that folder. Check that the USB drive is connected and accessible.");
        }
        catch (IOException)
        {
            return ScanResult.Failed("The folder could not be scanned. The USB drive may have been removed or disconnected.");
        }

        found = found.OrderByDescending(clip => clip.RecordedAtUtc).ToList();
        lock (_gate)
        {
            _clips = found;
            _filePaths = paths;
        }

        var firstPage = GetPage(null, null, 1);
        return new ScanResult(
            true,
            null,
            fullFolder,
            firstPage.TotalCount,
            firstPage.Page,
            firstPage.PageSize,
            firstPage.TotalPages,
            firstPage.Cameras,
            firstPage.Dates,
            firstPage.Clips);
    }

    public ClipPage GetPage(string? camera, string? date, int page)
    {
        lock (_gate)
        {
            var filtered = _clips.Where(clip =>
                (string.IsNullOrWhiteSpace(camera) || string.Equals(clip.Camera, camera, StringComparison.OrdinalIgnoreCase)) &&
                (string.IsNullOrWhiteSpace(date) || clip.RecordedAtUtc.ToLocalTime().ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) == date))
                .ToList();

            var totalPages = Math.Max(1, (int)Math.Ceiling(filtered.Count / (double)PageSize));
            page = Math.Clamp(page, 1, totalPages);
            return new ClipPage(
                page,
                PageSize,
                filtered.Count,
                totalPages,
                _clips.Select(clip => clip.Camera).Distinct(StringComparer.OrdinalIgnoreCase).Order(StringComparer.OrdinalIgnoreCase).ToArray(),
                _clips.Select(clip => clip.RecordedAtUtc.ToLocalTime().ToString("yyyy-MM-dd", CultureInfo.InvariantCulture))
                    .Distinct().OrderDescending().ToArray(),
                filtered.Skip((page - 1) * PageSize).Take(PageSize).ToArray());
        }
    }

    public TimelineResult GetTimeline(string date, string? camera)
    {
        lock (_gate)
        {
            var events = _clips.Where(clip =>
                    clip.RecordedAtUtc.ToLocalTime().ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) == date &&
                    (string.IsNullOrWhiteSpace(camera) || string.Equals(clip.Camera, camera, StringComparison.OrdinalIgnoreCase)))
                .ToArray();
            return new TimelineResult(date, events.Length, events);
        }
    }

    public string? GetFilePath(Guid id)
    {
        lock (_gate)
            return _filePaths.GetValueOrDefault(id);
    }

    private static ClipItem? TryReadClip(string path)
    {
        var name = Path.GetFileNameWithoutExtension(path);
        var firstUnderscore = name.IndexOf('_');
        var lastUnderscore = name.LastIndexOf('_');
        if (firstUnderscore < 0 || lastUnderscore <= firstUnderscore) return null;

        var timeParts = name[..firstUnderscore].Split('-');
        var camera = name[(firstUnderscore + 1)..lastUnderscore];
        if (string.IsNullOrWhiteSpace(camera)) return null;

        var dateParts = (Directory.GetParent(path)?.Name ?? "").Split('-');
        int year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0;

        // Current layout: blink/YY-MM/YY-MM-DD/HH-mm-ss_Camera_Id.mp4
        var currentLayout = dateParts.Length == 3 && dateParts[0].Length == 2 &&
            int.TryParse(dateParts[0], out year) &&
            int.TryParse(dateParts[1], out month) &&
            int.TryParse(dateParts[2], out day) &&
            timeParts.Length == 3 &&
            int.TryParse(timeParts[0], out hour) &&
            int.TryParse(timeParts[1], out minute) &&
            int.TryParse(timeParts[2], out second);

        // Earlier layout: blink/YY-MM/DD-HH-mm-ss_Camera_Id.mp4
        var earlierLayout = !currentLayout && dateParts.Length == 2 && dateParts[0].Length == 2 &&
            int.TryParse(dateParts[0], out year) &&
            int.TryParse(dateParts[1], out month) &&
            timeParts.Length == 4 &&
            int.TryParse(timeParts[0], out day) &&
            int.TryParse(timeParts[1], out hour) &&
            int.TryParse(timeParts[2], out minute) &&
            int.TryParse(timeParts[3], out second);

        if (!currentLayout && !earlierLayout) return null;

        year += year >= 70 ? 1900 : 2000;
        if (!DateTime.TryParseExact(
                $"{year:D4}-{month:D2}-{day:D2} {hour:D2}:{minute:D2}:{second:D2}",
                "yyyy-MM-dd HH:mm:ss",
                CultureInfo.InvariantCulture,
                DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal,
                out var recordedAtUtc))
            return null;

        return new ClipItem(Guid.Empty, camera, recordedAtUtc, Path.GetFileName(path));
    }
}

record ClipItem(Guid Id, string Camera, DateTime RecordedAtUtc, string FileName);
record ClipPage(int Page, int PageSize, int TotalCount, int TotalPages, string[] Cameras, string[] Dates, ClipItem[] Clips);
record ScanResult(bool Success, string? Error, string? Folder, int TotalCount, int Page, int PageSize, int TotalPages, string[] Cameras, string[] Dates, ClipItem[] Clips)
{
    public static ScanResult Failed(string error) => new(false, error, null, 0, 1, 48, 1, [], [], []);
}

record TimelineResult(string Date, int TotalCount, ClipItem[] Events);
