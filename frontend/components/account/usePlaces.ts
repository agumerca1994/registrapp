"use client";

import { useEffect, useState } from "react";
import { activeSlot, onAccountsChange, places, savedAccounts, type Place, type SpaceInfo } from "@/lib/accounts";

/** Las cuentas y espacios del dispositivo, al día: se repinta cuando llegan los espacios. */
export function usePlaces(): Place[] {
  const [list, setList] = useState<Place[]>([]);
  useEffect(() => {
    const load = () => setList(places());
    load();
    return onAccountsChange(load);
  }, []);
  return list;
}

/** Los espacios del correo en el que se está (null mientras no se pidieron). */
export function useMySpaces(): SpaceInfo[] | null {
  const [list, setList] = useState<SpaceInfo[] | null>(null);
  useEffect(() => {
    const load = () => setList(savedAccounts().find(a => a.slot === activeSlot())?.spaces ?? null);
    load();
    return onAccountsChange(load);
  }, []);
  return list;
}
