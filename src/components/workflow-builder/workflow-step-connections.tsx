"use client";

import { useId } from "react";
import { Button } from "@/components/ui/button";
import { StandardSelect } from "@/components/ui/select";
import { catalogNode } from "@/lib/flow/flow-catalog";
import { moveChainStep } from "@/lib/flow/flow-chain-order";
import { connect, disconnect, edgeId, type FlowDoc, type FlowNode } from "@/lib/flow/flow-doc";

type Props = {
  doc: FlowDoc;
  node: FlowNode;
  onEdit: (next: FlowDoc, label: string, affected: string[]) => void;
};

export function WorkflowStepConnections({ doc, node, onEdit }: Props) {
  const connectionsId = useId();
  const earlier = moveChainStep(doc, node.id, true);
  const later = moveChainStep(doc, node.id, false);
  return (
    <>
      {(earlier || later) && <div className="focus-ring flex flex-wrap gap-2" role="group" aria-label="Step order" tabIndex={-1}>
        <Button size="sm" disabled={!earlier} onClick={(event) => {
          event.currentTarget.parentElement?.focus();
          if (earlier) onEdit(earlier.doc, `Moved ${node.name} earlier`, earlier.affected);
        }}>Move earlier</Button>
        <Button size="sm" disabled={!later} onClick={(event) => {
          event.currentTarget.parentElement?.focus();
          if (later) onEdit(later.doc, `Moved ${node.name} later`, later.affected);
        }}>Move later</Button>
      </div>}
      {catalogNode(node.type)?.outputs.map((output) => {
        const connections = doc.edges.filter((edge) => edge.source === node.id && edge.sourceHandle === output.id);
        const targets = doc.nodes.filter((step) => step.id !== node.id).flatMap((step) =>
          (catalogNode(step.type)?.inputs ?? []).map((input) => ({
            value: edgeId(node.id, output.id, step.id, input.id),
            label: input.label ? `${step.name} · ${input.label}` : step.name,
            step, input,
          })),
        ).filter((target) => !connections.some((edge) => edge.id === target.value || (edge.target === target.step.id && edge.targetHandle === target.input.id)));
        const branch = output.label ?? output.id;
        const groupId = `${connectionsId}-${output.id}`;
        return <div id={groupId} className="wfb-inspector__field focus-ring" role="group" aria-label={`${branch} output`} tabIndex={-1} key={output.id}>
          <span className="ui-field__label">{branch} output</span>
          {connections.map((edge) => {
            const target = doc.nodes.find((step) => step.id === edge.target);
            return <Button key={edge.id} size="sm" variant="ghost" onClick={(event) => {
              // The activated button disappears. Keep keyboard focus in its port group.
              event.currentTarget.closest<HTMLElement>('[role="group"]')?.focus();
              onEdit(disconnect(doc, edge.id), `Disconnected ${branch} from ${target?.name ?? edge.target}`, [node.id, edge.target]);
            }}>
              Disconnect {target?.name ?? edge.target}
            </Button>;
          })}
          {targets.length > 0 && <StandardSelect label={`Connect ${branch} to`} value="" placeholder="Connect to…" options={targets} onChange={(value) => {
            const target = targets.find((candidate) => candidate.value === value);
            // Choosing the last target removes the picker from the document.
            if (targets.length === 1) document.getElementById(groupId)?.focus();
            if (target) onEdit(connect(doc, node.id, output.id, target.step.id, target.input.id), `Connected ${branch} to ${target.step.name}`, [node.id, target.step.id]);
          }} />}
        </div>;
      })}
    </>
  );
}
