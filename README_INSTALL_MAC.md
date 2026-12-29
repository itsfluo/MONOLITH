# MONOLITH // Beat Visualizer — macOS Installation Guide

No Node.js, FFmpeg, or coding setup is required. FFmpeg is already bundled inside the app.

---

## 1. Choose the Right `.dmg` File

Download the file matching your Mac's chip (click **Apple menu `` → About This Mac** to check):

| Mac Chip | File to Download |
| :--- | :--- |
| **Apple Silicon** (`M1`, `M2`, `M3`, `M4`) | `MONOLITH-2.0.0-arm64.dmg` |
| **Intel** (older Macs) | `MONOLITH-2.0.0-x64.dmg` |

---

## 2. Install MONOLITH

1. Double-click the downloaded `.dmg` file to open it.
2. Drag **MONOLITH** into the **Applications** folder.
3. Eject the installer disk image from your Desktop or Finder sidebar.

---

## 3. First Launch (Unsigned App Bypass)

Because MONOLITH is not signed with a paid Apple Developer certificate, macOS will block the very first launch. You only need to do this **once**:

### Option A — System Settings (Recommended)
1. Open **Applications** and double-click **MONOLITH**.
2. When macOS displays *"MONOLITH Not Opened"* / *"Apple could not verify MONOLITH is free of malware"*, click **Done** (or **Cancel**).
3. Open **System Settings → Privacy & Security**.
4. Scroll down to the **Security** section and click **Open Anyway** next to the message about **MONOLITH**.
5. Click **Open** to confirm.

### Option B — Terminal (Quick One-Liner)
1. Open **Terminal** (`Cmd + Space`, type `Terminal`, press **Enter**).
2. Paste this command and press **Enter**:
   ```bash
   xattr -cr /Applications/MONOLITH.app
   ```
3. Open **MONOLITH** normally from **Applications** or **Launchpad**.

---

## 4. Good to Know

- **Exported videos:** Saved automatically to `~/Movies/MONOLITH Exports` (you can change the folder from the **EXPORT** tab using **BROWSE**).
- **Hardware GPU acceleration:** Apple **VideoToolbox** (H.264 / H.265) is detected automatically on supported Macs, alongside CPU `libx264` / `libx265` (with `2-PASS VBR` and `10-BIT MAIN10`).
- **Shortcuts:**
  - `Space` — Play / Pause
  - `I` / `O` — Set `IN` and `OUT` points on the timeline
  - `Cmd + +` / `Cmd + -` / `Cmd + Scroll` — Zoom the 9:16 preview (`Cmd + 0` to reset)

---

## 5. Troubleshooting

- **"App is damaged and can't be opened":** macOS Gatekeeper flags unsigned downloads this way. Run `xattr -cr /Applications/MONOLITH.app` in Terminal and launch again.
- **Wrong architecture error:** Make sure you installed `arm64` on M1–M4 Macs and `x64` on Intel Macs.
- **Cannot find exported MP4s:** Click **OPEN** in the **EXPORT** tab to reveal the folder in Finder.
