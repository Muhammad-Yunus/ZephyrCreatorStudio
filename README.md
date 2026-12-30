<div align="center">

# Zephyr Creator Studio

**Visual schematic IDE & 1:1 firmware code generator for the nRF52840 Pro Micro running Zephyr RTOS / nRF Connect SDK (C/C++).**

<p>
  <img src="https://img.shields.io/badge/Target-nRF52840_ProMicro-0F172A?style=flat-square&logo=nordicsemiconductor&logoColor=white" alt="Target nRF52840 ProMicro" />
  <img src="https://img.shields.io/badge/SDK-nRF_Connect_SDK_v2.7+-0284C7?style=flat-square" alt="nRF Connect SDK v2.7+" />
  <img src="https://img.shields.io/badge/RTOS-Zephyr_C%2FC%2B%2B17-4F46E5?style=flat-square" alt="Zephyr RTOS" />
  <img src="https://img.shields.io/badge/Frontend-React_19_+_TypeScript-2563EB?style=flat-square&logo=react&logoColor=white" alt="React 19" />
  <img src="https://img.shields.io/badge/Backend-Express_+_SQLite_Drizzle-16A34A?style=flat-square&logo=sqlite&logoColor=white" alt="Express and SQLite" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white" alt="Tailwind CSS v4" />
  <img src="https://img.shields.io/badge/License-Apache--2.0-64748B?style=flat-square" alt="Apache 2.0" />
</p>

</div>

---

Inspired by **PSoC Creator**, Zephyr Creator Studio lets embedded engineers design firmware visually on a drag-and-drop orthogonal schematic canvas, validate pin assignments against the real **nRF52840 Pro Micro** (*nice!nano v2 / SuperMini*) hardware pinout, enforce live electrical wire DRC, inspect **70 hardware & RTOS blocks**, load **20 ready-to-build preset examples**, and synthesize clean 1:1 **nRF Connect SDK v2.7+** firmware projects (`src/main.cpp`, `.overlay`, `devicetree_generated.h`, `prj.conf`, `CMakeLists.txt`, and `west.yml`).

---

## Screenshots

### 1. Visual Schematic Canvas, Chip View & USB Serial Monitor
Drag peripheral blocks, route non-overlapping orthogonal wires with jump-bridges on crossings, inspect live pins on the nRF52840 Pro Micro board overlay, and talk directly to USB CDC/UART hardware via the built-in Web Serial console.

![Schematic Canvas and Serial Console](docs/screenshot-schematic-canvas.png)

### 2. File → Examples (20 Real Catalog-Backed Presets)
Load verified starter and advanced projects — from Blinking LED, UART Serial, SAADC, and PWM Dimming to Dual-Bus SPI1+I2C0, BLE Nordic UART (NUS), BLE HID Keyboard, Zephyr Multithreading (`k_thread` / `k_mutex` / `k_msgq`), Zbus + SMF, System OFF, and MCUboot OTA.

![File Examples Submenu](docs/screenshot-examples-menu.png)

### 3. Component Properties Inspector (Double-Click Any Block)
Configure real nRF52840 peripheral parameters including hardware instance selection (`pwm0..3`, `uart0..1`, `i2c0..1`, `spi1..3`, `timer1..4`, `rtc0/2`), verified SAADC analog pads (`P0.02 / AIN0`, `P0.29 / AIN5`, `P0.31 / AIN7`), resolution, gain, acquisition time, baud rates, TX power, and RTOS parameters.

![Component Properties Inspector](docs/screenshot-properties-inspector.png)

### 4. Pin Planner & Multiplexing Matrix
Full-screen hardware pinout diagram synchronized with a live conflict-checking multiplexing table covering every exposed GPIO, SAADC analog pad, NFC dual-use pad (`P0.09` / `P0.10`), and onboard LED (`P0.15`).

![Pin Planner Matrix](docs/screenshot-pin-planner.png)

### 5. 1:1 Zephyr / nRF Connect SDK Firmware Generator
Inspect and export synthesized, `west`-ready firmware files with live netlist trace comments, DRC status header, deduplicated Kconfig symbols, and `&pinctrl` DeviceTree overlays.

