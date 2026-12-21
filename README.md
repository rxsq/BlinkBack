# BlinkBack

BlinkBack is a small local web app for browsing and archiving motion clips stored by a Blink Sync Module 2.

## Features

- Finds a mounted drive with a top-level `blink` folder, or lets you enter a folder path.
- Browses clips in an NVR-style player, event list, and zoomable day timeline.
- Filters events by camera, date, and time range.
- Automatically creates browser-side thumbnails for visible events.
- Copies MP4 clips to a different PC drive and verifies every copied file with SHA-256.
- Browses saved PC archives without the Blink USB connected.
- Can erase MP4 clips from the USB after verifying that the archive still matches. It leaves Blink metadata folders and the USB filesystem intact.

## Requirements

- .NET 10 SDK
- A modern browser with HTML video support

## Run

From the repository root:

```powershell
dotnet run --project src/BlinkBack
```

Open the local address shown by ASP.NET Core. BlinkBack uses `http://127.0.0.1:5080`. It will look for the Blink folder automatically; click **Find USB drive** to search again, or enter a path such as `E:\blink` and select **Scan clips**.

The backup destination defaults to `D:\BlinkBackArchive`. Choose a destination on a different drive from the Blink USB. A completed backup preserves the clip folders and filenames, so it can be selected under **Saved backups** and opened in the same event browser.

Before using the erase control, safely eject the USB from the Sync Module, connect it to the PC, select the verified backup made from that USB, and check the acknowledgement. Erase deletes MP4 files only after checking that the current USB clips and PC archive match the saved SHA-256 manifest.

## Scope

BlinkBack currently handles the dated folders and filenames used by the author's Sync Module 2, such as `blink/26-12/26-12-21/00-01-38_frontyardcam_707.mp4`. Live view is not implemented yet.
