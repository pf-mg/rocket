export type PathEnv = Record<string, string | undefined>;
export interface PathOptions {
  env?: PathEnv;
  homeDir?: string;
  platform?: NodeJS.Platform;
  /** Raiz do Rocket (appRoot) usada por `desktopBootstrapPath`. */
  appRoot?: string;
}
export type RocketPlatform = "win32" | "darwin" | "linux";
export interface RocketPathInput {
  platform: RocketPlatform;
  env: Record<string, string | undefined>;
  homeDir: string;
  identity: "rocket";
  /** Raiz explícita (perfil de dev, testes). Sem ela vale a raiz padrão da plataforma. */
  appRoot?: string;
}
export interface RocketWorkspacePaths {
  dir: string;
  skills: string;
  commands: string;
  agents: string;
  plugins: string;
  tools: string;
  templates: string;
  templateDrafts: string;
  skillMemory: string;
  inbox: string;
  outbox: string;
  audit: string;
  autonomy: string;
  config: string;
}
export interface RocketPaths {
  appRoot: string;
  cacheRoot: string;
  electronUserData: string;
  serverState: string;
  rocketConfig: string;
  /** `<rocketConfig>/desktop-bootstrap.json`. */
  desktopBootstrap: string;
  /**
   * Pasta do sentinela do reset: irmã do appRoot (`<appRoot>-reset-pending`),
   * fora do appRoot e do cacheRoot para sobreviver ao apagar do perfil.
   */
  resetSentinelDir: string;
  engine: { config: string; data: string; state: string; cache: string; db: string; managed: string };
  workspace(root: string): RocketWorkspacePaths;
  isRocketOwned(path: string): boolean;
  externalRoots(): string[];
}
export declare const ROCKET_WORKSPACE_DIR_NAME: ".rocket";
export declare function rocketWorkspacePaths(root: string): RocketWorkspacePaths;
/** Resolve as raízes do Rocket (`identity: "rocket"`). */
export declare function resolveRocketPaths(input: RocketPathInput): RocketPaths;
export declare const ROCKET_APP_DATA_DIR_NAME: string;
export declare const DESKTOP_BOOTSTRAP_FILENAME: "desktop-bootstrap.json";
/** Raiz padrão do Rocket: pasta de dados de aplicativo do usuário + `ROCKET_APP_DATA_DIR_NAME`. */
export declare function rocketDefaultAppRoot(input: { platform: RocketPlatform; env?: PathEnv; homeDir: string }): string;
export declare const MAX_CONFIG_ROOT_LENGTH: 4096;
export declare function normalizeWorkspaceRootPath(value: unknown, opts?: PathOptions): string;
export declare function openworkConfigDir(opts?: PathOptions): string;
export declare function openworkServerConfigPath(opts?: PathOptions): string;
export declare function openworkEnvStorePath(opts?: PathOptions): string;
export declare function globalOpencodeConfigDir(opts?: PathOptions): string;
export declare function resolveGlobalOpencodeConfigPath(opts?: PathOptions): string;
export declare function workspaceOpencodeConfigCandidates(workspaceRoot: string): string[];
export declare function resolveWorkspaceOpencodeConfigPath(workspaceRoot: string): string;
export declare function desktopBootstrapPath(opts?: PathOptions): string;
export declare function expandHomePath(value: string, opts?: PathOptions): string;
export declare function openworkServerDataDir(opts?: PathOptions): string;
export declare function opencodeDataDirs(opts?: PathOptions): string[];
export declare function opencodeCacheDirs(opts?: PathOptions): string[];
