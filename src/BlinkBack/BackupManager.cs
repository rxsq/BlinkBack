namespace BlinkBack;

using System.Collections.Concurrent;
using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;

sealed class BackupManager
{
    private readonly ConcurrentDictionary<Guid, JobState> _jobs = new();
    private static readonly JsonSerializerOptions JsonOptions = new() { WriteIndented = true };
    private const int BufferSize = 1024 * 1024;

    public BackupJobSnapshot StartBackup(string sourceFolder, string destinationRoot)
    {
        var source = Path.GetFullPath(sourceFolder.Trim().Trim('"'));
        var destination = Path.GetFullPath(destinationRoot.Trim().Trim('"'));
        if (!Directory.Exists(source))
            throw new InvalidOperationException("The Blink source folder was not found.");

        var sourceVolume = Path.GetPathRoot(source) ?? "";
        var destinationVolume = Path.GetPathRoot(destination) ?? "";
        if (string.Equals(sourceVolume, destinationVolume, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("Choose a backup destination on a different drive from the Blink USB.");

        if (Overlaps(source, destination))
            throw new InvalidOperationException("The backup folder cannot be inside or above the Blink source folder.");

        var files = Directory.EnumerateFiles(source, "*.mp4", SearchOption.AllDirectories).ToArray();
        if (files.Length == 0)
            throw new InvalidOperationException("There are no MP4 clips to back up.");

        long totalBytes = 0;
        foreach (var file in files)
            totalBytes = checked(totalBytes + new FileInfo(file).Length);

        var drive = DriveInfo.GetDrives().FirstOrDefault(candidate =>
            string.Equals(candidate.Name.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar),
                destinationVolume.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar),
                StringComparison.OrdinalIgnoreCase));
        if (drive is null || !drive.IsReady)
            throw new InvalidOperationException("The backup destination drive is not ready.");
        if (drive.AvailableFreeSpace < totalBytes + 512L * 1024 * 1024)
            throw new InvalidOperationException("The backup drive does not have enough free space for the clips and a safety margin.");

        Directory.CreateDirectory(destination);
        var id = Guid.NewGuid();
        var stamp = DateTime.Now.ToString("yyyy-MM-dd_HHmmss", CultureInfo.InvariantCulture);
        var finalFolder = Path.Combine(destination, "BlinkBack_" + stamp + "_" + id.ToString("N")[..6]);
        var stagingFolder = Path.Combine(destination, ".BlinkBack_partial_" + id.ToString("N"));
        var job = new JobState(id, source, destination, stagingFolder, finalFolder, files.Length, totalBytes);
        _jobs[id] = job;
        _ = Task.Run(() => RunBackupAsync(job, files));
        return Snapshot(job);
    }

    public BackupJobSnapshot? GetJob(Guid id) =>
        _jobs.TryGetValue(id, out var job) ? Snapshot(job) : null;

    public IReadOnlyList<SavedBackup> ListBackups(string destinationRoot)
    {
        var root = Path.GetFullPath(destinationRoot.Trim().Trim('"'));
        if (!Directory.Exists(root)) return [];

        var backups = new List<SavedBackup>();
        foreach (var folder in Directory.EnumerateDirectories(root, "BlinkBack_*", SearchOption.TopDirectoryOnly))
        {
            var manifest = ReadManifest(Path.Combine(folder, "manifest.json"));
            if (manifest is not { Complete: true }) continue;
            var clipFolder = Path.Combine(folder, "blink");
            if (!Directory.Exists(clipFolder)) continue;
            backups.Add(new SavedBackup(
                Path.GetFileName(folder),
                folder,
                clipFolder,
                manifest.CreatedUtc,
                manifest.FileCount,
                manifest.TotalBytes,
                manifest.SourceFolder));
        }
        return backups.OrderByDescending(item => item.CreatedUtc).ToArray();
    }

