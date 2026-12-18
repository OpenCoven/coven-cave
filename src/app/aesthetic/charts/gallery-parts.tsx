"use client";

import type { ReactNode } from "react";

import { ChartEmpty } from "@/components/ui/charts/chart-states";
import { Disclosure, DisclosureSection, disclosureCount } from "@/components/ui/disclosure";

/**
 * One gallery entry: a chart beside its empty state, and the same numbers as a
 * table. The table is the chart's non-visual twin, so no value is reachable
 * only by hovering.
 */
export function GalleryCard({
  id,
  title,
  note,
  height,
  emptyHint,
  columns,
  rows,
  children,
}: {
  id: string;
  title: string;
  note: string;
  height: number;
  emptyHint: string;
  columns: string[];
  rows: Array<Array<string | number>>;
  children: ReactNode;
}) {
  return (
    <article className="chart-gallery__card" data-gallery-chart={id} aria-labelledby={`chart-gallery-${id}`}>
      <header>
        <h3 id={`chart-gallery-${id}`}>{title}</h3>
        <p>{note}</p>
      </header>
      <div className="chart-gallery__pair">
        <figure className="chart-gallery__figure">
          <figcaption>Populated</figcaption>
          {children}
        </figure>
        <figure className="chart-gallery__figure">
          <figcaption>Empty</figcaption>
          <div className="chart-gallery__empty" style={{ height }}>
            <ChartEmpty hint={emptyHint} />
          </div>
        </figure>
      </div>
      <Disclosure summary="Data table" preview={disclosureCount(rows.length, "row")}>
        <DisclosureSection>
          <table className="chart-gallery__table">
            <thead>
              <tr>
                {columns.map((column) => (
                  <th key={column} scope="col">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={String(row[0])}>
                  {row.map((cell, index) =>
                    index === 0 ? (
                      <th key={index} scope="row">
                        {cell}
                      </th>
                    ) : (
                      <td key={index}>{cell}</td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </DisclosureSection>
      </Disclosure>
    </article>
  );
}
