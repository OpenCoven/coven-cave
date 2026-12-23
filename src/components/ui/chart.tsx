"use client";

/**
 * Cave's chart base: shadcn/ui's `chart` component for Recharts v3, ported by
 * hand (shadcn/ui is MIT licensed; the repo has no components.json, Radix or
 * `cn`, so the CLI cannot add it).
 *
 * Differences from upstream, each deliberate:
 *   - Tailwind utilities, including the `[&_.recharts-*]` selectors, are the
 *     `.cave-chart*` rules in src/styles/charts.css, on Cave tokens.
 *   - `theme` keys are Cave's modes. Dark is the base mode and light is
 *     `:root[data-mode="light"]`, not a `.dark` class.
 *   - Config keys and colours are checked before they reach the generated
 *     `<style>`: a chart can be built from model or API data, and that text
 *     must not be able to close the rule and write its own CSS.
 *   - The focus ring is kept. Upstream hides every Recharts outline.
 *   - A plot is first drawn at its container's measured size. Upstream starts
 *     every one at 320x200 and corrects it a task later.
 *
 * THIS MODULE IMPORTS RECHARTS. Import it only from a chart body that is
 * itself loaded with `next/dynamic` (see src/components/ui/charts/), so no
 * route pays for Recharts before a chart renders. chart-import-boundary.test.ts
 * holds that line.
 *
 * Every chart built on this base passes `chartA11yProps(summary)` to its
 * Recharts chart element and `useChartMotion()` to its series.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ComponentPropsWithoutRef,
  type ComponentType,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  Legend,
  ResponsiveContainer,
  Tooltip,
  type DefaultLegendContentProps,
  type DefaultTooltipContentProps,
  type TooltipValueType,
} from "recharts";

import "@/styles/charts.css";

// Format: { MODE: selector prefix }. Dark is Cave's base mode.
const THEMES = { dark: "", light: ':root[data-mode="light"]' } as const;

/** The size a chart starts at when its container cannot be measured: on the server, or while hidden. */
const INITIAL_DIMENSION = { width: 320, height: 200 } as const;
type TooltipNameType = number | string;

export type ChartConfig = Record<
  string,
  {
    label?: ReactNode;
    icon?: ComponentType;
  } & (
    | { color?: string; theme?: never }
    | { color?: never; theme: Record<keyof typeof THEMES, string> }
  )
>;

type ChartContextProps = {
  config: ChartConfig;
};

const ChartContext = createContext<ChartContextProps | null>(null);

function useChart() {
  const context = useContext(ChartContext);

  if (!context) {
    throw new Error("useChart must be used within a <ChartContainer />");
  }

  return context;
}

function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