![Generated Code Explorer](docs/screenshot-code-generator.png)

---

## Key Features

- **Dedicated nRF52840 Pro Micro Hardware Accuracy** — Real pad coordinates, verified SAADC analog inputs (`P0.02/AIN0`, `P0.29/AIN5`, `P0.31/AIN7`), `P0.15` onboard LED1, `P0.09/P0.10` NFC dual-use conflict checks, and shared peripheral base address validation (`i2c0/spi0` at `0x40003000`, `i2c1/spi1` at `0x40004000`).
- **70 Catalog Components (10 Groups)** — Clock & Power, Low Power, GPIO & Timers, Analog & Audio, Wired Comms (UART, I2C, SPI, USB CDC/HID/MSC, QDEC), BLE & Wireless (GATT, NUS, HID, HRS, BAS, DIS, Beacon, Central, Mesh, OpenThread, ESB, NFC-A), Security & Storage (TRNG, CryptoCell-310, NVS, LittleFS, Settings), OTA & Bootloader (MCUboot, MCUmgr BLE/USB, UF2), RTOS & SDK (`k_thread`, `k_work`, `k_msgq`, `k_mutex`, Zbus, SMF, Shell, Logger, CoreDump), and Digital Logic (PPI, gates, DFF, Schmitt debounce).
- **Live Wire Interconnect Validation & DRC** — Blocks invalid connections directly on canvas (self-loops, `IN↔IN`, `OUT↔OUT`, signal-domain mismatches, digital-only pins wired to SAADC) and gates `/api/projects/:id/build` when electrical rule errors exist.
- **20 Preset Examples** — Categorized under **File → Examples** (*Basic*, *Peripherals & Protocols*, *BLE & Wireless*, *RTOS & Concurrency*, *Low Power & OTA*), persisted cleanly to SQLite with instant 1:1 code regeneration.
- **Real Toolchain Preflight & ZIP Export** — Automatically detects host `west`, `cmake`, `ninja`, and `ZEPHYR_BASE`; invokes real `west build` when installed or exports a ready-to-build ZIP bundle containing `scripts/setup-zephyr.sh` and `scripts/setup-zephyr.ps1`.
- **Zero Browser Storage** — All projects, schematics, pin mappings, component configs, and UI panel dimensions persist server-side in SQLite via Drizzle ORM.

---

## Project Structure

```text
.
├── docs/                                # README screenshots & documentation assets
│   ├── screenshot-schematic-canvas.png
│   ├── screenshot-examples-menu.png
│   ├── screenshot-properties-inspector.png
│   ├── screenshot-pin-planner.png
│   └── screenshot-code-generator.png
├── public/
│   └── assets/
│       └── nrf52840_promicro_transparent.png  # Board PCB overlay used by Pin Planner
├── scripts/
│   ├── setup-zephyr.sh                  # Linux / macOS nRF Connect SDK installer
│   └── setup-zephyr.ps1                 # Windows PowerShell installer
├── server/
│   ├── db.ts                            # SQLite connection (better-sqlite3)
│   ├── schema.ts                        # Drizzle ORM schema (5 tables)
│   ├── seed.ts                          # Default project seeding & schema migration
│   ├── generator.ts                     # 1:1 C++17, DeviceTree, Kconfig & west.yml synthesizer
│   ├── routes.ts                        # Express REST API (/api/*) with Zod validation
│   ├── toolchain.ts                     # Host Zephyr/NCS toolchain detector & west runner
│   ├── zip.ts                           # Pure-Node ZIP archive builder for firmware export
│   └── logger.ts                        # Structured server logger
├── src/
│   ├── components/
│   │   ├── TopBar.tsx                   # File -> Examples menu, tabs, Build & Flash actions
│   │   ├── SchematicCanvas.tsx          # Pan/zoom canvas, orthogonal router & live wire DRC
│   │   ├── SchematicNodeCard.tsx        # Block rendering & port compatibility indicators
│   │   ├── PinPlannerSidebar.tsx        # Right panel: Pin Planner chip view | Properties
│   │   ├── PinPlannerFullView.tsx       # Full-screen multiplexing & assignment matrix
│   │   ├── CodeView.tsx                 # Generated firmware file explorer & viewer
│   │   ├── BottomPanel.tsx              # Output, Terminal, Problems, Telemetry & Web Serial
│   │   ├── ProjectModals.tsx            # Projects, Web Serial Flash, Export & Settings modals
│   │   └── ErrorBoundary.tsx            # React error boundary fallback
│   ├── data/
│   │   ├── componentLibrary.ts          # 70 catalog blocks & verified nRF52840 pad specs
│   │   └── examples.ts                  # 20 DRC-validated preset examples (shared w/ backend)
│   ├── types/
│   │   └── schematic.ts                 # Shared TypeScript interfaces
│   ├── utils/
│   │   ├── wireRouter.ts                # Orthogonal Manhattan routing, crossings & overlap check
│   │   ├── wireRules.ts                 # Signal-domain & pad capability validation matrix
│   │   └── erc.ts                       # Full hardware + netlist Electrical/Design Rule Check
│   ├── App.tsx                          # Workspace orchestration & API synchronization
│   ├── index.css                        # Tailwind CSS v4 entry & schematic grid styling
│   └── main.tsx                         # React root mount
├── drizzle.config.ts                    # Drizzle Kit configuration
├── server.ts                            # Express + Vite middleware full-stack entry point
├── vite.config.ts                       # Vite 8 bundler config
├── tsconfig.json                        # TypeScript config
└── package.json                         # Scripts & dependencies
```

