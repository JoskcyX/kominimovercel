import { useCallback, useEffect, useState } from "react";
import { connectionHint, looksSlow, readSavedChoice, saveChoice } from "@/lib/data-saver";

/**
 * A student's Data saver choice for this device.
 *   • A saved choice always wins.
 *   • With no saved choice, it starts ON when the phone's Data Saver is on or the connection looks
 *     slow (`auto` is then true, so the page can say why).
 * Read after mount so the server-rendered page and the first browser render always match.
 */
export function useDataSaver() {
  const [on, setOnState] = useState(false);
  const [auto, setAuto] = useState(false);

  useEffect(() => {
    const saved = readSavedChoice();
    if (saved !== null) {
      setOnState(saved);
    } else if (looksSlow(connectionHint())) {
      setOnState(true);
      setAuto(true);
    }
  }, []);

  const setOn = useCallback((value: boolean) => {
    setOnState(value);
    setAuto(false);
    saveChoice(value);
  }, []);

  return { on, auto, setOn };
}
