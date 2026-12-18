// The fence info string for a familiar's workflow changes (#6821). Kept in
// its own module so the chat's segment splitter can find the block without
// importing the node catalog; the lazy chat card parses it.
export const FLOW_OPS_FENCE = "coven:flow-ops";