---

## System Architecture

```mermaid
flowchart LR
  subgraph Client["Frontend (React 19 + Vite 8 + Tailwind CSS v4)"]
    UI["TopBar (File / Examples / Build)"]
    Canvas["SchematicCanvas + Wire DRC"]
    PP["PinPlanner (Sidebar + Full View)"]
    Code["CodeView (7-File Explorer)"]
    Serial["Web Serial Monitor (USB CDC)"]
  end

  subgraph Shared["Shared Domain Rules (src/data & src/utils)"]
    Lib["componentLibrary.ts<br/>(70 blocks + nRF52840 pads)"]
    Ex["examples.ts<br/>(20 DRC-clean presets)"]
    Rules["wireRules.ts + erc.ts<br/>(Live & build-gate DRC)"]
  end

  subgraph Server["Backend (Express + tsx, server.ts)"]
    API["REST API (/api/*)<br/>Zod-validated"]
    Gen["generator.ts<br/>(NCS v2.7+ Synthesizer)"]
    TC["toolchain.ts<br/>(west / cmake / ninja probe)"]
    Zip["zip.ts<br/>(Export Bundle)"]
  end

  subgraph Storage["Persistence & Local Toolchain"]
    DB[("SQLite<br/>(better-sqlite3 + Drizzle)")]
    WS["workspace/{projectId}/<br/>main.cpp · .overlay · prj.conf · west.yml"]
    Board["nRF52840 Pro Micro<br/>(UF2 / west flash / USB CDC)"]
  end

  UI --> API
  Canvas --> Rules
  Canvas --> API
  PP --> API
  Code --> API
  Lib --> Canvas
  Lib --> Gen
  Ex --> API
  Rules --> Gen
  Rules --> API
  API --> DB
  API --> Gen
  Gen --> WS
  API --> TC
  TC --> WS
  API --> Zip
  Serial <--> Board
  WS -. "west build / flash" .-> Board
```

### Data Flow
1. **Design & Validate:** Placing blocks and wiring on `SchematicCanvas` validates every edge immediately via `wireRules.ts` and computes continuous DRC checks via `erc.ts`.
2. **Persist:** Changes debounce-save through `PUT /api/projects/:id` into SQLite (`projects`, `schematics`, `pin_mappings`, `component_configs`, `ui_preferences`).
3. **Synthesize:** `POST /api/projects/:id/generate` passes the schematic JSON and pin table through `server/generator.ts`, mirroring all 7 generated firmware files into `workspace/{projectId}/`.
4. **Build / Export:** `POST /api/projects/:id/build` enforces the DRC gate, checks local `west`/`cmake`/`ninja`/`ZEPHYR_BASE`, runs a real build when installed, or provides honest preflight logs and a ready-to-export ZIP bundle.

