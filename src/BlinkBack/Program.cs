using BlinkBack;

var builder = WebApplication.CreateBuilder(args);
builder.WebHost.UseUrls("http://127.0.0.1:5080");

var app = builder.Build();
var index = new BlinkClipIndex();

app.UseDefaultFiles();
app.UseStaticFiles();

app.MapGet("/api/discover", () => Results.Ok(new
{
    folder = index.FindBlinkFolder(),
    message = index.FindBlinkFolder() is null
        ? "No Blink folder was found on a ready drive."
        : "Blink folder found."
}));

app.MapPost("/api/scan", (ScanRequest request) =>
{
    var folder = string.IsNullOrWhiteSpace(request.Folder)
        ? index.FindBlinkFolder()
        : request.Folder.Trim().Trim('"');

    if (string.IsNullOrWhiteSpace(folder))
        return Results.BadRequest(new { error = "BlinkBack could not find a blink folder. Connect the USB or enter its folder path." });

    var result = index.Scan(folder);
    return result.Success
        ? Results.Ok(result)
        : Results.BadRequest(new { error = result.Error });
});

app.MapGet("/api/clips", (string? camera, string? date, int? page) =>
    Results.Ok(index.GetPage(camera, date, page ?? 1)));

app.MapGet("/api/timeline", (string date, string? camera) =>
    Results.Ok(index.GetTimeline(date, camera)));

app.MapGet("/api/clip/{id:guid}", (Guid id) =>
{
    var path = index.GetFilePath(id);
    return path is not null && File.Exists(path)
        ? Results.File(path, "video/mp4", enableRangeProcessing: true)
        : Results.NotFound();
});

app.Run();

record ScanRequest(string? Folder);
