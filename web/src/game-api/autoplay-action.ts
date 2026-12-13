type InputReleaseCapability = {
  realtime?: boolean;
  isHostControl?: (action: Record<string, unknown>) => boolean;
  isInputRelease?: (action: Record<string, unknown>) => boolean;
};

// A release clears held human controls; it must never reclaim an automated
// seat. The server independently validates the action and its ownership.
export function blocksAutoplayAction(
  automated: boolean | undefined,
  module: InputReleaseCapability | undefined,
  action: Record<string, unknown>,
): boolean {
  return !!automated && !(module?.realtime && (module.isInputRelease?.(action) || module.isHostControl?.(action)));
}
