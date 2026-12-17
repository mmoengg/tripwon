"use client";

import { useEffect, useState, useTransition } from "react";
import { formatKrw } from "@/lib/format";

// 송금 완료 뒤 잠깐 뜨는 알림 + 되돌리기.
// 기록하면 그 송금 줄이 목록에서 사라질 수 있어서, 알림은 줄이 아니라 페이지에 한 번만 둠
type Toast = { id: string; amount: number };
const listeners = new Set<(t: Toast) => void>();
export function showSettleToast(t: Toast) {
  listeners.forEach((l) => l(t));
}

export function SettleToastHost({ undo }: { undo: (settlementId: string) => Promise<{ error?: string }> }) {
  const [toast, setToast] = useState<Toast | null>(null);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const l = (t: Toast) => {
      setError("");
      setToast(t);
    };
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);

  useEffect(() => {
    if (!toast || pending) return;
    const timer = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(timer);
  }, [toast, pending]);

  if (!toast) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-0 bottom-4 z-50 mx-auto flex w-[calc(100%-2.5rem)] max-w-md items-center justify-between gap-3 rounded-xl bg-ink px-4 py-3 text-sm text-white shadow-lg"
    >
      <span className="min-w-0">
        {error || `${formatKrw(toast.amount)} 송금 완료로 표시했어요`}
      </span>
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const r = await undo(toast.id);
            if (r.error) setError(r.error);
            else setToast(null);
          })
        }
        className="h-9 shrink-0 px-2 font-semibold text-stamp underline disabled:opacity-50"
      >
        {pending ? "…" : "되돌리기"}
      </button>
    </div>
  );
}
