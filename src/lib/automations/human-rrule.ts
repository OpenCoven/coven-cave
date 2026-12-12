export function humanRrule(rrule: string | null): string {
  if (!rrule) return "Scheduled";
  // RRULE:FREQ=WEEKLY;BYHOUR=8;BYMINUTE=30;BYDAY=MO,TU,WE,TH,FR
  const freq = rrule.match(/FREQ=(\w+)/)?.[1];
  const days = rrule.match(/BYDAY=([^;]+)/)?.[1];
  const hours = rrule.match(/BYHOUR=([\d,]+)/)?.[1]?.split(",");
  const min  = rrule.match(/BYMINUTE=(\d+)/)?.[1];

  const WEEKDAY: Record<string, string> = {
    MO: "Mon", TU: "Tue", WE: "Wed", TH: "Thu", FR: "Fri", SA: "Sat", SU: "Sun",
  };
  const dayLabel = (rawDays: string | undefined): string => {
    if (!rawDays) return "Weekly";
    const parsed = rawDays.split(",").filter(Boolean);
    const key = [...parsed].sort().join(",");
    if (key === "FR,MO,SA,SU,TH,TU,WE") return "Daily";
    if (key === "FR,MO,TH,TU,WE") return "Weekdays";
    if (key === "SA,SU") return "Weekends";
    return parsed.map((d) => WEEKDAY[d] ?? d).join("/");
  };

  const timeStr = hours?.map(hour => hour.padStart(2, "0") + ":" + (min ?? "0").padStart(2, "0")).join(", ");
  if (freq === "DAILY" && hours?.length === 24 && hours.every((hour, index) => Number(hour) === index) && !Number(min ?? 0)) return "Every hour";
  if (freq === "WEEKLY") {
    const dayStr = dayLabel(days);
    return timeStr ? `${dayStr} at ${timeStr}` : dayStr;
  }
  if (freq === "DAILY") {
    return timeStr ? `Daily at ${timeStr}` : "Daily";
  }
  return rrule;
}
