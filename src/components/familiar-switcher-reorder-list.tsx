"use client";

// The drag-to-reorder list inside the familiar switcher. It is the only part
// of the switcher that needs the drag-and-drop library, and it exists only
// after someone opens the menu and chooses Reorder, so it lives in its own
// module: the switcher loads it on demand and Home's first load stays free of
// @dnd-kit (#6814).

import { useMemo, type CSSProperties } from "react";
import {
  DndContext, PointerSensor, KeyboardSensor, useSensor, useSensors, closestCenter,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext, useSortable, arrayMove, sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Icon } from "@/lib/icon";
import { FamiliarAvatar } from "@/components/familiar-avatar";
import { setFamiliarOrder } from "@/lib/cave-familiar-order";
import type { ResolvedFamiliar } from "@/lib/familiar-resolve";

export function FamiliarSwitcherReorderList({ familiars }: { familiars: ResolvedFamiliar[] }) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const familiarIds = useMemo(() => familiars.map((f) => f.id), [familiars]);
  function handleDragEnd(event: DragEndEvent) {
    const { active: dragged, over } = event;
    if (!over || dragged.id === over.id) return;
    const oldIndex = familiarIds.indexOf(String(dragged.id));
    const newIndex = familiarIds.indexOf(String(over.id));
    if (oldIndex < 0 || newIndex < 0) return;
    setFamiliarOrder(arrayMove(familiarIds, oldIndex, newIndex));
  }

  return (
    <DndContext id="familiar-switcher" sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
      <SortableContext items={familiarIds} strategy={verticalListSortingStrategy}>
        <ul className="familiar-switcher__list" aria-label="Reorder familiars">
          {familiars.map((f) => (
            <SortableFamiliarRow key={f.id} familiar={f} />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}

function SortableFamiliarRow({ familiar }: { familiar: ResolvedFamiliar }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: familiar.id,
  });
  const style: CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition,
    ["--familiar-accent" as string]: familiar.color,
  } as CSSProperties;
  return (
    <li ref={setNodeRef} style={style} className="familiar-switcher__sortable" data-dragging={isDragging || undefined}>
      <button
        type="button"
        className="familiar-switcher__option familiar-switcher__option--drag"
        {...attributes}
        {...listeners}
        aria-label={`Drag to reorder ${familiar.display_name}`}
      >
        <Icon name="ph:dots-six-vertical" width={12} className="familiar-switcher__grip" aria-hidden />
        <span className="familiar-switcher__avatar">
          <FamiliarAvatar familiar={familiar} size="sm" />
        </span>
        <span className="familiar-switcher__option-name">{familiar.display_name}</span>
      </button>
    </li>
  );
}
