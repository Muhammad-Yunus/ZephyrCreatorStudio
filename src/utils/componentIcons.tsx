import type { ComponentType } from 'react';
import {
  Activity,
  BatteryCharging,
  Bell,
  Binary,
  Bluetooth,
  BluetoothConnected,
  BluetoothSearching,
  Box,
  Bug,
  Clock,
  Cpu,
  Database,
  DownloadCloud,
  FileCode2,
  FileText,
  FolderOpen,
  Gauge,
  GitBranch,
  HardDrive,
  HeartPulse,
  KeyRound,
  Keyboard,
  Layers,
  Lightbulb,
  Lock,
  Mail,
  MemoryStick,
  Mic,
  Moon,
  MousePointerClick,
  Network,
  Play,
  Power,
  Radio,
  Repeat,
  RotateCcw,
  RotateCw,
  ScrollText,
  Send,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Shuffle,
  Sliders,
  Sparkles,
  Square,
  Terminal,
  Thermometer,
  Timer,
  ToggleLeft,
  Usb,
  Volume2,
  Waves,
  Wifi,
  Workflow,
  Zap,
  type LucideProps,
} from 'lucide-react';
import type { LibraryGroup } from '../data/componentLibrary';

const ICON_BY_TYPE: Record<string, ComponentType<LucideProps>> = {
  // Clock & Power
  clock: Clock,
  lfclk: Timer,
  dcdc: Zap,
  temp_sensor: Thermometer,
  // Low Power
  pm_mgmt: Moon,
  system_off: Power,
  pof: ShieldAlert,
  retained_mem: MemoryStick,
  // GPIO & Timers
  pin: Square,
  gpio_led: Lightbulb,
  gpio_button: MousePointerClick,
  pwm: Waves,
  servo: Gauge,
  buzzer: Volume2,
  ws2812: Sparkles,
  counter: Repeat,
  rtc: Clock,
  watchdog: ShieldCheck,
  k_timer: Timer,
  // Analog & Audio
  adc: Activity,
  battery_mon: BatteryCharging,
  comp: Sliders,
  pdm: Mic,
  pdm_mic: Mic,
  i2s: Volume2,
  vref_gnd: Power,
  // Wired Comms
  uart: Send,
  i2c: Network,
  spi: GitBranch,
  usb_cdc: Usb,
  usb_hid: Keyboard,
  usb_msc: HardDrive,
  qdec: RotateCw,
  // BLE & Wireless
  ble_peripheral: Bluetooth,
  ble_nus: BluetoothConnected,
  ble_hid: Keyboard,
  ble_hrs: HeartPulse,
  ble_bas: BatteryCharging,
  ble_dis: FileText,
  ble_beacon: BluetoothSearching,
  ble_central: Radio,
  ble_mesh: Network,
  openthread: Wifi,
  esb: Radio,
  nfct: Wifi,
  // Security & Storage
  rng: Shuffle,
  cryptocell: Lock,
  crypto_cc310: Lock,
  nvs: Database,
  littlefs: FolderOpen,
  settings: Settings,
  // OTA & Bootloader
  mcuboot: Shield,
  mcumgr_ble: DownloadCloud,
  mcumgr_usb: Usb,
  nrf_dfu: RotateCcw,
  // RTOS & SDK
  k_thread: Cpu,
  k_work: Play,
  k_msgq: Mail,
  k_mutex: KeyRound,
  zbus: Workflow,
  smf: Layers,
  shell: Terminal,
  logger: ScrollText,
  coredump: Bug,
  // Digital Logic
  ppi: Shuffle,
  ppi_link: Shuffle,
  control_reg: ToggleLeft,
  status_reg: Binary,
  and_gate: GitBranch,
  or_gate: GitBranch,
  not_gate: Binary,
  dff: Box,
  schmitt: Activity,
  // Code & Control
  text_const: FileText,
  while_loop: Repeat,
  while_cond: Workflow,
  // Misc safety
  file: FileCode2,
};

const GROUP_BADGE_STYLE: Record<LibraryGroup, string> = {
  'Clock & Power': 'bg-sky-50 border-sky-200 text-[#0070C5]',
  'Low Power': 'bg-emerald-50 border-emerald-200 text-emerald-700',
  'GPIO & Timers': 'bg-green-50 border-green-200 text-green-700',
  'Analog & Audio': 'bg-amber-50 border-amber-200 text-amber-700',
  'Wired Comms': 'bg-blue-50 border-blue-200 text-blue-700',
  'BLE & Wireless': 'bg-violet-50 border-violet-200 text-[#7929D2]',
  'Security & Storage': 'bg-slate-100 border-slate-300 text-slate-700',
  'OTA & Bootloader': 'bg-purple-50 border-purple-200 text-[#9454DB]',
  'RTOS & SDK': 'bg-indigo-50 border-indigo-200 text-indigo-700',
  'Digital Logic': 'bg-teal-50 border-teal-200 text-teal-700',
  'Code & Control': 'bg-sky-50 border-sky-200 text-[#0070C5]',
};

const GROUP_ICON_COLOR: Record<LibraryGroup, string> = {
  'Clock & Power': 'text-[#0070C5]',
  'Low Power': 'text-emerald-700',
  'GPIO & Timers': 'text-green-700',
  'Analog & Audio': 'text-amber-700',
  'Wired Comms': 'text-blue-700',
  'BLE & Wireless': 'text-[#7929D2]',
  'Security & Storage': 'text-slate-700',
  'OTA & Bootloader': 'text-[#9454DB]',
  'RTOS & SDK': 'text-indigo-700',
  'Digital Logic': 'text-teal-700',
  'Code & Control': 'text-[#0070C5]',
};

export function ComponentLibraryIcon({
  type,
  group,
  className = 'w-3.5 h-3.5',
  bare = false,
}: {
  type: string;
  group: LibraryGroup;
  className?: string;
  bare?: boolean;
}) {
  const Icon = ICON_BY_TYPE[type] ?? Bell;
  if (bare) {
    const colorClass = GROUP_ICON_COLOR[group] ?? 'text-slate-600';
    return <Icon className={`${className} shrink-0 ${colorClass}`} strokeWidth={1.75} aria-hidden="true" />;
  }
  const badgeClass = GROUP_BADGE_STYLE[group] ?? 'bg-slate-100 border-slate-200 text-slate-600';
  return (
    <span
      className={`w-6 h-6 rounded-md border flex items-center justify-center shrink-0 ${badgeClass}`}
      aria-hidden="true"
    >
      <Icon className={className} strokeWidth={1.85} />
    </span>
  );
}