/** A config key becomes part of a custom-property name, so it is held to name characters. */
const SAFE_KEY = /^[A-Za-z0-9_-]+$/;
/** A colour value is written into a stylesheet, so nothing that can end a declaration or a rule. */
const SAFE_COLOR = /^[A-Za-z0-9#(),.%/\s_+-]+$/;

/**
 * The colour a chart config assigns to `key`, as a `var()` reference to the
 * `--color-<key>` property ChartContainer defines on its own element.
 *
 * The name is built at runtime, which the undefined-token gate cannot read;
 * this is the one declared site (BANKED_DYNAMIC_SITES). Call it instead of
 * writing `var(--color-…)` by hand so that stays true.
 */
export function chartColor(key: string): string {
  const name = `--color-${key}`;
  return ["var(", name, ")"].join("");
}

/**
 * Props every Recharts chart element takes on this base: keyboard access to
 * each data point, and one text summary for assistive technology.
 */
export function chartA11yProps(summary: string) {
  return { accessibilityLayer: true, role: "img", "aria-label": summary } as const;
}

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
const canMatchMedia = () => typeof window !== "undefined" && typeof window.matchMedia === "function";

function subscribeReducedMotion(onChange: () => void) {
  if (!canMatchMedia()) return () => {};
  const media = window.matchMedia(REDUCED_MOTION);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

/**
 * Series props that turn Recharts' draw-in animation off when the person asked
 * for less motion.
 *
 * The preference is read on the first render, not after mount: a hook that
 * starts `false` and corrects itself in an effect would let the entrance
 * animation begin before it is switched off. Chart bodies only render in the
 * browser, so the answer is always available; anywhere it is not, the chart
 * stays still.
 */
export function useChartMotion() {
  const reduced = useSyncExternalStore(
    subscribeReducedMotion,
    () => (canMatchMedia() ? window.matchMedia(REDUCED_MOTION).matches : true),
    () => true,
  );
  return useMemo(() => ({ isAnimationActive: !reduced }), [reduced]);
}

const subscribeNever = () => () => {};

/**
 * The size to draw a chart at first, and the ref of the element it fills.
 *
 * Recharts copies its size into a store in a passive effect, so whatever it
 * starts with stays in the document until a later task, even though
 * ResponsiveContainer measures at once. A placeholder size would put the plot
 * outside its frame for that long on every load (#7183). The size is null for
 * the one commit it takes to measure, which the browser never paints.
 */
function useStartSize(fallback: { width: number; height: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState<{ width: number; height: number } | null>(null);
  const onServer = useSyncExternalStore(subscribeNever, () => false, () => true);
  useLayoutEffect(() => {
    const { clientWidth: width = 0, clientHeight: height = 0 } = ref.current ?? {};
    setMeasured({ width, height });
  }, []);
  const usable = measured !== null && measured.width > 0 && measured.height > 0;
  return [ref, usable ? measured : measured || onServer ? fallback : null] as const;
}

function ChartContainer({
  id,
  className,
  children,
  config,
  height,
  style,
  initialDimension = INITIAL_DIMENSION,
  ...props
}: ComponentPropsWithoutRef<"div"> & {
  config: ChartConfig;
  children: ComponentProps<typeof ResponsiveContainer>["children"];
  /** A fixed height in pixels. Without it, set a height, min-height or aspect ratio in CSS. */
  height?: number;
  /** The starting size when the container has none to measure. */
  initialDimension?: {
    width: number;
    height: number;
  };
}) {
  const uniqueId = useId();
  const chartId = `chart-${id ?? uniqueId.replace(/:/g, "")}`;
  const context = useMemo(() => ({ config }), [config]);
  const [containerRef, startSize] = useStartSize(initialDimension);

  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    // `--color-<key>` shares its namespace with Cave's global colour tokens
    // (--color-success, --color-border …). A key that matches one would
    // repaint that token for everything inside the chart, tooltip included.
    const root = getComputedStyle(document.documentElement);
    for (const key of Object.keys(config)) {
      if (!SAFE_KEY.test(key)) {
        console.warn(`[chart] config key "${key}" is not a valid name and gets no colour.`);
      } else if (root.getPropertyValue(`--color-${key}`).trim() !== "") {
        console.warn(`[chart] config key "${key}" shadows the global --color-${key} token inside this chart. Rename the key.`);
      }
    }
  }, [config]);

  return (
    <ChartContext.Provider value={context}>
      <div
        ref={containerRef}
        data-slot="chart"
        data-chart={chartId}
        data-sized={height !== undefined ? "" : undefined}
        className={cx("cave-chart", className)}
        style={height !== undefined ? { ...style, height } : style}
        {...props}
      >
        <ChartStyle id={chartId} config={config} />
        {startSize && <ResponsiveContainer initialDimension={startSize}>{children}</ResponsiveContainer>}
      </div>
    </ChartContext.Provider>
  );
}

const ChartStyle = ({ id, config }: { id: string; config: ChartConfig }) => {
  const colorConfig = Object.entries(config).filter(
    ([key, item]) => SAFE_KEY.test(key) && (item.theme ?? item.color),
  );

  if (!colorConfig.length || !SAFE_KEY.test(id)) {
    return null;
  }

  return (
    <style
      dangerouslySetInnerHTML={{
        __html: Object.entries(THEMES)
          .map(
            ([theme, prefix]) => `
${prefix} [data-chart=${id}] {
${colorConfig
  .map(([key, itemConfig]) => {
    const color = itemConfig.theme?.[theme as keyof typeof itemConfig.theme] ?? itemConfig.color;
    return color && SAFE_COLOR.test(color) ? `  --color-${key}: ${color};` : null;
  })
  .filter(Boolean)
  .join("\n")}
}
`,
          )
          .join("\n"),
      }}
    />
  );
};

const ChartTooltip = Tooltip;

function ChartTooltipContent({
  active,
  payload,
  className,
  indicator = "dot",
  hideLabel = false,
  hideIndicator = false,
  label,
  labelFormatter,
  labelClassName,
  formatter,
  color,
  nameKey,
  labelKey,
  valueFormatter,
}: ComponentProps<typeof Tooltip> &
  ComponentProps<"div"> & {
    hideLabel?: boolean;
    hideIndicator?: boolean;
    indicator?: "line" | "dot" | "dashed";
    nameKey?: string;
    labelKey?: string;
    /**
     * Formats one value and keeps the row's layout. Upstream's `formatter`
     * replaces the whole row, which is more than a unit or a percentage needs.
     */
    valueFormatter?: (value: TooltipValueType, name: TooltipNameType | undefined) => ReactNode;
  } & Omit<DefaultTooltipContentProps<TooltipValueType, TooltipNameType>, "accessibilityLayer">) {
  const { config } = useChart();

  const tooltipLabel = useMemo(() => {
    if (hideLabel || !payload?.length) {
      return null;
    }

    const [item] = payload;
    const key = `${labelKey ?? item?.dataKey ?? item?.name ?? "value"}`;
    const itemConfig = getPayloadConfigFromPayload(config, item, key);
    const value =
      !labelKey && typeof label === "string" ? (config[label]?.label ?? label) : itemConfig?.label;

    if (labelFormatter) {
      return (
        <div className={cx("cave-chart-tooltip__label", labelClassName)}>
          {labelFormatter(value, payload)}
        </div>
      );
    }

    if (!value) {
      return null;
    }

    return <div className={cx("cave-chart-tooltip__label", labelClassName)}>{value}</div>;
  }, [label, labelFormatter, payload, hideLabel, labelClassName, config, labelKey]);

  if (!active || !payload?.length) {
    return null;
  }

  const nestLabel = payload.length === 1 && indicator !== "dot";

  return (
    <div className={cx("cave-chart-tooltip", className)}>
      {!nestLabel ? tooltipLabel : null}
      <div className="cave-chart-tooltip__rows">
        {payload
          .filter((item) => item.type !== "none")
          .map((item, index) => {
            const key = `${nameKey ?? item.name ?? item.dataKey ?? "value"}`;
            const itemConfig = getPayloadConfigFromPayload(config, item, key);
            const indicatorColor = color ?? item.payload?.fill ?? item.color;

            return (
              <div key={index} className="cave-chart-tooltip__row" data-indicator={indicator}>
                {formatter && item?.value !== undefined && item.name ? (
                  formatter(item.value, item.name, item, index, item.payload)
                ) : (
                  <>
                    {itemConfig?.icon ? (
                      <itemConfig.icon />
                    ) : (
                      !hideIndicator && (
                        <div
                          className="cave-chart-tooltip__indicator"
                          data-indicator={indicator}
                          data-nested={nestLabel ? "" : undefined}
                          style={{ "--cave-chart-indicator": indicatorColor } as CSSProperties}
                        />
                      )
                    )}
                    <div className="cave-chart-tooltip__item" data-nested={nestLabel ? "" : undefined}>
                      <div className="cave-chart-tooltip__name">
                        {nestLabel ? tooltipLabel : null}
                        <span>{itemConfig?.label ?? item.name}</span>
                      </div>
                      {item.value != null && (
                        <span className="cave-chart-tooltip__value">
                          {valueFormatter
                            ? valueFormatter(item.value, item.name)
                            : typeof item.value === "number"
                              ? item.value.toLocaleString()
                              : String(item.value)}
                        </span>
                      )}
                    </div>
                  </>
                )}
              </div>
            );
          })}
      </div>
    </div>
  );
}

/**
 * Recharts sorts a legend by label, so "Native shells" would come before "Web
 * source" whatever order the chart draws them in. Cave's legend follows the
 * ChartConfig: the order series are declared is the order they are assigned
 * colours, and the legend, the tooltip and the marks all agree.
 */
function ChartLegend(props: ComponentProps<typeof Legend>) {
  const { config } = useChart();
  const order = useMemo(() => Object.keys(config), [config]);
  const byConfigOrder = useCallback(
    (item: { value?: unknown; dataKey?: unknown }) => {
      const byValue = order.indexOf(String(item.value ?? ""));
      const at = byValue === -1 ? order.indexOf(String(item.dataKey ?? "")) : byValue;
      return at === -1 ? order.length : at;
    },
    [order],
  );
  return <Legend itemSorter={byConfigOrder} {...props} />;
}

function ChartLegendContent({
  className,
  hideIcon = false,
  payload,
  verticalAlign = "bottom",
  nameKey,
}: ComponentProps<"div"> & {
  hideIcon?: boolean;
  nameKey?: string;
} & DefaultLegendContentProps) {
  const { config } = useChart();

  if (!payload?.length) {
    return null;
  }

  return (
    <div className={cx("cave-chart-legend", className)} data-align={verticalAlign}>
      {payload
        .filter((item) => item.type !== "none")
        .map((item, index) => {
          const key = `${nameKey ?? item.dataKey ?? "value"}`;
          const itemConfig = getPayloadConfigFromPayload(config, item, key);

          return (
            <div key={index} className="cave-chart-legend__item">
              {itemConfig?.icon && !hideIcon ? (
                <itemConfig.icon />
              ) : (
                <div
                  className="cave-chart-legend__swatch"
                  style={{ "--cave-chart-indicator": item.color } as CSSProperties}
                />
              )}
              {itemConfig?.label ?? item.value}
            </div>
          );
        })}
    </div>
  );
}

/**
 * A legend drawn from a ChartConfig, outside the plot.
 *
 * Use it for radar and radial charts. Recharts centres a polar-axis chart on
 * the whole plot and does not move it for a legend, so a legend inside the
 * plot sits on top of the rings. A key below the plot takes its own space. It
 * lists the config in order, the same order `ChartLegend` uses.
 */
function ChartKey({ config, id, className }: { config: ChartConfig; id?: string; className?: string }) {
  const uniqueId = useId();
  const keyId = `key-${id ?? uniqueId.replace(/:/g, "")}`;
  const entries = Object.entries(config).filter(([key, item]) => SAFE_KEY.test(key) && (item.theme ?? item.color));

  if (!entries.length) {
    return null;
  }

  return (
    <div data-slot="chart-key" data-chart={keyId} className={cx("cave-chart-legend", className)} role="list">
      <ChartStyle id={keyId} config={config} />
      {entries.map(([key, item]) => (
        <div key={key} className="cave-chart-legend__item" role="listitem">
          {item.icon ? (
            <item.icon />
          ) : (
            <div className="cave-chart-legend__swatch" style={{ "--cave-chart-indicator": chartColor(key) } as CSSProperties} />
          )}
          {item.label ?? key}
        </div>
      ))}
    </div>
  );
}

// Helper to extract item config from a payload.
function getPayloadConfigFromPayload(config: ChartConfig, payload: unknown, key: string) {
  if (typeof payload !== "object" || payload === null) {
    return undefined;
  }

  const payloadPayload =
    "payload" in payload && typeof payload.payload === "object" && payload.payload !== null
      ? payload.payload
      : undefined;

  let configLabelKey: string = key;

  if (key in payload && typeof payload[key as keyof typeof payload] === "string") {
    configLabelKey = payload[key as keyof typeof payload] as string;
  } else if (
    payloadPayload &&
    key in payloadPayload &&
    typeof payloadPayload[key as keyof typeof payloadPayload] === "string"
  ) {
    configLabelKey = payloadPayload[key as keyof typeof payloadPayload] as string;
  }

  return configLabelKey in config ? config[configLabelKey] : config[key];
}

export {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  ChartLegend,
  ChartLegendContent,
  ChartKey,
  ChartStyle,
  useChart,
};
