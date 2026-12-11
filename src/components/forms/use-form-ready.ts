"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

/** Keep forms with client-side submit handlers disabled until hydration. */
export function useFormReady() {
  return useSyncExternalStore(subscribe, clientReady, serverReady);
}
