import test from "node:test";
import assert from "node:assert/strict";
import {
  phone,
  memberRow,
  price,
  stockCart,
  itemList,
} from "../src/utils/values.js";
test("Libyan phone formats and spreadsheet numbers", () => {
  for (const raw of [
    "+218 91 123 4567",
    "٠٩١١٢٣٤٥٦٧",
    911234567,
    "00218911234567",
  ])
    assert.equal(phone(raw), "0911234567");
  assert.throws(() => phone("12345"));
  assert.equal(
    memberRow("مستخدم تجريبي", "0911234567", "٠٠١٢").card_number,
    "0012",
  );
});
test("cart clamps available quantities and excludes hidden or empty items", () => {
  const items = [
    { id: "b", is_active: true, stock_quantity: 2 },
    { id: "a", is_active: true, stock_quantity: 0 },
    { id: "c", is_active: false, stock_quantity: 99 },
  ];
  assert.deepEqual(itemList(stockCart({ a: 5, b: 6, c: 2, d: 1 }, items)), [
    { product_id: "b", quantity: 2 },
  ]);
});
test("membership selects the correct price", () => {
  const i = { regular_price: 5, member_price: 3.5 };
  assert.equal(price(i, null), 5);
  assert.equal(price(i, true), 3.5);
});
