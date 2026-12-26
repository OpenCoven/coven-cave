export const PSYCHE_CAVE_OBSERVATION_PIN = Object.freeze({
  profile: "psyche.experimental.cave-observation.v1",
  producer: "c2fed26d6fcfd6485e771a2c7ce30228b47de391",
  projection: "fb0136fe2dd207f7f034a85aa2083766dba80e6d0aae4dcf59159cce06fc1c99",
  manifest: "3c6a7f3956c01793bb353ea2c50870308a7a9ff9fcc290e1d26e7473a74781e6",
} as const);

export const PSYCHE_OBSERVATION_SCHEMAS = [
  "psyche.graph.v1", "psyche.graph_node.v1", "psyche.execution_binding.v1",
  "psyche.recovery.v1", "psyche.approval.v1", "psyche.approval_response.v1",
] as const;
export type PsycheObservationSchema = typeof PSYCHE_OBSERVATION_SCHEMAS[number];
export type PsycheObservationRecord = Readonly<Record<string, unknown>> & { readonly schema_version: PsycheObservationSchema };
export type PsycheObservationReference = { readonly pin: typeof PSYCHE_CAVE_OBSERVATION_PIN; readonly schema: PsycheObservationSchema; readonly reference: string; readonly observedAt: string };
const REFERENCE_PREFIX: Record<PsycheObservationSchema, string> = {
  "psyche.graph.v1": "grf_",
  "psyche.graph_node.v1": "nod_",
  "psyche.execution_binding.v1": "att_",
  "psyche.recovery.v1": "rcv_",
  "psyche.approval.v1": "apr_",
  "psyche.approval_response.v1": "aps_",
};

function samePin(value: unknown): value is typeof PSYCHE_CAVE_OBSERVATION_PIN {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const pin = value as Record<string, unknown>;
  return Object.keys(pin).length === 4 && Object.entries(PSYCHE_CAVE_OBSERVATION_PIN).every(([key, expected]) => pin[key] === expected);
}

export function normalizePsycheObservationReference(value: unknown): PsycheObservationReference | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const reference = value as Record<string, unknown>;
  if (Object.keys(reference).some((key) => !["pin", "schema", "reference", "observedAt"].includes(key))) return undefined;
  if (!samePin(reference.pin) || !PSYCHE_OBSERVATION_SCHEMAS.includes(reference.schema as PsycheObservationSchema)) return undefined;
  const schema = reference.schema as PsycheObservationSchema;
  const prefix = REFERENCE_PREFIX[schema];
  if (typeof reference.reference !== "string" || !reference.reference.startsWith(prefix) || !/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(reference.reference.slice(prefix.length))) return undefined;
  if (typeof reference.observedAt !== "string" || !Number.isFinite(Date.parse(reference.observedAt)) || new Date(reference.observedAt).toISOString() !== reference.observedAt) return undefined;
  return { pin: PSYCHE_CAVE_OBSERVATION_PIN, schema, reference: reference.reference, observedAt: reference.observedAt };
}
