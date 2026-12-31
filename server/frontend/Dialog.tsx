import type { JSX } from "@solidjs/web";
import { createEffect, createUniqueId } from "solid-js";

export function Dialog(props: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: JSX.Element;
}) {
  let dialog: HTMLDialogElement | undefined;
  const titleId = createUniqueId();

  createEffect(
    () => props.open,
    (open) => {
      if (!dialog) return;
      if (open && !dialog.open) dialog.showModal();
      else if (!open && dialog.open) dialog.close();
    },
  );

  return (
    <dialog
      ref={dialog}
      class="dialog-content"
      aria-labelledby={titleId}
      onClose={() => props.onClose()}
      onClick={(event) => {
        if (!dialog) return;
        const rect = dialog.getBoundingClientRect();
        const inside =
          event.clientX >= rect.left &&
          event.clientX <= rect.right &&
          event.clientY >= rect.top &&
          event.clientY <= rect.bottom;
        if (!inside) props.onClose();
      }}
    >
      <h2 id={titleId}>{props.title}</h2>
      {props.description ? <p>{props.description}</p> : null}
      {props.children}
    </dialog>
  );
}
