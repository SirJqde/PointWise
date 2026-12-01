import { buildSnapshot } from "../../lib/snapshot.js";

(window as unknown as { buildSnapshot: typeof buildSnapshot }).buildSnapshot = buildSnapshot;
