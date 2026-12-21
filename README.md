# BlinkBack

BlinkBack is a small local web app for browsing motion clips stored by a Blink Sync Module 2.

## Features

- Finds a mounted drive with a top-level `blink` folder, or lets you enter a folder path.
- Indexes USB clips once and loads events for the selected date.
- Displays an NVR-style playback screen with a compact event list and zoomable, draggable day timeline.\n- Filters events by camera, date, and time range.
- Automatically creates browser-side thumbnails for the visible event list.
- Filters by camera and local calendar date.
- Plays MP4 clips in the browser with range requests.
- Leaves USB recordings untouched.

## Requirements

- .NET 10 SDK
- A modern browser with HTML video support

## Run

From the repository root:

```powershell
dotnet run --project src/BlinkBack
```

Open the local address shown by ASP.NET Core. BlinkBack uses `http://127.0.0.1:5080`. It will look for the Blink folder automatically; click **Find USB drive** to search again, or enter a path such as `E:\blink` and select **Scan clips**.

Use Blink's safe eject option before removing the USB from the Sync Module. Blink clip timestamps are UTC and are displayed in the PC's local time zone.

## Scope

BlinkBack runs locally on the PC and currently handles the dated folders and filenames used by the author's Sync Module 2, such as `blink/26-12/26-12-21/00-01-38_frontyardcam_707.mp4`. It does not provide live view or modify recordings.
