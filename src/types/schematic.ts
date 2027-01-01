export type SignalType = 'clock' | 'digital' | 'pwm' | 'bus' | 'analog' | 'interrupt';

export type NodeCategory = 'comms' | 'logic' | 'analog' | 'pin' | 'gate' | 'ref' | 'wireless' | 'rtos' | 'frame';

export type ToolMode = 'select' | 'wire' | 'probe';

export type WorkspaceTab = 'design' | 'pin-planner' | 'code';

export type BottomTab = 'output' | 'terminal' | 'problems' | 'telemetry' | 'serial';

export interface SchematicPort {
  id: string;
  label: string;
  side: 'left' | 'right' | 'top' | 'bottom';
  offsetY: number;
  offsetX?: number;
  direction: 'in' | 'out' | 'bidir';
  signalType: SignalType;
}

export interface SchematicNode {
  id: string;
  type: string;
  category: NodeCategory;
  title: string;
  subtitle: string;
  instanceName: string;
  x: number;
  y: number;
  width: number;
  height: number;
  caption?: string;
  summaryBadge?: string;
  ports: SchematicPort[];
  properties: Record<string, string | number | boolean>;
  gpioPin?: string;
  boardLabel?: string;
  pinSide?: 'left' | 'right';
}

export interface Waypoint {
  x: number;
  y: number;
}

export interface SchematicEdge {
  id: string;
  source: string;
  sourcePort: string;
  target: string;
  targetPort: string;
  signalType: SignalType;
  label?: string;
  waypoints?: Waypoint[];
}

export interface CanvasViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface CanvasState {
  nodes: SchematicNode[];
  edges: SchematicEdge[];
  viewport: CanvasViewport;
}

export interface PinMappingRecord {
  id: number;
  projectId: string;
  gpioPin: string;
  alias: string;
  peripheralNodeId: string;
  zephyrNodeLabel: string;
  boardLabel?: string;
  signalType?: SignalType;
}

export interface ComponentConfigRecord {
  id: number;
  projectId: string;
  nodeId: string;
  componentType: string;
  instanceName: string;
  propertiesJson: string;
}

export interface ProjectSummary {
  id: string;
  name: string;
  description: string;
  targetBoard: string;
  filename: string;
  activePinsCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectDetail {
  id: string;
  name: string;
  description: string;
  targetBoard: string;
  createdAt: string;
  updatedAt: string;
  schematic: {
    id: number;
    projectId: string;
    filename: string;
    canvasState: CanvasState;
  };
  pinMappings: PinMappingRecord[];
  componentConfigs: ComponentConfigRecord[];
}

export interface GeneratedFile {
  path: string;
  language: 'cpp' | 'c' | 'dts' | 'ini' | 'cmake' | 'yaml' | 'md';
  content: string;
  description: string;
}

export interface GenerateCodeResponse {
  projectId: string;
  generatedAt: string;
  files: GeneratedFile[];
  kconfigFlags: string[];
  summary: {
    peripherals: number;
    activePins: number;
    wires: number;
    flashEstimateBytes: number;
    flashPercent: number;
    sramEstimateBytes: number;
    sramPercent: number;
  };
}

export interface ToolchainToolStatus {
  name: string;
  found: boolean;
  path?: string;
  version?: string;
  required: boolean;
}

export interface ToolchainStatusResponse {
  ready: boolean;
  platform: string;
  zephyrBase: string | null;
  zephyrSdkDir: string | null;
  envConfigPath: string;
  tools: ToolchainToolStatus[];
  missingRequired: string[];
  checkedAt: string;
}

export interface BuildResponse {
  projectId: string;
  compiled: boolean;
  toolchainAvailable: boolean;
  success: boolean;
  timestamp: string;
  durationMs: number;
  command: string;
  logs: string[];
  errors: string[];
  flashBytes: number;
  flashTotalBytes: number;
  flashPercent: number;
  sramBytes: number;
  sramTotalBytes: number;
  sramPercent: number;
  targetBoard: string;
  sdkVersion: string;
  artifactPath: string | null;
  uf2Path?: string | null;
  uf2Available?: boolean;
  missingTools: string[];
}

export interface ErcProblem {
  id: string;
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  nodeId?: string;
}

export interface JlinkSettings {
  runner: 'auto' | 'jlink' | 'nrfjprog';
  device: string;
  interface: 'SWD';
  speedKhz: number;
  serialNumber: string;
  verifyAfterFlash: boolean;
  resetAfterFlash: boolean;
}

export interface JlinkToolInfo {
  name: 'JLinkExe' | 'nrfjprog' | 'west';
  found: boolean;
  path?: string;
  version?: string;
}

export interface JlinkStatusResponse {
  available: boolean;
  activeRunner: 'jlink' | 'nrfjprog' | null;
  tools: JlinkToolInfo[];
  settings: JlinkSettings;
  checkedAt: string;
}

export interface JlinkProbe {
  serialNumber: string;
  productName: string;
  connection: string;
  source: 'jlink' | 'nrfjprog';
}

export interface JlinkDetectResponse {
  ok: boolean;
  toolAvailable: boolean;
  runner: 'jlink' | 'nrfjprog' | null;
  probes: JlinkProbe[];
  message: string;
  logs: string[];
  checkedAt: string;
}

export interface JlinkTargetResponse {
  ok: boolean;
  connected: boolean;
  isNrf52840: boolean;
  toolAvailable: boolean;
  runner: 'jlink' | 'nrfjprog' | null;
  device: string;
  interface: 'SWD';
  speedKhz: number;
  vtrefVolts: number | null;
  partCode: string | null;
  variant: string | null;
  deviceId: string | null;
  flashKb: number | null;
  ramKb: number | null;
  message: string;
  logs: string[];
  checkedAt: string;
}

export interface JlinkFlashResponse {
  ok: boolean;
  flashed: boolean;
  toolAvailable: boolean;
  artifactExists: boolean;
  artifactPath: string | null;
  runner: 'jlink' | 'nrfjprog' | null;
  command: string;
  durationMs: number;
  message: string;
  logs: string[];
  errors: string[];
  staleArtifact?: boolean;
  checkedAt: string;
}

export interface WorkspaceProjectEntry {
  id: string;
  path: string;
  hasProjectFile: boolean;
  hasGeneratedCode: boolean;
  hasBuildDir: boolean;
  hasFirmwareArtifact: boolean;
  firmwarePath: string | null;
  uf2Available?: boolean;
  uf2Path?: string | null;
}

export interface WorkspaceStatusResponse {
  root: string;
  defaultRoot: string;
  appRoot: string;
  outsideAppDir: boolean;
  exists: boolean;
  writable: boolean;
  legacyInsideAppExists: boolean;
  legacyInsideAppPath: string;
  platform: string;
  projects: WorkspaceProjectEntry[];
}


