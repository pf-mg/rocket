const ownerLabel = "rocket.private-volume";

/** The caller holds the exclusive workspace lock throughout the volume's use. */
export async function openPrivateVolume(name: string, owner: string, provision: boolean): Promise<void> {
  if (!/^rocket-[a-f0-9]{32}$/.test(name) || !/^[a-f0-9]{64}$/.test(owner)) throw new Error("Invalid private volume identity");
  const { Volume, setDefaultBackend } = await import("microsandbox");
  setDefaultBackend("local");
  let volume;
  try {
    volume = await Volume.get(name);
  } catch (error) {
    if (!provision || !(error instanceof Error) || !("code" in error) || error.code !== "volumeNotFound") throw error;
    await Volume.builder(name).disk().size(256).label(ownerLabel, owner).create();
    volume = await Volume.get(name);
  }
  if (volume.kind !== "disk" || !volume.labels.some(([key, value]) => key === ownerLabel && value === owner)) {
    throw new Error("Private volume ownership could not be verified");
  }
}

/** Only this audited runtime's exclusive writable disk admission is relied on
 * when an older VM creation may still be pending. */
export async function resolveExclusivePrivateVolumeRuntime() {
  if (process.platform !== "darwin" && process.platform !== "linux") {
    throw new Error("Unverified sandbox volume exclusion on this platform");
  }
  const { resolveRuntime, resolveRuntimeVersion } = await import("microsandbox");
  const runtime = resolveRuntime();
  if (await resolveRuntimeVersion(runtime.msbPath) !== "0.7.15") {
    throw new Error("Sandbox recovery requires the verified microsandbox disk-locking runtime");
  }
  return { MSB_PATH: runtime.msbPath, MSB_LIBKRUNFW_PATH: runtime.libkrunfwPath };
}
