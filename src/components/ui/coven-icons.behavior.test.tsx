import { Search, TriangleAlert } from "@opencoven/ui/components/icon-provider";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, test, vi } from "vitest";
import type { IconName } from "@/lib/icon";
import { CaveIcons } from "./coven-icons";

type Drawn = { name: IconName; width?: number | string; height?: number | string; "aria-label"?: string; "aria-hidden"?: boolean };
vi.mock("@/lib/icon", () => ({ Icon: ({ name, ...rest }: Drawn) => <i data-icon={name} {...rest} /> }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let renderer: ReactTestRenderer;
afterEach(() => act(() => renderer.unmount()));

const drawn = () => renderer.root.findAllByType("i").map((icon) => icon.props);

test("shared controls draw the app's own icons, at the size they asked for", () => {
  act(() => {
    renderer = create(<CaveIcons><Search size={12} /><TriangleAlert size={12} width={20} /></CaveIcons>);
  });
  expect(drawn()).toMatchObject([
    { "data-icon": "ph:magnifying-glass", width: 12, height: 12 },
    { "data-icon": "ph:warning", width: 20, height: 12 },
  ]);
});

test("an icon is read out only when it has a name or the control asks for it", () => {
  act(() => {
    renderer = create(
      <CaveIcons>
        <Search />
        <Search aria-label="Find" />
        <Search aria-hidden="false" />
        <Search aria-label="Find" aria-hidden="true" />
      </CaveIcons>,
    );
  });
  expect(drawn().map((icon) => icon["aria-hidden"])).toEqual([true, false, false, true]);
  expect(drawn()[1]["aria-label"]).toBe("Find");
});
