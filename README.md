# Hear a Smile

**Hear the smile on the other end of the call.**

Blind and low-vision people miss half of a video call: the smile when a joke lands, the nod that says "go on", the moment the other person looks away. Hear a Smile turns those expressions into soft, distinct sounds. The sighted partner runs the [Presage SmartSpectra SDK](https://github.com/Presage-Security/SmartSpectra) on their laptop; only short cue names like "smile" or "nod" travel to the listener, never video. It runs alongside whatever call app you already use.

Built for the [DEV × Presage SmartSpectra SDK Challenge, Round Two](https://dev.to/challenges/presage-2026-12-09).

**For personal calls between adults (18+) who both agree.** Not for work meetings, job interviews, classes or any workplace or school setting. Not a medical or certified assistive device. See the [Terms of Use](TERMS.md).

> **Demo video:** [youtu.be/O4wKLWH9M54](https://youtu.be/O4wKLWH9M54) · **Download for Windows:** [latest release](https://github.com/Midelcodes/hear-a-smile/releases/latest) · **DEV post:** [Presage SmartSpectra SDK Challenge entry](https://dev.to/midel/hear-a-smile-video-call-expressions-a-blind-person-can-hear-4npf)

| Sharer (camera side) | Listener |
| --- | --- |
| ![Sharer screen during a real call: camera preview with "Low light" notice, Smile meter full, and the cue log showing Laugh, Nod, Surprised look and Nod as sent](docs/sharer-live.png) | ![Listener screen: last cue, recent cues and what I want to hear](docs/listener-simulator.png) |

<sub>Left: Joshua's laptop during a real call (the Laugh cue has just been sent). Right: the listener screen, captured with the development simulator.</sub>

## How it works

```
 Sharer's laptop                          Relay (stores nothing)         Listener's laptop
 camera → SmartSpectra (on device)                                       no camera, no API key
   expressions, landmarks, talking  →  cue names only  →  "smile"  →    sound + optional word
   → cue detector → what's sent log       {"cue":"nod"}                   keyboard + screen reader
```

**Two roles, one app.**
- **I'm sharing** (sighted): turns on the camera, shows a six-character code to read aloud, and lists every cue as it's sent.
- **I'm listening**: types the code and hears the cues. Needs no camera, no Presage key, and no sight. The app speaks its welcome as soon as it opens, and every action has a key.

## What you hear

| Cue | Sound | Comes from |
| --- | --- | --- |
| Smile | Warm two-note chime, louder for a bigger smile | Expression model: *happiness*, held ≥ 0.4 s |
| Laugh | A quick sparkle of four rising notes | A strong smile while SmartSpectra detects talking |
| Surprised look | A soft rising "oh?" glide | Expression model: *surprise* |
| Nod | Two low wooden knocks | Landmarks: a down-and-up swing in head pitch |
| Head shake | Two knocks, left then right | Landmarks: two or more swings in head yaw |
| Looked away / Looking back | An airy swish, falling / rising | Landmarks: a held head turn, or the face leaving the frame |
| Worried look *(opt-in)* | A soft falling minor third | Expression model: *sadness + fear*, held 1.5 s |
| Frown *(opt-in)* | A short, muted low tone | Expression model: *anger + disgust + contempt*, held 1.5 s |

Listeners can switch between **sounds**, **words** (spoken quietly), or **both** while they learn (<kbd>W</kbd>). **Learn the sounds** (<kbd>T</kbd>) plays each one with its name, and <kbd>1</kbd>–<kbd>9</kbd> preview a single sound.

## Design principles

- **Describe faces, not minds.** Cues are named for what a sighted person would see ("a frown"), never what someone feels ("angry").
- **Both people choose, and the stricter choice wins.** The sharer picks what may be shared; the listener picks what they want to hear. A cue is sent only if both allow it. Worried looks and frowns are off by default on both sides, because misreading a frown costs more than missing a smile.
- **Nothing leaves unseen.** The sharer's screen lists every cue with its outcome: *sent*, *not sent: paused*, *not sent: you turned this off*, *not sent: your partner turned this off*.
- **Quiet, not chatty.** A cue fires only when an expression is strong and held, with a cooldown, so the sounds never compete with speech. Talking raises the nod threshold, so speaking doesn't read as nodding.
- **Only when it can see you properly.** Presage's model card says face analysis doesn't work when the face is turned well away from the camera, so expression cues are held back while the head is turned or out of view.

## How it uses SmartSpectra

| SmartSpectra signal | Used for |
| --- | --- |
| `face.expression`: probabilities for 8 expressions | Smile, laugh, surprised look, worried look, frown (smoothed, held, cooled down) |
| `face.landmarks`: 478 face-mesh points | Head yaw and pitch from the nose tip against the eye corners and chin → nod, head shake, looked away and back |
| `face.talking` | Laugh versus smile; a stricter nod threshold while talking |
| Validation status | Face out of view → "looked away"; live framing hints on the sharer's preview |
| Processing status and errors | Camera indicator, clear error messages (bad key, no Premium, network) |

All SDK calls are in [`src/sources/presage-face.js`](src/sources/presage-face.js); the cue logic is in [`src/cues.js`](src/cues.js). Face metrics need a Premium-enabled Presage key, and only the sharer needs one.

## Install on Windows (no coding needed)

1. Download **`Hear-a-Smile-Setup-1.0.3.exe`** from the [Releases page](https://github.com/Midelcodes/hear-a-smile/releases/latest) and open it. It installs for your Windows account only (no admin password), adds desktop and Start-menu shortcuts, and opens the app.
2. Because the app isn't code-signed yet, Windows SmartScreen may show "Windows protected your PC". Click **More info**, then **Run anyway**.
3. Can't install apps on this PC? Use **`Hear-a-Smile-Portable-1.0.3.exe`** instead. It runs without installing, but it starts more slowly because it unpacks itself each time.

**Listening** works on any 64-bit Windows 10 or 11 PC. It needs no key, no camera and nothing else.

**Sharing** (the camera side) also needs:
- a webcam, with **Windows Settings → Privacy & security → Camera → Let desktop apps access your camera** turned on;
- a **Premium-enabled Presage API key** (face cues aren't on free keys);
- Microsoft's free **Visual C++ Redistributable (x64)**. Most PCs already have it. If yours doesn't, the app says so and links to [Microsoft's download](https://aka.ms/vs/17/release/vc_redist.x64.exe) instead of crashing;
- an up-to-date graphics driver (the SDK uses Vulkan).

**Try both roles on one PC:** open the app and choose *I'm sharing*, then press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> to open a test listener window and type the code there.

**Use it between two PCs:** nothing to set up. The app connects through the public Hear a Smile relay (`wss://hear-a-smile-production.up.railway.app`) by default, so the sharer reads their code to the listener over the call and that's it.

**Uninstall:** Windows Settings → Apps → Installed apps → Hear a Smile → Uninstall. This also deletes the saved key and settings.

## Run it from source

Requirements: Windows 10/11 x64, macOS on Apple Silicon, or Linux x64/arm64 (glibc 2.35+); Node.js 20+ (24 LTS recommended); headphones for the listener.

```powershell
git clone https://github.com/Midelcodes/hear-a-smile.git
cd hear-a-smile
npm install
```

The two people connect through a **relay**, a tiny server that passes cue names between them. By default the app uses the public relay at `wss://hear-a-smile-production.up.railway.app`, so you don't need to run anything. To use another one, set **Settings → Relay address**:

**A. Try everything on one computer.** Works with the default relay, or offline with the relay built into the app (`ws://localhost:8787`):
```powershell
npm start            # choose "I'm sharing", then press Ctrl+Shift+L for a test listener window
```
(`npm run listener` opens a second copy with separate settings instead, if you prefer two apps.)

**B. Two laptops on the same Wi-Fi.** On one laptop run `npm run relay` before opening the app (the built-in relay only accepts connections from its own computer) and allow it through the Windows firewall for private networks. On both laptops, open **Settings → Relay address** and enter `ws://<that laptop's IP>:8787` (find the IP with `ipconfig`).

**C. Your own internet relay (Railway, about 2 minutes).** The public relay is deployed this way.
1. Fork this repo on GitHub.
2. In Railway: **New Project → Deploy from GitHub repo →** pick it, then in the service's **Settings** set **Root Directory** to `server`. Railway runs `npm start` and sets `PORT`.
3. Under **Settings → Networking**, click **Generate Domain**.
4. On both laptops, set **Settings → Relay address** to `wss://<your-domain>`.

Then:
- **Sharer:** paste your Presage key (Premium for face cues), read the consent screen, choose what to share, and read your code to your partner over the call.
- **Listener:** press <kbd>L</kbd>, type the code, and press Enter.

> **VS Code terminal?** Run `Remove-Item Env:ELECTRON_RUN_AS_NODE` first, or use a normal PowerShell window.

**Releases:** bump `version` in `package.json`, then create a GitHub release with the matching tag (for example `v1.0.4`), on github.com or with `git push origin v1.0.4`. The tag runs [`.github/workflows/release-windows.yml`](.github/workflows/release-windows.yml), which builds both .exe files on Windows and attaches them (and `SHA256SUMS.txt`) to the release, unless installers are already attached.

**Building the Windows installer yourself:** `npm run dist:win` writes `Hear-a-Smile-Setup-<version>.exe` and `Hear-a-Smile-Portable-<version>.exe` to `release/`. It works on Windows, and on Linux or macOS without Wine: [`build/after-pack.js`](build/after-pack.js) sets the icon and version details with resedit, and [`build/wine-shim/wine`](build/wine-shim/wine) extracts the NSIS uninstaller with electron-builder's own reader.

### Keys

| Everywhere | Listener | Sharer |
| --- | --- | --- |
| <kbd>L</kbd> / <kbd>S</kbd> choose a role (welcome) | <kbd>T</kbd> learn the sounds | <kbd>P</kbd> pause or resume sharing |
| <kbd>H</kbd> help · <kbd>R</kbd> repeat | <kbd>1</kbd>–<kbd>9</kbd> preview a sound | <kbd>X</kbd> end and turn the camera off |
| <kbd>M</kbd> mute · <kbd>+</kbd>/<kbd>−</kbd> volume | <kbd>W</kbd> sounds / words / both | |
| <kbd>V</kbd> voice: app voice, screen reader, off | <kbd>K</kbd> hear recent cues · <kbd>X</kbd> leave | |

## Consent and data handling

- **Two-person consent.** The sharer reads a consent screen and ticks agreement before the camera starts; only someone they give the code to can join. The listener chooses what to hear. Either side can stop at any time: the sharer with Pause (<kbd>P</kbd>) or End (<kbd>X</kbd>), the listener with Leave (<kbd>X</kbd>).
- **Visible camera state.** A live preview and a red *Camera on* marker show while sharing. *End* stops the SDK and releases the camera.
- **For adults on personal calls only.** Both people must be 18 or older. Don't use it in work meetings, interviews, classes or any workplace or school setting: Presage's terms forbid using the SDK to infer emotions there.
- **Video and face data never leave the sharer's laptop.** Per Presage's SDK Privacy Policy, images, video, audio and face data (such as landmark positions) are processed on the device and not sent to Presage. Hear a Smile records, saves and uploads none of them.
- **What crosses the network:** a join message with the room code, cue names with a strength value (`{"type":"cue","cue":"smile","s":0.82}`), and on/off states (camera, paused, which cue groups are shared or wanted). That's all.
- **The relay** (`server/relay.js`) pairs one sharer with one listener, forwards messages between them, and keeps nothing: no cue history, no accounts, no logs of its own. Messages are capped at 1 KB and 30 per second, and rooms expire after 4 hours. The public relay (`wss://hear-a-smile-production.up.railway.app`) runs on Railway in the US; like any web host, Railway's own request logs may record connecting IP addresses. Use `ws://localhost:8787` or your own relay if you'd rather not.
- **Stored locally:** the sharer's API key, consent timestamp and settings. *Settings → Withdraw consent and delete local data* erases all of it. Cues are never stored; the recent list lives in memory and is gone when the app closes.
- **What Presage's SDK sends to Presage** (per its [SDK Privacy Policy](https://presagetech.com/legal/privacy-policy)):
  - App credentials, an app attestation token, hashed device identifiers, the SDK version and the request's IP address, to check the API key and deliver models.
  - Usage records: session identifiers, start and end times and counts, not measurement values.
  - Automatically, during each session, any derived measurements (such as heart rate, breathing rate or HRV) with session identifiers. Presage uses these to generate AI "Insights" with Anthropic, and developers can't turn this off.

  Hear a Smile asks the SDK only for face signals and never requests, shows or uses Insights. Presage stores this information in the United States and keeps usage records and telemetry for up to 365 days.
- **SDK telemetry is off by default** (`enableTelemetry: false`) and can be turned on in Settings. Per [Presage's Telemetry and Privacy doc](https://github.com/Presage-Security/SmartSpectra/blob/main/docs/telemetry-and-privacy.md) it never includes video or measured values, but it is linked to the key's account. Turning it off doesn't stop the key check, model delivery or Insights.
- **Hear a Smile itself uses no AI service.** Spoken words use the operating system's voices, and the app sends no text to any speech or AI service.
- **Camera scope.** The Electron main process grants camera access (video only, never the microphone) only to the app's own local page.
- **Honest limits.** Expression detection is a best guess, and cues can be wrong or missed, especially in poor light, with the head turned, or with glasses glare. Cues arrive about a second after the expression. Hear a Smile is not a medical or assistive device certified for any purpose. It's a conversation aid, used only with both people's agreement and never for monitoring.

## For judges and testers

- **Quickest:** install the Windows app (above), choose *I'm sharing*, then press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd> and type the code in the test listener window.
- **Live, with a camera:** the sharer needs a **Premium-enabled Presage API key**, because face metrics aren't on free keys. The listener needs no key.
- **Without a key or camera:** from source, run `npm run demo`. It opens the sharer with a simulated face (it smiles, nods, shakes its head, looks away and laughs on a loop) plus a test listener window; choose *I'm sharing* and type the code in the listener. That exercises the full sharer → relay → listener path.
- No logins or accounts are needed beyond the Presage key.

## Terms of Use

Using Hear a Smile means agreeing to its [Terms of Use](TERMS.md): adults only, personal calls only, not for work or school settings, not medical, no reverse engineering of the SDK, provided as is. Questions go to [GitHub issues](https://github.com/Midelcodes/hear-a-smile/issues).

## Developing without a camera

```powershell
npm run sim      # simulator window: a scripted face smiles, nods, shakes, looks away, laughs
npm run demo     # the same, plus a test listener window
```

In the simulator's sharer screen, keys trigger expressions: <kbd>Q</kbd> smile, <kbd>W</kbd> laugh, <kbd>E</kbd> surprise, <kbd>A</kbd> nod, <kbd>S</kbd> head shake, <kbd>D</kbd> look away, <kbd>F</kbd> worried, <kbd>G</kbd> frown. Add `?script=0` to `dev/sim.html` to turn off the scripted loop.

## Project layout

```
main.js                      Electron main: safe SDK load, built-in relay, test listener window, camera scope
index.html, styles.css       UI for both roles
src/app.js                   Shell: screens, settings, voice, keyboard
src/sharer.js                Camera side: SDK → cue detector → consent-aware sending, "what your partner hears"
src/listener.js              Listening side: code entry, sounds/words, learn-the-sounds tour, recent cues
src/cues.js                  Expressions + landmarks + talking → cues
src/sounds.js                Listener sound palette (Web Audio, all synthesised)
src/relay.js                 Relay client, room codes
src/voice.js                 App voice / screen reader / captions
src/sources/presage-face.js  All SmartSpectra SDK calls
server/relay.js              The relay (built into the app, or deploy the server/ folder)
build/                       Windows icon, installer hooks (after-pack.js, dist-win.js, wine-shim/)
dev/                         Simulator (development only)
```

## Credits and licences

- Hear a Smile: MIT © 2026 Joshua Osayamen (see `LICENSE`). Built by Joshua Osayamen; Damilola volunteered to play the listener and narrate the demo video.
- [SmartSpectra SDK](https://github.com/Presage-Security/SmartSpectra) © Presage Technologies, licensed under [Presage's Terms of Service](https://physiology.presagetech.com/tos) and not covered by the MIT licence. It's installed from npm and isn't stored in this repo; the Windows installer includes its runtime files with Presage's `LICENSE` and `NOTICE`, as an app built with the SDK. The Electron wiring follows Presage's `nodejs/samples/electron-quickstart`. The landmark indices follow MediaPipe's face-mesh numbering, which Presage's docs reference.
