# MONOLITH // Beat Visualizer — Versione macOS (`.dmg`)

Progetto standalone separato dalle versioni Windows (`monolith-beat-visualizer` e `MONOLITH-Desktop`).
Configurato per generare automaticamente **entrambi** i file `.dmg` tramite GitHub Actions:
- **`MONOLITH-2.0.0-arm64.dmg`** → Apple Silicon (M1 / M2 / M3 / M4)
- **`MONOLITH-2.0.0-x64.dmg`** → Mac Intel

Include:
- Icona personalizzata Retina `.icns` (generata automaticamente da `assets/icon.png`)
- **FFmpeg statico** incluso dentro l'app (con supporto GPU **Apple VideoToolbox** H.264/HEVC + CPU `libx264`/`libx265` con `aq-mode=3`, `2-PASS VBR`, `10-BIT MAIN10` e `bt709` SDR puro)
- Shortcut macOS `Cmd++`, `Cmd+-`, `Cmd+0`, `Cmd+Scroll` e menu `Edit` nativo (`Cmd+C/V/A/Z/Q`)
- Cartella export predefinita: `~/Movies/MONOLITH Exports` (`Filmati/MONOLITH Exports`)

---

## 1. Come ottenere i file `.dmg` (una volta sola, tramite GitHub)

1. Crea un account gratuito su [github.com](https://github.com) e crea un nuovo repository (anche **Privato**).
2. Carica tutto il contenuto di questa cartella `MONOLITH-macOS` (inclusa la cartella nascosta `.github/`!).
   - *Consigliato da terminale (`git`) dentro `D:\Programmi\MyOwn\MONOLITH-macOS`:*
     ```bash
     git init -b main
     git add .
     git commit -m "Initial MONOLITH macOS build"
     git remote add origin https://github.com/<TUO-UTENTE>/<TUO-REPO>.git
     git push -u origin main
     ```
   - *(Attenzione: se carichi trascinando i file sul sito web GitHub, verifica che venga caricata anche la cartella `.github/workflows/build-mac.yml`.)*
3. Su GitHub apri la tab **Actions**: partirà automaticamente il workflow **Build macOS DMG (Apple Silicon + Intel)** (~4–5 minuti).
4. Al termine, entra nel run completato → sezione **Artifacts** → scarica **`MONOLITH-macOS-DMG`**. Dentro troverai entrambi i file `.dmg` pronti da condividere.

---

## 2. Come installa l'app l'utente su Mac

1. Sceglie il file giusto:
   - `arm64` se ha un Mac con chip **M1 / M2 / M3 / M4**
   - `x64` se ha un vecchio Mac **Intel**
2. Apre il `.dmg` e trascina **MONOLITH** in **Applicazioni**.
3. **Solo al primo avvio** (l'app non è firmata con certificato Apple Developer a pagamento):
   - Prova ad aprirla → macOS blocca l'avvio la prima volta.
   - Vai in **Impostazioni di Sistema → Privacy e sicurezza** → scorri in basso → **Apri comunque** → **Apri**.
   - *(In alternativa da Terminale: `xattr -cr /Applications/MONOLITH.app`)*
4. Da quel momento parte normalmente con doppio click, senza installare Node.js né FFmpeg.

---

## 3. Build locale opzionale su un Mac

Se in futuro avrai un Mac sottomano e vorrai compilare senza GitHub:
1. Metti un binario statico `ffmpeg` compatibile in `bin/ffmpeg` (`chmod +x bin/ffmpeg`).
2. Esegui:
   ```bash
   npm install
   npm run dist:mac
   ```
