import { systemNow } from "@/server/clock";
import { PageShown } from "./connection";

export function ShownAt() {
  return <PageShown at={systemNow().getTime()} />;
}
