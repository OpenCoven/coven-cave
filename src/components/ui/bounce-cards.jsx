"use client";

import { Children, useState } from "react";
import "./bounce-cards.css";

// React Bits BounceCards, adapted for interactive familiar cards. Stable slots
// own pointer targeting while their contents tilt and move out of the way.
export function BounceCards({ children, label }) {
  const cards = Children.toArray(children);
  const [hovered, setHovered] = useState(null);
  const [focused, setFocused] = useState(null);
  const active = hovered ?? focused;
  const activeIndex = cards.findIndex(entry => entry.key === active);
  return <div className="bounce-cards first-use-assistant-deck" role="group" aria-label={label}
    data-fan={cards.length >= 2 && cards.length <= 5} onPointerLeave={() => setHovered(null)}>
    {cards.map((card, index) => {
      const offset = index - (cards.length - 1) / 2;
      const open = active === card.key;
      return <div key={card.key} className="bounce-cards__slot" data-active={open}
        style={{ "--slot": offset, "--tilt": offset * 3 + "deg", "--delay": index * 45 + "ms",
          "--push": activeIndex < 0 ? 0 : Math.sign(index - activeIndex), "--layer": open ? cards.length + 1 : index + 1 }}
        onPointerEnter={e => { if (e.pointerType !== "touch") setHovered(card.key); }}
        onFocus={() => { setHovered(null); setFocused(card.key); }} onBlur={() => setFocused(null)}>
        <div className="bounce-cards__body">{card}</div>
      </div>;
    })}
  </div>;
}
