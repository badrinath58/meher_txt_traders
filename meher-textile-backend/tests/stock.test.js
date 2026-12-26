// Tests for stock rules and upload checks (no database needed). Run: npm test
const test = require("node:test"), assert = require("node:assert");
const { applyChange, checkMovement } = require("../src/stockmath");
const { checkUpload } = require("../src/storage");
const { moneyOk, hexOk } = require("../src/validate");

test("example from the brief: stock 3, sell 1 -> 2", () => assert.equal(applyChange(3, 0, -1), 2));
test("overselling is blocked", () => assert.throws(() => applyChange(3, 0, -4), /Not enough stock/));
test("cannot dip into reserved stock", () => assert.throws(() => applyChange(5, 4, -2), /reserved/));
test("changes must be whole, non-zero numbers", () => { assert.throws(() => applyChange(5, 0, 0)); assert.throws(() => applyChange(5, 0, 1.5)); });
test("damaged goes down, returns go up", () => {
  assert.throws(() => checkMovement("damaged", 2)); assert.throws(() => checkMovement("return", -1));
  assert.doesNotThrow(() => checkMovement("damaged", -2)); assert.throws(() => checkMovement("purchase", 1));
});
test("image upload rules", () => {
  assert.equal(checkUpload("image/png", 1000), "png");
  assert.throws(() => checkUpload("application/pdf", 1000)); assert.throws(() => checkUpload("image/png", 6 * 1024 * 1024));
});
test("money and colour checks", () => { assert.ok(moneyOk(12.5)); assert.ok(!moneyOk(12.555)); assert.ok(!moneyOk(-1)); assert.ok(hexOk("#C9B79C")); assert.ok(!hexOk("red")); });
