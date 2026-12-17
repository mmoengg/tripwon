"use server";

import { refreshTrips } from "@/lib/refresh";
import { createClient } from "@/lib/supabase/server";
import { computeSettlement, pendingAmount, POOL, type PoolMode } from "@/lib/settlement";
import { getExpenses, getMembers, getSettlements } from "@/lib/trips";
import { formatKrw } from "@/lib/format";

// 송금 완료 기록: 주고받은 사람 · 여행 만든 사람 · (공금이 끼면) 총무 (DB 정책이 최종 확인)
// fromUser / toUser가 POOL이면 그쪽은 공금 → DB에는 null로
// 금액은 확인 창에서 고친 값. 서버가 지금 기준으로 남은 금액을 다시 계산해서
//  · 이미 0이면(다른 사람이 먼저 표시) 기록 안 함
//  · 남은 금액보다 많으면 막음
//  · 계산한 뒤 그 사이 뭔가 바뀌었으면 DB(record_settlement)가 'stale'로 거부 → 두 번 기록 방지
export async function markSettled(
  tripId: string,
  fromUser: string,
  toUser: string,
  amount: number,
): Promise<{ error?: string; id?: string; amount?: number }> {
  if (!Number.isFinite(amount) || amount <= 0 || amount >= 1e14) return { error: "금액을 숫자로 적어주세요." };
  const recorded = Math.round(amount);
  const supabase = await createClient();

  // 버전을 먼저 읽고, 그다음 계산에 쓸 데이터를 읽음 (그 사이 바뀌면 DB가 알아챔)
  const { data: trip } = await supabase
    .from("trips")
    .select("pool_mode, settle_version")
    .eq("id", tripId)
    .maybeSingle<{ pool_mode: PoolMode; settle_version: number }>();
  if (!trip) return { error: "여행을 찾을 수 없어요." };
  const [expenses, records, members] = await Promise.all([
    getExpenses(tripId),
    getSettlements(tripId),
    getMembers(tripId),
  ]);
  const { transfers } = computeSettlement(
    expenses,
    records,
    members.map((m) => m.user_id),
    trip.pool_mode,
  );
  const left = pendingAmount(transfers, fromUser, toUser);
  if (left === 0) {
    refreshTrips();
    return { error: "방금 다른 사람이 완료로 표시했거나 정산 내용이 바뀌었어요. 화면을 새로 불러올게요." };
  }
  if (recorded > left) return { error: `남은 금액 ${formatKrw(left)}보다 많이 적을 수 없어요.` };

  const { data, error } = await supabase.rpc("record_settlement", {
    tid: tripId,
    p_from: fromUser === POOL ? null : fromUser,
    p_to: toUser === POOL ? null : toUser,
    p_amount: recorded,
    p_version: trip.settle_version,
    p_kind: "settle",
  });
  if (error) {
    if (error.code === "40001" || error.message.includes("stale")) {
      refreshTrips();
      return { error: "방금 정산 내용이 바뀌었어요. 새로 불러온 금액을 확인하고 다시 눌러 주세요." };
    }
    return { error: "주고받은 사람·총무·여행을 만든 사람만 완료로 표시할 수 있어요." };
  }
  refreshTrips();
  return { id: data as string, amount: recorded };
}

// 송금 완료 취소: 기록한 사람 또는 여행 만든 사람
export async function undoSettlement(tripId: string, settlementId: string): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("settlements")
    .delete()
    .eq("id", settlementId)
    .eq("trip_id", tripId)
    .select("id");
  if (error || !data?.length) return { error: "기록한 사람이나 여행을 만든 사람만 취소할 수 있어요." };
  refreshTrips();
  return {};
}

// 공금 입금: 멤버 → 공금 (총무 본인 회비도 똑같이 적음). 총무·여행 만든 사람·입금한 본인이 기록
export async function markDeposit(tripId: string, fromUser: string, amount: number): Promise<{ error?: string }> {
  if (!Number.isFinite(amount) || amount <= 0 || amount >= 1e14) return { error: "금액을 숫자로 적어주세요." };
  const supabase = await createClient();
  const { data: trip } = await supabase.from("trips").select("pool_mode").eq("id", tripId).maybeSingle();
  if (trip?.pool_mode !== "settle") return { error: "공금 방식이 '회비로 정산'일 때만 입금을 기록해요." };
  const { error } = await supabase
    .from("settlements")
    .insert({ trip_id: tripId, from_user: fromUser, to_user: null, amount_krw: Math.round(amount), kind: "deposit" });
  if (error) return { error: "총무·여행을 만든 사람·입금한 본인만 기록할 수 있어요." };
  refreshTrips();
  return {};
}