    public async Task<EraseResult> EraseBackedUpClipsAsync(string sourceFolder, string backupFolder)
    {
        var source = Path.GetFullPath(sourceFolder.Trim().Trim('"'));
        var backup = Path.GetFullPath(backupFolder.Trim().Trim('"'));
        var manifest = ReadManifest(Path.Combine(backup, "manifest.json"));
        if (manifest is not { Complete: true })
            throw new InvalidOperationException("That folder does not contain a completed BlinkBack backup.");
        if (!string.Equals(Path.GetFullPath(manifest.SourceFolder), source, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("This backup was made from a different source path. Back up the currently connected USB first.");

        var currentFiles = Directory.EnumerateFiles(source, "*.mp4", SearchOption.AllDirectories).ToArray();
        if (currentFiles.Length != manifest.Files.Count)
            throw new InvalidOperationException("The USB clip list changed after backup. Create a fresh backup before erasing.");

        var expected = manifest.Files.ToDictionary(file => file.RelativePath, StringComparer.OrdinalIgnoreCase);
        foreach (var sourcePath in currentFiles)
        {
            var relative = ToManifestPath(Path.GetRelativePath(source, sourcePath));
            if (!expected.TryGetValue(relative, out var entry))
                throw new InvalidOperationException("A clip was added or changed after backup. Create a fresh backup before erasing.");

            var archivedRelative = relative.Replace('/', Path.DirectorySeparatorChar);
            var archivedPath = Path.GetFullPath(Path.Combine(backup, "blink", archivedRelative));
            var archiveRoot = EnsureTrailingSeparator(Path.GetFullPath(Path.Combine(backup, "blink")));
            if (!archivedPath.StartsWith(archiveRoot, StringComparison.OrdinalIgnoreCase) || !File.Exists(archivedPath))
                throw new InvalidOperationException("A clip is missing from the PC backup. Nothing was erased.");

            var sourceInfo = new FileInfo(sourcePath);
            var archiveInfo = new FileInfo(archivedPath);
            if (sourceInfo.Length != entry.Length || archiveInfo.Length != entry.Length)
                throw new InvalidOperationException("A clip changed or is missing from the backup. Create a fresh backup before erasing.");

            await using var sourceStream = new FileStream(sourcePath, FileMode.Open, FileAccess.Read, FileShare.Read,
                BufferSize, FileOptions.Asynchronous | FileOptions.SequentialScan);
            var sourceHash = Convert.ToHexString(await SHA256.HashDataAsync(sourceStream));
            await using var archiveStream = new FileStream(archivedPath, FileMode.Open, FileAccess.Read, FileShare.Read,
                BufferSize, FileOptions.Asynchronous | FileOptions.SequentialScan);
            var archiveHash = Convert.ToHexString(await SHA256.HashDataAsync(archiveStream));
            if (!string.Equals(sourceHash, entry.Sha256, StringComparison.OrdinalIgnoreCase) ||
                !string.Equals(archiveHash, entry.Sha256, StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("A clip failed the backup check. Nothing was erased; create a fresh backup.");
        }

        long erasedBytes = 0;
        foreach (var sourcePath in currentFiles)
        {
            erasedBytes += new FileInfo(sourcePath).Length;
            File.Delete(sourcePath);
        }
        return new EraseResult(currentFiles.Length, erasedBytes);
    }

    private async Task RunBackupAsync(JobState job, string[] sourceFiles)
    {
        try
        {
            job.Status = "Copying";
            job.Message = "Copying clips and checking each file…";
            Directory.CreateDirectory(Path.Combine(job.StagingFolder, "blink"));
            var entries = new List<BackupFileEntry>(sourceFiles.Length);
            var buffer = new byte[BufferSize];

            foreach (var sourcePath in sourceFiles)
            {
                var relative = Path.GetRelativePath(job.SourceFolder, sourcePath);
                var destinationPath = Path.Combine(job.StagingFolder, "blink", relative);
                Directory.CreateDirectory(Path.GetDirectoryName(destinationPath)!);

                using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
                await using (var source = new FileStream(sourcePath, FileMode.Open, FileAccess.Read, FileShare.Read,
                    BufferSize, FileOptions.Asynchronous | FileOptions.SequentialScan))
                await using (var destination = new FileStream(destinationPath, FileMode.CreateNew, FileAccess.Write, FileShare.None,
                    BufferSize, FileOptions.Asynchronous | FileOptions.SequentialScan))
                {
                    int read;
                    while ((read = await source.ReadAsync(buffer)) > 0)
                    {
                        hash.AppendData(buffer, 0, read);
                        await destination.WriteAsync(buffer.AsMemory(0, read));
                        Interlocked.Add(ref job.BytesCopied, read);
                    }
                    await destination.FlushAsync();
                }

                var sourceHash = Convert.ToHexString(hash.GetHashAndReset());
                await using var verify = new FileStream(destinationPath, FileMode.Open, FileAccess.Read, FileShare.Read,
                    BufferSize, FileOptions.Asynchronous | FileOptions.SequentialScan);
                var destinationHash = Convert.ToHexString(await SHA256.HashDataAsync(verify));
                if (!string.Equals(sourceHash, destinationHash, StringComparison.Ordinal))
                    throw new IOException("A copied clip did not pass SHA-256 verification: " + Path.GetFileName(sourcePath));

                entries.Add(new BackupFileEntry(ToManifestPath(relative), new FileInfo(sourcePath).Length, sourceHash));
                Interlocked.Increment(ref job.FilesCopied);
            }

            job.Status = "Writing manifest";
            job.Message = "All clips verified. Writing the backup manifest…";
            var manifest = new BackupManifest(
                true,
                DateTimeOffset.UtcNow,
                job.SourceFolder,
                entries.Count,
                job.TotalBytes,
                entries);
            await using (var manifestStream = new FileStream(Path.Combine(job.StagingFolder, "manifest.json"),
                FileMode.CreateNew, FileAccess.Write, FileShare.None, 64 * 1024, FileOptions.Asynchronous))
            {
                await JsonSerializer.SerializeAsync(manifestStream, manifest, JsonOptions);
                await manifestStream.FlushAsync();
            }

            Directory.Move(job.StagingFolder, job.FinalFolder);
            job.ArchiveFolder = job.FinalFolder;
            job.Status = "Completed";
            job.Message = "Backup complete. Every copied clip passed SHA-256 verification.";
        }
        catch (Exception exception)
        {
            job.Status = "Failed";
            job.Message = exception.Message;
        }
    }

    private static BackupManifest? ReadManifest(string path)
    {
        try
        {
            if (!File.Exists(path)) return null;
            return JsonSerializer.Deserialize<BackupManifest>(File.ReadAllText(path),
                new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
        }
        catch (Exception exception) when (exception is IOException or JsonException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    private static BackupJobSnapshot Snapshot(JobState job) => new(
        job.Id,
        job.Status,
        job.Message,
        job.FilesCopied,
        job.TotalFiles,
        Interlocked.Read(ref job.BytesCopied),
        job.TotalBytes,
        job.ArchiveFolder);

    private static bool Overlaps(string source, string destination)
    {
        var sourceFull = EnsureTrailingSeparator(Path.GetFullPath(source));
        var destinationFull = EnsureTrailingSeparator(Path.GetFullPath(destination));
        return sourceFull.StartsWith(destinationFull, StringComparison.OrdinalIgnoreCase) ||
               destinationFull.StartsWith(sourceFull, StringComparison.OrdinalIgnoreCase);
    }

    private static string EnsureTrailingSeparator(string path) =>
        path.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + Path.DirectorySeparatorChar;

    private static string ToManifestPath(string path) =>
        path.Replace(Path.DirectorySeparatorChar, '/').Replace(Path.AltDirectorySeparatorChar, '/');

    private sealed class JobState(
        Guid id,
        string sourceFolder,
        string destinationRoot,
        string stagingFolder,
        string finalFolder,
        int totalFiles,
        long totalBytes)
    {
        public Guid Id { get; } = id;
        public string SourceFolder { get; } = sourceFolder;
        public string DestinationRoot { get; } = destinationRoot;
        public string StagingFolder { get; } = stagingFolder;
        public string FinalFolder { get; } = finalFolder;
        public int TotalFiles { get; } = totalFiles;
        public long TotalBytes { get; } = totalBytes;
        public string Status = "Queued";
        public string Message = "Backup queued.";
        public int FilesCopied;
        public long BytesCopied;
        public string? ArchiveFolder;
    }
}

record BackupJobSnapshot(Guid Id, string Status, string Message, int FilesCopied, int TotalFiles, long BytesCopied, long TotalBytes, string? ArchiveFolder);
record SavedBackup(string Name, string Folder, string ClipFolder, DateTimeOffset CreatedUtc, int FileCount, long TotalBytes, string SourceFolder);
record EraseResult(int FileCount, long BytesErased);
record BackupFileEntry(string RelativePath, long Length, string Sha256);
record BackupManifest(bool Complete, DateTimeOffset CreatedUtc, string SourceFolder, int FileCount, long TotalBytes, List<BackupFileEntry> Files);