---

## Tech Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **UI Framework** | React 19, TypeScript, Lucide Icons | Interactive schematic IDE, pin planner, modals & code viewer |
| **Styling** | Tailwind CSS v4 (`@tailwindcss/vite`) | Light-mode engineering UI & orthogonal grid styling |
| **Build Tool** | Vite 8 | Fast client bundling and dev middleware integration |
| **Backend Server** | Node.js, Express 4, `tsx`, Zod | REST API, static serving, request validation & workspace mirroring |
| **Database & ORM** | SQLite (`better-sqlite3`), Drizzle ORM & Drizzle Kit | Persistent projects, schematics, pin mappings, configs & UI preferences |
| **Target Firmware** | Zephyr RTOS / nRF Connect SDK v2.7+ (C/C++17) | Synthesized firmware, DeviceTree overlays, `&pinctrl`, Kconfig & `west.yml` |
| **Hardware I/O** | Web Serial API | Direct USB CDC / UART serial send & receive console in Chromium browsers |

---

## How to Build

### 1. Run Zephyr Creator Studio Locally

**Prerequisites:** Node.js 20+ (22 LTS recommended) and `npm`.

```bash
# 1. Install dependencies
npm install

# 2. (Optional) Copy environment template
cp .env.example .env

# 3. Push SQLite schema and seed default workspace
npm run db:push
npm run db:seed

# 4. Start full-stack dev server (Express + Vite on http://localhost:3000)
npm run dev
```

### 2. Production Type-Check & Build

```bash
# TypeScript validation
npm run lint

# Compile production frontend bundle to dist/
npm run build

# Start production server (serves dist/ + /api/* on port 3000)
npm start
```

### 3. Build Generated Firmware for nRF52840 Pro Micro

1. Design your schematic or load a preset from **File → Examples**.
2. Open **File → Export west-ready ZIP…** and extract the archive locally.
3. Install the Zephyr / nRF Connect SDK toolchain (one-time setup):
   - **Linux / macOS:** `bash scripts/setup-zephyr.sh`
   - **Windows PowerShell:** `powershell -ExecutionPolicy Bypass -File scripts\setup-zephyr.ps1`
4. Compile and flash with `west`:

```bash
west build -p auto -b nrf52840dk/nrf52840 -- -DDTC_OVERLAY_FILE=boards/nrf52840_promicro.overlay
west flash
```

> **Tip:** For stock *nice!nano v2* UF2 bootloaders, include the **UF2 Bootloader Compat** block (`CONFIG_BUILD_OUTPUT_UF2=y`) and double-tap `RST` to copy `build/zephyr/zephyr.uf2`.

---

## How to Deploy

### Option A: Single-Process Node.js Server (VPS / Railway / Render / Fly.io)

1. Set environment variables (see `.env.example`):
   - `PORT=3000` (or platform-injected port)
   - `APP_URL=https://your-domain.example`
2. Build command:
   ```bash
   npm ci && npm run build
   ```
3. Start command:
   ```bash
   npm start
   ```
4. Mount a **persistent volume** at `/app/data` so the SQLite database (`data/zephyr-studio.db`) survives container restarts and redeploys.

### Option B: Docker Container

```dockerfile
FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build
ENV NODE_ENV=production
EXPOSE 3000
CMD ["npm", "start"]
```

```bash
docker build -t zephyr-creator-studio .
docker run -d -p 3000:3000 -v zephyr_data:/app/data --name zephyr-studio zephyr-creator-studio
```

### Keeping `public/assets/aistudio/` Out of Git

`public/assets/aistudio/` is already listed in `.gitignore`. The board PCB image used by the running app lives cleanly at `public/assets/nrf52840_promicro_transparent.png`, so removing `public/assets/aistudio/` from your remote Git repository will **not** break the app:

```bash
git rm -r --cached public/assets/aistudio
git commit -m "chore: untrack public/assets/aistudio and move screenshots to docs/"
git push
```

---

## License

Apache License 2.0 — see source headers for details.
