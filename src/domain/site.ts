export const APP_NAME = "Seecha";
export const PRODUCTION_ORIGIN = "https://seecha.grimdots.com";
export const RETIRED_HOSTS = ["trip-planner-lilac-six.vercel.app"] as const;

export function exactHostPattern(host: string): string {
  return `^${host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`;
}

export function retiredHostRedirects() {
  return RETIRED_HOSTS.map((host) => ({
    source: "/:path*",
    has: [{ type: "host" as const, value: exactHostPattern(host) }],
    destination: `${PRODUCTION_ORIGIN}/:path*`,
    permanent: true,
  }));
}
