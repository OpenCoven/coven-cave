type Schedule = { startDate?: string | null; endDate?: string | null };

export function ChartRoomSchedule({ startDate, endDate, label }: Schedule & { label: string }) {
  if (!startDate && !endDate) return null;
  return <dl aria-label={label}>
    {startDate && <><dt>Opens</dt><dd><time dateTime={startDate}>{startDate}</time></dd></>}
    {endDate && <><dt>Closes</dt><dd><time dateTime={endDate}>{endDate}</time></dd></>}
  </dl>;
}
