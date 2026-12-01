import { useEffect, useRef, useState } from 'react';
import { AttachPhase, runAttach, type AttachAdapter } from './run-attach';

/** A file on its way, as its chip shows it. */
export interface AttachItem {
  readonly id: string;
  readonly file: File;
  readonly phase: typeof AttachPhase.Queued | typeof AttachPhase.Sending;
  /** How much has gone, 0 to 1. */
  readonly progress: number;
}

export interface Attach {
  /** The files waiting or being sent, in the order they were added; one that lands or is refused leaves. */
  readonly items: readonly AttachItem[];
  /** Why files were refused, until dismissed. */
  readonly refused: readonly string[];
  /** Takes files at once: each shows as a chip before anything is sent. */
  readonly add: (files: readonly File[]) => void;
  /** Takes back a file that has not been sent yet. */
  readonly remove: (id: string) => void;
  readonly dismissRefused: () => void;
}

let minted = 0;

/**
 * The files a surface is taking through its adapter. A drop is answered at once with a chip per file; the
 * files go one after another, each chip showing how far it is, and a refused one leaves its reason.
 */
export function useAttach<T>(adapter: AttachAdapter<T>, onDone?: (result: T) => void): Attach {
  const [items, setItems] = useState<readonly AttachItem[]>([]);
  const [refused, setRefused] = useState<readonly string[]>([]);
  const removed = useRef(new Set<string>());
  // One run at a time: a drop made while another is sending waits behind it.
  const tail = useRef<Promise<void>>(Promise.resolve());
  const stop = useRef(new AbortController());
  const latest = useRef({ adapter, onDone });
  useEffect(() => {
    latest.current = { adapter, onDone };
  });
  useEffect(() => {
    const controller = new AbortController();
    stop.current = controller;
    return () => {
      controller.abort();
    };
  }, []);

  const add = (files: readonly File[]): void => {
    if (files.length === 0) return;
    const batch = files.map((file): AttachItem => {
      minted += 1;
      return { id: `attach-${String(minted)}`, file, phase: AttachPhase.Queued, progress: 0 };
    });
    setItems((held) => [...held, ...batch]);
    const leave = (id: string): void => {
      setItems((held) => held.filter((item) => item.id !== id));
    };
    tail.current = tail.current.then(() =>
      runAttach(
        files,
        latest.current.adapter,
        (index, step) => {
          const id = batch[index]?.id;
          if (id === undefined) return;
          switch (step.phase) {
            case AttachPhase.Sending:
              setItems((held) =>
                held.map((item) =>
                  item.id === id
                    ? { ...item, phase: AttachPhase.Sending, progress: step.progress }
                    : item,
                ),
              );
              return;
            case AttachPhase.Done:
              leave(id);
              latest.current.onDone?.(step.result);
              return;
            case AttachPhase.Refused:
              leave(id);
              setRefused((reasons) => [...reasons, step.reason]);
              return;
          }
        },
        {
          signal: stop.current.signal,
          skip: (index) => removed.current.has(batch[index]?.id ?? ''),
        },
      ),
    );
  };

  return {
    items,
    refused,
    add,
    remove: (id) => {
      removed.current.add(id);
      setItems((held) =>
        held.filter((item) => item.id !== id || item.phase !== AttachPhase.Queued),
      );
    },
    dismissRefused: () => {
      setRefused([]);
    },
  };
}
