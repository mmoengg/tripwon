"use client";

import { useRef, useState, useTransition } from "react";
import { AmountInput } from "@/components/amount-input";
import { formatKrw } from "@/lib/format";
import { showSettleToast } from "./settle-toast";

// 송금 완료: 바로 기록하지 않고 아래에서 올라오는 확인 창에서 금액을 보고(고치고) 기록
//  · 금액은 남은 금액으로 미리 채움. 일부만 보냈으면 줄여서 적음
//  · 남은 금액보다 많이 적으면 막음 (서버도 한 번 더 확인)
export function SettleSheet({
  fromName,
  toName,
  amount,
  action,
}: {
  fromName: string;
  toName: string;
  amount: number;
  action: (amount: number) => Promise<{ error?: string; id?: string; amount?: number }>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState(String(amount));
  const [key, setKey] = useState(0); // 열 때마다 금액 칸을 남은 금액으로 되돌림
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  const n = Number(value.replaceAll(",", ""));
  const tooMuch = n > amount;
  const invalid = !value || !Number.isFinite(n) || n <= 0;

  const open = () => {
    setValue(String(amount));
    setKey((k) => k + 1);
    setError("");
    dialog.current?.showModal();
  };
  const close = () => dialog.current?.close();

  return (
    <>
      <button
        type="button"
        onClick={open}
        className="h-10 shrink-0 rounded-lg bg-accent px-3 text-sm font-semibold text-white"
      >
        송금 완료
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={`settle-title-${key}`}
        className="fixed inset-x-0 top-auto bottom-0 m-0 mx-auto w-full max-w-md rounded-t-2xl bg-card p-5 pb-8 text-ink backdrop:bg-ink/40"
        onClick={(e) => {
          if (e.target === e.currentTarget) close(); // 바깥(배경) 누르면 닫기
        }}
      >
        <div className="flex flex-col gap-4">
          <div>
            <h2 id={`settle-title-${key}`} className="text-base font-semibold">
              송금 완료로 표시할까요?
            </h2>
            <p className="mt-1 text-sm">
              <b>{fromName}</b> → <b>{toName}</b>
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`settle-amount-${key}`} className="text-xs text-muted">
              보낸 금액
            </label>
            <div className="flex items-center gap-2">
              <AmountInput
                key={key}
                id={`settle-amount-${key}`}
                defaultValue={String(amount)}
                onValueChange={(v) => {
                  setValue(v);
                  setError("");
                }}
                aria-invalid={tooMuch}
                aria-describedby={`settle-help-${key}`}
                className="h-12 min-w-0 flex-1 rounded-xl border border-field-line bg-field px-4 text-right text-lg tabular-nums outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 aria-invalid:border-red-700"
              />
              <span className="text-sm text-muted">원</span>
            </div>
            <p id={`settle-help-${key}`} className={`text-xs ${tooMuch ? "text-red-700" : "text-muted"}`}>
              {tooMuch
                ? `보낼 돈 ${formatKrw(amount)}보다 많이 적을 수 없어요.`
                : `보낼 돈 ${formatKrw(amount)}. 일부만 보냈다면 보낸 금액만 적어 주세요.`}
            </p>
          </div>
          {error && <p className="text-sm text-red-700">{error}</p>}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={close}
              className="h-12 flex-1 rounded-xl border border-field-line bg-field text-sm font-medium"
            >
              닫기
            </button>
            <button
              type="button"
              disabled={pending || invalid || tooMuch}
              onClick={() =>
                startTransition(async () => {
                  setError("");
                  const r = await action(n);
                  if (r.error) {
                    setError(r.error);
                    return;
                  }
                  close();
                  if (r.id && r.amount) showSettleToast({ id: r.id, amount: r.amount });
                })
              }
              className="h-12 flex-[2] rounded-xl bg-accent text-sm font-semibold text-white disabled:opacity-50"
            >
              {pending ? "…" : "기록하기"}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
