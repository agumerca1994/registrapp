"use client";

import { useEffect } from "react";

type Field = HTMLInputElement | HTMLTextAreaElement;

/** Un texto escrito por una persona. Quedan afuera lo que va en minúscula
 *  (`autoCapitalize="none"`: alias, mail, códigos) y lo que no es texto. */
function isText(el: EventTarget | null): el is Field {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false;
  if (el.readOnly || el.disabled) return false;
  if (el instanceof HTMLInputElement && el.type !== "text" && el.type !== "search") return false;
  const mode = el.getAttribute("inputmode");
  if (mode && mode !== "text" && mode !== "search") return false;
  const cap = el.getAttribute("autocapitalize");
  return cap !== "none" && cap !== "off";
}

function capitalize(el: Field): boolean {
  const value = el.value;
  const at = value.search(/\S/);
  if (at < 0 || value[at] === value[at].toLocaleUpperCase("es-AR")) return false;
  const { selectionStart, selectionEnd } = el;
  // Con el setter nativo, React ve el cambio y avisa a su `onChange`.
  const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(
    el, value.slice(0, at) + value[at].toLocaleUpperCase("es-AR") + value.slice(at + 1));
  el.setSelectionRange(selectionStart, selectionEnd);
  return true;
}

/** Todo texto empieza con mayúscula, en cualquier teclado. Un solo lugar, para
 *  que un campo nuevo no tenga que acordarse. */
export function AutoCapitalize() {
  useEffect(() => {
    const typed = new WeakSet<Field>();
    const onInput = (e: Event) => {
      if (!isText(e.target)) return;
      typed.add(e.target);
      // Mientras el teclado compone la palabra no se toca: duplicaría letras.
      if (!(e as InputEvent).isComposing) capitalize(e.target);
    };
    const onLeave = (e: Event) => {
      const el = e.target;
      // Sólo lo que se escribió: pasar por un "iPhone" ya guardado no lo cambia.
      if (!isText(el) || !typed.has(el)) return;
      typed.delete(el);
      if (capitalize(el)) el.dispatchEvent(new Event("input", { bubbles: true }));
    };
    document.addEventListener("input", onInput, true);
    document.addEventListener("focusout", onLeave, true);
    return () => {
      document.removeEventListener("input", onInput, true);
      document.removeEventListener("focusout", onLeave, true);
    };
  }, []);
  return null;
}
