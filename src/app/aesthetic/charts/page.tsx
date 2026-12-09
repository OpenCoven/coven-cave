// Chart gallery: the sibling of /aesthetic's token reference.
//
// /aesthetic answers "what are our tokens?"; this answers "what does a chart
// look like here?". Each variant Cave uses (area, bar, line, pie, radar,
// radial and the tooltip) is shown with data and empty, on the same base every
// surface uses (src/components/ui/chart.tsx), so switching palette or mode
// with the app's own controls repaints the whole page.
//
// The charts load on the client after first paint, like every chart in Cave,
// so this file stays a server component and Recharts stays out of the route's
// first load.

import type { Metadata } from "next";

import { ChartGallery } from "./chart-gallery";

export const metadata: Metadata = { title: "Charts · Coven aesthetic" };

export default function ChartGalleryPage() {
  return <ChartGallery />;
}
