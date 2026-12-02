// Lazy loader for the JMdict reading asset. The asset is a JSON built by
// `npm run export-jmdict`; it stays out of the main bundle and is read from
// disk only when a Japanese line first appears.

import type { JmdictReadings } from "../engine/jmdictReadings.ts";
import { log } from "./log.ts";

let loading: Promise<JmdictReadings | undefined> | undefined;

export function loadJmdictReadings(
  jmdictPath: string,
): Promise<JmdictReadings | undefined> {
  loading ??= (async () => {
    try {
      const raw = await betterncm.fs.readFileText(jmdictPath);
      const readings = JSON.parse(raw) as JmdictReadings;
      log.info("jmdict readings loaded");
      return readings;
    } catch (err) {
      log.warn("jmdict readings failed to load; abstentions stay unread", err);
      return undefined;
    }
  })();
  return loading;
}
