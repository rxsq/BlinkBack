# BlinkBack

BlinkBack is a small local web app for browsing motion clips exported by a Blink Sync Module 2.

## Baseline features

- Scan a Blink USB drive's `blink` folder for MP4 clips.
- Filter the feed by camera and date.
- Play a selected clip in the browser.
- Keep the USB drive as the source of truth; no clips are modified.

## Requirements

- .NET 10 SDK
- A browser that supports HTML video

## Run

From the repository root:

```powershell
dotnet run --project src/BlinkBack
```

Open the local URL printed by ASP.NET Core. Enter the path to the Blink folder on the USB drive, for example `E:\blink`, then select **Scan clips**.

The drive should be safely ejected from the Sync Module before connecting it to the PC. Clip timestamps in Blink filenames are UTC; BlinkBack displays them in the browser's local time zone.

## Scope

This is an early baseline. It does not automatically detect USB insertion, provide live view, or copy/modify recordings. The web server binds to localhost so the file browser is only available on the PC running it.
