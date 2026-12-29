import { DisclosurePanel } from "@/components/ui/disclosure";
import "@/styles/response-run-details.css";
import type { ChatResponseMetadata } from "@/lib/chat-response-metadata";
import { responseRunDetails, type RunDetailGroup, type RunDetailLine, type RunDetails } from "@/lib/chat-run-details";

/** Identifiers read as code: the runtime with its version, and a model id.
 *  Only the first " · " segment of a runtime or model row is one; the clause
 *  after it ("reported by the runtime") stays prose. The rendered text is
 *  unchanged, so a copy and the accessible description read the same. */
function RunDetailValue({ group, line }: { group: RunDetailGroup["id"]; line: RunDetailLine }) {
  if ((group !== "runtime" && group !== "model") || !line.label) return <>{line.value}</>;
  const separator = line.value.indexOf(" · ");
  if (separator === -1) {
    const identifier = group === "model" ? line.value !== "Runtime default" : !line.gap;
    return identifier ? <span className="cave-run-details__id">{line.value}</span> : <>{line.value}</>;
  }
  return (
    <>
      <span className="cave-run-details__id">{line.value.slice(0, separator)}</span>
      {line.value.slice(separator)}
    </>
  );
}

/** Every line the closed disclosure stands for, as label/value rows. */
export function RunDetailsLedger({ details }: { details: RunDetails }) {
  return (
    <dl className="cave-run-details__list">
      {details.groups.map((group) => (
        <div key={group.id} className="cave-run-details__group" data-run-details-group={group.id} aria-label={group.label}>
          {group.lines.map((line) => (
            <div key={`${line.label ?? ""}:${line.value}`} className="cave-run-details__row" data-gap={line.gap ? "true" : undefined}>
              {line.label ? <dt>{line.label}</dt> : null}
              <dd className={line.label ? undefined : "cave-run-details__note"}>
                <RunDetailValue group={group.id} line={line} />
              </dd>
            </div>
          ))}
        </div>
      ))}
    </dl>
  );
}

/** Run details (#6026, a slice of #5765): the model application trail, the
 *  per-turn control outcome and the activity support that used to render as
 *  up to nine hairline pills under every reply. Static provenance is muted
 *  text, not a pill (design language §8), so the whole trail sits behind one
 *  native disclosure. Its closed line names the runtime, a model that did not
 *  apply, and which facts the runtime did not report or confirm (#7104), so a
 *  gap stays visible without opening it. Inside, every line the
 *  pills carried, grouped and aligned as label/value rows. */
export function ResponseRunDetails({ metadata }: { metadata?: ChatResponseMetadata }) {
  const details = responseRunDetails(metadata);
  if (!details) return null;
  return (
    <DisclosurePanel className="cave-run-details" data-turn-run-details={true}
      summary="Run details" preview={details.facts.join(" · ")}>
      <RunDetailsLedger details={details} />
    </DisclosurePanel>
  );
}
