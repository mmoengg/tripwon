// 정산 계산 테스트: npm test (Node 기본 테스트 러너, 설치 필요 없음)
import { test } from "node:test";
import assert from "node:assert/strict";
import { computeSettlement, pendingAmount, POOL, type SettleExpense, type SettleRecord } from "./settlement.ts";

const A = "a";
const B = "b";
const C = "c";
const D = "d";

const exp = (amount_krw: number, paid_by: string | null, split_with: string[] | null, extra: Partial<SettleExpense> = {}) => ({
  amount_krw,
  paid_by,
  split_with,
  ...extra,
});
const owedOf = (r: ReturnType<typeof computeSettlement>, id: string) => r.people.find((p) => p.userId === id)?.owed;
const remainingOf = (r: ReturnType<typeof computeSettlement>, id: string) => r.people.find((p) => p.userId === id)?.remaining;

test("셋이 똑같이 나누면 두 사람이 낸 사람에게 보냄", () => {
  const r = computeSettlement([exp(30000, A, [A, B, C])], [], [A, B, C]);
  assert.deepEqual(r.transfers, [
    { from: B, to: A, amount: 10000 },
    { from: C, to: A, amount: 10000 },
  ]);
});

test("나눠 떨어지지 않는 원은 이름순 앞사람부터 1원씩, 몫의 합은 금액과 같음", () => {
  const r = computeSettlement([exp(10000, A, [C, B, A])], [], [A, B, C]);
  assert.equal(owedOf(r, A), 3334);
  assert.equal(owedOf(r, B), 3333);
  assert.equal(owedOf(r, C), 3333);
  assert.equal(r.people.reduce((s, p) => s + p.owed, 0), 10000);
});

test("소수점 원화는 반올림해서 계산", () => {
  const r = computeSettlement([exp(1000.6, A, [A, B])], [], [A, B]);
  assert.equal(r.people.reduce((s, p) => s + p.paid, 0), 1001);
});

test("고른 사람끼리만 나눔", () => {
  const r = computeSettlement([exp(20000, A, [A, B])], [], [A, B, C]);
  assert.equal(owedOf(r, C), 0);
  assert.deepEqual(r.transfers, [{ from: B, to: A, amount: 10000 }]);
});

test("일부 송금 기록이 있으면 남은 금액만 보냄, 다 보내면 송금 목록이 빔", () => {
  const expenses = [exp(30000, A, [A, B, C])];
  const half = computeSettlement(expenses, [{ from_user: B, to_user: A, amount_krw: 4000 }], [A, B, C]);
  assert.equal(pendingAmount(half.transfers, B, A), 6000);
  assert.equal(pendingAmount(half.transfers, C, A), 10000);

  const done = computeSettlement(
    expenses,
    [
      { from_user: B, to_user: A, amount_krw: 10000 },
      { from_user: C, to_user: A, amount_krw: 10000 },
    ],
    [A, B, C],
  );
  assert.deepEqual(done.transfers, []);
  assert.ok(done.people.every((p) => p.remaining === 0));
});

test("pendingAmount: 목록에 없는 방향은 0", () => {
  const r = computeSettlement([exp(30000, A, [A, B, C])], [], [A, B, C]);
  assert.equal(pendingAmount(r.transfers, A, B), 0);
  assert.equal(pendingAmount(r.transfers, B, A), 10000);
});

test("낸 사람이 없는 지출은 빠지고 skipped로 셈", () => {
  const r = computeSettlement([exp(5000, null, [A, B])], [], [A, B]);
  assert.equal(r.skipped, 1);
  assert.deepEqual(r.transfers, []);
});

test("0원·음수 지출은 무시", () => {
  const r = computeSettlement([exp(0, A, [A, B]), exp(-500, A, [A, B])], [], [A, B]);
  assert.deepEqual(r.transfers, []);
  assert.equal(r.skipped + r.excludedByLeft, 0);
});

test("지출이 없으면 모두 낸 돈·몫 0, 송금 없음", () => {
  const r = computeSettlement([], [], [A, B]);
  assert.deepEqual(r.transfers, []);
  assert.ok(r.people.every((p) => p.paid === 0 && p.owed === 0));
  assert.equal(r.pool, null);
});

test("나간 사람이 낸 지출은 빠짐", () => {
  const r = computeSettlement([exp(30000, D, [B, C, D])], [], [A, B, C]);
  assert.equal(r.excludedByLeft, 1);
  assert.deepEqual(r.transfers, []);
});

