import { Zone } from "@/lib/types";
import { classifyZone } from "@/lib/ZoneFactory";

interface SideBarProps {
  isOpen: boolean;
  zones: Zone[];
}

export default function SideBar({ isOpen, zones }: SideBarProps) {
  if (!isOpen) return null;

  const dangerZonesClassified = zones.filter((z) => classifyZone(z.name) === "danger");
  const safeZonesClassified = zones.filter((z) => classifyZone(z.name) === "safe");
  const otherZonesClassified = zones.filter((z) => classifyZone(z.name) === "other");
  const keepOutCount = dangerZonesClassified.length;
  const safeCount = safeZonesClassified.length;
  const contextCount = otherZonesClassified.length;

  return (
    <aside className="flex h-full w-72 flex-shrink-0 flex-col border-r border-gray-200 bg-white">
      <div className="flex-1 overflow-y-auto p-4">
        {/* Operative Summary Card */}
        <div className="rounded-xl border border-gray-200 bg-gray-50 p-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-500">
            Operative Summary
          </h2>
          <div className="mt-3 grid gap-2">
            <MetricRow 
              label="High Risk Zones" 
              value={keepOutCount} 
              variant={keepOutCount > 0 ? "danger" : "success"} 
            />
            <MetricRow 
              label="Safe Corridor" 
              value={safeCount} 
              variant="success" 
            />
            <MetricRow 
              label="Reference Structures" 
              value={contextCount} 
              variant="neutral" 
            />
          </div>
        </div>

        {/* Procedure Timeline */}
        <div className="mt-6">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-500">
            Procedure Timeline
          </h2>
          <div className="mt-3 space-y-4">
            <TimelineItem 
              label="Next Phase"
              title="Leaflet Coaptation"
              time="Expected in 18m"
              status="upcoming"
            />
            <TimelineItem 
              label="Current Phase"
              title="Annuloplasty"
              time="10:15:12"
              status="active"
            />
            <TimelineItem 
              label="Previous Phase"
              title="Leaflet Repair"
              time="Ended 10:12:25"
              status="completed"
            />
          </div>
        </div>

        {/* Critical Keep-Out Zones */}
        {dangerZonesClassified.length > 0 && (
          <div className="mt-6">
            <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-gray-500">
              <svg className="h-4 w-4 text-red-500" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/>
              </svg>
              Critical High-Risk Zones
            </h2>
            <div className="mt-3 space-y-2">
              {dangerZonesClassified.map((zone) => (
                <div 
                  key={zone.id} 
                  className="flex items-center gap-3 rounded-lg border border-red-100 bg-red-50 px-3 py-2.5"
                >
                  <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-red-100">
                    <svg className="h-3.5 w-3.5 text-red-600" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z"/>
                    </svg>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-gray-900">{zone.name}</p>
                    <p className="text-xs text-red-600">Avoid contact</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Safe Corridor */}
        {safeZonesClassified.length > 0 && (
          <div className="mt-6">
            <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-gray-500">
              <svg className="h-4 w-4 text-emerald-500" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4z"/>
              </svg>
              Safe Corridor
            </h2>
            <div className="mt-3 space-y-2">
              {safeZonesClassified.map((zone) => (
                <div 
                  key={zone.id} 
                  className="flex items-center gap-3 rounded-lg border border-emerald-100 bg-emerald-50 px-3 py-2.5"
                >
                  <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-100">
                    <svg className="h-3.5 w-3.5 text-emerald-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="20 6 9 17 4 12"/>
                    </svg>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-gray-900">{zone.name}</p>
                    <p className="text-xs text-emerald-600">Safe to approach</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Reference Structures */}
        {otherZonesClassified.length > 0 && (
          <div className="mt-6">
            <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-gray-500">
              <svg className="h-4 w-4 text-blue-500" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z"/>
              </svg>
              Reference Structures
            </h2>
            <div className="mt-3 space-y-2">
              {otherZonesClassified.map((zone) => (
                <div 
                  key={zone.id} 
                  className="flex items-center gap-3 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5"
                >
                  <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gray-100">
                    <span className="text-xs font-medium text-gray-600">i</span>
                  </div>
                  <p className="text-sm font-medium text-gray-700">{zone.name}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}

type MetricVariant = "success" | "warning" | "danger" | "neutral";

function MetricRow({
  label,
  value,
  variant = "neutral",
}: {
  label: string;
  value: number;
  variant?: MetricVariant;
}) {
  const variantStyles: Record<MetricVariant, { container: string; text: string; dot: string }> = {
    success: {
      container: "bg-emerald-50 border-emerald-200",
      text: "text-emerald-700",
      dot: "bg-emerald-500",
    },
    warning: {
      container: "bg-amber-50 border-amber-200",
      text: "text-amber-700",
      dot: "bg-amber-500",
    },
    danger: {
      container: "bg-red-50 border-red-200",
      text: "text-red-700",
      dot: "bg-red-500",
    },
    neutral: {
      container: "bg-gray-50 border-gray-200",
      text: "text-gray-700",
      dot: "bg-gray-500",
    },
  };

  const styles = variantStyles[variant];

  return (
    <div className={`flex items-center justify-between rounded-lg border px-3 py-2 ${styles.container}`}>
      <span className="text-xs text-gray-600">{label}</span>
      <div className="flex items-center gap-2">
        <span className={`text-sm font-semibold ${styles.text}`}>{value}</span>
        <span className={`h-2 w-2 rounded-full ${styles.dot}`} />
      </div>
    </div>
  );
}

type TimelineStatus = "upcoming" | "active" | "completed";

function TimelineItem({
  label,
  title,
  time,
  status,
}: {
  label: string;
  title: string;
  time: string;
  status: TimelineStatus;
}) {
  const statusStyles: Record<TimelineStatus, { border: string; dot: string; title: string; time: string }> = {
    upcoming: {
      border: "border-l-2 border-dashed border-gray-300",
      dot: "bg-gray-300",
      title: "text-gray-600",
      time: "text-gray-400",
    },
    active: {
      border: "border-l-2 border-solid border-blue-500",
      dot: "bg-blue-500 ring-4 ring-blue-100",
      title: "text-gray-900",
      time: "text-blue-600",
    },
    completed: {
      border: "border-l-2 border-solid border-emerald-500",
      dot: "bg-emerald-500",
      title: "text-gray-700",
      time: "text-gray-500",
    },
  };

  const styles = statusStyles[status];

  return (
    <div className={`relative pl-6 ${styles.border}`}>
      <div className={`absolute left-0 top-1 h-3 w-3 -translate-x-[7px] rounded-full ${styles.dot}`} />
      <p className="text-xs text-gray-500">{label}</p>
      <p className={`mt-0.5 text-sm font-medium ${styles.title}`}>{title}</p>
      <p className={`mt-0.5 text-xs ${styles.time}`}>{time}</p>
    </div>
  );
}
