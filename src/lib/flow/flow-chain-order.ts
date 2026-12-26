import { catalogNode } from "./flow-catalog.ts";
import { connect, disconnect, type FlowDoc } from "./flow-doc.ts";

/** Swap two adjacent single-path steps while keeping the surrounding ports. */
export function moveChainStep(doc: FlowDoc, id: string, earlier: boolean) {
  const links = doc.edges.filter((edge) => earlier ? edge.target === id : edge.source === id);
  if (links.length !== 1) return null;
  const link = links[0];
  const first = link.source;
  const second = link.target;
  const ports = [first, second].map((stepId) => {
    const step = doc.nodes.find((node) => node.id === stepId);
    return step && catalogNode(step.type);
  });
  if (!ports.every((port) => port?.inputs.length === 1 && port.outputs.length === 1)) return null;
  const incoming = doc.edges.filter((edge) => edge.target === first);
  const outgoing = doc.edges.filter((edge) => edge.source === second);
  if (incoming.length > 1 || outgoing.length > 1 || incoming[0]?.source === second) return null;
  if (doc.edges.some((edge) => edge !== link && (edge.source === first || edge.target === second))) return null;

  let next = disconnect(doc, link.id);
  const previous = incoming[0];
  const following = outgoing[0];
  if (previous) {
    next = disconnect(next, previous.id);
    next = connect(next, previous.source, previous.sourceHandle, second, link.targetHandle);
  }
  if (following) {
    next = disconnect(next, following.id);
    next = connect(next, first, link.sourceHandle, following.target, following.targetHandle);
  }
  next = connect(next, second, ports[1]!.outputs[0].id, first, ports[0]!.inputs[0].id);
  return { doc: next, affected: [first, second, ...incoming.map((e) => e.source), ...outgoing.map((e) => e.target)] };
}