test("나간 사람 몫은 남은 참여자끼리 다시 나눔", () => {
  const r = computeSettlement([exp(30000, A, [A, B, D])], [], [A, B, C]);
  assert.equal(owedOf(r, A), 15000);
  assert.equal(owedOf(r, B), 15000);
  assert.deepEqual(r.transfers, [{ from: B, to: A, amount: 15000 }]);
});

test("고른 사람이 모두 나갔으면 그 지출은 빠짐", () => {
  const r = computeSettlement([exp(10000, A, [D])], [], [A, B]);
  assert.equal(r.excludedByLeft, 1);
  assert.equal(r.people.reduce((s, p) => s + p.paid, 0), 0);
});

test("나간 사람과 주고받은 송금 기록은 빠짐", () => {
  const r = computeSettlement([exp(20000, A, [A, B])], [{ from_user: D, to_user: A, amount_krw: 5000 }], [A, B]);
  assert.equal(remainingOf(r, A), 10000);
});

test("'전원' 지출은 지금 멤버 전원, 늦게 들어온 사람 포함", () => {
  const r = computeSettlement([exp(30000, A, [A, B], { split_all: true })], [], [A, B, C]);
  assert.equal(owedOf(r, C), 10000);
});

test("공금(정산에 포함): 회비 걷고 공금으로 쓴 뒤 남은 돈은 공금 → 각자", () => {
  const records: SettleRecord[] = [A, B, C].map((u) => ({ from_user: u, to_user: null, amount_krw: 20000 }));
  const r = computeSettlement([exp(45000, null, [A, B, C], { from_pool: true })], records, [A, B, C], "settle");
  if (!r.pool) throw new Error("공금이 정산에 나와야 해요");
  assert.equal(r.pool.inflow, 60000);
  assert.equal(r.pool.spent, 45000);
  assert.equal(r.pool.cash, 15000);
  assert.deepEqual(
    r.transfers.map((t) => [t.from, t.to, t.amount]),
    [
      [POOL, A, 5000],
      [POOL, B, 5000],
      [POOL, C, 5000],
    ],
  );
});

test("공금이 모자라면 각자 → 공금으로 채움", () => {
  const records: SettleRecord[] = [A, B].map((u) => ({ from_user: u, to_user: null, amount_krw: 10000 }));
  const r = computeSettlement([exp(30000, null, [A, B], { from_pool: true })], records, [A, B], "settle");
  assert.equal(r.pool?.cash, -10000);
  assert.deepEqual(
    r.transfers.map((t) => [t.from, t.to, t.amount]),
    [
      [A, POOL, 5000],
      [B, POOL, 5000],
    ],
  );
});

test("공금 따로 관리: 공금 지출은 정산 밖, poolExcluded로 셈", () => {
  const r = computeSettlement(
    [exp(45000, null, [A, B, C], { from_pool: true }), exp(30000, A, [A, B, C])],
    [],
    [A, B, C],
    "separate",
  );
  assert.equal(r.poolExcluded, 1);
  assert.equal(r.pool, null);
  assert.equal(r.people.reduce((s, p) => s + p.paid, 0), 30000);
});

test("공금을 안 쓰면 공금이 정산에 안 나타남", () => {
  const r = computeSettlement([exp(30000, A, [A, B, C])], [], [A, B, C], "settle");
  assert.equal(r.pool, null);
  assert.ok(r.transfers.every((t) => t.from !== POOL && t.to !== POOL));
});

// 아무렇게나 만든 여행 200개: 송금 목록대로 보내면 항상 정산이 끝나고, 송금은 (사람 수 − 1)번 이하
test("무작위 여행: 송금 목록대로 보내면 모두 0, 송금 횟수는 사람 수 − 1 이하", () => {
  let seed = 42;
  const rand = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  for (let round = 0; round < 200; round++) {
    const ids = ["p1", "p2", "p3", "p4", "p5"].slice(0, 2 + rand(4));
    const expenses: SettleExpense[] = [];
    for (let k = 0; k < 1 + rand(8); k++) {
      const split = ids.filter(() => rand(2) === 0);
      expenses.push(exp(1 + rand(200000), ids[rand(ids.length)], split.length ? split : [ids[0]]));
    }
    const r = computeSettlement(expenses, [], ids, "off");
    assert.equal(r.people.reduce((s, p) => s + p.remaining, 0), 0);
    assert.ok(r.transfers.length <= ids.length - 1);
    const paidBack = computeSettlement(
      expenses,
      r.transfers.map((t) => ({ from_user: t.from, to_user: t.to, amount_krw: t.amount })),
      ids,
      "off",
    );
    assert.deepEqual(paidBack.transfers, []);
  }
});
