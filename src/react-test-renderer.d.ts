// react-test-renderer ships no types. This covers the parts our tests use.

declare module "react-test-renderer" {
  import type { ElementType, ReactNode } from "react";

  export type ReactTestInstance = {
    // A rendered element can be of any type, with any props.
    type: any;
    props: any;
    parent: ReactTestInstance | null;
    children: (ReactTestInstance | string)[];
    find(match: (node: ReactTestInstance) => boolean): ReactTestInstance;
    findAll(match: (node: ReactTestInstance) => boolean, options?: { deep: boolean }): ReactTestInstance[];
    findByType(type: ElementType): ReactTestInstance;
    findAllByType(type: ElementType, options?: { deep: boolean }): ReactTestInstance[];
    findByProps(props: Record<string, unknown>): ReactTestInstance;
    findAllByProps(props: Record<string, unknown>, options?: { deep: boolean }): ReactTestInstance[];
  };

  export type ReactTestRendererJSON = {
    type: string;
    props: Record<string, unknown>;
    children: (ReactTestRendererJSON | string)[] | null;
  };

  export type ReactTestRenderer = {
    root: ReactTestInstance;
    toJSON(): ReactTestRendererJSON | ReactTestRendererJSON[] | null;
    update(element: ReactNode): void;
    unmount(): void;
  };

  export function create(
    element: ReactNode,
    options?: { createNodeMock?: (element: any) => unknown; unstable_isConcurrent?: boolean },
  ): ReactTestRenderer;
  export function act(callback: () => Promise<unknown>): Promise<void>;
  export function act(callback: () => void): void;
}

/** Tells React that a test wraps its updates in `act`. */
declare var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
